# Learnote: project notes

Learnote is a practice player for learning songs by ear: open a song, slow it
down (5–200 % without changing pitch), change the key (semitones and cents),
loop a passage between A and B, drop markers, and see the song's notes on a
piano roll, found automatically and split into right and left hand. It also
has a metronome with tap tempo. It runs entirely in the browser: no server,
no build step, no framework.

## Run it

Serve this folder over HTTP (modules and workers don't load from `file://`):

```
python -m http.server 8000      # or: npx serve .
```

then open http://localhost:8000. Any static host works for publishing
(GitHub Pages, Netlify, Cloudflare Pages); served over HTTPS it installs as
an app (PWA) and works offline.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page: all the markup and CSS. Sections in order: header, the song view (waveform, piano roll, overview), the control panel (Pitch · Player · Speed), the ⋯ menu's popover. Colours are CSS variables at the top (`light-dark()`, so light and dark themes). |
| `app.js` | Everything else on the page: audio, drawing, controls, menus, keys. Read its section headings (`/* ---------- … ---------- */`). |
| `notes.js` | The note finder, ported line for line from Spotify's Basic Pitch (`note_creation.py`): the model's windows, the grid of its answers, finding notes in it. Pure, no DOM. Kept identical to EarBee's `src/core/notes.js`. |
| `notes-worker.js` | A module Worker: runs the Basic Pitch model (ONNX Runtime Web, WASM) window by window and finds the notes 30 s at a time as the answers come in. |
| `hands.js` | Guesses the hand for each note (chord by chord, two moving hand centres, a reach limit, splitting chords only at gaps). Pure. |
| `vendor/signalsmith-stretch.mjs` | Signalsmith Stretch 1.3.2 (MIT): time-stretch and pitch-shift in an AudioWorklet. Also loaded as the worklet module itself. |
| `vendor/ort.wasm.bundle.min.mjs`, `vendor/ort-wasm-simd-threaded.wasm` | ONNX Runtime Web 1.31.1 (MIT), WASM only, single-threaded. |
| `vendor/basic-pitch-model.mjs` | Basic Pitch's model (Spotify, Apache 2.0), `nmp.onnx` as base64 (the Claude artifact host can't serve `.onnx`). |
| `manifest.webmanifest`, `sw.js`, `icon.svg` | The installable app: manifest, offline cache (network first), icon. Bump `CACHE` in `sw.js` when files change. |

## How it works

- **Audio**: a file is decoded whole with `decodeAudioData`; its channels go
  into the Signalsmith node (`addBuffers`), which plays from any position at
  any rate and pitch and loops A–B by itself (`schedule({ input, rate,
  semitones, loopStart, loopEnd })`). The play head is extrapolated between
  the node's `inputTime` updates (`position()`).
- **Notes**: as soon as a song opens (`setSong` → `findNotes`), the browser
  resamples it to 22,050 Hz mono (OfflineAudioContext) and the worker runs the
  model on 2 s windows, 4 at a time. Changing the menu's "Fewer / Normal /
  More notes" re-finds them from the model's answers without running it
  again. `assignHands` runs on every update.
- **Drawing**: three canvases share one view (`st.view.start`, `st.view.pps`):
  the waveform (peaks per 256 samples, min/max per pixel), the piano roll
  (keyboard on the left, drawn like a piano on its side), and the whole-song
  overview. Everything redraws in one animation frame (`draw()` → `paint()`).
- **Saved**: per song (by name and size) in localStorage: markers, loop,
  speed, pitch. Global: volume, metronome, note level, which hands show.
- **Inside Claude** (the published artifact) the page uses `window.claude`
  for MIDI downloads (as a `.zip`, the only allowed type) and desktop install;
  elsewhere a plain `.mid` download and the service worker.

## Conventions

- Plain ES modules, no dependencies to install, no build. Keep it that way
  unless there's a strong reason: the point is a small, fast, portable app.
- Comments say what something is for and why, in plain sentences.
- The UI was simplified on purpose: one control panel (Pitch · Player ·
  Speed), occasional things in the ⋯ menu, no extra text on screen. Play is
  the centre, flanked by A and B; Loop next to them.
- Narrow windows (≤ 820 px) get a compact two-row panel; presets and cents
  are then behind the speed and pitch values.

## Checking a change

There are no automated tests in this folder yet. To check by hand: open the
page, wait for the notes to appear on the demo tune, play, drag a loop on the
waveform, change speed and pitch, open the ⋯ menu, and try a narrow window
(e.g. 380 px) and dark mode. A Playwright script that does this would be a
good first addition.

## Ideas not done yet

- Tuner and recorder (need the microphone: fine when self-hosted, refused
  inside the Claude artifact frame).
- Separating instruments (stems) before finding notes, e.g. only the piano.
- A loop that speeds up a little on each repeat.
- Editing the notes found (move, delete, change hand).
