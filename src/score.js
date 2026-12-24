// A score for a song: reading a MIDI file's notes, and placing them on the
// recording. The score knows which notes are played, not when this pianist
// plays them; the note model's grid (notes.js) is a poor judge of the first
// and a good witness of the second. So the two are lined up (dynamic time
// warping, score against grid, about ten steps a second), then each chord
// is moved to where the model heard its keys struck. Pure.

import { FRAME_HOP, frameTime, HOP, KEPT, KEYS, LOWEST, RATE, tempoOf } from "./notes.js";

/** @typedef {{ start: number, end: number, ring: number, pitch: number, amplitude: number, track: number, tick: number, ticks: number, channel: number, guitar: boolean }} ScoreNote times in seconds; `ring`: when its sound stops (the sustain pedal can hold it past `end`); `tick`, `ticks`: its start and length in the file's own ticks; `guitar`: played on one, by the file's own instruments */

const GUITARS = [24, 25, 26, 27, 28, 29, 30, 31]; // General MIDI's programs

/** Whether these bytes are a Standard MIDI File. @param {Uint8Array} bytes */
export const isMidi = (bytes) => bytes.length > 14 && bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64;

/**
 * The notes of a Standard MIDI File (format 0 or 1), in seconds by its own
 * tempo, sorted by start then pitch. Drums (channel 10) are left out. A
 * note let go with the sustain pedal down rings until the pedal comes up
 * or its key is struck again.
 * @param {Uint8Array} bytes
 * @returns {ScoreNote[]}
 */
export const parseMidi = (bytes) => readMidi(bytes).notes;

/**
 * A Standard MIDI File's notes (see `parseMidi`) and where its bars start,
 * in seconds, by its time signatures (4/4 where it has none); and how it
 * counts time, for engrave.js: `division` (ticks in a quarter note),
 * `meters` (its time signatures) and `bpm` (its first tempo).
 * @param {Uint8Array} bytes
 * @returns {{ notes: ScoreNote[], bars: number[], division: number, meters: { tick: number, beats: number, unit: number }[], bpm: number }}
 */
export function readMidi(bytes) {
  if (!isMidi(bytes)) throw new Error("Not a MIDI file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error("MIDI files timed in frames aren't read");
  const tempos = [{ tick: 0, us: 500000 }]; // microseconds per beat, from each tick on
  const meters = [{ tick: 0, bar: division * 4, beats: 4, unit: 4 }]; // ticks in a bar, from each tick on
  let last = 0; // the last tick of any track
  const raw = []; // notes in ticks
  const programs = new Map(); // per channel, its instrument
  const pedals = new Map(); // per channel, the ticks the sustain pedal goes down and up at, in turn
  let at = 8 + view.getUint32(4);
  for (let track = 0; at + 8 <= bytes.length; track++) {
    const length = view.getUint32(at + 4);
    const isTrack = bytes[at] === 0x4d && bytes[at + 1] === 0x54 && bytes[at + 2] === 0x72 && bytes[at + 3] === 0x6b;
    let p = at + 8;
    const stop = Math.min(bytes.length, p + length);
    at = stop;
    if (!isTrack) continue;
    const number = () => {
      let v = 0;
      while (p < stop) {
        const b = bytes[p++];
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return v;
    };
    const open = new Map(); // the notes sounding, by channel and key
    let tick = 0;
    let status = 0;
    while (p < stop) {
      tick += number();
      if (bytes[p] & 0x80) status = bytes[p++];
      if (status === 0xff) {
        const type = bytes[p++];
        const size = number();
        if (type === 0x51 && size === 3) tempos.push({ tick, us: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
        if (type === 0x58 && size >= 2 && bytes[p]) meters.push({ tick, bar: (division * 4 * bytes[p]) / 2 ** bytes[p + 1], beats: bytes[p], unit: 2 ** bytes[p + 1] });
        p += size;
      } else if (status === 0xf0 || status === 0xf7) {
        p += number();
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const a = bytes[p++];
        const b = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[p++];
        if (kind === 0xc0) programs.set(channel, a);
        if (kind === 0xb0 && a === 64) {
          const turns = pedals.get(channel) ?? pedals.set(channel, []).get(channel);
          if (b >= 64 !== (turns.length % 2 === 1)) turns.push(tick);
        }
        if (channel === 9 || (kind !== 0x90 && kind !== 0x80)) continue;
        const id = channel * 128 + a;
        if (kind === 0x90 && b > 0) {
          const note = { tick, end: -1, pitch: a, velocity: b, track, channel, guitar: GUITARS.includes(programs.get(channel)) };
          raw.push(note);
          if (!open.has(id)) open.set(id, []);
          open.get(id).push(note);
        } else {
          const note = open.get(id)?.shift();
          if (note) note.end = tick;
        }
      }
    }
    for (const notes of open.values()) for (const note of notes) note.end = tick;
    last = Math.max(last, tick);
  }
  tempos.sort((a, b) => a.tick - b.tick);
  // Seconds at each tempo change, then at any tick.
  let seconds = 0;
  for (let i = 0; i < tempos.length; i++) {
    if (i) seconds += ((tempos[i].tick - tempos[i - 1].tick) * tempos[i - 1].us) / division / 1e6;
    tempos[i].at = seconds;
  }
  const timeOf = (tick) => {
    let i = tempos.length - 1;
    while (i > 0 && tempos[i].tick > tick) i--;
    return tempos[i].at + ((tick - tempos[i].tick) * tempos[i].us) / division / 1e6;
  };
  // Where each note's sound stops. (Tracks follow one another in the file,
  // so the pedals are in tick order only per track: sorted here.)
  for (const turns of pedals.values()) turns.sort((a, b) => a - b);
  const notes = raw.filter((n) => n.end > n.tick).sort((a, b) => a.tick - b.tick);
  const next = new Map(); // per channel and key, when it is struck next
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    const id = n.channel * 128 + n.pitch;
    const turns = pedals.get(n.channel) ?? [];
    let down = 0;
    while (down < turns.length && turns[down] <= n.end) down++; // the turns up to its end: an odd count is pedal down
    n.ring = down % 2 === 1 ? Math.min(turns[down] ?? Infinity, next.get(id) ?? Infinity) : n.end;
    if (n.ring === Infinity || n.ring < n.end) n.ring = n.end;
    next.set(id, n.tick);
  }
  // The bars: from each time signature on, one every so many ticks.
  meters.sort((a, b) => a.tick - b.tick);
  const bars = [];
  for (let i = 0; i < meters.length; i++) {
    const until = meters[i + 1]?.tick ?? last + 1;
    for (let tick = meters[i].tick; tick < until && bars.length < 5000; tick += Math.max(1, meters[i].bar)) bars.push(timeOf(tick));
  }
  return {
    notes: notes
      .map((n) => ({ start: timeOf(n.tick), end: timeOf(n.end), ring: timeOf(n.ring), pitch: n.pitch, amplitude: n.velocity / 127, track: n.track, tick: n.tick, ticks: n.end - n.tick, channel: n.channel, guitar: n.guitar }))
      .sort((a, b) => a.start - b.start || a.pitch - b.pitch),
    bars,
    division,
    // (A time signature at tick 0 takes the place of the 4/4 assumed.)
    meters: meters.filter((m, i) => meters[i + 1]?.tick !== m.tick),
    bpm: 6e7 / (tempos.findLast((t) => t.tick === 0) ?? tempos[0]).us,
  };
}

/**
 * Whether a MIDI file was played in with no tempo set: it says 120, as every
 * such file does, and most notes start off its beats' twelfths (sixteenths
 * and triplets). Its ticks then count no beat.
 */
export function untimed(notes, division, bpm) {
  const twelfth = division / 12;
  const off = notes.filter((n) => Math.abs(n.tick / twelfth - Math.round(n.tick / twelfth)) * twelfth > 1);
  return bpm === 120 && off.length > notes.length / 2;
}

/** The tempo the notes are played at, found as in a recording (0: none). @param {ScoreNote[]} notes */
export function tempoPlayed(notes) {
  const frames = Math.ceil(frameAt(notes.at(-1).start)) + 1;
  const onset = new Float32Array(frames * KEYS);
  for (const n of notes) {
    const k = n.pitch - LOWEST;
    if (k >= 0 && k < KEYS) onset[Math.floor(frameAt(n.start)) * KEYS + k] = 1;
  }
  return tempoOf(onset, frames);
}

/**
 * Sets `hand` on a score's notes from its tracks, when it has exactly two
 * with notes: the higher one is the right hand. Returns whether it did.
 * @param {(ScoreNote & { hand?: "L" | "R" })[]} notes
 */
export function handsFromTracks(notes) {
  const tracks = new Map();
  for (const n of notes) {
    const t = tracks.get(n.track) ?? { sum: 0, count: 0 };
    t.sum += n.pitch;
    t.count++;
    tracks.set(n.track, t);
  }
  if (tracks.size !== 2) return false;
  const [a, b] = [...tracks.entries()].map(([track, t]) => ({ track, mean: t.sum / t.count }));
  const right = a.mean >= b.mean ? a.track : b.track;
  for (const n of notes) n.hand = n.track === right ? "R" : "L";
  return true;
}

const BIN = 8; // grid frames per alignment step (93 ms)
const STEP = (BIN * FRAME_HOP) / RATE; // and a step in seconds, for the score
const RING = 1.2; // seconds a score note takes to fade to its floor, like a piano's
const FLOOR = 0.3;
const WAIT = 0.2; // what a step costs that moves along only the score or only the recording
const REACH = 70; // frames either side (0.8 s) a chord may be moved to its onsets
const JUMP = 0.005; // what a frame of difference between two chords' moves costs, in onsets
const HEARD = 0.25; // the onsets a chord needs, on average, to count as heard
const CHORD = 0.03; // seconds: score notes starting this close are one chord
const STRETCHES = [1, 2, 0.5]; // the score's own speed, then half and double: lined up at whichever fits best
const SURE = 0.9; // the part of the notes heard that settles it: the score is this recording's
const ORDER = 0.03; // else, how much better than played backwards it must fit
const MAX_CELLS = 8e6; // the most cells the alignment fills (at the score's own speed); longer songs take coarser steps

// The grid frame (with a fraction) at `seconds`: frameTime's inverse.
function frameAt(seconds) {
  const sample = seconds * RATE;
  const window = Math.max(0, Math.floor(sample / HOP)); // window w's kept frames start at sample w * HOP
  const inWindow = Math.min(KEPT - 1e-6, Math.max(0, (sample - window * HOP) / FRAME_HOP));
  return window * KEPT + inWindow;
}
const timeAt = (frame) => {
  const whole = Math.floor(frame);
  return frameTime(whole) + (frame - whole) * (FRAME_HOP / RATE);
};

// Rows of KEYS values scaled to length 1 (rows of silence stay 0).
function unit(rows, count) {
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = 0; k < KEYS; k++) sum += rows[i * KEYS + k] ** 2;
    if (sum < 1e-9) continue;
    const scale = 1 / Math.sqrt(sum);
    for (let k = 0; k < KEYS; k++) rows[i * KEYS + k] *= scale;
  }
  return rows;
}

/**
 * The semitones to move the score by so its keys are the recording's (a
 * score may be written in another key): the shift, up to an octave either
 * way, at which how much each key is used agrees best.
 * @param {ScoreNote[]} score @param {Float32Array} note the grid's activations @param {number} frames
 */
export function transposition(score, note, frames) {
  const heard = new Float64Array(KEYS);
  for (let t = 0; t < frames; t += 4) for (let k = 0; k < KEYS; k++) heard[k] += note[t * KEYS + k];
  const written = new Float64Array(128);
  for (const n of score) written[n.pitch] += n.end - n.start;
  let best = 0;
  let most = -1;
  for (let shift = -12; shift <= 12; shift++) {
    let dot = 0;
    let a = 0;
    let b = 0;
    for (let k = 0; k < KEYS; k++) {
      const w = written[k + LOWEST - shift] ?? 0;
      dot += w * heard[k];
      a += w * w;
      b += heard[k] * heard[k];
    }
    // Staying in the written key wins a near tie.
    const likeness = dot / (Math.sqrt(a * b) || 1) - Math.abs(shift) * 0.002;
    if (likeness > most) [most, best] = [likeness, shift];
  }
  return best;
}

/**
 * The cheapest way through a score and a recording (its `m` steps of keys in
 * `A`), counting `step` seconds of the score as one of the recording's steps:
 * for each of the score's `n` steps, the mean of the recording's is `sum` / `count`.
 */
function lineUp(score, shift, A, m, step) {
  const first = score[0].start;
  const length = score.reduce((most, n) => Math.max(most, n.end), 0) - first;
  const n = Math.max(2, Math.ceil(length / step) + 1); // the score's steps
  // The score: each note loud at its start, fading while held.
  const S = new Float32Array(n * KEYS);
  for (const s of score) {
    const k = s.pitch + shift - LOWEST;
    if (k < 0 || k >= KEYS) continue;
    const from = Math.floor((s.start - first) / step);
    const to = Math.min(n - 1, Math.max(from, Math.ceil((s.end - first) / step) - 1));
    for (let i = from; i <= to; i++) S[i * KEYS + k] = Math.max(S[i * KEYS + k], Math.max(FLOOR, 1 - ((i - from) * step) / RING));
  }
  unit(S, n);

  // The cheapest way through: the whole score, against any stretch of the
  // recording (it may start late and end early there).
  const back = new Uint8Array(n * m); // 0 both moved, 1 the score only, 2 the recording only
  let before = new Float32Array(m);
  let row = new Float32Array(m);
  // A score step has few keys down: only those count in how alike two steps are.
  const keys = [];
  for (let i = 0; i < n; i++) {
    const down = [];
    for (let k = 0; k < KEYS; k++) if (S[i * KEYS + k] > 0) down.push(k);
    keys.push(down);
  }
  const cost = (i, j) => {
    let dot = 0;
    const a = j * KEYS;
    const s = i * KEYS;
    for (const k of keys[i]) dot += S[s + k] * A[a + k];
    return 1 - dot;
  };
  for (let j = 0; j < m; j++) before[j] = cost(0, j);
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const c = cost(i, j);
      let least = before[j] + WAIT;
      let way = 1;
      if (j > 0) {
        if (before[j - 1] <= least) [least, way] = [before[j - 1], 0];
        if (row[j - 1] + WAIT < least) [least, way] = [row[j - 1] + WAIT, 2];
      }
      row[j] = least + c;
      back[i * m + j] = way;
    }
    [before, row] = [row, before];
  }
  let j = 0;
  for (let x = 1; x < m; x++) if (before[x] < before[j]) j = x;
  const fit = 1 - before[j] / n;
  // Back along it: the recording's step for each of the score's (the mean, where several).
  const sum = new Float64Array(n);
  const count = new Uint32Array(n);
  for (let i = n - 1; ; ) {
    sum[i] += j;
    count[i]++;
    if (i === 0) break;
    const way = back[i * m + j];
    if (way !== 2) i--;
    if (way !== 1) j--;
    if (j < 0) j = 0;
  }
  return { fit, sum, count, n, step };
}

const backwards = (score) => {
  const end = score.reduce((most, n) => Math.max(most, n.end), 0);
  return score.map((n) => ({ ...n, start: end - n.end, end: end - n.start })).sort((a, b) => a.start - b.start);
};

/**
 * The score's notes placed on the recording: its grid of `frames` frames
 * (note and onset activations, as grid.rows gives them). Returns the notes
 * in the recording's seconds, sorted by start then pitch, each keeping the
 * score's other fields, and how well it went: `shift` (semitones the score
 * was moved), `heard` (the part of the notes whose onset the model heard
 * where the score put them), `fit` (0 to 1, how alike the two are along the
 * way) and `poor` (it isn't this recording's score, or is placed wrongly), and
 * `bars`: the score's bar starts, in the recording's seconds.
 * @param {ScoreNote[]} score sorted by start
 * @param {number[]} [bars] the score's bar starts, in its own seconds
 * @param {Float32Array} note @param {Float32Array} onset @param {number} frames
 */
export function alignScore(score, note, onset, frames, bars = []) {
  if (!score.length || frames < BIN * 4) return { notes: [], shift: 0, heard: 0, fit: 0, poor: true, bars: [] };
  const shift = transposition(score, note, frames);
  const first = score[0].start;
  const length = score.reduce((most, n) => Math.max(most, n.end), 0) - first;
  // Coarser steps for a long song, the same for both.
  let bin = BIN;
  while ((frames / bin) * (length / ((bin * FRAME_HOP) / RATE)) > MAX_CELLS) bin *= 2;
  const m = Math.floor(frames / bin); // the recording's steps

  // The recording, step by step: each key's mean activation.
  const A = new Float32Array(m * KEYS);
  for (let j = 0; j < m; j++) {
    for (let r = j * bin; r < (j + 1) * bin; r++) for (let k = 0; k < KEYS; k++) A[j * KEYS + k] += note[r * KEYS + k];
  }
  unit(A, m);
  // The way through at each stretch. (A score much faster than the recording is
  // badly lined up at its own speed: the waits cost more than the wrong notes.)
  const ways = STRETCHES.map((stretch) => lineUp(score, shift, A, m, (STEP * bin) / BIN / stretch));
  const { fit, sum, count, n, step } = ways.reduce((best, way) => (way.fit > best.fit ? way : best));
  // The grid frame for a time in the score.
  const frameFor = (seconds) => {
    const x = Math.min(n - 1, Math.max(0, (seconds - first) / step));
    const i = Math.min(n - 2, Math.floor(x));
    const a = sum[i] / count[i];
    const b = sum[i + 1] / count[i + 1];
    return Math.min(frames - 1, Math.max(0, (a + (b - a) * (x - i) + 0.5) * bin));
  };

  // The chords (notes written together), each with where the way above puts it.
  const chords = [];
  for (let a = 0; a < score.length; ) {
    let b = a + 1;
    while (b < score.length && score[b].start - score[a].start <= CHORD) b++;
    chords.push({ from: a, to: b, time: score[a].start, at: Math.round(frameFor(score[a].start)) });
    a = b;
  }
  // That way is right to a few tenths of a second. Each chord is now moved,
  // by up to REACH frames, to where the model heard its keys struck: the
  // moves that find the most onsets, while keeping the chords in order and
  // changing little from one chord to the next (the best such, by dynamic
  // programming over every chord's possible moves).
  const moves = 2 * REACH + 1;
  const struck = (chord, frame) => {
    let sum = 0;
    for (let i = chord.from; i < chord.to; i++) {
      const k = score[i].pitch + shift - LOWEST;
      if (k < 0 || k >= KEYS) continue;
      let most = 0;
      for (let r = Math.max(0, frame - 1); r <= Math.min(frames - 1, frame + 1); r++) most = Math.max(most, onset[r * KEYS + k]);
      sum += most;
    }
    return sum / (chord.to - chord.from);
  };
  let best = new Float32Array(moves);
  let fresh = new Float32Array(moves);
  const came = new Int16Array(chords.length * moves);
  for (let c = 0; c < chords.length; c++) {
    const chord = chords[c];
    const before = chords[c - 1];
    for (let d = 0; d < moves; d++) {
      const frame = chord.at + d - REACH;
      let most = c ? -Infinity : 0;
      let from = d;
      if (c) {
        for (let e = 0; e < moves; e++) {
          if (before.at + e - REACH >= frame) break; // in order
          const value = best[e] - JUMP * Math.abs(d - e);
          if (value > most) [most, from] = [value, e];
        }
      }
      fresh[d] = most + (frame >= 0 && frame < frames ? struck(chord, frame) : 0);
      came[c * moves + d] = from - d;
    }
    [best, fresh] = [fresh, best];
  }
  let d = 0;
  for (let e = 1; e < moves; e++) if (best[e] > best[d]) d = e;
  for (let c = chords.length - 1; c >= 0; c--) {
    chords[c].frame = Math.min(frames - 1, Math.max(0, chords[c].at + d - REACH));
    d += came[c * moves + d];
  }
  // The grid frame for a time in the score, now from the chords either side.
  const frameOf = (seconds) => {
    let lo = 0;
    let hi = chords.length - 1;
    if (seconds <= chords[0].time) return Math.max(0, chords[0].frame - (frameFor(chords[0].time) - frameFor(seconds)));
    if (seconds >= chords[hi].time) return Math.min(frames - 1, chords[hi].frame + (frameFor(seconds) - frameFor(chords[hi].time)));
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (chords[mid].time <= seconds) lo = mid;
      else hi = mid;
    }
    const part = (seconds - chords[lo].time) / (chords[hi].time - chords[lo].time);
    return chords[lo].frame + (chords[hi].frame - chords[lo].frame) * part;
  };
  const placed = [];
  let heardCount = 0;
  for (const chord of chords) {
    if (struck(chord, chord.frame) >= HEARD) heardCount += chord.to - chord.from;
    const start = timeAt(chord.frame);
    for (let i = chord.from; i < chord.to; i++) {
      const s = score[i];
      placed.push({ ...s, start, end: Math.max(start + 0.06, timeAt(frameOf(s.end))), pitch: s.pitch + shift });
    }
  }
  placed.sort((x, y) => x.start - y.start || x.pitch - y.pitch);
  // A note ends by the time its key is struck again (a guitar's, its own).
  const next = new Map();
  for (let i = placed.length - 1; i >= 0; i--) {
    const p = placed[i];
    const key = p.guitar ? p.pitch + 128 : p.pitch;
    const later = next.get(key);
    if (later !== undefined && p.end > later) p.end = Math.max(p.start + 0.03, later);
    next.set(key, p.start);
  }
  const heard = heardCount / score.length;
  // Many of any score's notes are heard somewhere near, in the same key. But
  // another song's fit as well played backwards; this one's need their order.
  const poor = heard < SURE && fit - lineUp(backwards(score), shift, A, m, step).fit < ORDER;
  return { notes: placed, shift, heard, fit, poor, bars: bars.map((t) => timeAt(frameOf(t))).filter((t, i, all) => !i || t > all[i - 1]) };
}
