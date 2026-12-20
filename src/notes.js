// Around the note model (Basic Pitch, Spotify, Apache 2.0;
// models/basic-pitch.onnx): cutting a track's 22,050 Hz samples into the
// windows the model takes, putting its answers back together into one
// grid of activations (a row per frame, a column per piano key), and
// finding the notes in that grid. Pure; audio/note-worker.js holds the grid
// and features/notes.js runs the model in between.
//
// The note finding is ported line for line from the Python original
// (basic_pitch/note_creation.py: output_to_notes_polyphonic and
// get_infered_onsets; inference.py: the windows and unwrap_output). These
// differ, on purpose:
//   - a frame's time comes from where its window starts (frameTime),
//     where the original corrects a uniform frame rate by a measured
//     offset; they agree within a few milliseconds;
//   - the "melodia trick" (notes found from what's left once the onsets'
//     notes are taken) visits the strongest remaining cell in one sorted
//     pass, where the original looks for it again in the whole grid each
//     time: the same cells in the same order, without the cost;
//   - a key already sounding starts a new note only on a real onset about
//     as strong as the strongest elsewhere (the original cuts a held note
//     wherever another note's attack stirs it, often its octave);
//   - a note ends where its key is struck again, and a note struck while
//     its key sounds may be as short as REPEAT_FRAMES (the original drops
//     any note under 128 ms, so two fast repeated notes became one);
//   - one attack heard twice (a strong onset, then a much weaker one on the
//     same key within DOUBLE_FRAMES) is one note, and a weak onset just
//     before a strong one on the same key (within EARLY_FRAMES) is nothing:
//     the original leaves a short stub of a note before the real one;
//   - an onset peak may be flat on top (the grid's 16 bits can make two
//     frames equal);
//   - a note found without an onset is kept only if it's strong (FAINT);
//   - a weak note struck together with a stronger one on one of its own
//     overtones, or an octave below it, is that note's shadow and dropped.
// On synthetic piano tests with known notes this lifts the onset F-measure
// from 0.79 to 0.88 at the Normal level. On a real recording of solo piano
// with pedal, against its score placed on it (score.js), the part of the
// notes found that are in the score goes from 0.66 to 0.84, the part of
// the score found from 0.85 to 0.83.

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
// Beyond the original (see findNotes):
const HELD_MARGIN = 0.05; // a key counts as sounding this far above the frame threshold
const GHOST_RATIO = 0.85; // a sounding key's new onset must be this strong next to the strongest elsewhere
const REPEAT_FRAMES = 5; // the shortest repeated note (58 ms), where the original keeps 11 frames
const DOUBLE_FRAMES = 10; // an onset this close after a stronger one on the same key...
const ECHO_RATIO = 0.8; // ...and weaker than this part of it is the same attack heard twice
const EARLY_FRAMES = 20; // a weaker onset this close before one on the same key is the model stirring
const TOGETHER_FRAMES = 4; // notes starting this close (46 ms) are struck together
const UNDER = [7, 12, 19, 24, 28]; // semitones up from a note to a note it may be the shadow of...
const UNDER_MOST = 0.5; // ...when it's weaker than this and than that note
const OCTAVE_MOST = 0.4; // an octave over a note, weaker than this...
const OCTAVE_MARGIN = 0.05; // ...and than the note by this, is its overtone
const FAINT = 0.5; // a note without an onset must be this strong on average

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
  const read = (from, frameFrom, frameTo) => {
    const out = new Float32Array((frameTo - frameFrom) * KEYS);
    for (let i = 0, j = frameFrom * KEYS; i < out.length; i++, j++) out[i] = from[j] / LEVELS;
    return out;
  };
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
    /** The whole grid as it is kept (16 bits a cell), to save it. */
    kept: () => ({ note, onset }),
    /**
     * Fills the grid from what `kept` gave for the same track; false if
     * that isn't this grid's size.
     * @param {{ note: Uint16Array, onset: Uint16Array }} saved
     */
    restore(saved) {
      if (saved?.note?.length !== note.length || saved?.onset?.length !== onset.length) return false;
      note.set(saved.note);
      onset.set(saved.onset);
      done.fill(1);
      return true;
    },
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

  // The strongest onset at frames t - 2 … t + 2 on a key not next to f.
  const strongestElsewhere = (t, f) => {
    let most = 0;
    for (let r = Math.max(0, t - 2); r <= Math.min(frames - 1, t + 2); r++) {
      for (let g = 0; g < KEYS; g++) if ((g < f - 1 || g > f + 1) && onsets[r * KEYS + g] > most) most = onsets[r * KEYS + g];
    }
    return most;
  };
  const sounding = frameThreshold + HELD_MARGIN;
  const shortest = Math.min(minFrames, REPEAT_FRAMES);
  // Per key, the frame of the next onset taken (the loop goes back in time):
  // a note ends there, the key struck again.
  const struck = new Int32Array(KEYS).fill(frames);
  const struckNote = new Int32Array(KEYS).fill(-1); // and its note, in found
  const heard = new Float64Array(KEYS); // and the model's own onset there (not inferred)

  // Onset peaks (scipy's argrelmax over time: higher than the frame before,
  // and not lower than the one after, so a flat top still counts once),
  // from the last to the first, as the original goes.
  for (let t = frames - 2; t >= 1; t--) {
    for (let f = KEYS - 1; f >= 0; f--) {
      const i = t * KEYS + f;
      const value = onsets[i];
      if (!(value > onsets[i - KEYS] && value >= onsets[i + KEYS] && value >= onsetThreshold)) continue;
      // A key already sounding is struck again only if the model heard an
      // onset there (not only a rise in its activation, which a window's
      // edge can make) about as strong as the strongest one elsewhere at
      // that moment: a weaker one is the model reacting to other notes
      // starting (often its octave), and would cut a held note into pieces.
      const held = t >= 2 ? Math.max(note[i - 2 * KEYS], t >= 3 ? note[i - 3 * KEYS] : 0) : 0;
      const again = held >= sounding;
      if (again && (onset[i] < onsetThreshold || value < GHOST_RATIO * strongestElsewhere(t, f))) continue;
      // Where the activation drops below the threshold for good, or the key is struck again.
      const stop = Math.min(frames - 1, struck[f]);
      let end = t + 1;
      let under = 0;
      while (end < stop && under < ENERGY_TOLERANCE) {
        under = remaining[end * KEYS + f] < frameThreshold ? under + 1 : 0;
        end++;
      }
      const cut = end === stop && stop === struck[f];
      end -= under;
      const later = cut ? found[struckNote[f]] : undefined;
      const gap = struck[f] - t;
      // The key struck again right after a strong onset, much more weakly:
      // the model heard one attack twice. One note, from here.
      const twice = later && gap <= DOUBLE_FRAMES && heard[f] < ECHO_RATIO * onset[i];
      // A weak onset just before a strong one on the same key: the model
      // stirring before the note starts. Nothing.
      const early = later && gap <= EARLY_FRAMES && onset[i] < GHOST_RATIO * heard[f];
      // Notes struck while the key sounds can be short (fast repeated notes).
      const short = end - t <= (again ? shortest : minFrames);
      if (twice || (short && later && !early)) {
        for (let r = t; r < later.start; r++) clear(r, f);
        later.start = t;
        later.amplitude = mean(t, later.end, f);
        struck[f] = t;
        heard[f] = Math.max(onset[i], heard[f]);
        continue;
      }
      if (early) {
        for (let r = t; r < later.start; r++) clear(r, f);
        continue;
      }
      if (short) continue;
      for (let r = t; r < end; r++) clear(r, f);
      struck[f] = t;
      heard[f] = onset[i];
      struckNote[f] = found.length;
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
    const amplitude = mean(start, end, f);
    if (amplitude < FAINT) continue; // on a piano, mostly a string still ringing
    found.push({ start, end, pitch: f + LOWEST, amplitude });
  }
  return found.filter((n) => !shadow(n, found));
}

// Whether a note is another's shadow: weak, and struck together with a
// stronger note on one of its own overtones (the model hears a fundamental
// under a note that isn't played) or an octave below it (its overtone).
function shadow(n, notes) {
  if (n.amplitude >= UNDER_MOST) return false;
  for (const o of notes) {
    if (Math.abs(o.start - n.start) > TOGETHER_FRAMES) continue;
    const up = o.pitch - n.pitch;
    if (UNDER.includes(up) && o.amplitude > n.amplitude) return true;
    if (up === -12 && n.amplitude < OCTAVE_MOST && o.amplitude >= n.amplitude + OCTAVE_MARGIN) return true;
  }
  return false;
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

// The tempo: how often the onsets come round. Slowest and fastest looked
// for, and the tempo a song most likely has when both a tempo and its
// double fit (most music is felt near it).
const SLOWEST = 45;
const FASTEST = 200;
const LIKELY = 105;
const SPREAD = 0.9; // octaves either side of LIKELY that are half as likely

/**
 * The tempo of what the model heard, in beats a minute, or 0 when it has
 * no steady beat to go by. The onsets of all keys, frame by frame, are
 * compared with themselves a beat later (autocorrelation); the best beat
 * is then measured over 2, 4 and 8 beats, which tells it 8 times finer
 * than a frame.
 * @param {Float32Array} onset frames x KEYS @param {number} frames
 */
export function tempoOf(onset, frames) {
  const period = HOP / KEPT / RATE; // seconds a frame, windows end to end
  if (frames * period < 8) return 0;
  // How much is struck in each frame, over what is struck around it.
  const struck = new Float32Array(frames);
  for (let f = 0; f < frames; f++) for (let k = 0; k < KEYS; k++) struck[f] += onset[f * KEYS + k];
  const around = Math.round(0.5 / period);
  const beat = new Float32Array(frames);
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += struck[f] - (f >= around ? struck[f - around] : 0);
    beat[f] = Math.max(0, struck[f] - sum / Math.min(f + 1, around));
  }
  const alike = (lag) => {
    let total = 0;
    for (let f = lag; f < frames; f++) total += beat[f] * beat[f - lag];
    return total / (frames - lag);
  };
  const own = alike(0);
  if (!(own > 0)) return 0;
  let best = 0;
  let most = 0;
  for (let lag = Math.floor(60 / FASTEST / period); lag <= Math.ceil(60 / SLOWEST / period); lag++) {
    const likely = Math.exp(-Math.LN2 * (Math.log2(60 / (lag * period) / LIKELY) / SPREAD) ** 2);
    const score = (alike(lag) + alike(2 * lag) / 2) * likely;
    if (score > most) [most, best] = [score, lag];
  }
  if (!best || alike(best) < own * 0.05) return 0;
  // Finer: the same beat, found again 2, 4 and 8 beats on.
  let lag = best;
  for (const beats of [2, 4, 8]) {
    const near = Math.round(lag * beats);
    if (near + 3 >= frames / 2) break;
    let at = near;
    for (let l = near - 2; l <= near + 2; l++) if (alike(l) > alike(at)) at = l;
    const [a, b, c] = [alike(at - 1), alike(at), alike(at + 1)];
    const bend = a - 2 * b + c;
    lag = (at + (bend < 0 ? (0.5 * (a - c)) / bend : 0)) / beats;
  }
  return 60 / (lag * period);
}
