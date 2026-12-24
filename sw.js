// Adagio's offline cache: every file of the app, kept after the first
// visit; the network is asked first (past the browser's own cache, which
// would keep a file it thinks is fresh), so a new version shows at once.
const CACHE = "adagio-v88";
const FILES = ["./", "index.html", "src/app.js", "src/notes.js", "src/notes-worker.js", "src/hands.js", "src/score.js", "src/sheet.js", "src/engrave.js", "src/frets.js", "src/tour.js", "icon.svg", "manifest.webmanifest",
  "vendor/basic-pitch.onnx", "vendor/LibreBodoni-Italic.woff2", "changelog/0.1.0.json",
  "demo/canon.musicxml"];
// The libraries, from their public host at pinned versions: a file never changes, so
// it is kept once, across the app's versions.
const LIBS = "adagio-libs";
const LIB_HOSTS = ["cdn.jsdelivr.net", "upload.wikimedia.org"]; // the second: the demo's recording
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => /^adagio-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  const { origin, host } = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (LIB_HOSTS.includes(host))
    return e.respondWith(
      caches.open(LIBS).then(async (c) => {
        const kept = await c.match(e.request.url);
        if (kept) return kept;
        const r = await fetch(e.request.url, { mode: "cors", credentials: "omit" });
        if (r.ok) c.put(e.request.url, r.clone());
        return r;
      }),
    );
  if (origin !== location.origin) return; // the piano's recordings: kept by the page itself
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => {
        const copy = r.clone();
        if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request)),
  );
});
