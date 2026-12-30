// The service worker of the phone page. It stores nothing: no pages, no
// conversations, no answers. It says so when the computer is out of reach, and
// shows notifications.

const OFFLINE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, viewport-fit=cover"><title>Mirage</title>
<style>body{display:grid;place-content:center;justify-items:center;gap:20px;min-height:100dvh;margin:0;padding:24px;box-sizing:border-box;background:#0a1215;color:#fff;font:17px/1.5 system-ui,sans-serif;text-align:center}p{margin:0;max-width:32ch}a{padding:12px 24px;border:1px solid #ffffff40;border-radius:24px;color:inherit;text-decoration:none}</style>
<p>Your phone cannot reach the computer. Check that Tailscale is on, here and on the computer.</p><a href="/m">Try again</a></html>`;

self.addEventListener("install", () => { void self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" },
  })));
});

// The computer sends only what kind of news there is. The words are here, and
// name nothing: they show on a locked phone.
const NEWS = new Map([
  ["approval", "Mirage needs your approval"], ["question", "Mirage has a question for you"],
  ["finished", "The run is finished"], ["failed", "The run stopped on an error"],
]);

self.addEventListener("push", (event) => {
  let news = null;
  try { news = event.data.json(); } catch { /* A phone stops messages that show nothing, so show this one too. */ }
  const { kind, engagement, conversation, tag } = news ?? {};
  const place = engagement ? `#${new URLSearchParams({ e: engagement, ...(conversation && { c: conversation }) })}` : "";
  event.waitUntil(self.registration.showNotification(NEWS.get(kind) ?? "Mirage has news", { tag, icon: "/m/icon-192.png", data: { place } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const place = event.notification.data?.place ?? "";
  event.waitUntil((async () => {
    const [app] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!app) return self.clients.openWindow(`/m${place}`);
    app.postMessage({ place });
    return app.focus();
  })());
});
