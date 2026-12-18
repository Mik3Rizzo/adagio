// Learnote: a practice player for learning songs by ear.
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

const PRESETS = [0.5, 0.7, 0.8, 0.9, 1];
const LEVELS = [
  { id: "fewer", label: "Fewer notes", onset: 0.65, frame: 0.4, min: 0.12 },
  { id: "normal", label: "Normal", onset: 0.5, frame: 0.3, min: 0.1277 },
  { id: "more", label: "More notes", onset: 0.35, frame: 0.22, min: 0.07 },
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
  hands: store.get("hands", { L: true, R: true }), // which hands show on the roll
  followPitch: store.get("followPitch", true),
  level: store.get("level", "normal"),
  metro: { on: false, bpm: store.get("bpm", 120), beats: store.get("beats", 4), accent: store.get("accent", true), shown: store.get("metroShown", true), next: 0, beat: 0, taps: [] },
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
    const decoder = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
    const buffer = await decoder.decodeAudioData(data);
    await setSong(buffer, file.name, `${file.name}|${file.size}`);
  } catch (error) {
    setStatus(file.name, "Couldn't read this file");
    console.warn(error);
  }
}

function setStatus(name, meta) {
  $("fname").textContent = name;
  $("fname").title = meta ? `${name} · ${meta}` : name;
}

async function setSong(buffer, name, key) {
  pause();
  stopNotes();
  st.buffer = buffer;
  st.sampleRate = buffer.sampleRate;
  st.duration = buffer.duration;
  st.name = name;
  st.key = key;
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
  store.set("song:" + st.key, { marks: st.marks, loop: st.loop, rate: st.rate, semis: st.semis, cents: st.cents });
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
  for (const k of ["panel", "panel2", "line", "ink", "muted", "accent", "loop", "loop-edge", "wave", "mark", "roll", "roll-black", "left", "right", "hover-key"]) {
    probe.style.color = `var(--${k})`;
    colors[k] = getComputedStyle(probe).color;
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
  renderZoom();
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
    c.fillStyle = colors["loop-edge"];
    c.fillRect(Math.round(x1) - 1, 0, 2, h);
    c.fillRect(Math.round(x2) - 1, 0, 2, h);
    c.font = "bold 11px system-ui, sans-serif";
    c.fillText("A", x1 + 4, RULER / 2);
    c.fillText("B", x2 - 12, RULER / 2);
    c.globalAlpha = 1;
  }
  // Waveform: min / max per pixel column, the played part in the accent.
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
    c.fillStyle = x < head ? colors.accent : colors.wave;
    c.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
  }
  // Markers.
  c.font = "bold 11px system-ui, sans-serif";
  st.marks.forEach((m, i) => {
    const x = Math.round(xAt(m.t));
    if (x < -40 || x > w + 2) return;
    c.fillStyle = colors.mark;
    c.fillRect(x, RULER, 1.5, h - RULER);
    const label = m.label || String(i + 1);
    const tw = c.measureText(label).width + 10;
    c.beginPath();
    c.roundRect(x, 2, tw, RULER - 4, 4);
    c.fill();
    c.fillStyle = "#fff";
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

function drawRoll(now) {
  if (roll.classList.contains("hidden")) return;
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const row = h / (high - low + 1);
  const top = (p) => (high - p) * row;
  // Lanes: a black key's darker; a line at every octave (under each C).
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, h);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) {
      c.fillStyle = colors["roll-black"];
      c.fillRect(0, top(k), w, row);
    }
    if (k % 12 === 0 || k % 12 === 5) {
      c.fillStyle = colors.line;
      c.fillRect(0, Math.round(top(k) + row) - 1, w, k % 12 === 0 ? 1.5 : 0.75);
    }
  }
  const shift = st.followPitch ? semitones() : 0;
  const t0 = tAt(KEYS_W);
  const t1 = tAt(w);
  const sounding = new Map(); // key → the hand playing it now
  const pad = row > 6 ? 1 : 0;
  c.font = `600 ${clamp(Math.floor(row) - 2, 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "middle";
  for (const n of st.notes) {
    const hand = n.hand ?? "R";
    if (n.end < t0 || n.start > t1 || !st.hands[hand]) continue;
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
      c.fillStyle = "#fff";
      c.fillText(noteName(Math.round(pitch)), x + 4, y + nh / 2 + 0.5);
    }
  }
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(xAt(now)) - 1, 0, 2, h);
  drawKeyboard(c, h, row, top, sounding);
}

// The keyboard, drawn like a piano turned on its side: white keys as wide
// as the piano's (their edges in the middle of the black keys between
// them), black keys shorter on top. A key being played lights up in its
// hand's colour; the hovered key too.
function drawKeyboard(c, h, row, top, sounding) {
  const { low, high } = rollRange;
  const blackW = Math.round(KEYS_W * 0.6);
  // A key being played takes its hand's colour, the same as its notes.
  const lightOf = (k) => (sounding.has(k) ? colors[sounding.get(k)] : k === hoverKey ? colors["hover-key"] : null);
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, 0, KEYS_W, h);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    // From the middle of the black key below (or this row's bottom) to the
    // middle of the black key above (or this row's top).
    const bottom = top(k) + row + (isBlackKey(k - 1) ? row / 2 : 0);
    const upper = top(k) - (isBlackKey(k + 1) ? row / 2 : 0);
    const lit = lightOf(k);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(0, upper, KEYS_W - 1, bottom - upper);
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(0, Math.round(upper), KEYS_W, 1);
    if (k % 12 === 0 && row >= 5) {
      c.fillStyle = lit ? "#fff" : "#5b616b";
      c.font = `600 ${clamp(Math.floor(row * 1.4), 8, 11)}px system-ui, sans-serif`;
      c.textAlign = "right";
      c.textBaseline = "middle";
      c.fillText(noteName(k), KEYS_W - 4, (upper + bottom) / 2 + 0.5);
      c.textAlign = "left";
    }
  }
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) continue;
    const lit = lightOf(k);
    c.fillStyle = lit ?? "#23262c";
    c.beginPath();
    c.roundRect(0, top(k) + 0.5, blackW, row - 1, [0, 3, 3, 0]);
    c.fill();
  }
  c.fillStyle = colors.line;
  c.fillRect(KEYS_W - 1, 0, 1, h);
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
  c.strokeRect(v0 + 1, 1, Math.max(4, v1 - v0 - 2), h - 2);
  c.fillStyle = colors.ink;
  c.fillRect(sx(now), 0, 2, h);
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

let drag = null;
wave.addEventListener("pointerdown", (e) => {
  if (!st.duration) return;
  wave.setPointerCapture(e.pointerId);
  const x = e.offsetX;
  const edge = loopReady() && [["a", st.loop.a], ["b", st.loop.b]].find(([, t]) => Math.abs(xAt(t) - x) < 8);
  const mark = e.offsetY < RULER && st.marks.find((m) => x >= xAt(m.t) - 2 && x <= xAt(m.t) + 24);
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
  renderFollow();
}
wave.addEventListener("wheel", wheel, { passive: false });
roll.addEventListener("wheel", wheel, { passive: false });

let overDrag = false;
const overSeek = (e) => {
  const t = (e.offsetX / over.clientWidth) * st.duration;
  setView(t - wave.clientWidth / st.view.pps / 2, st.view.pps);
  st.follow = false;
  renderFollow();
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
roll.addEventListener("pointermove", (e) => {
  const key = rowAt(e.offsetY);
  if (e.offsetX < KEYS_W) {
    hoverKey = key;
    showTip(e, `${noteName(key)} — click to hear it`);
  } else {
    hoverKey = null;
    const t = tAt(e.offsetX);
    const shift = st.followPitch ? semitones() : 0;
    const n = st.notes.find((n) => st.hands[n.hand ?? "R"] && Math.round(n.pitch + shift) === key && n.start <= t && t <= n.end);
    showTip(e, n ? `${noteName(Math.round(n.pitch + shift))} · ${n.hand === "L" ? "left" : "right"} hand · ${fmt(n.start)}` : "");
  }
  draw();
});
roll.addEventListener("pointerleave", () => {
  hoverKey = null;
  showTip(null, "");
  draw();
});
roll.addEventListener("click", (e) => {
  const key = rowAt(e.offsetY);
  if (e.offsetX < KEYS_W) return playKey(key);
  const t = tAt(e.offsetX);
  const shift = st.followPitch ? semitones() : 0;
  const n = st.notes.find((n) => Math.round(n.pitch + shift) === key && n.start <= t && t <= n.end);
  seek(n ? n.start : t);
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
async function saveMidi() {
  const base = (st.name.replace(/\.[^.]*$/, "") || "notes").replace(/[^\w\- ]+/g, " ").trim() || "notes";
  const mid = midiBytes();
  if (downloads) {
    try {
      await downloads.save({ filename: `${base} notes.zip`, data: zipOne(`${base}.mid`, mid) });
    } catch (error) {
      console.warn(error);
    }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([mid], { type: "audio/midi" }));
  a.download = `${base}.mid`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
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
    const beat = m.beat % m.beats;
    setTimeout(() => renderDots(beat), Math.max(0, (m.next - st.ctx.currentTime) * 1000));
    m.beat++;
    m.next += 60 / m.bpm;
  }
}

async function metroToggle() {
  await ensureAudio();
  await st.ctx.resume();
  const m = st.metro;
  m.on = !m.on;
  m.beat = 0;
  m.next = st.ctx.currentTime + 0.05;
  if (!m.on) renderDots(-1);
  render();
}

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
    setBpm(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
  }
}

// The metronome's beat, on its menu entry when the menu is open.
function renderDots(active) {
  const el = document.getElementById("metroBeat");
  if (el) el.textContent = active < 0 ? "" : "●".repeat(active + 1) + "○".repeat(st.metro.beats - active - 1);
}

/* ---------- Showing it ---------- */

function renderPlay() {
  $("playIcon").innerHTML = st.playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  $("play").title = st.playing ? "Pause (Space)" : "Play (Space)";
  draw();
}
const renderFollow = () => {};
const renderZoom = () => {};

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

function render() {
  const signed = (v) => (v > 0 ? "+" : "") + v;
  $("semiVal").textContent = narrow.matches && st.cents ? `${signed(st.semis)} ${signed(st.cents)}¢` : signed(st.semis);
  $("cents").textContent = signed(st.cents);
  $("speedVal").textContent = `${Math.round(st.rate * 100)}%`;
  $("semiSlider").value = st.semis;
  $("centSlider").value = st.cents;
  $("speedSlider").value = Math.round(st.rate * 100);
  $("presets").innerHTML = PRESETS.map((p) => `<button data-rate="${p}" aria-pressed="${Math.abs(st.rate - p) < 1e-6}">${p * 100}</button>`).join("");
  $("loopOn").setAttribute("aria-pressed", String(looping()));
  $("setA").classList.toggle("set", st.loop.a !== null);
  $("setB").classList.toggle("set", st.loop.b !== null);
  $("loopText").textContent = loopReady() ? `${fmt(st.loop.a)} – ${fmt(st.loop.b)}` : "";
  $("setA").title = st.loop.a === null ? "Loop start here ([)" : `Loop start: ${fmt(st.loop.a)} (click to move it here)`;
  $("setB").title = st.loop.b === null ? "Loop end here (])" : `Loop end: ${fmt(st.loop.b)} (click to move it here)`;
  $("dur").textContent = fmt(st.duration, false);
  $("now").textContent = fmt(position());
  $("mute").setAttribute("aria-pressed", String(st.muted));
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
}

const SHORTCUTS = [["Space", "Play / pause"], ["[  ]", "Loop start / end"], ["L", "Loop on / off"], ["← →", "Back / forward 1 s"], ["↑ ↓", "Pitch ± a semitone"], [", .", "Speed ± 1 %"], ["+ −", "Zoom"], ["M", "Add a marker"], ["N", "Piano roll on / off"], ["K", "Metronome on / off"], ["T", "Tap the tempo"], ["O", "Open a song"]];

function moreMenu(view = "main") {
  const check = (on) => `role="menuitemcheckbox" aria-checked="${on}"`;
  const m = st.metro;
  const html =
    view === "keys"
      ? `<button data-back>‹ Back</button><dl>${SHORTCUTS.map(([k, d]) => `<dt>${k}</dt><dd>${d}</dd>`).join("")}</dl>`
      : `<h3>Notes</h3>
     <button data-act="roll" ${check(st.roll)}>Show the piano roll</button>
     <button data-hand="R" ${check(st.hands.R)}>Right hand</button>
     <button data-hand="L" ${check(st.hands.L)}>Left hand</button>
     ${LEVELS.map((l) => `<button data-level="${l.id}" ${check(st.level === l.id)}>${l.label}</button>`).join("")}
     <button data-act="midi" ${st.notes.length ? "" : "disabled"}>Save the notes as MIDI</button>
     <hr><h3>Metronome <span id="metroBeat" class="num"></span></h3>
     <button data-act="metro" ${check(m.on)}>Metronome on</button>
     <div class="line">${m.bpm} BPM <div><button data-bpm="-1" aria-label="Slower">−</button><button data-bpm="1" aria-label="Faster">+</button><button data-act="tap">Tap</button></div></div>
     <div class="line">Beats <div>${[2, 3, 4, 6].map((b) => `<button data-beats="${b}" aria-pressed="${m.beats === b}">${b === 6 ? "6/8" : b + "/4"}</button>`).join("")}</div></div>
     <hr>
     <button data-act="clearLoop" ${loopReady() ? "" : "disabled"}>Clear the loop</button>
     <button data-act="clearMarks" ${st.marks.length ? "" : "disabled"}>Clear the markers</button>
     <button data-act="keys">Keyboard shortcuts</button>
     <button data-act="install" class="${installer ? "" : "hidden"}">Install as an app</button>`;
  openPop($("more"), html, (d) => {
    if (d.back !== undefined) return moreMenu();
    if (d.act === "keys") return moreMenu("keys");
    if (d.act === "roll") (st.roll = !st.roll), store.set("roll", st.roll), renderNotes();
    if (d.hand) {
      st.hands = { ...st.hands, [d.hand]: !st.hands[d.hand] };
      store.set("hands", st.hands);
      draw();
    }
    if (d.level) {
      st.level = d.level;
      store.set("level", st.level);
      if (worker) worker.postMessage({ type: "options", options: levelOptions() });
    }
    if (d.act === "midi") return closePop(), saveMidi();
    if (d.cents) setCents(st.cents + +d.cents);
    if (d.act === "metro") metroToggle();
    if (d.bpm) setBpm(m.bpm + +d.bpm);
    if (d.act === "tap") tap();
    if (d.beats) (m.beats = +d.beats), store.set("beats", m.beats);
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
function addMark() {
  if (!st.duration) return;
  st.marks.push({ t: position() });
  st.marks.sort((a, b) => a.t - b.t);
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
// In a narrow window the presets and the cents are behind the values.
const narrow = matchMedia("(max-width: 820px)");
narrow.addEventListener("change", () => render());
function speedPop() {
  openPop(
    $("speed"),
    `<h3>Speed</h3><div class="line">${PRESETS.map((p) => `<button data-rate="${p}" aria-pressed="${Math.abs(st.rate - p) < 1e-6}">${p * 100}</button>`).join("")}</div>`,
    (d) => {
      if (d.rate) setRate(+d.rate);
      closePop();
    },
  );
}
function pitchPop() {
  openPop(
    $("semis"),
    `<h3>Pitch</h3><div class="line">Cents <div><button data-c="-1" aria-label="Down a cent">−</button><b class="num">${st.cents > 0 ? "+" : ""}${st.cents}</b><button data-c="1" aria-label="Up a cent">+</button></div></div><button data-reset>Back to the original key</button>`,
    (d) => {
      if (d.c) return setCents(st.cents + +d.c), setTimeout(pitchPop);
      if (d.reset !== undefined) (st.semis = 0), (st.cents = 0), retune();
      closePop();
    },
  );
}
on("speed", speedPop);
on("speedReset", () => setRate(1));
on("pitchReset", () => ((st.semis = 0), (st.cents = 0), retune()));
$("semiSlider").addEventListener("input", (e) => setSemis(+e.target.value));
$("centSlider").addEventListener("input", (e) => setCents(+e.target.value));
$("speedSlider").addEventListener("input", (e) => setRate(+e.target.value / 100));
on("semiDown", () => setSemis(st.semis - 1));
on("semiUp", () => setSemis(st.semis + 1));
on("semis", () => narrow.matches && pitchPop());
on("zoomIn", () => zoom(1.6));
on("zoomOut", () => zoom(1 / 1.6));
on("addMark", addMark);
on("more", () => moreMenu());
$("volume").value = st.volume;
$("volume").addEventListener("input", (e) => {
  st.volume = +e.target.value;
  store.set("volume", st.volume);
  applyVolume();
});
on("mute", () => ((st.muted = !st.muted), applyVolume(), render()));

// Holding − or + repeats.
for (const id of ["speedDown", "speedUp", "centDown", "centUp"]) {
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

const KEYS = {
  " ": togglePlay,
  l: toggleLoop,
  "[": setA,
  "]": setB,
  a: setA,
  b: setB,
  m: addMark,
  n: notesAction,
  k: metroToggle,
  t: tap,
  o: () => $("file").click(),
  Home: () => seek(looping() ? st.loop.a : 0),
  ArrowLeft: (e) => seek(position() - (e.shiftKey ? 5 : 1)),
  ArrowRight: (e) => seek(position() + (e.shiftKey ? 5 : 1)),
  ArrowUp: () => setSemis(st.semis + 1),
  ArrowDown: () => setSemis(st.semis - 1),
  ",": () => setRate(st.rate - 0.01),
  ".": () => setRate(st.rate + 0.01),
  "+": () => zoom(1.6),
  "=": () => zoom(1.6),
  "-": () => zoom(1 / 1.6),
};
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, select")) return;
  const fn = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
  if (!fn) return;
  e.preventDefault();
  if (e.target.closest("button") && e.key === " ") e.target.blur();
  fn(e);
});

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
renderDots(-1);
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
