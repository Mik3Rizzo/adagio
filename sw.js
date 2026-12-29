// Adagio's offline cache: every file of the app, kept after the first
// visit; the network is asked first (past the browser's own cache, which
// would keep a file it thinks is fresh), so a new version shows at once.
const CACHE = "adagio-v127";
const FILES = ["./", "index.html", "src/app.js", "src/notes.js", "src/notes-worker.js", "src/model-worker.js", "src/hands.js", "src/fingering.js", "src/hands-worker.js", "src/hands-rules.js", "src/hands-model.js", "src/score.js", "src/sheet.js", "src/engrave.js", "src/frets.js", "src/backup.js", "src/marks.js", "src/tour.js", "src/util.js", "src/views.js", "icon.svg", "manifest.webmanifest",
  "vendor/basic-pitch.onnx", "vendor/orfeo-hands.js", "vendor/LibreBodoni-Italic.woff2", "changelog/0.4.0.json",
  "demo/canon.musicxml"];
// The libraries, from their public host at pinned versions: a file never changes, so
// it is kept once, across the app's versions. The page of a first visit asks for them before
// this worker is there, so they are kept at install too; one that fails, when it is next used.
const LIBS = "adagio-libs";
const LIB_HOSTS = ["cdn.jsdelivr.net", "upload.wikimedia.org"]; // the second: the demo's recording
const LIB_FILES = ["https://cdn.jsdelivr.net/npm/signalsmith-stretch@1.3.2/SignalsmithStretch.mjs",
  "https://cdn.jsdelivr.net/npm/@coderline/alphatab@1.9.0/dist/alphaTab.min.mjs", "https://cdn.jsdelivr.net/npm/@coderline/alphatab@1.9.0/dist/alphaTab.core.min.mjs", "https://cdn.jsdelivr.net/npm/@coderline/alphatab@1.9.0/dist/font/Bravura.woff2",
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs", "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm",
  "https://upload.wikimedia.org/wikipedia/commons/6/62/Pachelbel%27s_Canon.ogg"];
async function keepLibs() {
  const c = await caches.open(LIBS);
  await Promise.allSettled(LIB_FILES.map(async (f) => (await c.match(f)) || c.add(new Request(f, { mode: "cors", credentials: "omit" }))));
}
self.addEventListener("install", (e) => e.waitUntil(Promise.all([caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))), keepLibs()])));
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
      .catch(() => caches.match(e.request, { ignoreSearch: true })), // whatever follows a "?" in a link
  );
});
