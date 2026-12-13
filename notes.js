// Around the note model (Basic Pitch, Spotify, Apache 2.0;
// models/basic-pitch.onnx): cutting a track's 22,050 Hz samples into the
// windows the model takes, putting its answers back together into one
// grid of activations (a row per frame, a column per piano key), and
// finding the notes in that grid. Pure; audio/note-worker.js holds the grid
// and features/notes.js runs the model in between.
//
// The note finding is ported line for line from the Python original
// (basic_pitch/note_creation.py: output_to_notes_polyphonic and
// get_infered_onsets; inference.py: the windows and unwrap_output), so its
// notes match the original's; see tests/unit/notes.test.mjs. Two things
// differ, on purpose:
//   - a frame's time comes from where its window starts (frameTime),
//     where the original corrects a uniform frame rate by a measured
//     offset; they agree within a few milliseconds;
//   - the "melodia trick" (notes found from what's left once the onsets'
//     notes are taken) visits the strongest remaining cell in one sorted
//     pass, where the original looks for it again in the whole grid each
//     time: the same cells in the same order, without the cost.

export const RATE = 22050; // the model hears this sample rate, mono
export const WINDOW = 43844; // samples per window (AUDIO_N_SAMPLES: 2 s less one hop)
export const FRAME_HOP = 256; // samples per frame, within a window
const WINDOW_FRAMES = 172; // frames the model answers per window
const OVERLAP_FRAMES = 30; // frames neighbouring windows share
export const OVERLAP = OVERLAP_FRAMES * FRAME_HOP; // samples they share
export const HOP = WINDOW - OVERLAP; // samples from one window to the next
const KEEP_FROM = OVERLAP_FRAMES / 2; // each window's answers kept: frames [15, 157)
export const KEPT = WINDOW_FRAMES - OVERLAP_FRAMES; // 142 frames per window
export const KEYS = 88; // columns: the piano's keys, A0 (MIDI 21) to C8
export const LOWEST = 21; // the first column's MIDI note number
const FPS = Math.floor(RATE / FRAME_HOP); // 86: the original's frame count per second
const ENERGY_TOLERANCE = 11; // frames under the threshold that end a note

/** @typedef {{ start: number, end: number, pitch: number, amplitude: number }} FrameNote */
/** @typedef {{ start: number, end: number, pitch: number, amplitude: number }} Note times in seconds */

/**
 * How many windows a track of `samples` samples at 22,050 Hz needs: the
 * first starts half an overlap before the track (padded with silence), the
 * last is padded at the end.
 * @param {number} samples
 */
export const windowCount = (samples) => Math.max(1, Math.ceil((samples + OVERLAP / 2) / HOP));

/**
 * The 22,050 Hz samples window `index` hears: [from, from + WINDOW), where
 * those before 0 or after the track are silence.
 * @param {number} index
 */
export const windowStart = (index) => index * HOP - OVERLAP / 2;

/**
 * How many frames the grid of a track of `samples` samples has (the
 * original trims its answers to this).
 * @param {number} samples
 */
export const framesFor = (samples) => Math.floor((samples * FPS) / RATE);

/**
 * The time of frame `frame` of the grid, in seconds from the track's first
 * sample: window floor(frame / KEPT) gave it, as its frame KEEP_FROM + the rest.
 * @param {number} frame
 */
export function frameTime(frame) {
  const window = Math.floor(frame / KEPT);
  const inWindow = KEEP_FROM + (frame - window * KEPT);
  return (windowStart(window) + inWindow * FRAME_HOP) / RATE;
}

// The grid keeps each activation (0 … 1) in 16 bits, half the memory of
// floats (an hour is about 110 MB) and still finding the same notes.
const LEVELS = 65535;

/**
 * The grid of one track: the model's note and onset activations (frames ×
 * KEYS each), filled window by window as the model's answers come in.
 * @param {number} samples the track's, at 22,050 Hz
 */
export function createGrid(samples) {
  const frames = framesFor(samples);
  const note = new Uint16Array(frames * KEYS);
  const onset = new Uint16Array(frames * KEYS);
  const done = new Uint8Array(windowCount(samples));
  const store = (to, values, at) => {
    for (let i = 0; i < values.length; i++) to[at + i] = Math.round(Math.min(1, Math.max(0, values[i])) * LEVELS);
  };
  const read = (from, frameFrom, frameTo) =>
    Float32Array.from(from.subarray(frameFrom * KEYS, frameTo * KEYS), (v) => v / LEVELS);
  return {
    frames,
    windows: done.length,
    /**
     * Takes in window `index`'s answers (WINDOW_FRAMES × KEYS each),
     * keeping their middle KEPT frames (unwrap_output).
     * @param {number} index @param {Float32Array} noteOut @param {Float32Array} onsetOut
     */
    put(index, noteOut, onsetOut) {
      const first = index * KEPT;
      const rows = Math.min(KEPT, frames - first);
      if (rows > 0) {
        const from = KEEP_FROM * KEYS;
        store(note, noteOut.subarray(from, from + rows * KEYS), first * KEYS);
        store(onset, onsetOut.subarray(from, from + rows * KEYS), first * KEYS);
      }
      done[index] = 1;
    },
    /** How many frames from the start are filled in (every window up to them done). */
    filled() {
      let n = 0;
      while (n < done.length && done[n]) n++;
      return Math.min(frames, n * KEPT);
    },
    /**
     * Frames [from, to) as floats, for findNotes.
     * @param {number} from @param {number} to
     */
    rows: (from, to) => ({ note: read(note, from, to), onset: read(onset, from, to) }),
  };
}

// The notes are found a part of the grid at a time (notesInPart), so
// they come in as the model goes, and the work is the same for each part
// however long the track: SEGMENT frames (30 s), each seen with MARGIN
// frames (8 s) either side, so a note across a part's edge is found whole.
export const SEGMENT = 30 * FPS;
export const MARGIN = 8 * FPS;

/** How many parts a grid of `frames` frames has. @param {number} frames */
export const partCount = (frames) => Math.ceil(frames / SEGMENT);

/**
 * The frames part `index` needs filled before its notes can be found.
 * @param {number} index @param {number} frames
 */
export const partNeeds = (index, frames) => Math.min(frames, (index + 1) * SEGMENT + MARGIN);

/**
 * The notes starting in part `index` of a grid, found in it and its
 * margins: frame numbers are the grid's.
 * @param {ReturnType<typeof createGrid>} grid
 * @param {number} index
 * @param {{ onsetThreshold: number, frameThreshold: number, minFrames: number }} options
 * @returns {FrameNote[]}
 */
export function notesInPart(grid, index, options) {
  const start = index * SEGMENT;
  const end = Math.min(grid.frames, start + SEGMENT);
  const from = Math.max(0, start - MARGIN);
  const to = Math.min(grid.frames, end + MARGIN);
  const { note, onset } = grid.rows(from, to);
  return findNotes(note, onset, to - from, options)
    .map((n) => ({ ...n, start: n.start + from, end: n.end + from }))
    .filter((n) => n.start >= start && n.start < end);
}

/**
 * The onsets, strengthened where a note's activation rises sharply
 * (get_infered_onsets, n_diff = 2): the smaller of its rise over one and
 * over two frames, scaled to the onsets' maximum, wherever that's higher.
 * @param {Float32Array} onset @param {Float32Array} note @param {number} frames
 */
function inferOnsets(onset, note, frames) {
  const n = frames * KEYS;
  const diff = new Float64Array(n);
  let maxDiff = 0;
  let maxOnset = 0;
  for (let i = 0; i < n; i++) if (onset[i] > maxOnset) maxOnset = onset[i];
  for (let t = 2; t < frames; t++) {
    for (let f = 0; f < KEYS; f++) {
      const i = t * KEYS + f;
      const d = Math.min(note[i] - note[i - KEYS], note[i] - note[i - 2 * KEYS]);
      if (d > 0) {
        diff[i] = d;
        if (d > maxDiff) maxDiff = d;
      }
    }
  }
  const out = Float64Array.from(onset);
  if (maxDiff === 0) return out; // the original divides by zero here; nothing to add
  const scale = maxOnset / maxDiff;
  for (let i = 0; i < n; i++) out[i] = Math.max(out[i], diff[i] * scale);
  return out;
}

/**
 * The notes in the first `frames` frames of a grid
 * (output_to_notes_polyphonic, with infer_onsets and the melodia trick):
 * every onset peak above `onsetThreshold` starts a note at its key, which
 * lasts while the key's activation stays above `frameThreshold` (allowing
 * ENERGY_TOLERANCE frames under it); then notes without a clear onset are
 * found in what's left, strongest first. Notes of `minFrames` frames or
 * fewer are dropped. Frames are grid rows; see frameTime.
 * @param {Float32Array} note
 * @param {Float32Array} onset
 * @param {number} frames
 * @param {{ onsetThreshold: number, frameThreshold: number, minFrames: number }} options
 * @returns {FrameNote[]}
 */
export function findNotes(note, onset, frames, { onsetThreshold, frameThreshold, minFrames }) {
  /** @type {FrameNote[]} */
  const found = [];
  if (frames < 3) return found;
  const onsets = inferOnsets(onset, note, frames);
  const remaining = note.slice(0, frames * KEYS);
  const mean = (from, to, f) => {
    let sum = 0;
    for (let t = from; t < to; t++) sum += note[t * KEYS + f];
    return sum / (to - from);
  };
  // Clears key f's cell at frame t and its neighbours' (a note's shadow).
  const clear = (t, f) => {
    const i = t * KEYS + f;
    remaining[i] = 0;
    if (f < KEYS - 1) remaining[i + 1] = 0;
    if (f > 0) remaining[i - 1] = 0;
  };

  // Onset peaks (scipy's argrelmax over time: higher than the frame before
  // and after), from the last to the first, as the original goes.
  for (let t = frames - 2; t >= 1; t--) {
    for (let f = KEYS - 1; f >= 0; f--) {
      const i = t * KEYS + f;
      const value = onsets[i];
      if (!(value > onsets[i - KEYS] && value > onsets[i + KEYS] && value >= onsetThreshold)) continue;
      // Where the activation drops below the threshold for good.
      let end = t + 1;
      let under = 0;
      while (end < frames - 1 && under < ENERGY_TOLERANCE) {
        under = remaining[end * KEYS + f] < frameThreshold ? under + 1 : 0;
        end++;
      }
      end -= under;
      if (end - t <= minFrames) continue;
      for (let r = t; r < end; r++) clear(r, f);
      found.push({ start: t, end, pitch: f + LOWEST, amplitude: mean(t, end, f) });
    }
  }

  // The melodia trick: the strongest cell left starts a note, which spreads
  // forward and back while the key stays above the threshold. The cells
  // only ever go to 0, so visiting them by value (ties in grid order, as
  // numpy's argmax picks) visits each strongest-left cell in turn.
  const cells = [];
  for (let i = 0; i < remaining.length; i++) if (remaining[i] > frameThreshold) cells.push(i);
  cells.sort((a, b) => remaining[b] - remaining[a] || a - b);
  const original = remaining.slice();
  for (const cell of cells) {
    if (remaining[cell] !== original[cell]) continue; // cleared by a note already
    const middle = Math.floor(cell / KEYS);
    const f = cell - middle * KEYS;
    remaining[cell] = 0;

    let t = middle + 1;
    let under = 0;
    while (t < frames - 1 && under < ENERGY_TOLERANCE) {
      under = remaining[t * KEYS + f] < frameThreshold ? under + 1 : 0;
      clear(t, f);
      t++;
    }
    const end = t - 1 - under;

    t = middle - 1;
    under = 0;
    while (t > 0 && under < ENERGY_TOLERANCE) {
      under = remaining[t * KEYS + f] < frameThreshold ? under + 1 : 0;
      clear(t, f);
      t--;
    }
    const start = t + 1 + under;

    if (end - start <= minFrames) continue;
    found.push({ start, end, pitch: f + LOWEST, amplitude: mean(start, end, f) });
  }
  return found;
}

/**
 * The notes of findNotes in seconds, sorted by start, then pitch.
 * @param {FrameNote[]} frameNotes
 * @returns {Note[]}
 */
export function notesInSeconds(frameNotes) {
  return frameNotes
    .map(({ start, end, pitch, amplitude }) => ({ start: frameTime(start), end: frameTime(end), pitch, amplitude }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/**
 * The minimum note length in frames for one in seconds, as the original
 * rounds it (127.7 ms is 11 frames).
 * @param {number} seconds
 */
export const minFramesFor = (seconds) => Math.round(seconds * (RATE / FRAME_HOP));

/** Whether MIDI note `pitch` is a black key. @param {number} pitch */
export const isBlackKey = (pitch) => [1, 3, 6, 8, 10].includes(((Math.round(pitch) % 12) + 12) % 12);

/**
 * A Standard MIDI File (format 0, one track) of `notes` (times in seconds),
 * at 120 BPM with 480 ticks per beat, so a second is 960 ticks; velocity
 * from the amplitude, as the original's MIDI files.
 * @param {Note[]} notes
 * @param {number} [transpose] semitones added to every pitch
 * @returns {Uint8Array}
 */
