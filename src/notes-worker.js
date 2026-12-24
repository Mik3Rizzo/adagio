// Finds a song's notes off the page's thread: the note model (Basic Pitch,
// Spotify, Apache 2.0) on ONNX Runtime Web, window by window, then the
// notes in its answers (notes.js), 30 s at a time as they come in.
//   page → { type: "recall", hash, length, options }  a song heard before
//            (`hash` names its file, `length` its samples)? Its notes
//            follow, or { type: "need" }: send "run"
//   page → { type: "run", samples, options, hash }  22,050 Hz mono samples;
//            what the model hears is kept under `hash`
//   ←      { type: "notes", notes, done, complete }  every note so far
//   ←      { type: "progress", done }  more of the song heard, no new notes yet
//   page → { type: "options", options }  found again from the same answers
//   page → { type: "score", notes }  a score's notes (or null): once the song is
//            heard, they are placed on it and sent in place of the notes found
//   ←      { type: "notes", ..., score: { shift, heard, fit, poor, bars } }  then
//   ←      { type: "error", message }
import * as ort from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs";
import { createGrid, notesInPart, notesInSeconds, partCount, partNeeds, tempoOf, WINDOW, windowStart } from "./notes.js";
import { alignScore } from "./score.js";

ort.env.wasm.wasmPaths = { wasm: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm" };
ort.env.wasm.numThreads = 1;

const BATCH = 4;
let session = null;
let grid = null;
let parts = [];
let options = null;
let run = 0;
let score = null; // the score's notes, if the song has one
let placed = null; // and placed on this song (alignScore's answer)
let bars = []; // the score's bar starts, in its own seconds
let tempo = null; // the song's tempo, once all of it is heard (0: none found)

async function load() {
  // Basic Pitch (Spotify, Apache 2.0): models/basic-pitch.onnx.
  const model = new Uint8Array(await (await fetch(new URL("../vendor/basic-pitch.onnx", import.meta.url))).arrayBuffer());
  return ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
}

// Sends every note so far when a part's notes are new; otherwise only how
// far it has got, so the page doesn't redo its work for the same notes.
function report() {
  const filled = grid.filled();
  let fresh = false;
  for (let p = 0; p < partCount(grid.frames); p++) {
    if (!parts[p] && partNeeds(p, grid.frames) <= filled) {
      parts[p] = notesInPart(grid, p, options);
      fresh = true;
    }
  }
  const done = grid.frames ? filled / grid.frames : 1;
  const complete = filled >= grid.frames;
  if (complete) tempo ??= tempoOf(grid.rows(0, grid.frames).onset, grid.frames);
  if (complete && score) {
    if (!placed) {
      postMessage({ type: "progress", done }); // heard to the end: placing takes a few seconds
      const { note, onset } = grid.rows(0, grid.frames);
      placed = alignScore(score, note, onset, grid.frames, bars);
    }
    const { notes, ...how } = placed;
    postMessage({ type: "notes", notes, done, complete, tempo, score: how });
  } else if (fresh || complete) postMessage({ type: "notes", notes: notesInSeconds(parts.flat().filter(Boolean)), done, complete, tempo: complete ? tempo : null });
  else postMessage({ type: "progress", done });
}

// What the model heard in a song is kept in the browser (IndexedDB) under
// the hash of its file, so opening it again finds its notes at once: the
// grid, about 2 MB a minute of music, for the last KEEP songs. Without a
// hash, or where the browser won't store, nothing is kept.
const KEEP = 8;
const VERSION = 1; // of the model and the grid: a new one drops what was kept
const store = () =>
  new Promise((done, fail) => {
    const open = indexedDB.open("learnote", VERSION);
    open.onupgradeneeded = () => {
      if (open.result.objectStoreNames.contains("heard")) open.result.deleteObjectStore("heard");
      open.result.createObjectStore("heard").createIndex("at", "at");
    };
    open.onsuccess = () => done(open.result);
    open.onerror = () => fail(open.error);
  });
const asked = (request) => new Promise((done, fail) => ((request.onsuccess = () => done(request.result)), (request.onerror = () => fail(request.error))));
async function recall(key) {
  try {
    return await asked((await store()).transaction("heard").objectStore("heard").get(key));
  } catch {
    return null;
  }
}
async function remember(key, kept) {
  try {
    const heard = (await store()).transaction("heard", "readwrite").objectStore("heard");
    await asked(heard.put({ ...kept, at: Date.now() }, key));
    // The oldest go once there are more than KEEP.
    const keys = await asked(heard.index("at").getAllKeys());
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) heard.delete(old);
  } catch {
    // Not kept: it is found again next time.
  }
}

async function transcribe(samples, mine, hash) {
  grid = createGrid(samples.length);
  tempo = null;
  parts = [];
  placed = null;
  const key = hash && `${hash}:${samples.length}`;
  session ??= load();
  const model = await session;
  if (mine !== run) return;
  for (let first = 0; first < grid.windows; first += BATCH) {
    if (mine !== run) return;
    const count = Math.min(BATCH, grid.windows - first);
    const input = new Float32Array(count * WINDOW);
    for (let w = 0; w < count; w++) {
      const from = windowStart(first + w);
      const a = Math.max(0, from);
      const b = Math.min(samples.length, from + WINDOW);
      if (b > a) input.set(samples.subarray(a, b), w * WINDOW + (a - from));
    }
    const out = await model.run({ "serving_default_input_2:0": new ort.Tensor("float32", input, [count, WINDOW, 1]) });
    if (mine !== run) return;
    const note = out["StatefulPartitionedCall:1"].data;
    const onset = out["StatefulPartitionedCall:2"].data;
    const size = note.length / count;
    for (let w = 0; w < count; w++) {
      grid.put(first + w, note.subarray(w * size, (w + 1) * size), onset.subarray(w * size, (w + 1) * size));
    }
    report();
  }
  if (key) remember(key, grid.kept());
}

onmessage = async ({ data }) => {
  try {
    if (data.type === "run") {
      options = data.options;
      await transcribe(data.samples, ++run, data.hash);
    } else if (data.type === "recall") {
      options = data.options;
      const mine = ++run;
      grid = createGrid(data.length);
      tempo = null;
      parts = [];
      placed = null;
      const kept = await recall(`${data.hash}:${data.length}`);
      if (mine !== run) return;
      if (kept && grid.restore(kept)) report();
      else postMessage({ type: "need" });
    } else if (data.type === "score") {
      score = data.notes;
      bars = data.bars ?? [];
      placed = null;
      if (!grid) return;
      parts = [];
      report();
    } else if (data.type === "options") {
      options = data.options;
      if (!grid) return;
      parts = [];
      report();
    }
  } catch (error) {
    postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};
