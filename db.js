import { t as init } from "./sqlite.mjs";
import { unzlibSync, gunzipSync } from "./flate.js";
let pool, db, cancel;
const decode = (b) => new TextDecoder().decode(unzlibSync(b));
function query(sql, ...bind) {
  return db.exec({ sql, bind, rowMode: "object", returnValue: "resultRows" });
}
function open(name) {
  const d = new pool.OpfsSAHPoolDb(name, "r");
  try {
    d.exec(
      "pragma trusted_schema=off;pragma query_only=on;pragma cache_size=-8192",
    );
    const info = JSON.parse(d.selectValue("select info from library"));
    d.exec(
      "select id from search where search match 'probe' limit 1;select id from docs limit 1;select id from pages limit 1",
    );
    return { d, info };
  } catch (e) {
    d.close();
    throw e;
  }
}
async function handle({ op, name, file, id, h, q }) {
  switch (op) {
    case "init": {
      const sqlite = await init();
      pool = await sqlite.installOpfsSAHPoolVfs({
        name: "werkstatt",
        initialCapacity: 4,
      });
      if (!name) return;
      for (let attempt = 0; ; attempt++) {
        try {
          const { d, info } = open(name);
          db = d;
          for (const n of pool.getFileNames()) if (n !== name) pool.unlink(n);
          return info;
        } catch (err) {
          if (attempt >= 2) throw err;
          await new Promise((resolve) =>
            setTimeout(resolve, 300 * (attempt + 1)),
          );
        }
      }
    }
    case "remove":
      db?.close();
      for (const n of pool.getFileNames()) pool.unlink(n);
      return;
    case "import": {
      if (!pool) throw Error("OPFS недоступна");
      cancel = false;
      const first = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (
        new TextDecoder().decode(first.slice(0, 8)) !== "WERKST01" ||
        first.length !== 12
      )
        throw Error("Неверный формат");
      let offset = 12 + new DataView(first.buffer).getUint32(8, true);
      if (offset > 1048576) throw Error("Неверный заголовок");
      const m = JSON.parse(await file.slice(12, offset).text());
      if (
        m.format !== 1 ||
        m.hashes.length !== Math.ceil((file.size - offset) / 4194304)
      )
        throw Error("Неверная длина или версия");
      let i = 0;
      if (pool.getFileNames().includes(name)) pool.unlink(name);
      await pool.importDb(name, async () => {
        if (cancel) throw Error("Импорт отменён");
        if (offset >= file.size) return;
        const b = await file.slice(offset, offset + 4194304).arrayBuffer();
        const digest = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", b)),
          (x) => x.toString(16).padStart(2, "0"),
        ).join("");
        if (digest !== m.hashes[i++]) throw Error("Повреждён блок " + i);
        offset += b.byteLength;
        postMessage({ progress: offset / file.size });
        return new Uint8Array(b);
      });
      const { d, info } = open(name);
      try {
        if (
          info.id !== m.id ||
          info.version !== m.version ||
          d.selectValue("pragma quick_check") !== "ok"
        )
          throw Error("Ошибка проверки SQLite");
        d.exec(
          "select data from docs limit 1;select meta,body,tr from pages limit 1",
        );
      } finally {
        d.close();
      }
      return info;
    }
    case "chassis":
      return query(
        "select id,json_extract(meta,'$.path') as path from pages where lang='ru-RU' and json_extract(meta,'$.book')='004.5253.59'",
      );
    case "list":
      return query("select data from docs").map((r) => JSON.parse(r.data));
    case "search": {
      const tokens = q.slice(0, 100).match(/[\p{L}\p{N}_]+/gu) || [];
      if (!tokens.length) return [];
      const short = tokens.length === 1 && /^[A-Z0-9]{2,4}$/i.test(tokens[0]);
      return query(
        "select distinct id from search where search match ?" +
          (short ? " and instr(content,?)>0" : ""),
        tokens.map((x) => '"' + x + '"' + (short ? "" : "*")).join(" AND "),
        ...(short ? [tokens[0].toUpperCase()] : []),
      ).map((r) => r.id);
    }
    case "doc": {
      const versions = () =>
        query(
          "select lang,h,tr is not null as translated from pages where id=? order by lang",
          id,
        );
      let opts;
      try {
        opts = versions();
      } catch (err) {
        if (!/no such table|disk I.O error/i.test(String(err))) throw err;
        await new Promise((resolve) => setTimeout(resolve, 350));
        opts = versions();
      }
      const sel =
        opts.find((o) => o.h === h) ||
        opts.find((o) => o.lang === q && o.translated) ||
        opts.find((o) => o.lang === q) ||
        opts[0];
      if (!sel) throw Error("Нет документа");
      const r = query(
        "select meta,body,tr from pages where id=? and h=?",
        id,
        sel.h,
      )[0];
      return {
        opts,
        sel,
        meta: JSON.parse(r.meta),
        html: decode(r.body),
        translation: r.tr ? decode(r.tr) : null,
      };
    }
    case "raw":
      return query("select body from blobs where hash=?", h).map((r) =>
        unzlibSync(r.body),
      )[0];
    case "part":
      return JSON.parse(
        query("select data from parts where n=?", id)[0]?.data || "{}",
      );
    case "asset": {
      const r = query(
        "select ext,body from images join media using(hash) where ref=?",
        id.toLowerCase(),
      )[0];
      if (r?.ext === "svgz") {
        r.original = r.body;
        r.body = gunzipSync(r.body);
        r.ext = "svg";
      }
      return r;
    }
  }
}
onmessage = async ({ data }) => {
  if (data.op === "cancel") {
    cancel = true;
    return;
  }
  try {
    postMessage({ seq: data.seq, value: await handle(data) });
  } catch (e) {
    postMessage({ seq: data.seq, error: String(e) });
  }
};
