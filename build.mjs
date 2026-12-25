import fs from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const sqlite = "node_modules/@sqlite.org/sqlite-wasm/dist/";
const files = [
  "app.js",
  "db.js",
  "index.html",
  "style.css",
  "manifest.webmanifest",
  "192.png",
  "512.png",
];
const allow = [
  ...files,
  "sw.js",
  "package.json",
  "package-lock.json",
  "build.mjs",
  ".gitignore",
  ".github/workflows/pages.yml",
  "guard",
];
const forbidden =
  /\/Users\/|gh[pousr]_[A-Za-z0-9]{30}|github_pat_|BEGIN .*PRIVATE KEY|data:image\/.{250}|sourceMappingURL|SQLite format 3\x00/;
function check(name, buf) {
  if (
    !allow.includes(name) ||
    buf.length > 150000 ||
    forbidden.test(
      name === "build.mjs"
        ? buf
            .toString()
            .replace(/const forbidden =[\s\S]*?;\n/, "")
            .replaceAll("sourceMappingURL", "")
        : buf.toString(),
    )
  )
    throw Error("Blocked " + name);
}
if (process.argv.includes("--git")) {
  const git = (...args) => execFileSync("git", args);
  for (const rev of [
    "",
    ...git("rev-list", "--all").toString().trim().split("\n").filter(Boolean),
  ]) {
    const paths = git(
      ...(rev ? ["ls-tree", "-r", "--name-only", rev] : ["ls-files"]),
    )
      .toString()
      .trim()
      .split("\n");
    for (const path of paths) check(path, git("show", rev + ":" + path));
  }
}
const assets = {
  "sqlite.mjs":
    sqlite +
    fs
      .readdirSync(sqlite)
      .find(
        (x) => x.startsWith("sqlite3-bundler-friendly-") && x.endsWith(".mjs"),
      ),
  "sqlite3.wasm": sqlite + "sqlite3.wasm",
  "sqlite3-opfs-async-proxy.js": sqlite + "sqlite3-opfs-async-proxy.js",
  "purify.js": "node_modules/dompurify/dist/purify.es.mjs",
  "flate.js": "node_modules/fflate/esm/browser.js",
  "purify.txt": "node_modules/dompurify/LICENSE",
  "flate.txt": "node_modules/fflate/LICENSE",
  "sqlite.txt": sqlite + "LICENSE.md",
};
fs.rmSync("dist", { recursive: true, force: true });
fs.mkdirSync("dist");
const hash = createHash("sha256");
const names = [...files, ...Object.keys(assets)];
for (const n of names) {
  let b = fs.readFileSync(assets[n] || n);
  if (!assets[n]) check(n, b);
  else if (n.endsWith("js"))
    b = Buffer.from(b.toString().replace(/^\/\/# sourceMappingURL=.*$/gm, ""));
  if (n !== "sqlite3.wasm" && forbidden.test(b.toString())) throw Error(n);
  hash.update(b);
  fs.writeFileSync("dist/" + n, b);
}
const sw = fs.readFileSync("sw.js", "utf8");
check("sw.js", Buffer.from(sw));
fs.writeFileSync(
  "dist/sw.js",
  sw
    .replace("__HASH__", hash.update(sw).digest("hex"))
    .replace("__FILES__", JSON.stringify(names)),
);
