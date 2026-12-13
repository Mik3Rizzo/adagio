// Learnote's offline cache: every file of the app, kept after the first
// visit; the network is asked first, so a new version shows at once.
const CACHE = "learnote-v2";
const FILES = ["./", "index.html", "app.js", "notes.js", "notes-worker.js", "hands.js", "icon.svg", "manifest.webmanifest",
  "vendor/signalsmith-stretch.mjs", "vendor/ort.wasm.bundle.min.mjs", "vendor/basic-pitch-model.mjs"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copy = r.clone();
        if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request)),
  );
});
