// Films the Adagio video from the app in this repository. See README.md.
//   node scripts/video/make.mjs                 the whole video, to out/adagio.mp4
//   node scripts/video/make.mjs stills 1 16.5   single frames, to out/stills/
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";

const HERE = import.meta.dirname;
const REPO = path.join(HERE, "../..");
const OUT = path.join(HERE, "out");
const FPS = 60;
const WORKERS = 3; // browsers filming at once
const RATE = 48000; // of the sound
const STRETCH = "https://cdn.jsdelivr.net/npm/signalsmith-stretch@1.3.2/SignalsmithStretch.mjs"; // as in src/app.js
const timeline = JSON.parse(fs.readFileSync(path.join(HERE, "timeline.json"), "utf8"));
const out = (...names) => path.join(OUT, ...names);
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });

/* ---------- The app, served with a handle on it ---------- */

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".webmanifest": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".onnx": "application/octet-stream", ".musicxml": "application/xml", ".wav": "audio/wav" };
// Added to src/app.js as it is served, never on disk: the place in the song is the one
// video.html sets, and what it needs of the app is on `__app`.
const HANDLE = `
window.__app = {
  st, setPart, render, renderPlay, renderNotes, xAt, fallGeometry, setHands, showMarks, played,
  get hits() { return hits; },
  get range() { return rollRange; },
  paint() { dirty = true; if (frame) cancelAnimationFrame(frame); frame = 0; tick(); },
};`;
function appSource(file) {
  const source = fs.readFileSync(file, "utf8");
  const held = source.replace(/function position\([^)]*\) \{/, "$&\n  if (window.__position != null) return window.__position;");
  if (held === source) throw new Error("make.mjs: position() was not found in src/app.js");
  return held + HANDLE;
}
const server = http.createServer((request, response) => {
  const url = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const file = path.join(REPO, url === "/" ? "index.html" : url);
  if (url === "/sw.js" || !file.startsWith(REPO) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  response.end(url === "/src/app.js" ? appSource(file) : fs.readFileSync(file));
});

// What the app loads from elsewhere is kept in out/cache.
async function kept(url) {
  const file = out("cache", createHash("md5").update(url).digest("hex"));
  if (!fs.existsSync(file)) {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${answer.status} ${url}`);
    fs.writeFileSync(file + ".type", answer.headers.get("content-type") ?? "");
    fs.writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
  }
  return { file, type: fs.readFileSync(file + ".type", "utf8") };
}
async function open(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: "dark" });
  await context.route((u) => u.hostname !== "127.0.0.1", async (route) => {
    try {
      const { file, type } = await kept(route.request().url());
      await route.fulfill({ body: fs.readFileSync(file), headers: { "content-type": type, "access-control-allow-origin": "*" } });
    } catch {
      await route.abort();
    }
  });
  await context.addInitScript(() => localStorage.setItem("learnote:welcomed", "true"));
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}${url}`);
  return page;
}

/* ---------- The picture ---------- */

async function openVideo(browser) {
  const page = await open(browser, "/scripts/video/video.html");
  await page.evaluate(() => window.ready);
  const session = await page.context().newCDPSession(page);
  const shoot = async (t, file) => {
    await page.evaluate((t) => seek(t), t);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const { data } = await session.send("Page.captureScreenshot", { format: "jpeg", quality: 96, optimizeForSpeed: true });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
  };
  return { page, shoot };
}
const frameFile = (i) => out("frames", `${String(i).padStart(5, "0")}.jpg`);
async function film() {
  fs.mkdirSync(out("frames"), { recursive: true });
  const count = Math.round(timeline.end * FPS);
  let done = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async (_, worker) => {
      const browser = await chromium.launch();
      const { page, shoot } = await openVideo(browser);
      const to = Math.round(((worker + 1) * count) / WORKERS);
      for (let i = Math.round((worker * count) / WORKERS); i < to; i++) {
        await shoot(i / FPS, frameFile(i));
        if (++done % 200 === 0) console.log(`${done} of ${count} frames`);
      }
      if (!worker) await forCheck(page);
      await browser.close();
    })
  );
}
// The song's notes, and where the keyboard's keys are, for check.py.
async function forCheck(page) {
  const { play } = timeline.scenes;
  await page.evaluate((t) => seek(t), play + 1);
  const facts = await page.evaluate(() => ({
    keys: keysAt(),
    notes: document.getElementById("app").contentWindow.__app.st.all.filter((n) => !n.guitar).map((n) => ({ pitch: n.pitch, start: n.start, hand: n.hand })),
  }));
  fs.writeFileSync(out("notes.json"), JSON.stringify(facts));
}

/* ---------- The sound ---------- */

const BEFORE = 2; // seconds of the song before a piece, for the stretch to settle
// A piece slowed or moved in pitch, by the app's own library.
async function stretched(browser, { song, at, to, rate, semitones }, name) {
  const page = await open(browser, "/icon.svg");
  await page.goto(`http://127.0.0.1:${server.address().port}/scripts/video/timeline.json`);
  ffmpeg("-ss", String(song - BEFORE), "-t", String((to - at) * rate + 2 * BEFORE), "-i", out("song.wav"), out(`${name}-cut.wav`));
  const base64 = await page.evaluate(
    async ({ url, wav, rate, semitones, length }) => {
      const { default: Stretch } = await import(url);
      Stretch.moduleUrl = url;
      const context = new OfflineAudioContext(2, length, 48000);
      const buffer = await context.decodeAudioData(await (await fetch(wav)).arrayBuffer());
      const node = await Stretch(context);
      node.connect(context.destination);
      await node.addBuffers([0, 1].map((i) => buffer.getChannelData(i).slice()));
      await node.schedule({ active: true, output: 0, input: 0, rate, semitones });
      const sound = await context.startRendering();
      const both = new Float32Array(length * 2);
      for (const channel of [0, 1]) sound.getChannelData(channel).forEach((v, i) => (both[2 * i + channel] = v));
      const bytes = new Uint8Array(both.buffer);
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    },
    { url: STRETCH, wav: `/scripts/video/out/${name}-cut.wav`, rate, semitones, length: Math.ceil((to - at + (BEFORE * 1.5) / rate) * RATE) }
  );
  fs.writeFileSync(out(`${name}.f32`), Buffer.from(base64, "base64"));
}
async function record() {
  const demo = /const DEMO = "([^"]+)"/.exec(fs.readFileSync(path.join(REPO, "src/app.js"), "utf8"))[1];
  ffmpeg("-i", (await kept(demo)).file, "-ar", String(RATE), "-ac", "2", out("song.wav"));
  const browser = await chromium.launch();
  await Promise.all(timeline.music.map((piece, i) => (piece.rate !== 1 || piece.semitones) && stretched(browser, piece, `piece${i}`)));
  await browser.close();
  execSync(`python "${path.join(HERE, "mix.py")}" ${BEFORE}`, { stdio: "inherit" }); // by the shell, which finds the python of the terminal
  ffmpeg("-i", out("mix.wav"), "-af", "volume=1.5dB,alimiter=limit=0.84:level=disabled", out("sound.wav"));
}

/* ---------- All of it ---------- */

fs.mkdirSync(out("cache"), { recursive: true });
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const [mode, ...times] = process.argv.slice(2);
if (mode === "stills") {
  fs.mkdirSync(out("stills"), { recursive: true });
  const browser = await chromium.launch();
  const { shoot } = await openVideo(browser);
  for (const t of times) await shoot(Number(t), out("stills", `${Number(t).toFixed(2).padStart(5, "0")}.jpg`));
  await browser.close();
} else if (mode) {
  throw new Error(`Unknown: ${mode}`);
} else {
  await record();
  await film();
  const color = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  ffmpeg("-framerate", String(FPS), "-i", out("frames", "%05d.jpg"), "-i", out("sound.wav"), "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "17", ...color, "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-t", String(timeline.end), out("adagio.mp4"));
  console.log(out("adagio.mp4"));
}
server.close();
