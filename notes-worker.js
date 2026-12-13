// Finds a song's notes off the page's thread: the note model (Basic Pitch,
// Spotify, Apache 2.0) on ONNX Runtime Web, window by window, then the
// notes in its answers (notes.js), 30 s at a time as they come in.
//   page → { type: "run", samples, options }  22,050 Hz mono samples
//   ←      { type: "notes", notes, done, complete }  every note so far
//   page → { type: "options", options }  found again from the same answers
//   ←      { type: "error", message }
import * as ort from "./vendor/ort.wasm.bundle.min.mjs";
import { createGrid, notesInPart, notesInSeconds, partCount, partNeeds, WINDOW, windowStart } from "./notes.js";

ort.env.wasm.wasmPaths = { wasm: new URL("./vendor/ort-wasm-simd-threaded.wasm", import.meta.url).href };
ort.env.wasm.numThreads = 1;

const BATCH = 4;
let session = null;
let grid = null;
let parts = [];
let options = null;
let run = 0;

async function load() {
  const { default: base64 } = await import("./vendor/basic-pitch-model.mjs");
  const model = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
}

function report() {
  const filled = grid.filled();
  for (let p = 0; p < partCount(grid.frames); p++) {
    if (!parts[p] && partNeeds(p, grid.frames) <= filled) parts[p] = notesInPart(grid, p, options);
  }
  postMessage({
    type: "notes",
    notes: notesInSeconds(parts.flat().filter(Boolean)),
    done: grid.frames ? filled / grid.frames : 1,
    complete: filled >= grid.frames,
  });
}

async function transcribe(samples, mine) {
  session ??= load();
  const model = await session;
  grid = createGrid(samples.length);
  parts = [];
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
    const note = out["StatefulPartitionedCall:1"].data;
    const onset = out["StatefulPartitionedCall:2"].data;
    const size = note.length / count;
    for (let w = 0; w < count; w++) {
      grid.put(first + w, note.subarray(w * size, (w + 1) * size), onset.subarray(w * size, (w + 1) * size));
    }
    report();
  }
}

onmessage = async ({ data }) => {
  try {
    if (data.type === "run") {
      options = data.options;
      await transcribe(data.samples, ++run);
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
