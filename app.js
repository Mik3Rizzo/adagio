// Learnote: a practice player for learning a song by slowing it down.
// Audio: Signalsmith Stretch (MIT) in an AudioWorklet does speed, pitch and
// the A–B loop on the decoded song. Notes: notes-worker.js (Basic Pitch).
import SignalsmithStretch from "./vendor/signalsmith-stretch.mjs";
import { isBlackKey, minFramesFor, RATE } from "./notes.js";
import { assignHands } from "./hands.js";

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const noteName = (p) => `${NAMES[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 1}`;
const fmt = (t, tenths = true) => {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return tenths ? `${m}:${s.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(s)).padStart(2, "0")}`;
};
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem("learnote:" + key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem("learnote:" + key, JSON.stringify(value));
    } catch {
      // storage unavailable: nothing kept
    }
  },
};

/* ---------- Keys ---------- */

// Every shortcut: its default key and what it does. A key is named as
// keyName() names it ("a", "Space", "Shift+ArrowUp"); the user's own keys
// are kept in "keys" and edited in the menu.
const ACTIONS = {
  play: ["Space", () => togglePlay()],
  start: ["Home", () => seek(looping() ? st.loop.a : 0)],
  back: ["ArrowLeft", () => seek(position() - 1)],
  fwd: ["ArrowRight", () => seek(position() + 1)],
  back5: ["Shift+ArrowLeft", () => seek(position() - 5)],
  fwd5: ["Shift+ArrowRight", () => seek(position() + 5)],
  speedDown: ["ArrowDown", () => setRate(st.rate - 0.01)],
  speedUp: ["ArrowUp", () => setRate(st.rate + 0.01)],
  semiDown: ["Shift+ArrowDown", () => setSemis(st.semis - 1)],
  semiUp: ["Shift+ArrowUp", () => setSemis(st.semis + 1)],
  centDown: [",", () => setCents(st.cents - 1)],
  centUp: [".", () => setCents(st.cents + 1)],
  bpmDown: ["[", () => setBpm(st.metro.bpm - 1)],
  bpmUp: ["]", () => setBpm(st.metro.bpm + 1)],
  volDown: ["9", () => setVolume(st.volume - 5)],
  volUp: ["0", () => setVolume(st.volume + 5)],
  zoomOut: ["-", () => zoom(1 / 1.6)],
  zoomIn: ["+", () => zoom(1.6)],
  fitSong: ["f", () => fitSong()],
  fitLoop: ["g", () => fitLoop()],
  setA: ["a", () => setA()],
  setB: ["b", () => setB()],
  loop: ["l", () => toggleLoop()],
  mark: ["m", () => toggleMark()],
  roll: ["n", () => notesAction()],
  metro: ["k", () => metroToggle()],
  tap: ["t", () => tap()],
  open: ["o", () => $("file").click()],
};
// The menu's list of them: a label, then its one or two shortcuts (down, up).
const KEY_ROWS = [
  ["Play / pause", "play"],
  ["Back to the start", "start"],
  ["Skip 1 s", "back", "fwd"],
  ["Skip 5 s", "back5", "fwd5"],
  ["Speed", "speedDown", "speedUp"],
  ["Pitch, semitone", "semiDown", "semiUp"],
  ["Pitch, cent", "centDown", "centUp"],
  ["Tempo", "bpmDown", "bpmUp"],
  ["Volume", "volDown", "volUp"],
  ["Zoom", "zoomOut", "zoomIn"],
  ["Fit the view to the song / loop", "fitSong", "fitLoop"],
  ["Loop start / end", "setA", "setB"],
  ["Loop on / off", "loop"],
  ["Add / remove a marker", "mark"],
  ["Piano roll on / off", "roll"],
  ["Metronome on / off", "metro"],
  ["Tap the tempo", "tap"],
  ["Open a song", "open"],
];
const defaultKeys = () => Object.fromEntries(Object.entries(ACTIONS).map(([id, [key]]) => [id, key]));
let keymap = defaultKeys();
for (const [id, key] of Object.entries(store.get("keys", {}))) if (id in keymap && typeof key === "string") keymap[id] = key;
let capturing = null; // the shortcut waiting for its new key, in the menu
const keyName = (e) => {
  const named = e.key === " " || e.key.length > 1;
  const key = e.key === " " ? "Space" : named ? e.key : e.key.toLowerCase();
  return e.shiftKey && named ? "Shift+" + key : key;
};
const KEY_LABELS = { ArrowLeft: "\u2190", ArrowRight: "\u2192", ArrowUp: "\u2191", ArrowDown: "\u2193", "-": "\u2212" };
const keyLabel = (key) => {
  if (!key) return "none";
  const shift = key.startsWith("Shift+");
  const k = shift ? key.slice(6) : key;
  return (shift ? "Shift " : "") + (KEY_LABELS[k] ?? (k.length === 1 ? k.toUpperCase() : k));
};
// A shortcut's key for a tooltip: " (M)", or nothing when it has none.
const hint = (id) => (keymap[id] ? ` (${keyLabel(keymap[id])})` : "");
function setKeys(next) {
  keymap = next;
  store.set("keys", keymap);
  // Buttons marked data-key name their shortcut in their tooltip.
  for (const el of document.querySelectorAll("[data-key]")) {
    el.dataset.title ??= el.title;
    el.title = el.dataset.title + hint(el.dataset.key);
  }
}
// One key, one shortcut: the key is taken from whichever had it.
function bindKey(id, key) {
  const next = { ...keymap };
  for (const other in next) if (next[other] === key) next[other] = "";
  next[id] = key;
  setKeys(next);
}

const PRESETS = [0.2, 0.35, 0.5, 0.7, 1];
const LEVELS = [
  { id: "fewer", label: "Fewer", onset: 0.65, frame: 0.4, min: 0.12 },
  { id: "normal", label: "Normal", onset: 0.5, frame: 0.3, min: 0.1277 },
  { id: "more", label: "More", onset: 0.35, frame: 0.22, min: 0.07 },
];

const st = {
  ctx: null,
  stretch: null,
  out: null,
  clicks: null,
  ready: null,
  buffer: null,
  mono: null,
  peaks: null, // [min, max] per BLOCK samples of the mono mix
  sampleRate: 44100,
  duration: 0,
  name: "",
  key: "",
  playing: false,
  pos: 0,
  anchor: { input: 0, at: 0 },
  rate: 1,
  semis: 0,
  cents: 0,
  loop: { a: null, b: null, on: false },
  marks: [],
  view: { start: 0, pps: 50 },
  follow: true,
  volume: store.get("volume", 100),
  muted: false,
  notes: [],
  notesState: "idle", // idle | loading | finding | found
  notesDone: 0,
  roll: store.get("roll", true),
  rollDir: store.get("rollDir", "v"), // v: keys on the left, time across; h: keys along the bottom, notes fall
  followPitch: store.get("followPitch", true),
  level: store.get("level", "normal"),
  metro: { on: false, bpm: store.get("bpm", 120), beats: store.get("beats", 4), accent: store.get("accent", true), follow: store.get("metroFollow", false), next: 0, beat: 0, taps: [] },
};
const BLOCK = 256;

/* ---------- Audio ---------- */

async function ensureAudio() {
  if (st.ready) return st.ready;
  st.ready = (async () => {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    st.ctx = ctx;
    SignalsmithStretch.moduleUrl = new URL("./vendor/signalsmith-stretch.mjs", import.meta.url).href;
    const stretch = await SignalsmithStretch(ctx);
    st.out = ctx.createGain();
    st.clicks = ctx.createGain();
    stretch.connect(st.out).connect(ctx.destination);
    st.clicks.connect(ctx.destination);
    st.stretch = stretch;
    applyVolume();
    stretch.setUpdateInterval(0.05, (t) => {
      if (st.playing) st.anchor = { input: t, at: ctx.currentTime };
    });
    if (st.buffer) await loadIntoStretch();
  })();
  return st.ready;
}

async function loadIntoStretch() {
  const { stretch, buffer } = st;
  if (!stretch || !buffer) return;
  await stretch.dropBuffers();
  // The node takes samples at the audio output's rate: a song decoded at
  // another rate (44.1 kHz on a 48 kHz output) would play fast and sharp,
  // ahead of the play head, so it is resampled first.
  const rate = st.ctx.sampleRate;
  let audio = buffer;
  if (buffer.sampleRate !== rate) {
    const off = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil(buffer.duration * rate), rate);
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start();
    audio = await off.startRendering();
  }
  if (st.buffer !== buffer) return; // another song was opened meanwhile
  const chans = [audio.getChannelData(0), audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0)];
  await stretch.addBuffers(chans.map((c) => c.slice()));
}

const semitones = () => st.semis + st.cents / 100;
const loopReady = () => st.loop.a !== null && st.loop.b !== null && st.loop.b > st.loop.a;
const looping = () => st.loop.on && loopReady();

function params() {
  return {
    rate: st.rate,
    semitones: semitones(),
    loopStart: looping() ? st.loop.a : 0,
    loopEnd: looping() ? st.loop.b : 0,
  };
}

function position() {
  if (!st.playing || !st.ctx) return st.pos;
  let t = st.anchor.input + (st.ctx.currentTime - st.anchor.at) * st.rate;
  if (looping() && t >= st.loop.b) t = st.loop.a + ((t - st.loop.a) % (st.loop.b - st.loop.a));
  return clamp(t, 0, st.duration);
}

async function play() {
  if (!st.buffer) return;
  await ensureAudio();
  await st.ctx.resume();
  let from = st.pos >= st.duration - 0.05 ? 0 : st.pos;
  if (looping() && (from < st.loop.a || from >= st.loop.b)) from = st.loop.a;
  st.pos = from;
  st.stretch.schedule({ active: true, input: from, ...params() });
  st.anchor = { input: from, at: st.ctx.currentTime };
  st.playing = true;
  st.follow = true;
  renderPlay();
}

function pause() {
  if (!st.playing) return;
  st.pos = position();
  st.playing = false;
  st.stretch.schedule({ active: false });
  renderPlay();
}

const togglePlay = () => (st.playing ? pause() : play());

function seek(t) {
  st.pos = clamp(t, 0, st.duration);
  if (st.playing) {
    st.stretch.schedule({ input: st.pos, ...params() });
    st.anchor = { input: st.pos, at: st.ctx.currentTime };
  }
  keepInView(st.pos, true);
  $("now").textContent = fmt(st.pos);
  draw();
}

function retune() {
  if (st.playing) {
    st.anchor = { input: position(), at: st.ctx.currentTime };
    st.stretch.schedule(params());
  }
  saveSong();
  render();
}

function applyVolume() {
  if (st.out) st.out.gain.value = st.muted ? 0 : st.volume / 100;
  if (st.clicks) st.clicks.gain.value = st.muted ? 0 : 0.6;
}

/* ---------- Opening a song ---------- */

async function openFile(file) {
  if (!file) return;
  setStatus(file.name, "Decoding…");
  try {
    const data = await file.arrayBuffer();
    // The file's SHA-256, to tell songs apart for sure (taken before decoding empties the data).
    const digest = crypto.subtle ? await crypto.subtle.digest("SHA-256", data) : null;
    const hash = digest && Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const decoder = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
    const buffer = await decoder.decodeAudioData(data);
    await setSong(buffer, file.name, `${file.name}|${file.size}`, hash);
  } catch (error) {
    setStatus(file.name, "Couldn't read this file");
    console.warn(error);
  }
}

function setStatus(name, meta) {
  $("fname").textContent = name;
  $("fname").title = meta ? `${name} · ${meta}` : name;
}

async function setSong(buffer, name, key, hash = null) {
  pause();
  stopNotes();
  st.buffer = buffer;
  st.sampleRate = buffer.sampleRate;
  st.duration = buffer.duration;
  st.name = name;
  st.key = key;
  st.hash = hash;
  st.pos = 0;
  // The mono mix, and its peaks per block for the waveform.
  const n = buffer.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += ch[i] / buffer.numberOfChannels;
  }
  st.mono = mono;
  const blocks = Math.ceil(n / BLOCK);
  const peaks = new Float32Array(blocks * 2);
  for (let b = 0; b < blocks; b++) {
    let lo = 0;
    let hi = 0;
    for (let i = b * BLOCK, e = Math.min(n, i + BLOCK); i < e; i++) {
      const v = mono[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    peaks[2 * b] = lo;
    peaks[2 * b + 1] = hi;
  }
  st.peaks = peaks;
  // What this song had last time.
  const saved = store.get("song:" + key, {});
  st.marks = Array.isArray(saved.marks) ? saved.marks.filter((m) => m.t <= st.duration) : [];
  st.loop = saved.loop ?? { a: null, b: null, on: false };
  st.rate = saved.rate ?? 1;
  st.semis = saved.semis ?? 0;
  st.cents = saved.cents ?? 0;
  st.notes = [];
  st.notesState = "idle";
  setStatus(name, `${fmt(st.duration, false)} · ${Math.round(buffer.sampleRate / 100) / 10} kHz`);
  fitSong();
  if (st.stretch) await loadIntoStretch();
  render();
  findNotes(); // always: the notes come in while you listen
}

function saveSong() {
  if (!st.key) return;
  store.set("song:" + st.key, { name: st.name, hash: st.hash, marks: st.marks, loop: st.loop, rate: st.rate, semis: st.semis, cents: st.cents });
}

// A short tune made here, so the player opens ready to try: a melody over
// a bass and chords, each note a soft piano-like tone.
async function demoSong() {
  const sr = 44100;
  const seconds = 16;
  const ctx = new OfflineAudioContext(1, sr * seconds, sr);
  const tone = (midi, start, length, level) => {
    const f = 440 * 2 ** ((midi - 69) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(level, start + 0.005);
    g.gain.exponentialRampToValueAtTime(level * 0.3, start + length);
    g.gain.linearRampToValueAtTime(0, start + length + 0.05);
    g.connect(ctx.destination);
    for (const [h, a] of [[1, 1], [2, 0.4], [3, 0.15]]) {
      const o = ctx.createOscillator();
      const p = ctx.createGain();
      o.frequency.value = f * h;
      p.gain.value = a;
      o.connect(p).connect(g);
      o.start(start);
      o.stop(start + length + 0.06);
    }
  };
  const chords = [[48, [60, 64, 67]], [45, [57, 60, 64]], [41, [57, 60, 65]], [43, [59, 62, 67]]];
  const melody = [76, 74, 72, 74, 76, 76, 76, 0, 74, 74, 74, 0, 76, 79, 79, 0, 76, 74, 72, 74, 76, 76, 76, 76, 74, 74, 76, 74, 72, 0, 0, 0];
  for (let bar = 0; bar < 8; bar++) {
    const [bass, chord] = chords[bar % 4];
    tone(bass, bar * 2, 1.9, 0.16);
    for (let k = 0; k < 4; k++) for (const m of chord) tone(m, bar * 2 + k * 0.5, 0.4, 0.035);
  }
  melody.forEach((m, i) => m && tone(m, i * 0.5, 0.45, 0.14));
  const buffer = await ctx.startRendering();
  await setSong(buffer, "Demo tune", "demo");
  $("fname").title = "A short tune made here to try it out: open your own song, or drop it on the page";
}

/* ---------- The view: waveform, piano roll, overview ---------- */

const wave = $("wave");
const roll = $("roll");
const over = $("over");
const RULER = 22;
const KEYS_W = 44;
let colors = {};
let rollRange = { low: 48, high: 72 };
let hoverKey = null;

// The theme's colours as the canvas needs them: resolved (light-dark()
// is only resolved on a real property), through a hidden probe.
const probe = document.createElement("i");
probe.hidden = true;
document.body.append(probe);
function readColors() {
  for (const k of ["bg", "panel", "panel2", "line", "ink", "muted", "accent", "loop", "loop-edge", "wave", "played", "roll", "rail", "left", "right", "hover-key"]) {
    probe.style.color = `var(--${k})`;
    colors[k] = getComputedStyle(probe).color;
  }
  // Text on a hand's colour: dark on a light colour, white on a dark one.
  for (const k of ["left", "right"]) {
    const [r, g, b] = colors[k].match(/\d+/g).map(Number);
    colors[k + "-ink"] = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#16181d" : "#ffffff";
  }
}

function size(canvas) {
  const r = devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
  }
  const c = canvas.getContext("2d");
  c.setTransform(r, 0, 0, r, 0, 0);
  return { c, w, h };
}

const xAt = (t) => (t - st.view.start) * st.view.pps;
const tAt = (x) => st.view.start + x / st.view.pps;
const minPps = () => wave.clientWidth / Math.max(st.duration, 1);

function setView(start, pps) {
  const width = wave.clientWidth;
  st.view.pps = clamp(pps, minPps(), 4000);
  st.view.start = clamp(start, 0, Math.max(0, st.duration - width / st.view.pps));
  draw();
}

function zoom(factor, atX = wave.clientWidth / 2) {
  const t = tAt(atX);
  const pps = clamp(st.view.pps * factor, minPps(), 4000);
  setView(t - atX / pps, pps);
}

const fitSong = () => setView(0, minPps());
function fitLoop() {
  if (!loopReady()) return;
  const len = st.loop.b - st.loop.a;
  const pps = wave.clientWidth / (len * 1.1);
  setView(st.loop.a - len * 0.05, pps);
}

function keepInView(t, jump = false) {
  const w = wave.clientWidth;
  // Looping a passage that is all in view: the view stays still.
  if (looping() && xAt(st.loop.a) >= 0 && xAt(st.loop.b) <= w) return;
  const x = xAt(t);
  if (x < 0 || x > w) setView(jump ? t - (w / st.view.pps) * 0.1 : t, st.view.pps);
  else if (!jump && x > w * 0.9) setView(t - (w / st.view.pps) * 0.1, st.view.pps);
}

function tickStep(pps) {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pps >= 70) return s;
  return 600;
}

function drawWave(now) {
  const { c, w, h } = size(wave);
  c.fillStyle = colors.panel;
  c.fillRect(0, 0, w, h);
  // Ruler.
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, RULER);
  const step = tickStep(st.view.pps);
  c.font = "11px system-ui, sans-serif";
  c.textBaseline = "middle";
  for (let t = Math.floor(st.view.start / step) * step; t < tAt(w); t += step) {
    const x = Math.round(xAt(t)) + 0.5;
    c.fillStyle = colors.line;
    c.fillRect(x, 0, 1, RULER);
    c.fillStyle = colors.muted;
    c.fillText(step < 1 ? fmt(t) : fmt(t, false), x + 4, RULER / 2);
  }
  if (!st.peaks) return;
  // Loop region.
  if (loopReady()) {
    const x1 = xAt(st.loop.a);
    const x2 = xAt(st.loop.b);
    c.globalAlpha = st.loop.on ? 1 : 0.45;
    c.fillStyle = colors.loop;
    c.fillRect(x1, RULER, x2 - x1, h - RULER);
    c.globalAlpha = 1;
  }
  // Waveform: min / max per pixel column, the played part in a soft accent.
  const mid = RULER + (h - RULER) / 2;
  const amp = (h - RULER) / 2 - 6;
  const head = xAt(now);
  const blocksPerPx = st.sampleRate / BLOCK / st.view.pps;
  const peaks = st.peaks;
  const nb = peaks.length / 2;
  for (let x = 0; x < w; x++) {
    const t0 = tAt(x);
    let lo = 0;
    let hi = 0;
    if (blocksPerPx >= 1) {
      const b0 = Math.floor((t0 * st.sampleRate) / BLOCK);
      const b1 = Math.min(nb, Math.max(b0 + 1, Math.floor(((t0 + 1 / st.view.pps) * st.sampleRate) / BLOCK)));
      for (let b = Math.max(0, b0); b < b1; b++) {
        if (peaks[2 * b] < lo) lo = peaks[2 * b];
        if (peaks[2 * b + 1] > hi) hi = peaks[2 * b + 1];
      }
    } else {
      const s0 = Math.floor(t0 * st.sampleRate);
      const s1 = Math.max(s0 + 1, Math.floor((t0 + 1 / st.view.pps) * st.sampleRate));
      for (let s = Math.max(0, s0); s < Math.min(st.mono.length, s1); s++) {
        const v = st.mono[s];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (t0 > st.duration) break;
    c.fillStyle = x < head ? colors.played : colors.wave;
    c.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
  }
  // The loop's edges, over the waveform.
  if (loopReady()) {
    const x1 = xAt(st.loop.a);
    const x2 = xAt(st.loop.b);
    c.globalAlpha = st.loop.on ? 1 : 0.45;
    c.fillStyle = colors["loop-edge"];
    c.fillRect(Math.round(x1) - 1, 0, 2, h);
    c.fillRect(Math.round(x2) - 1, 0, 2, h);
    c.font = "bold 11px system-ui, sans-serif";
    c.fillText("A", x1 + 4, RULER / 2);
    c.fillText("B", x2 - 12, RULER / 2);
    c.globalAlpha = 1;
  }
  // Markers.
  c.font = "bold 11px system-ui, sans-serif";
  st.marks.forEach((m, i) => {
    const x = Math.round(xAt(m.t));
    if (x < -40 || x > w + 2) return;
    // Markers are reference points: neutral, apart from the colours of the player and the hands.
    c.fillStyle = colors.muted;
    c.fillRect(x, RULER, 1.5, h - RULER);
    const label = m.label || String(i + 1);
    const tw = c.measureText(label).width + 10;
    c.beginPath();
    c.roundRect(x, 2, tw, RULER - 4, 4);
    c.fill();
    c.fillStyle = colors.panel;
    c.fillText(label, x + 5, RULER / 2);
  });
  // Play head.
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(head) - 1, 0, 2, h);
}

// The rows: where the music is (the 2nd to the 98th percentile of the notes,
// so a few stray high or low notes don't squeeze every row), a couple of
// keys either side, at least two octaves.
function fitRoll() {
  const shift = st.followPitch ? semitones() : 0;
  const pitches = st.notes.map((n) => n.pitch + shift).sort((a, b) => a - b);
  let lo = 48;
  let hi = 72;
  if (pitches.length) {
    const at = (q) => pitches[Math.min(pitches.length - 1, Math.floor(q * pitches.length))];
    lo = pitches.length > 40 ? at(0.02) : pitches[0];
    hi = pitches.length > 40 ? at(0.98) : pitches.at(-1);
  }
  lo = Math.floor(lo) - 2;
  hi = Math.ceil(hi) + 2;
  while (hi - lo + 1 < 25) (lo--, hi - lo + 1 < 25 && hi++);
  // Whole white keys at the edges.
  if (isBlackKey(lo)) lo--;
  if (isBlackKey(hi)) hi++;
  rollRange = { low: Math.max(0, lo), high: Math.min(127, hi) };
}

const HAND = { L: "left", R: "right" };

// A key being played takes its hand's colour, the same as its notes; the hovered key is grey.
const keyLight = (k, sounding) => (sounding.has(k) ? colors[sounding.get(k)] : k === hoverKey ? colors["hover-key"] : null);

function drawRoll(now) {
  if (roll.classList.contains("hidden")) return;
  if (st.rollDir === "h") return drawFalling(now);
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const row = h / (high - low + 1);
  const top = (p) => (high - p) * row;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.save();
  c.beginPath();
  c.roundRect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h, 10);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, h);
  // Rails: a faint line between every two keys' rows.
  c.fillStyle = colors.rail;
  for (let k = low; k < high; k++) c.fillRect(0, Math.round(top(k)), w, 1);
  const shift = st.followPitch ? semitones() : 0;
  const t0 = tAt(KEYS_W);
  const t1 = tAt(w);
  const sounding = new Map(); // key → the hand playing it now
  const pad = row > 6 ? 1 : 0;
  c.font = `600 ${clamp(Math.floor(row) - 2, 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "middle";
  for (const n of st.notes) {
    const hand = n.hand ?? "R";
    if (n.end < t0 || n.start > t1) continue;
    const pitch = n.pitch + shift;
    if (pitch < low - 0.5 || pitch > high + 0.5) continue;
    const x = xAt(n.start);
    const nw = Math.max(3, (n.end - n.start) * st.view.pps);
    const y = top(pitch) + pad;
    const nh = Math.max(2, row - 2 * pad);
    const on = n.start <= now && now < n.end;
    const name = HAND[hand];
    if (on) sounding.set(Math.round(pitch), name);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nh / 2));
    c.fill();
    // The note's name inside it, when it fits.
    if (row >= 11 && nw >= 26) {
      c.fillStyle = colors[name + "-ink"];
      c.fillText(noteName(Math.round(pitch)), x + 4, y + nh / 2 + 0.5);
    }
  }
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(xAt(now)) - 1, 0, 2, h);
  c.restore();
  c.save();
  c.beginPath();
  c.roundRect(0, 0, KEYS_W, h, 10);
  c.clip();
  drawKeyboard(c, h, row, top, sounding);
  c.restore();
}

// The keyboard, drawn like a piano turned on its side: white keys all the
// same size, seven to an octave, black keys shorter on top, each on its
// notes' row. A key being played lights up in its
// hand's colour, the hovered key too: the whole key, in its own shape.
const WHITE_AT = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 }; // C D E F G A B
function drawKeyboard(c, h, row, top, sounding) {
  const { low, high } = rollRange;
  const blackW = Math.round(KEYS_W * 0.6);
  const lightOf = (k) => keyLight(k, sounding);
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, 0, KEYS_W, h);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    // The seven white keys share their octave's twelve rows equally.
    const pc = k % 12;
    const white = 12 / 7;
    const bottom = top(k - pc) + row - WHITE_AT[pc] * white * row;
    const upper = bottom - white * row;
    const lit = lightOf(k);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(0, Math.round(upper), KEYS_W - 1, Math.round(bottom) - Math.round(upper));
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(0, Math.round(upper), KEYS_W, 1);
    if (k % 12 === 0 && row >= 5) {
      c.fillStyle = sounding.has(k) ? colors[sounding.get(k) + "-ink"] : "#5b616b";
      c.font = `600 ${clamp(Math.floor(row * 1.4), 8, 11)}px system-ui, sans-serif`;
      c.textAlign = "right";
      c.textBaseline = "middle";
      c.fillText(noteName(k), KEYS_W - 4, top(k) + row / 2 + 0.5);
      c.textAlign = "left";
    }
  }
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) continue;
    c.fillStyle = "#23262c";
    c.beginPath();
    c.roundRect(0, top(k) + 0.5, blackW, row - 1, [0, 3, 3, 0]);
    c.fill();
    const lit = lightOf(k);
    if (lit) {
      // Lit inside its dark edge, so it still reads as a black key.
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(0, top(k) + 1.5, blackW - 1, row - 3, [0, 2, 2, 0]);
      c.fill();
    }
  }
}

// The horizontal piano roll: the keyboard along the bottom and the notes
// falling onto it. White keys all the same width, black keys narrower on
// their boundary, and every note exactly as wide as its key. Now is the
// bottom of the notes' card; time runs up at the waveform's scale, so
// its zoom sets the speed. The keyboard and the notes are two cards, KEYS_GAP apart.
const KEYS_GAP = 6;
const BLACK_W = 0.6; // a black key's width, in white keys
const keysH = () => clamp(Math.round(roll.clientHeight * 0.24), 72, 130);
function fallGeometry() {
  const { low, high } = rollRange;
  const whites = [];
  for (let k = low; k <= high; k++) if (!isBlackKey(k)) whites.push(k);
  const W = roll.clientWidth / whites.length;
  const keyTop = roll.clientHeight - keysH();
  const hit = keyTop - KEYS_GAP; // the bottom of the notes' card: now
  const blackH = Math.round((roll.clientHeight - keyTop) * 0.6);
  // A key's left edge and width.
  const box = (k) => {
    if (!isBlackKey(k)) return { x: whites.indexOf(k) * W, w: W };
    return { x: (whites.indexOf(k - 1) + 1) * W - (W * BLACK_W) / 2, w: W * BLACK_W };
  };
  // The key under x: a black key wins where it lies on top (all of the notes' card, the keyboard's upper part).
  const keyAt = (x, y) => {
    if (y < keyTop + blackH)
      for (let k = low; k <= high; k++) {
        if (!isBlackKey(k)) continue;
        const r = box(k);
        if (x >= r.x && x < r.x + r.w) return k;
      }
    return whites[clamp(Math.floor(x / W), 0, whites.length - 1)];
  };
  return { W, hit, keyTop, blackH, box, keyAt, tAt: (y) => position() + (hit - y) / st.view.pps };
}
function drawFalling(now) {
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const { W, hit, keyTop, blackH, box } = fallGeometry();
  const yAt = (t) => hit - (t - now) * st.view.pps;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.save();
  c.beginPath();
  c.roundRect(0, 0, w, hit, 10);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, hit);
  // Rails: a faint line between every two white keys.
  c.fillStyle = colors.rail;
  for (let x = W; x < w - 1; x += W) c.fillRect(Math.round(x), 0, 1, hit);
  const shift = st.followPitch ? semitones() : 0;
  const t1 = now + hit / st.view.pps;
  const sounding = new Map();
  c.font = `600 ${clamp(Math.floor(W / 2.6), 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "bottom";
  c.textAlign = "center";
  // White keys' notes first, so a black key's notes sit on top where they meet.
  const shown = st.notes.filter((n) => {
    const p = Math.round(n.pitch + shift);
    return n.end >= now && n.start <= t1 && p >= low && p <= high;
  });
  shown.sort((m, n) => isBlackKey(Math.round(m.pitch + shift)) - isBlackKey(Math.round(n.pitch + shift)));
  for (const n of shown) {
    const k = Math.round(n.pitch + shift);
    const name = HAND[n.hand ?? "R"];
    if (n.start <= now) sounding.set(k, name);
    const r = box(k);
    const x = r.x + 1;
    const nw = Math.max(2, r.w - 2);
    const y = yAt(n.end);
    const nh = Math.max(3, (n.end - n.start) * st.view.pps);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nw / 2));
    c.fill();
    if (nw >= 20 && nh >= 16) {
      c.fillStyle = colors[name + "-ink"];
      c.fillText(noteName(k), x + nw / 2, Math.min(y + nh, hit) - 3);
    }
  }
  c.restore();
  c.textAlign = "left";
  // The keyboard.
  const kh = h - keyTop;
  c.save();
  c.beginPath();
  c.roundRect(0, keyTop, w, kh, 10);
  c.clip();
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, keyTop, w, kh);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    const r = box(k);
    const lit = keyLight(k, sounding);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(Math.round(r.x) + 1, keyTop, Math.round(r.x + r.w) - Math.round(r.x) - 1, kh);
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(Math.round(r.x), keyTop, 1, kh);
    if (k % 12 === 0 && W >= 14) {
      c.fillStyle = sounding.has(k) ? colors[sounding.get(k) + "-ink"] : "#5b616b";
      c.font = `600 ${clamp(Math.floor(W / 2.4), 8, 11)}px system-ui, sans-serif`;
      c.textAlign = "center";
      c.fillText(noteName(k), r.x + W / 2, h - 5);
      c.textAlign = "left";
    }
  }
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) continue;
    const r = box(k);
    c.fillStyle = "#23262c";
    c.beginPath();
    c.roundRect(r.x, keyTop, r.w, blackH, [0, 0, 3, 3]);
    c.fill();
    const lit = keyLight(k, sounding);
    if (lit) {
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(r.x + 1, keyTop, r.w - 2, blackH - 1, [0, 0, 2, 2]);
      c.fill();
    }
  }
  c.restore();
}

function drawOver(now) {
  const { c, w, h } = size(over);
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, h);
  if (!st.peaks) return;
  const nb = st.peaks.length / 2;
  const per = nb / w;
  c.fillStyle = colors.wave;
  for (let x = 0; x < w; x++) {
    let hi = 0;
    for (let b = Math.floor(x * per); b < Math.min(nb, Math.floor((x + 1) * per)); b++) hi = Math.max(hi, st.peaks[2 * b + 1], -st.peaks[2 * b]);
    c.fillRect(x, h / 2 - (hi * h) / 2.2, 1, Math.max(1, (hi * h) / 1.1));
  }
  const sx = (t) => (t / st.duration) * w;
  if (loopReady()) {
    c.fillStyle = colors["loop-edge"];
    c.globalAlpha = 0.35;
    c.fillRect(sx(st.loop.a), 0, sx(st.loop.b) - sx(st.loop.a), h);
    c.globalAlpha = 1;
  }
  const v0 = sx(st.view.start);
  const v1 = sx(tAt(wave.clientWidth));
  c.strokeStyle = colors.accent;
  c.lineWidth = 2;
  // Rounded like the strip's own corners, so its frame is whole at both ends.
  c.beginPath();
  c.roundRect(v0 + 1, 1, Math.max(4, v1 - v0 - 2), h - 2, 9);
  c.stroke();
}

let frame = 0;
function draw() {
  if (!frame) frame = requestAnimationFrame(paint);
}
function paint() {
  frame = 0;
  const now = position();
  drawWave(now);
  drawRoll(now);
  drawOver(now);
  const here = !!markHere(now);
  const title = (here ? "Remove this marker" : "Add a marker") + hint("mark");
  if ($("addMark").title !== title) {
    $("addMark").title = title;
    $("addMark").setAttribute("aria-pressed", String(here));
  }
}

/* ---------- The loop of frames while playing ---------- */

function tick() {
  if (st.playing) {
    const now = position();
    if (!looping() && now >= st.duration - 0.01) {
      pause();
      st.pos = st.duration;
    }
    if (st.follow) keepInView(now);
    $("now").textContent = fmt(now);
    paint();
  }
  metroTick();
  requestAnimationFrame(tick);
}

/* ---------- Pointer on the views ---------- */

const tip = $("tip");
function showTip(e, text) {
  tip.classList.toggle("hidden", !text);
  if (!text) return;
  tip.textContent = text;
  const box = $("view").getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 6)}px`;
  tip.style.top = `${e.clientY - box.top - 28}px`;
}

// The marker whose label, on the ruler, is under the pointer.
const markAt = (e) => e.offsetY < RULER && st.marks.find((m) => e.offsetX >= xAt(m.t) - 2 && e.offsetX <= xAt(m.t) + 24);
// A double click adds a marker there, or removes the one whose label it is on.
wave.addEventListener("dblclick", (e) => {
  const t = clamp(tAt(e.offsetX), 0, st.duration);
  toggleMark(t, markAt(e) || markHere(t));
});

let drag = null;
wave.addEventListener("pointerdown", (e) => {
  if (!st.duration || e.button) return;
  wave.setPointerCapture(e.pointerId);
  const x = e.offsetX;
  const edge = loopReady() && [["a", st.loop.a], ["b", st.loop.b]].find(([, t]) => Math.abs(xAt(t) - x) < 8);
  const mark = markAt(e);
  drag = { x, t: tAt(x), edge: edge ? edge[0] : null, mark, moved: false };
});
wave.addEventListener("pointermove", (e) => {
  const x = e.offsetX;
  if (!drag) {
    const nearEdge = loopReady() && Math.min(Math.abs(xAt(st.loop.a) - x), Math.abs(xAt(st.loop.b) - x)) < 8;
    wave.style.cursor = nearEdge ? "ew-resize" : e.offsetY < RULER ? "pointer" : "text";
    showTip(e, st.duration ? fmt(clamp(tAt(x), 0, st.duration)) : "");
    return;
  }
  if (Math.abs(x - drag.x) > 4) drag.moved = true;
  if (!drag.moved) return;
  const t = clamp(tAt(x), 0, st.duration);
  if (drag.edge) st.loop[drag.edge] = t;
  else if (!drag.mark) st.loop = { a: Math.min(drag.t, t), b: Math.max(drag.t, t), on: true };
  if (st.loop.a > st.loop.b) {
    [st.loop.a, st.loop.b] = [st.loop.b, st.loop.a];
    if (drag.edge) drag.edge = drag.edge === "a" ? "b" : "a";
  }
  showTip(e, loopReady() ? `${fmt(st.loop.a)} – ${fmt(st.loop.b)}  (${(st.loop.b - st.loop.a).toFixed(2)} s)` : "");
  render();
});
wave.addEventListener("pointerup", () => {
  if (!drag) return;
  if (!drag.moved) seek(drag.mark ? drag.mark.t : drag.t);
  else {
    retune();
    if (looping() && (position() < st.loop.a || position() > st.loop.b)) seek(st.loop.a);
  }
  drag = null;
});
wave.addEventListener("pointerleave", () => showTip(null, ""));

function wheel(e) {
  if (!st.duration) return;
  e.preventDefault();
  const x = e.offsetX;
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setView(st.view.start + (e.deltaX || e.deltaY) / st.view.pps, st.view.pps);
  else zoom(Math.exp(-e.deltaY * 0.002), x);
  st.follow = false;
}
wave.addEventListener("wheel", wheel, { passive: false });
roll.addEventListener("wheel", wheel, { passive: false });

let overDrag = false;
const overSeek = (e) => {
  const t = (e.offsetX / over.clientWidth) * st.duration;
  setView(t - wave.clientWidth / st.view.pps / 2, st.view.pps);
  st.follow = false;
};
over.addEventListener("pointerdown", (e) => {
  overDrag = true;
  over.setPointerCapture(e.pointerId);
  overSeek(e);
});
over.addEventListener("pointermove", (e) => overDrag && overSeek(e));
over.addEventListener("pointerup", () => (overDrag = false));

const rowAt = (y) => {
  const row = roll.clientHeight / (rollRange.high - rollRange.low + 1);
  return rollRange.high - Math.floor(y / row);
};
// What is under the pointer on the piano roll, in either layout: a key on
// the keyboard, or a key and a time among the notes (and the note there).
function rollAt(e) {
  let key, t, onKeys;
  if (st.rollDir === "h") {
    const g = fallGeometry();
    key = g.keyAt(e.offsetX, e.offsetY);
    onKeys = e.offsetY > g.keyTop;
    t = g.tAt(e.offsetY);
  } else {
    key = rowAt(e.offsetY);
    onKeys = e.offsetX < KEYS_W;
    t = tAt(e.offsetX);
  }
  const shift = st.followPitch ? semitones() : 0;
  const note = onKeys ? null : st.notes.find((n) => Math.round(n.pitch + shift) === key && n.start <= t && t <= n.end);
  return { key, t, onKeys, note, shift };
}
roll.addEventListener("pointermove", (e) => {
  const { key, onKeys, note: n, shift } = rollAt(e);
  hoverKey = onKeys ? key : null;
  if (onKeys) showTip(e, `${noteName(key)} — click to hear it`);
  else showTip(e, n ? `${noteName(Math.round(n.pitch + shift))} · ${n.hand === "L" ? "left" : "right"} hand · ${fmt(n.start)}` : "");
  draw();
});
roll.addEventListener("pointerleave", () => {
  hoverKey = null;
  showTip(null, "");
  draw();
});
roll.addEventListener("click", (e) => {
  const { key, t, onKeys, note } = rollAt(e);
  if (onKeys) return playKey(key);
  seek(note ? note.start : clamp(t, 0, st.duration));
});

async function playKey(key) {
  await ensureAudio();
  await st.ctx.resume();
  const ctx = st.ctx;
  const now = ctx.currentTime;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(0.25, now + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
  g.connect(st.clicks);
  for (const [h, a, type] of [[1, 1, "triangle"], [2, 0.25, "sine"]]) {
    const o = ctx.createOscillator();
    const p = ctx.createGain();
    o.type = type;
    o.frequency.value = 440 * 2 ** ((key - 69) / 12) * h;
    p.gain.value = a;
    o.connect(p).connect(g);
    o.start(now);
    o.stop(now + 0.95);
  }
}

/* ---------- Notes ---------- */

let worker = null;
function stopNotes() {
  worker?.terminate();
  worker = null;
}
const levelOptions = () => {
  const l = LEVELS.find((x) => x.id === st.level) ?? LEVELS[1];
  return { onsetThreshold: l.onset, frameThreshold: l.frame, minFrames: minFramesFor(l.min) };
};

async function findNotes() {
  if (!st.buffer) return;
  stopNotes();
  st.notes = [];
  st.notesState = "loading";
  st.notesDone = 0;
  renderNotes();
  // The model hears 22,050 Hz mono: the browser resamples.
  const len = Math.ceil(st.duration * RATE);
  const off = new OfflineAudioContext(1, len, RATE);
  const src = off.createBufferSource();
  src.buffer = st.buffer;
  src.connect(off.destination);
  src.start();
  const samples = (await off.startRendering()).getChannelData(0);
  const mine = (worker = new Worker(new URL("./notes-worker.js", import.meta.url), { type: "module" }));
  mine.onmessage = ({ data }) => {
    if (worker !== mine) return;
    if (data.type === "error") {
      st.notesState = "error";
      renderNotes();
      console.warn(data.message);
      return;
    }
    st.notes = assignHands(data.notes);
    st.notesDone = data.done;
    st.notesState = data.complete ? "found" : "finding";
    fitRoll();
    renderNotes();
    draw();
  };
  mine.onerror = (e) => {
    st.notesState = "error";
    renderNotes();
    console.warn(e.message);
  };
  st.notesState = "finding";
  renderNotes();
  mine.postMessage({ type: "run", samples, options: levelOptions() }, [samples.buffer]);
}

function notesAction() {
  st.roll = !st.roll;
  store.set("roll", st.roll);
  renderNotes();
}

// A MIDI file of the notes (120 BPM, 960 ticks a second), shifted with the
// pitch: one track per hand, right then left, as a piano score has them.
function midiBytes() {
  const shift = st.followPitch ? Math.round(semitones()) : 0;
  const text = (s) => [...new TextEncoder().encode(s)];
  const track = (hand, name) => {
    const ev = [];
    for (const n of st.notes) {
      const k = n.pitch + shift;
      if ((n.hand ?? "R") !== hand || k < 0 || k > 127) continue;
      const on = Math.round(n.start * 960);
      ev.push([on, 1, k, clamp(Math.round(127 * n.amplitude), 1, 127)], [Math.max(on + 1, Math.round(n.end * 960)), 0, k, 0]);
    }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const tr = [];
    const vl = (v) => {
      const b = [v & 0x7f];
      while ((v >>= 7)) b.unshift((v & 0x7f) | 0x80);
      tr.push(...b);
    };
    const title = text(name);
    vl(0);
    tr.push(0xff, 0x03, title.length, ...title);
    vl(0);
    tr.push(0xff, 0x51, 3, 0x07, 0xa1, 0x20);
    let last = 0;
    for (const [t, on, k, v] of ev) {
      vl(t - last);
      last = t;
      tr.push(on ? 0x90 : 0x80, k, v);
    }
    vl(0);
    tr.push(0xff, 0x2f, 0);
    const L = tr.length;
    return [0x4d, 0x54, 0x72, 0x6b, L >>> 24, (L >>> 16) & 255, (L >>> 8) & 255, L & 255, ...tr];
  };
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 1, 0xe0, ...track("R", "Right hand"), ...track("L", "Left hand")]);
}

// One file in a zip, stored (the artifact's downloads take .zip, not .mid).
function zipOne(name, data) {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  crc = ~crc >>> 0;
  const nm = new TextEncoder().encode(name);
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const local = [...u32(0x04034b50), ...u16(20), 0, 0, 0, 0, 0, 0, 0, 0x21, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), 0, 0, ...nm];
  const central = [...u32(0x02014b50), ...u16(20), ...u16(20), 0, 0, 0, 0, 0, 0, 0, 0x21, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...nm];
  const end = [...u32(0x06054b50), 0, 0, 0, 0, 1, 0, 1, 0, ...u32(central.length), ...u32(local.length + data.length), 0, 0];
  return new Uint8Array([...local, ...data, ...central, ...end]);
}

let downloads = null;
// Saves a file made here: as a .zip inside Claude (the only type it lets
// through), as the file itself elsewhere.
async function saveFile(name, bytes, type) {
  if (downloads) {
    try {
      await downloads.save({ filename: `${name}.zip`, data: zipOne(name, bytes) });
    } catch (error) {
      console.warn(error);
    }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function saveMidi() {
  const base = (st.name.replace(/\.[^.]*$/, "") || "notes").replace(/[^\w\- ]+/g, " ").trim() || "notes";
  return saveFile(`${base}.mid`, midiBytes(), "audio/midi");
}
// What was set up here, as JSON: the markers of every song that has some
// (the song's file name, size and SHA-256, each marker's time in seconds
// and its label) and the keyboard shortcuts that differ from the defaults.
function saveData() {
  saveSong();
  const songs = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key.startsWith("learnote:song:")) continue;
      const saved = store.get(key.slice("learnote:".length), {});
      if (!saved.marks?.length) continue;
      const id = key.slice("learnote:song:".length);
      const cut = id.lastIndexOf("|");
      songs.push({
        song: saved.name ?? (cut < 0 ? id : id.slice(0, cut)),
        size: cut < 0 ? null : +id.slice(cut + 1),
        sha256: saved.hash ?? null,
        markers: saved.marks.map((m, n) => ({ time: +m.t.toFixed(3), label: m.label || String(n + 1) })),
      });
    }
  } catch {
    // storage unavailable: only the shortcuts are saved
  }
  const usual = defaultKeys();
  const shortcuts = Object.fromEntries(Object.entries(keymap).filter(([id, key]) => key !== usual[id]));
  const data = { app: "learnote", songs, shortcuts };
  return saveFile("learnote.json", new TextEncoder().encode(JSON.stringify(data, null, 2) + "\n"), "application/json");
}

/* ---------- Metronome ---------- */

function metroTick() {
  const m = st.metro;
  if (!m.on || !st.ctx) return;
  const ahead = st.ctx.currentTime + 0.12;
  while (m.next < ahead) {
    const first = m.accent && m.beat % m.beats === 0;
    const o = st.ctx.createOscillator();
    const g = st.ctx.createGain();
    o.frequency.value = first ? 1760 : 1175;
    g.gain.setValueAtTime(first ? 0.9 : 0.55, m.next);
    g.gain.exponentialRampToValueAtTime(0.001, m.next + 0.05);
    o.connect(g).connect(st.clicks);
    o.start(m.next);
    o.stop(m.next + 0.06);
    setTimeout(() => m.on && flashBpm(first), Math.max(0, (m.next - st.ctx.currentTime) * 1000));
    m.beat++;
    m.next += 60 / tempo();
  }
}

async function metroToggle() {
  await ensureAudio();
  await st.ctx.resume();
  const m = st.metro;
  m.on = !m.on;
  m.beat = 0;
  m.next = st.ctx.currentTime + 0.05;
  render();
}

// The tempo heard: the song's tempo, scaled with the speed when following it.
const tempo = () => st.metro.bpm * (st.metro.follow ? st.rate : 1);

function setBpm(v) {
  st.metro.bpm = clamp(Math.round(v), 30, 300);
  store.set("bpm", st.metro.bpm);
  render();
}

function tap() {
  const now = performance.now();
  const taps = st.metro.taps.filter((t) => now - t < 2500);
  taps.push(now);
  st.metro.taps = taps.slice(-6);
  if (taps.length >= 2) {
    const gaps = taps.slice(1).map((t, i) => t - taps[i]);
    // Taps follow the song as heard: undo the speed when the click follows it.
    setBpm(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length) / (st.metro.follow ? st.rate : 1));
  }
}

// The metronome's beat: a flash of its tempo, longer on the first beat.
let flash = 0;
function flashBpm(first) {
  $("bpm").classList.add("tick");
  clearTimeout(flash);
  flash = setTimeout(() => $("bpm").classList.remove("tick"), first ? 160 : 90);
}

/* ---------- Showing it ---------- */

function renderPlay() {
  $("playIcon").innerHTML = st.playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  $("play").title = (st.playing ? "Pause" : "Play") + hint("play");
  draw();
}

function renderNotes() {
  const el = $("notesState");
  el.replaceChildren();
  el.title = "";
  if (st.notesState === "error") el.textContent = "Notes unavailable";
  else if (st.notesState === "loading" || st.notesState === "finding") {
    el.title = "Finding the notes";
    const bar = document.createElement("span");
    bar.className = "bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.round(st.notesDone * 100)}%`;
    bar.append(fill);
    el.append(bar);
  }
  roll.classList.toggle("hidden", !st.roll);
  draw();
}

// A slider's fill, from its neutral value to its value (see input[type=range] in the CSS).
function paintRange(el, neutral) {
  const f = (v) => (v - el.min) / (el.max - el.min);
  const a = f(neutral);
  const b = f(+el.value);
  el.style.setProperty("--mark", a);
  el.style.setProperty("--lo", Math.min(a, b));
  el.style.setProperty("--hi", Math.max(a, b));
}

function render() {
  const signed = (v) => (v > 0 ? "+" : "") + v;
  const m = st.metro;
  $("semiVal").textContent = signed(st.semis);
  $("cents").textContent = signed(st.cents);
  $("speedVal").textContent = `${Math.round(st.rate * 100)}%`;
  paintRange($("volume"), 0);
  $("semis").classList.toggle("changed", st.semis !== 0 || st.cents !== 0);
  $("speed").classList.toggle("changed", st.rate !== 1);
  $("metroOn").setAttribute("aria-pressed", String(m.on));
  $("bpmVal").textContent = m.bpm;
  $("bpmCap").textContent = m.follow && st.rate !== 1 ? `plays ${Math.round(tempo())}` : "Tempo";
  $("follow").setAttribute("aria-pressed", String(m.follow));
  $("meters").innerHTML = METERS.map((b) => `<button data-beats="${b}" aria-pressed="${m.beats === b}">${meterName(b)}</button>`).join("");
  $("presets").innerHTML = PRESETS.map((p) => `<button data-rate="${p}" aria-pressed="${Math.abs(st.rate - p) < 1e-6}">${Math.round(p * 100)}</button>`).join("");
  for (const [seg, btn, key] of OPENERS) {
    const open = store.get(key, false);
    $(seg).classList.toggle("open", open);
    $(btn).setAttribute("aria-expanded", String(open));
  }
  $("fitLoop").disabled = !loopReady();
  $("loopOn").setAttribute("aria-pressed", String(looping()));
  $("setA").classList.toggle("set", st.loop.a !== null);
  $("setB").classList.toggle("set", st.loop.b !== null);
  $("setA").title = st.loop.a === null ? "Loop start here" + hint("setA") : `Loop start: ${fmt(st.loop.a)} (click to move it here)`;
  $("setB").title = st.loop.b === null ? "Loop end here" + hint("setB") : `Loop end: ${fmt(st.loop.b)} (click to move it here)`;
  $("dur").textContent = fmt(st.duration, false);
  $("now").textContent = fmt(position());
  $("mute").setAttribute("aria-pressed", String(st.muted));
  $("mute").title = st.muted ? "Sound is off: turn it on" : "Mute";
  if (st.notesState !== "idle") fitRoll();
  draw();
}

/* ---------- The ⋯ menu ---------- */

const pop = $("pop");
function openPop(anchor, html, onPick) {
  pop.innerHTML = html;
  pop.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  // Below its button, or above it when there's no room (the control panel).
  const below = r.bottom + 6 + pop.offsetHeight <= innerHeight - 8;
  pop.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - 6 - pop.offsetHeight)}px`;
  pop.style.left = `${clamp(r.right - pop.offsetWidth, 8, innerWidth - pop.offsetWidth - 8)}px`;
  pop.onclick = (e) => {
    const item = e.target.closest("button");
    if (item) onPick(item.dataset, item);
  };
  setTimeout(() => document.addEventListener("pointerdown", closePop, { once: true, capture: true }));
}
function closePop(e) {
  if (e && pop.contains(e.target)) return document.addEventListener("pointerdown", closePop, { once: true, capture: true });
  pop.classList.add("hidden");
  capturing = null;
}

const METERS = [2, 3, 4, 6];
const meterName = (b) => (b === 6 ? "6/8" : b + "/4");

function moreMenu(view = "main") {
  const html =
    view === "keys"
      ? `<button data-back>‹ Back</button><h3>Click a key to change it</h3>${KEY_ROWS.map(
          ([label, ...ids]) =>
            `<div class="line keys">${label} <div>${ids.map((id) => `<button data-bind="${id}" aria-pressed="${capturing === id}">${capturing === id ? "Press a key" : keyLabel(keymap[id])}</button>`).join("")}</div></div>`,
        ).join("")}<hr><button data-act="keysReset">Back to the default keys</button>`
      : `<h3>Piano roll</h3>
     <div class="line stack">Show piano roll <div><button data-roll="off" aria-pressed="${!st.roll}">None</button><button data-roll="v" title="Keys on the left, time across" aria-pressed="${st.roll && st.rollDir === "v"}">Vertical</button><button data-roll="h" title="Keys along the bottom, the notes fall" aria-pressed="${st.roll && st.rollDir === "h"}">Horizontal</button></div></div>
     <div class="line">Notes <div>${LEVELS.map((l) => `<button data-level="${l.id}" aria-pressed="${st.level === l.id}">${l.label}</button>`).join("")}</div></div>
     <button data-act="midi" ${st.notes.length ? "" : "disabled"}>Save the notes as MIDI</button>
     <h3>Song</h3>
     <button data-act="clearLoop" ${loopReady() ? "" : "disabled"}>Clear the loop</button>
     <button data-act="clearMarks" ${st.marks.length ? "" : "disabled"}>Clear the markers</button>
     <hr>
     <button data-act="keys">Keyboard shortcuts</button>
     <button data-act="saveData">Export markers and settings</button>
     <button data-act="install" class="${installer ? "" : "hidden"}">Install as an app</button>`;
  openPop($("more"), html, (d) => {
    if (d.back !== undefined) return (capturing = null), moreMenu();
    if (d.act === "keys") return moreMenu("keys");
    if (d.bind) return (capturing = capturing === d.bind ? null : d.bind), moreMenu("keys");
    if (d.act === "keysReset") return (capturing = null), setKeys(defaultKeys()), render(), moreMenu("keys");
    if (d.roll) {
      if (d.roll !== "off") store.set("rollDir", (st.rollDir = d.roll));
      if ((d.roll !== "off") !== st.roll) notesAction();
      else draw();
    }
    if (d.level) {
      st.level = d.level;
      store.set("level", st.level);
      if (worker) worker.postMessage({ type: "options", options: levelOptions() });
    }
    if (d.act === "midi") return closePop(), saveMidi();
    if (d.act === "saveData") return closePop(), saveData();
    if (d.act === "clearLoop") (st.loop = { a: null, b: null, on: false }), retune();
    if (d.act === "clearMarks") (st.marks = []), saveSong(), draw();
    if (d.act === "install") return closePop(), installer();
    setTimeout(() => moreMenu(view)); // stays open, showing the change
  });
}
let installer = null;

/* ---------- Controls ---------- */

const on = (id, fn) => $(id).addEventListener("click", fn);
const setRate = (r) => ((st.rate = clamp(Math.round(r * 100) / 100, 0.05, 2)), retune());
const setSemis = (v) => ((st.semis = clamp(v, -12, 12)), retune());
const setCents = (v) => ((st.cents = clamp(v, -50, 50)), retune());
function setA() {
  st.loop.a = position();
  if (st.loop.b !== null && st.loop.b <= st.loop.a) st.loop.b = null;
  retune();
}
function setB() {
  const t = position();
  if (st.loop.a === null || t <= st.loop.a) return;
  st.loop.b = t;
  st.loop.on = true;
  retune();
}
function toggleLoop() {
  if (!loopReady()) return;
  st.loop.on = !st.loop.on;
  retune();
}
// The marker the play head is on, if any.
const markHere = (t = position()) => st.marks.find((m) => Math.abs(m.t - t) < 0.1);
// The marker button: adds a marker at the play head, or removes the one it
// is on (the button is lit then; a click on a marker's label goes to it).
function toggleMark(t = position(), here = markHere(t)) {
  if (!st.duration) return;
  if (here) st.marks = st.marks.filter((m) => m !== here);
  else {
    st.marks.push({ t });
    st.marks.sort((a, b) => a.t - b.t);
  }
  saveSong();
  draw();
}

on("open", () => $("file").click());
$("file").addEventListener("change", (e) => openFile(e.target.files[0]));
on("play", togglePlay);
on("toStart", () => seek(looping() ? st.loop.a : 0));
on("setA", setA);
on("setB", setB);
on("loopOn", toggleLoop);
on("speedDown", () => setRate(st.rate - 0.01));
on("speedUp", () => setRate(st.rate + 0.01));
$("presets").addEventListener("click", (e) => e.target.dataset.rate && setRate(+e.target.dataset.rate));
on("centDown", () => setCents(st.cents - 1));
on("centUp", () => setCents(st.cents + 1));
// Pitch and Metronome open upward into their extra settings (the strip on
// their right); which are open is remembered.
const OPENERS = [
  ["pitchSeg", "pitchMore", "pitchOpen"],
  ["metroSeg", "metroMore", "metroOpen"],
];
for (const [, btn, key] of OPENERS) on(btn, () => (store.set(key, !store.get(key, false)), render()));
function setBeats(b) {
  st.metro.beats = b;
  store.set("beats", b);
  render();
}
function toggleFollow() {
  st.metro.follow = !st.metro.follow;
  store.set("metroFollow", st.metro.follow);
  render();
}
on("metroOn", metroToggle);
on("bpmDown", () => setBpm(st.metro.bpm - 1));
on("bpmUp", () => setBpm(st.metro.bpm + 1));
on("tap", tap);
$("meters").addEventListener("click", (e) => e.target.dataset.beats && setBeats(+e.target.dataset.beats));
on("follow", toggleFollow);
// A click on a value puts it back: the original key, 100 %.
on("speed", () => setRate(1));
on("semis", () => ((st.semis = 0), (st.cents = 0), retune()));
on("semiDown", () => setSemis(st.semis - 1));
on("semiUp", () => setSemis(st.semis + 1));
on("zoomIn", () => zoom(1.6));
on("zoomOut", () => zoom(1 / 1.6));
on("addMark", () => toggleMark());
on("fitSong", fitSong);
on("fitLoop", fitLoop);
on("more", () => moreMenu());
$("volume").value = st.volume;
function setVolume(v) {
  st.volume = clamp(Math.round(v), 0, 150);
  store.set("volume", st.volume);
  $("volume").value = st.volume;
  paintRange($("volume"), 0);
  applyVolume();
}
$("volume").addEventListener("input", (e) => setVolume(+e.target.value));
on("mute", () => ((st.muted = !st.muted), applyVolume(), render()));

// Holding − or + repeats.
for (const id of ["speedDown", "speedUp", "centDown", "centUp", "bpmDown", "bpmUp"]) {
  let timer = null;
  const b = $(id);
  const stopRepeat = () => clearTimeout(timer);
  b.addEventListener("pointerdown", () => {
    timer = setTimeout(function again() {
      b.click();
      timer = setTimeout(again, 70);
    }, 450);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, stopRepeat);
}

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (capturing) {
    // The menu is waiting for a shortcut's new key; Escape leaves it as it was.
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    e.preventDefault();
    if (e.key !== "Escape") bindKey(capturing, keyName(e));
    capturing = null;
    render();
    return moreMenu("keys");
  }
  if (e.target.closest("input, select")) return;
  const idOf = (key) => Object.keys(keymap).find((id) => keymap[id] === key);
  // "=" is "+" without Shift on many keyboards.
  const id = idOf(keyName(e)) ?? (e.key === "=" ? idOf("+") : undefined);
  if (!id) return;
  e.preventDefault();
  if (e.target.closest("button") && e.key === " ") e.target.blur();
  ACTIONS[id][1]();
});
setKeys(keymap);

// Dropping a file anywhere opens it.
let dragDepth = 0;
addEventListener("dragenter", (e) => (e.preventDefault(), dragDepth++, $("drop").classList.remove("hidden")));
addEventListener("dragleave", () => --dragDepth <= 0 && $("drop").classList.add("hidden"));
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("drop").classList.add("hidden");
  openFile(e.dataTransfer.files[0]);
});

new ResizeObserver(() => setView(st.view.start, st.view.pps)).observe(wave);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => (readColors(), draw()));
new MutationObserver(() => (readColors(), draw())).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/* ---------- Start ---------- */

readColors();
render();
renderPlay();
requestAnimationFrame(tick);
demoSong();

// Inside Claude: MIDI through the downloads capability, and installing as
// a desktop app. Elsewhere: a plain download, and a PWA's offline cache.
if (window.claude?.use) {
  window.claude.use("downloads").then((d) => (downloads = d)).catch(() => {});
  window.claude.use("desktop").then(async (desktop) => {
    const state = await desktop?.install?.state?.();
    if (state === "available") installer = () => desktop.install.request();
  }).catch(() => {});
} else if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
