// Adagio's offline cache: every file of the app, kept after the first
// visit; the network is asked first (past the browser's own cache, which
// would keep a file it thinks is fresh), so a new version shows at once.
const CACHE = "adagio-v40";
const FILES = ["./", "index.html", "src/app.js", "src/notes.js", "src/notes-worker.js", "src/hands.js", "src/score.js", "src/sheet.js", "src/engrave.js", "icon.svg", "manifest.webmanifest",
  "vendor/signalsmith-stretch.mjs", "vendor/ort.wasm.bundle.min.mjs", "vendor/basic-pitch-model.mjs", "vendor/LibreBodoni-Italic.woff2", "changelog/0.1.0.json"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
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
