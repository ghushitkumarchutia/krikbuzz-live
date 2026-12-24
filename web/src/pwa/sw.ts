declare const build: { version: string; paths: string[] };
const sw = self as unknown as ServiceWorkerGlobalScope;
const prefix = "krikbuzz-shell-";
const version = prefix + build.version;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version);
      await cache.addAll(
        build.paths.map(
          (path) =>
            new Request(path, {
              cache: "reload",
              credentials: "omit",
              redirect: "error",
            }),
        ),
      );
    })(),
  );
});
sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(prefix) && k !== version)
          .map((k) => caches.delete(k)),
      );
      await sw.clients.claim();
    })(),
  );
});
sw.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (
    req.method !== "GET" ||
    url.origin !== sw.location.origin ||
    !build.paths.includes(url.pathname) ||
    req.headers.has("Authorization")
  )
    return;
  if (req.mode === "navigate" && url.pathname === "/") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(req);
          if (response.status < 500) return response;
        } catch {}
        return (
          (await caches.match("/", { cacheName: version })) ?? Response.error()
        );
      })(),
    );
  } else if (url.pathname !== "/" && !url.search) {
    event.respondWith(
      caches
        .match(req, { cacheName: version })
        .then((hit) => hit ?? fetch(req)),
    );
  }
});

sw.addEventListener("push", (event) => {
  if (!event.data) return;
  const { matchId, seq, team, runs, wickets, expires } = event.data.json();
  if (matchId !== "demo" || !Number.isSafeInteger(seq) || expires <= Date.now())
    return;
  event.waitUntil(
    sw.registration.showNotification(
      "Wicket · " + team + " " + runs + "/" + wickets,
      {
        body: "Delivery #" + seq + " · Open the live scorecard",
        icon: "/icon-192.png",
        tag: matchId + "-" + seq,
        data: { matchId, seq },
      },
    ),
  );
});
sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.notification.data?.matchId !== "demo") return;
  event.waitUntil(
    (async () => {
      const clients = await sw.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const client = clients.find((c) => new URL(c.url).pathname === "/");
      if (client) {
        await client.focus();
        client.postMessage("show-demo");
      } else await sw.clients.openWindow("/");
    })(),
  );
});
