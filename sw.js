const version = "werkstatt-__HASH__",
  files = __FILES__;
self.oninstall = (e) =>
  e.waitUntil(
    caches
      .open(version)
      .then((c) =>
        c.addAll(files.map((x) => new Request(x, { cache: "reload" }))),
      ),
  );
self.onactivate = (e) =>
  e.waitUntil(
    (async () => {
      await self.clients.claim();
      for (const k of await caches.keys())
        if (k.startsWith("werkstatt-") && k !== version) await caches.delete(k);
    })(),
  );
self.onfetch = (e) => {
  const url = new URL(e.request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  const path =
    url.pathname.slice(new URL(self.registration.scope).pathname.length) ||
    "index.html";
  e.respondWith(
    files.includes(path)
      ? caches
          .open(version)
          .then((c) => c.match(path))
          .then((r) => r || Response.error())
      : Promise.resolve(Response.error()),
  );
};
