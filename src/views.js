// The views on canvases: the waveform, the whole song's strip under it and the piano roll, falling or
// sideways; and what they share: the part of the song in view, the theme's colours. Only drawn here:
// app.js has the song and its state, what the pointer does on the views, and says when to draw.
import { isBlackKey } from "./notes.js";
import { $, clamp, fmt, noteName } from "./util.js";

// What the views read of the page (app.js), given once, before anything is drawn.
let st, played, draw, shows, partOf, semitones, loopReady, looping, loopColor, spans, measures, marked, songBars, wholeSemitones, fingering;
export function connect(app) {
  ({ st, played, draw, shows, partOf, semitones, loopReady, looping, loopColor, spans, measures, marked, songBars, wholeSemitones, fingering } = app);
}

export const wave = $("wave");
export const roll = $("roll");
export const over = $("over");
export const RULER = 22;
export const KEYS_W = 44;
const KEYS_GAP = 2; // the separator between the notes and the keyboard
export const BLOCK = 256; // samples in each of `st.peaks`

export const colors = {};
export let rollRange = { low: 48, high: 72 };
export const hover = { key: null }; // the key under the pointer

// The theme's colours as the canvas needs them: resolved (light-dark()
// is only resolved on a real property), through a hidden probe.
const probe = document.createElement("i");
probe.hidden = true;
document.body.append(probe);
export const PART_COLORS = ["yellow", "green", "purple", "pink"]; // a section's: --part-<name>
export function readColors() {
  for (const k of ["bg", "panel", "panel2", "line", "ink", "muted", "accent", "loop", "loop-edge", "wave", "played", "roll", "rail", "left", "right", "hover-key", ...PART_COLORS.map((name) => `part-${name}`)]) {
    probe.style.color = `var(--${k})`;
    colors[k] = getComputedStyle(probe).color;
  }
  // Text on a note's colour: dark on a light colour, white on a dark one.
  for (const k of ["left", "right", "accent"]) {
    const [r, g, b] = colors[k].match(/\d+/g).map(Number);
    colors[k + "-ink"] = 0.299 * r + 0.587 * g + 0.114 * b > 120 ? "#16181d" : "#ffffff";
  }
  for (const meta of document.querySelectorAll("meta[name=theme-color]")) meta.content = colors.bg;
  versions.theme++;
}

// A canvas sized to the device's pixels; fresh when that cleared it.
export function size(canvas) {
  const r = devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  let fresh = false;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
    fresh = true;
  }
  const c = canvas.getContext("2d");
  fit(c, w, h);
  return { c, w, h, fresh };
}
// Maps w × h CSS pixels onto the whole canvas: at a scale like 150 % the
// device pixels aren't a whole number of them, and the last row or column
// would be left unpainted.
const fit = (c, w, h) => c.setTransform(c.canvas.width / (w || 1), 0, 0, c.canvas.height / (h || 1), 0, 0);

// What changes seldom (the waveform, the notes) is drawn once on an
// offscreen canvas, and again only when `key`, what it shows, changes: a
// frame copies it, far cheaper than drawing it again.
const layers = {};
export const versions = { theme: 0, song: 0, notes: 0, marks: 0 }; // these count changes, for the layers' keys
function layer(name, w, h, key, drawIt) {
  const r = devicePixelRatio || 1;
  const l = (layers[name] ??= { canvas: document.createElement("canvas"), key: null });
  key = `${w}|${h}|${r}|${versions.theme}|${key}`;
  if (l.key !== key) {
    l.key = key;
    l.canvas.width = Math.round(w * r);
    l.canvas.height = Math.round(h * r);
    const c = l.canvas.getContext("2d");
    fit(c, w, h);
    drawIt(c);
  }
  return l.canvas;
}

/* ---------- The part of the song in view ---------- */

// The view's width: the cards', whichever are shown.
export const viewWidth = () => $("view").clientWidth;
// What the sideways roll's keyboard covers of it, at its left: the song starts beside it.
const covered = () => (shows("roll") && st.rollDir === "v" ? KEYS_W + KEYS_GAP : 0);
export const xAt = (t) => (t - st.view.start) * st.view.pps;
export const tAt = (x) => st.view.start + x / st.view.pps;
export const minPps = () => (viewWidth() - covered()) / Math.max(st.duration, 1);

export function setView(start, pps) {
  const width = viewWidth();
  st.view.pps = clamp(pps, minPps(), 4000);
  const first = -covered() / st.view.pps;
  st.view.start = clamp(start, first, Math.max(first, st.duration - width / st.view.pps));
  draw();
}
// The keyboard comes or goes: the same part of the song stays in view, beside it.
let coveredThen = 0;
export function uncover() {
  const now = covered();
  if (now === coveredThen) return;
  const [a, b] = [tAt(coveredThen), tAt(viewWidth())];
  coveredThen = now;
  const pps = (viewWidth() - now) / (b - a);
  setView(a - now / pps, pps);
}

export function zoom(factor, atX = viewWidth() / 2) {
  const t = tAt(atX);
  const pps = clamp(st.view.pps * factor, minPps(), 4000);
  setView(t - atX / pps, pps);
}

export const fitSong = () => setView(-covered() / minPps(), minPps());
export function fitTo(a, b) {
  const len = b - a;
  const pps = (viewWidth() - covered()) / (len * 1.1);
  setView(a - len * 0.05 - covered() / pps, pps);
}
export const fitLoop = () => loopReady() && fitTo(st.loop.a, st.loop.b);

export function keepInView(t, jump = false) {
  const w = viewWidth();
  const left = covered();
  const seen = (at) => xAt(at) >= left - 1 && xAt(at) <= w; // (- 1: the song's start is at `left`, give or take a rounding)
  // Looping a passage that is all in view: the view stays still.
  if (looping() && seen(st.loop.a) && seen(st.loop.b)) return;
  const near = left + (w - left) * 0.1;
  if (!seen(t)) setView(t - (jump ? near : left) / st.view.pps, st.view.pps);
  else if (!jump && xAt(t) > w * 0.9) setView(t - near / st.view.pps, st.view.pps);
}

function tickStep(pps) {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pps >= 70) return s;
  return 600;
}

/* ---------- The waveform ---------- */

// The waveform card: its layer (two, the played part in its own colour)
// and the play head over it.
export function drawWave(now) {
  if (wave.classList.contains("hidden")) return;
  const { c, w, h } = size(wave);
  const { start, pps } = st.view;
  const key = `${versions.song}|${start}|${pps}|${st.loop.a}|${st.loop.b}|${st.loop.on}|${versions.marks}|${st.metro.beats}|${wholeSemitones()}`;
  c.drawImage(layer("wave", w, h, key, (o) => drawWaveLayer(o, w, h, colors.wave)), 0, 0, w, h);
  if (!st.peaks) return;
  const head = xAt(now);
  const sx = wave.width / (w || 1); // device pixels per CSS pixel
  const played = Math.round(clamp(Math.ceil(head), 0, w) * sx);
  if (played > 0) c.drawImage(layer("played", w, h, key, (o) => drawWaveLayer(o, w, h, colors.played)), 0, 0, played, wave.height, 0, 0, played / sx, h);
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(head) - 1, 0, 2, h);
}

// The lowest and the highest sample, or 0, of a sound's mono mix from one sample up to another.
export function extremes(sound, from, to) {
  const left = sound.getChannelData(0);
  const count = sound.numberOfChannels;
  const end = Math.min(sound.length, to);
  let lo = 0;
  let hi = 0;
  if (count === 2) {
    const right = sound.getChannelData(1);
    for (let i = from; i < end; i++) {
      const v = (left[i] + right[i]) / 2;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  } else
    for (let i = from; i < end; i++) {
      let v = left[i];
      if (count > 1) {
        for (let c = 1; c < count; c++) v += sound.getChannelData(c)[i];
        v /= count;
      }
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  return [lo, hi];
}

// The waveform's lowest and highest sample per pixel column of the view,
// worked out once for both layers.
let columns = { key: null, lo: null, hi: null, count: 0 };
function waveColumns(w) {
  const key = `${w}|${versions.song}|${st.view.start}|${st.view.pps}`;
  if (columns.key === key) return columns;
  const los = new Float32Array(w);
  const his = new Float32Array(w);
  const blocksPerPx = st.sampleRate / BLOCK / st.view.pps;
  const peaks = st.peaks;
  const nb = peaks.length / 2;
  let x = 0;
  for (; x < w; x++) {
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
      [lo, hi] = extremes(st.song, Math.max(0, s0), s1);
    }
    if (t0 > st.duration) break;
    los[x] = lo;
    his[x] = hi;
  }
  return (columns = { key, lo: los, hi: his, count: x });
}

// Everything on the waveform card but the play head, the waveform in `color`.
function drawWaveLayer(c, w, h, color) {
  c.fillStyle = colors.panel;
  c.fillRect(0, 0, w, h);
  h -= drawLanes(c, w);
  h -= chordLane();
  if (chordLane()) drawLane(c, w, "chord", h);
  // Ruler.
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, RULER);
  const step = tickStep(st.view.pps);
  c.font = "11px system-ui, sans-serif";
  c.textBaseline = "middle";
  for (let t = Math.max(0, Math.floor(st.view.start / step)) * step; t < tAt(w); t += step) {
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
    const own = loopColor();
    c.globalAlpha = (st.loop.on ? 1 : 0.45) * (own ? 0.2 : 1);
    c.fillStyle = own ?? colors.loop;
    c.fillRect(x1, RULER, x2 - x1, h - RULER);
    c.globalAlpha = 1;
  }
  // Waveform: min / max per pixel column, as one shape.
  const mid = RULER + (h - RULER) / 2;
  const amp = (h - RULER) / 2 - 6;
  const { lo, hi, count } = waveColumns(w);
  c.fillStyle = color;
  c.beginPath();
  for (let x = Math.max(0, Math.round(xAt(0))); x < count; x++) c.rect(x, mid - hi[x] * amp, 1, Math.max(1, (hi[x] - lo[x]) * amp));
  c.fill();
  drawMarks(c, w, h);
  drawEdges(c, h, xAt);
}
export const TAG = 16; // a letter's width
// The loop's edges, the one alone too while the other isn't set: its letter, its x and the
// left of the letter. `at`: a time's x.
export function loopTags(at) {
  const { a, b } = st.loop;
  const narrow = loopReady() && at(b) - at(a) < 2 * TAG + 2; // no room inside: the letters go either side
  const tags = [];
  if (a !== null) tags.push(["A", at(a), at(a) - (narrow ? TAG : 0)]);
  if (b !== null) tags.push(["B", at(b), at(b) - (narrow ? 0 : TAG)]);
  return tags;
}
// The loop's edges, over the waveform, with their letters on the times.
function drawEdges(c, h, at) {
  const tag = TAG;
  const tags = loopTags(at);
  c.fillStyle = colors.panel2;
  for (const [, , x] of tags) c.fillRect(x, 0, tag, RULER); // no time shows through a pale tag
  c.globalAlpha = st.loop.on ? 1 : 0.45;
  c.fillStyle = loopColor() ?? colors["loop-edge"];
  for (const [, x] of tags) c.fillRect(Math.round(x) - 1, 0, 2, h);
  c.font = "bold 11px system-ui, sans-serif";
  c.textBaseline = "middle";
  c.textAlign = "center";
  for (const [letter, , x] of tags) {
    c.fillStyle = loopColor() ?? colors["loop-edge"];
    c.beginPath();
    c.roundRect(x, 2, tag, RULER - 4, 4);
    c.fill();
    c.fillStyle = colors.panel;
    c.fillText(letter, x + tag / 2, RULER / 2);
  }
  c.textAlign = "start";
  c.globalAlpha = 1;
}
// The sections and the notes, each in a lane over the times, there once there is one: blocks
// up to the next, with the section's name or as much of the note as fits. Answers the lanes'
// height; what is drawn next is under them. The chords have theirs along the waveform's
// bottom. Marks are reference points: neutral greys.
export const LANE = 20;
export const lanes = () => ["section", "note"].filter((kind) => spans(kind).length);
export const laneHeight = () => lanes().length * LANE;
export const chordLane = () => (spans("chord").length ? LANE : 0);
function drawLanes(c, w) {
  for (const kind of lanes()) {
    drawLane(c, w, kind);
    c.translate(0, LANE);
  }
  return laneHeight();
}
export const laneFont = (kind) => `${kind === "note" ? "" : "bold "}11px system-ui, sans-serif`;
const PAD = 6; // at a block's sides, around its text
// Where a block ends: a section or a chord where the next one starts, a note after its text,
// as it is of one moment.
export function endX({ a, b, mark }) {
  if (mark.kind !== "note") return Math.round(xAt(b));
  const c = wave.getContext("2d");
  c.font = laneFont("note");
  return Math.min(Math.round(xAt(b)), Math.round(xAt(a)) + Math.ceil(c.measureText(mark.name).width) + 2 * PAD + 2);
}
// Where a block's text goes, in view as long as the block is unless it is a note's, and its room.
export const textIn = (part, w) => {
  const pad = part.mark.kind === "chord" ? 3 : PAD; // chords are short and close together
  const x = Math.max(Math.round(xAt(part.a)), part.mark.kind === "note" ? -Infinity : 0) + pad;
  return { x, room: Math.min(endX(part), w) - x - pad };
};
function drawLane(c, w, kind, y = 0) {
  c.textBaseline = "middle";
  c.font = laneFont(kind);
  // Near the card's corners (#wave's, 14 px at the top and 8 at the bottom) a block's follow them.
  const [top, bottom] = [kind === lanes()[0] ? 14 : 0, kind === "chord" ? 8 : 0];
  const corner = (card, gap) => Math.max(4, card - Math.max(0, gap));
  for (const part of spans(kind)) {
    const x1 = Math.round(xAt(part.a));
    const x2 = endX(part);
    if (x2 < 0 || x1 > w) continue;
    const { x, room } = textIn(part, w);
    const words = clipped(c, part.name, room);
    if (kind === "chord" && words !== part.name) {
      // Part of a chord's name is another chord: with no room for it, a plain band.
      c.fillStyle = colors.panel2;
      c.fillRect(x1, y + 1, x2 - x1, LANE - 3);
      continue;
    }
    const own = colors[`part-${part.color}`];
    c.fillStyle = own ?? (kind === "note" ? colors.panel2 : colors.line);
    c.globalAlpha = own ? 0.45 : 1;
    c.beginPath();
    const right = w - x2 + 2;
    c.roundRect(x1, y + 1, Math.max(2, x2 - x1 - 2), LANE - 3, [corner(top, x1), corner(top, right), corner(bottom, right), corner(bottom, x1)]);
    c.fill();
    c.globalAlpha = 1;
    c.fillStyle = colors.ink;
    c.fillText(words, x, y + LANE / 2);
  }
}
// As much of a text as there is room for.
function clipped(c, words, room) {
  if (c.measureText(words).width <= room) return words;
  let n = words.length;
  while (n && c.measureText(words.slice(0, n) + "\u2026").width > room) n--;
  return n ? words.slice(0, n) + "\u2026" : "";
}
// The marks with a line on the waveform: of measures too close together, every second one,
// fourth..., counted from their section; beats where they are apart enough.
export function seenMarks() {
  const apart = (measures()?.length ?? Infinity) * st.view.pps;
  const every = Math.max(1, 2 ** Math.ceil(Math.log2(5 / apart)));
  let i = 0;
  return st.marks.filter((m) => (m.kind === "section" ? ((i = 0), true) : m.kind === "measure" ? ++i % every === 0 : m.kind === "beat" && beatsSeen(apart)));
}
const beatsSeen = (apart) => apart / st.metro.beats >= 7;
// Their lines, with a handle on the times; paler, the beats worked out between them.
function drawMarks(c, w, h) {
  const line = (t, alpha, wide) => {
    const x = Math.round(xAt(t));
    if (x < -5 || x > w + 5) return;
    c.globalAlpha = alpha;
    c.fillRect(x, RULER, wide, h - RULER);
    return x;
  };
  c.fillStyle = colors.muted;
  const own = measures();
  if (own && beatsSeen(own.length * st.view.pps)) for (const beat of marked().beats) if (beat.between) line(beat.at, 0.22, 1);
  for (const m of seenMarks()) {
    const x = line(m.t, { section: 1, measure: 0.65, beat: 0.4 }[m.kind], m.kind === "section" ? 2 : 1);
    if (x === undefined) continue;
    const half = m.kind === "beat" ? 2.5 : 4;
    c.beginPath();
    c.moveTo(x - half, RULER - half * 1.5);
    c.lineTo(x + half + 1, RULER - half * 1.5);
    c.lineTo(x + 0.5, RULER);
    c.fill();
  }
  c.globalAlpha = 1;
}

/* ---------- The piano roll ---------- */

// The first note sounding at some time in [t0, t1] for which `pick` returns
// true, going through them in order. The notes are sorted by start and
// none is longer than st.longest, so a binary search skips those before.
export function findNote(t0, t1, pick) {
  const notes = st.notes;
  const from = t0 - st.longest;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < from) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < notes.length && notes[i].start <= t1; i++) if (notes[i].end >= t0 && pick(notes[i])) return notes[i];
  return null;
}

// The rows: where the music is, a couple of keys either side, at least two
// octaves. Every note of a MIDI or score file; of the notes heard in a recording
// the 2nd to the 98th percentile, so a few stray ones don't squeeze every row.
let fitted = null;
export function fitRoll() {
  const shift = semitones();
  if (fitted === `${versions.notes}|${shift}`) return;
  fitted = `${versions.notes}|${shift}`;
  const pitches = st.all.map((n) => n.pitch + shift).sort((a, b) => a - b);
  let lo = 48;
  let hi = 72;
  if (pitches.length) {
    const at = (q) => pitches[Math.min(pitches.length - 1, Math.floor(q * pitches.length))];
    const all = pitches.length <= 40 || st.midi || !!(st.score && st.placed);
    lo = all ? pitches[0] : at(0.02);
    hi = all ? pitches.at(-1) : at(0.98);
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
// Whether a note is shown as a guitar's; and its colour: its hand's, or blue.
export const onGuitar = (n) => partOf(st.own) === "tab" || (partOf(st.own) === "both" && !!n.guitar);
const tone = (n) => (onGuitar(n) ? "accent" : HAND[n.hand ?? "R"]);

// How long before a key is struck again it goes dark, in the song's time:
// a moment at any speed, so a repeated note is seen as two.
const restrike = () => 0.07 * st.rate;
const EARLY = 0.15; // seconds a key may come before its note
function brighten(c, x, y, w, h, r, name) {
  c.save();
  c.shadowColor = colors[name];
  c.shadowBlur = 6;
  c.fillStyle = colors[name];
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
  c.shadowBlur = 0;
  c.fillStyle = "rgba(255,255,255,.22)";
  c.fill();
  c.restore();
}
// The keys as they are now, for either roll: `sounding`, key -> the colour of the hand playing it
// (one struck again in a moment lets go first); `pressing`, key -> the finger on it; `hits`, key ->
// the hand's colour, the keys played on a MIDI keyboard as the song has them, or is about to: their
// notes are brighter while held.
let sounding = new Map();
let pressing = new Map();
export let hits = new Map();
function readKeys(now, shift) {
  [sounding, pressing, hits] = [new Map(), new Map(), new Map()];
  const fingers = fingering();
  const again = new Set();
  findNote(now, now + Math.max(restrike(), EARLY), (n) => {
    const k = Math.round(n.pitch + shift);
    if (n.start > now) {
      if (played.has(k)) hits.set(k, tone(n));
      if (n.start <= now + restrike()) again.add(k);
    } else if (now < n.end) {
      sounding.set(k, tone(n));
      if (fingers?.has(n)) pressing.set(k, fingers.get(n));
    }
  });
  for (const k of again) sounding.delete(k), pressing.delete(k);
  for (const [k, name] of sounding) if (played.has(k)) hits.set(k, name);
}
// A key being played takes its hand's colour, the same as its notes; the hovered key is grey.
const keyLight = (k) => (hits.has(k) ? colors[hits.get(k)] : played.has(k) ? colors.accent : sounding.has(k) ? colors[sounding.get(k)] : k === hover.key ? colors["hover-key"] : null);

// The vertical piano roll: its notes' layer, then the play head and the
// keyboard, which lights the keys being played.
export function drawRoll(now) {
  if (roll.classList.contains("hidden")) return;
  if (st.rollDir === "h") return drawFalling(now);
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const row = h / (high - low + 1);
  const top = (p) => (high - p) * row;
  const shift = semitones();
  const key = `${versions.notes}|${low}|${high}|${shift}|${st.view.start}|${st.view.pps}|${versions.marks}`;
  c.drawImage(layer("roll", w, h, key, (o) => drawRollLayer(o, w, h, row, top, shift)), 0, 0, w, h);
  c.save();
  c.beginPath();
  c.roundRect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h, [0, 14, 14, 0]);
  c.clip();
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(xAt(now)) - 1, 0, 2, h);
  c.restore();
  readKeys(now, shift);
  if (hits.size) {
    const pad = row > 6 ? 1 : 0;
    const nh = Math.max(2, row - 2 * pad);
    c.save();
    c.beginPath();
    c.rect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h);
    c.clip();
    findNote(now, now + EARLY, (n) => {
      if (hits.has(Math.round(n.pitch + shift)) && now < n.end)
        brighten(c, xAt(n.start), top(n.pitch + shift) + pad, Math.max(3, (n.end - n.start) * st.view.pps), nh, Math.min(4, nh / 2), tone(n));
    });
    c.restore();
  }
  c.save();
  c.beginPath();
  c.roundRect(0, 0, KEYS_W, h, [14, 0, 0, 14]);
  c.clip();
  drawKeyboard(c, h, row, top);
  c.restore();
}

// The vertical roll's card and the notes in view, each named when it fits.
function drawRollLayer(c, w, h, row, top, shift) {
  const { low, high } = rollRange;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = colors.line;
  c.fillRect(KEYS_W, 0, KEYS_GAP, h);
  c.beginPath();
  c.roundRect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h, [0, 14, 14, 0]);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, h);
  // Rails: a faint line between every two keys' rows.
  c.fillStyle = colors.rail;
  for (let k = low; k < high; k++) c.fillRect(0, Math.round(top(k)), w, 1);
  // The bars, numbered, where the song has them.
  c.font = "10px system-ui, sans-serif";
  c.textBaseline = "top";
  // (Every bar's line while they are 6 px apart, a number where there's room.)
  const bars = songBars();
  const apart = bars.length > 1 ? ((bars.at(-1) - bars[0]) / (bars.length - 1)) * st.view.pps : 0;
  const every = Math.max(1, 2 ** Math.ceil(Math.log2(28 / (apart || 1))));
  bars.forEach((bar, i) => {
    const x = Math.round(xAt(bar));
    if (x < KEYS_W || x > w || (apart < 6 && i % every)) return;
    c.fillStyle = colors.line;
    c.fillRect(x, 0, 1, h);
    if (i % every) return;
    c.fillStyle = colors.muted;
    c.fillText(String(i + 1), x + 4, 3);
  });
  const pad = row > 6 ? 1 : 0;
  c.font = `600 ${clamp(Math.floor(row) - 2, 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "middle";
  findNote(tAt(KEYS_W), tAt(w), (n) => {
    const pitch = n.pitch + shift;
    if (pitch < low - 0.5 || pitch > high + 0.5) return;
    const x = xAt(n.start);
    const nw = Math.max(3, (n.end - n.start) * st.view.pps);
    const y = top(pitch) + pad;
    const nh = Math.max(2, row - 2 * pad);
    const name = tone(n);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nh / 2));
    c.fill();
    if (row >= 11 && nw >= 26) {
      c.fillStyle = colors[name + "-ink"];
      c.fillText(noteName(Math.round(pitch)), x + 4, y + nh / 2 + 0.5);
    }
  });
}

// The finger on a key being pressed, in the middle of (x, y).
const fingerSize = (room) => clamp(Math.floor(room * 0.75), 9, 15);
function writeFinger(c, k, x, y, room) {
  c.save();
  c.fillStyle = colors[sounding.get(k) + "-ink"];
  c.font = `700 ${fingerSize(room)}px system-ui, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(pressing.get(k), x, y + 0.5);
  c.restore();
}

// The keyboard, drawn like a piano turned on its side: white keys all the
// same size, seven to an octave, black keys shorter on top, each on its
// notes' row. A key being played lights up in its
// hand's colour, the hovered key too: the whole key, in its own shape.
const WHITE_AT = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 }; // C D E F G A B
function drawKeyboard(c, h, row, top) {
  const { low, high } = rollRange;
  const blackW = Math.round(KEYS_W * 0.6);
  // Written last, the lowest key first: on thin keys a number that would touch another goes beside it.
  const written = [];
  const fingerOn = (k, x, y, room) => written.push({ k, x, y, room, size: fingerSize(room) });
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, 0, KEYS_W, h);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    // The seven white keys share their octave's twelve rows equally.
    const pc = k % 12;
    const white = 12 / 7;
    const bottom = top(k - pc) + row - WHITE_AT[pc] * white * row;
    const upper = bottom - white * row;
    const lit = keyLight(k);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(0, Math.round(upper), KEYS_W - 1, Math.round(bottom) - Math.round(upper));
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(0, Math.round(upper), KEYS_W, 1);
    if (pressing.has(k)) fingerOn(k, KEYS_W - 6, (upper + bottom) / 2, bottom - upper);
    else if (k % 12 === 0 && row >= 5) {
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
    const lit = keyLight(k);
    if (lit) {
      // Lit inside its dark edge, thinner on a thin key, so it still reads as a black key.
      const edge = Math.min(1.5, row / 6);
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(0, top(k) + edge, blackW - 1, row - 2 * edge, [0, 2, 2, 0]);
      c.fill();
      if (pressing.has(k)) fingerOn(k, row < 11 ? blackW + 5 : blackW - 8, top(k) + row / 2, row); // beside a key too thin for it
    }
  }
  written.sort((a, b) => a.k - b.k);
  written.forEach((one, i) => {
    const free = (x) => written.slice(0, i).every((o) => Math.abs(o.x - x) >= one.size * 0.7 || Math.abs(o.y - one.y) >= one.size * 0.8);
    one.x = [one.x, KEYS_W - 6, blackW + 5].find(free) ?? one.x;
    writeFinger(c, one.k, one.x, one.y, one.room);
  });
}

// The horizontal piano roll: the keyboard along the bottom and the notes
// falling onto it. White keys all the same width, black keys narrower on
// their boundary, and every note exactly as wide as its key. Now is the
// bottom of the notes' card; time runs up at the waveform's scale, so
// its zoom sets the speed, but never more than FALL_SECONDS at once.
const FALL_SECONDS = 4; // the most time the falling notes show ahead
export const fallPps = (hit) => Math.max(st.view.pps, hit / FALL_SECONDS);
const BLACK_W = 0.6; // a black key's width, in white keys
const keysH = () => clamp(Math.round(roll.clientHeight * 0.24), 72, 130);
// The keys' places, worked out again only when the range or the size changes.
let geometry = { key: null };
export function fallGeometry() {
  const { low, high } = rollRange;
  const cw = roll.clientWidth;
  const ch = roll.clientHeight;
  const key = `${low}|${high}|${cw}|${ch}`;
  if (geometry.key === key) return geometry;
  const whites = [];
  for (let k = low; k <= high; k++) if (!isBlackKey(k)) whites.push(k);
  const W = cw / whites.length;
  const keyTop = ch - keysH();
  const hit = keyTop - KEYS_GAP; // the bottom of the notes' card: now
  const blackH = Math.round((ch - keyTop) * 0.6);
  // A key's left edge and width.
  const boxes = new Map();
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) boxes.set(k, { x: whites.indexOf(k) * W, w: W });
    else boxes.set(k, { x: (whites.indexOf(k - 1) + 1) * W - (W * BLACK_W) / 2, w: W * BLACK_W });
  }
  const box = (k) => boxes.get(k);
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
  return (geometry = { key, W, hit, keyTop, blackH, box, keyAt });
}
function drawFalling(now) {
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const { W, hit, keyTop, blackH, box } = fallGeometry();
  const pps = fallPps(hit);
  const yAt = (t) => hit - (t - now) * pps;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = colors.line;
  c.fillRect(0, hit, w, KEYS_GAP);
  c.save();
  c.beginPath();
  c.roundRect(0, 0, w, hit, [14, 14, 0, 0]);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, hit);
  // Rails: a faint line between every two white keys.
  c.fillStyle = colors.rail;
  for (let x = W; x < w - 1; x += W) c.fillRect(Math.round(x), 0, 1, hit);
  c.fillStyle = colors.line;
  for (const bar of songBars()) if (bar > now && yAt(bar) > 0) c.fillRect(0, Math.round(yAt(bar)), w, 1); // the bars
  const shift = semitones();
  const t1 = now + hit / pps;
  readKeys(now, shift);
  c.font = `600 ${clamp(Math.floor(W / 2.6), 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "bottom";
  c.textAlign = "center";
  // White keys' notes first, so a black key's notes sit on top where they meet.
  const shown = [];
  findNote(now, t1, (n) => {
    const p = Math.round(n.pitch + shift);
    if (p >= low && p <= high) shown.push(n);
  });
  shown.sort((m, n) => isBlackKey(Math.round(m.pitch + shift)) - isBlackKey(Math.round(n.pitch + shift)));
  for (const n of shown) {
    const k = Math.round(n.pitch + shift);
    const name = tone(n);
    const r = box(k);
    const x = r.x + 1;
    const nw = Math.max(2, r.w - 2);
    const y = yAt(n.end);
    const nh = Math.max(3, (n.end - n.start) * pps);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nw / 2));
    c.fill();
    if (hits.has(k) && n.start <= now + EARLY) brighten(c, x, y, nw, nh, Math.min(4, nw / 2), name);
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
  c.roundRect(0, keyTop, w, kh, [0, 0, 14, 14]);
  c.clip();
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, keyTop, w, kh);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    const r = box(k);
    const lit = keyLight(k);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(Math.round(r.x) + 1, keyTop, Math.round(r.x + r.w) - Math.round(r.x) - 1, kh);
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(Math.round(r.x), keyTop, 1, kh);
    if (pressing.has(k)) writeFinger(c, k, r.x + W / 2, h - 12, W);
    else if (k % 12 === 0 && W >= 14) {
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
    const lit = keyLight(k);
    if (lit) {
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(r.x + 1, keyTop, r.w - 2, blackH - 1, [0, 0, 2, 2]);
      c.fill();
      if (pressing.has(k)) writeFinger(c, k, r.x + r.w / 2, keyTop + blackH - 11, r.w);
    }
  }
  c.restore();
}

/* ---------- The whole song's strip ---------- */

// The whole-song strip doesn't follow the play head: it is painted again
// only when the view, the loop or its size changes.
let overKey = null;
// With the waveform hidden it has the times along its top, the loop's A and B and the play head.
export function drawOver(now) {
  const { c, w, h, fresh } = size(over);
  const v1 = tAt(viewWidth());
  const top = shows("wave") ? 0 : RULER;
  const head = !top || !st.duration ? -1 : Math.round((now / st.duration) * w);
  const key = `${w}|${h}|${versions.theme}|${versions.song}|${st.view.start}|${v1}|${st.loop.a}|${st.loop.b}|${st.loop.on}|${top}|${head}|${versions.marks}`;
  if (key === overKey && !fresh) return;
  overKey = key;
  if (top) {
    c.fillStyle = colors.panel;
    c.fillRect(0, 0, w, h);
  }
  c.drawImage(layer("over", w, h, `${versions.song}|${top}`, (o) => drawOverLayer(o, w, h, top)), 0, 0, w, h);
  if (!st.peaks) return;
  const sx = (t) => (t / st.duration) * w;
  if (loopReady()) {
    c.fillStyle = loopColor() ?? colors["loop-edge"];
    c.globalAlpha = top && !st.loop.on ? 0.16 : 0.35; // paler when off, as on the waveform
    c.fillRect(sx(st.loop.a), top, sx(st.loop.b) - sx(st.loop.a), h - top);
    c.globalAlpha = 1;
  }
  if (top) drawEdges(c, h, sx);
  if (head >= 0) {
    c.fillStyle = colors.ink;
    c.fillRect(clamp(head - 1, 0, w - 2), 0, 2, h);
  }
  // The view may reach past the song's end: its frame stays whole, inside the strip.
  const x0 = clamp(sx(st.view.start), 0, w - 6);
  const x1 = Math.min(sx(v1), w);
  c.strokeStyle = colors.accent;
  c.lineWidth = 2;
  // Rounded like the strip's own corners, so its frame is whole at both ends.
  c.beginPath();
  c.roundRect(x0 + 1, top + 1, Math.max(4, x1 - x0 - 2), h - top - 2, 7);
  c.stroke();
}

// The whole song's waveform, the loudest sample per pixel column, as one shape.
function drawOverLayer(c, w, h, top) {
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, h);
  if (!st.peaks) return;
  if (top) {
    // The whole song's times, as on the waveform's ruler.
    const pps = w / st.duration;
    const step = tickStep(pps);
    c.font = "11px system-ui, sans-serif";
    c.textBaseline = "middle";
    for (let t = 0; t < st.duration; t += step) {
      const x = Math.round(t * pps) + 0.5;
      c.fillStyle = colors.line;
      c.fillRect(x, 0, 1, top);
      c.fillStyle = colors.muted;
      c.fillText(step < 1 ? fmt(t) : fmt(t, false), x + 4, top / 2);
    }
    c.translate(0, top);
    h -= top;
  }
  const nb = st.peaks.length / 2;
  const per = nb / w;
  c.fillStyle = colors.wave;
  c.beginPath();
  for (let x = 0; x < w; x++) {
    let hi = 0;
    for (let b = Math.floor(x * per); b < Math.min(nb, Math.floor((x + 1) * per)); b++) hi = Math.max(hi, st.peaks[2 * b + 1], -st.peaks[2 * b]);
    c.rect(x, h / 2 - (hi * h) / 2.2, 1, Math.max(1, (hi * h) / 1.1));
  }
  c.fill();
}
