# Learnote: project notes

Learnote is a practice player for learning a song by slowing it down: open a song, slow it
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
| `index.html` | The page: all the markup and CSS. Sections in order: header, the song view (waveform, overview, piano roll), the dock of controls (Pitch, Metronome, Player, Speed), the ⋯ menu's popover. Colours are CSS variables at the top (`light-dark()`, so light and dark themes). |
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
  speed, pitch. Global: volume, metronome, note level, open dock panels.
- **Inside Claude** (the published artifact) the page uses `window.claude`
  for downloads (MIDI, markers; as a `.zip`, the only allowed type) and desktop install;
  elsewhere a plain `.mid` download and the service worker.

- **Export**: the menu saves `learnote.json`: `songs`, one entry per song
  that has markers (`song` file name, `size`, `sha256` of the file's bytes,
  `null` for the demo tune and for songs saved before hashes were kept,
  and `markers` with `time` in seconds and `label`), and `shortcuts`, only
  the keys that differ from the defaults (`""` means none). No import yet.
- **Keys**: `ACTIONS` in `app.js` lists every shortcut with its default
  key; the user's keys are in `keymap` (saved as "keys") and edited in the
  menu's Keyboard shortcuts view (click a key, press the new one; a key
  belongs to one shortcut at a time). Buttons with `data-key` show their
  shortcut in the tooltip.

## Conventions

- Plain ES modules, no dependencies to install, no build. Keep it that way
  unless there's a strong reason: the point is a small, fast, portable app.
- Comments say what something is for and why, in plain sentences.
- The UI was simplified on purpose: a header, the song as three cards
  (waveform, whole song, piano roll) and one dock of controls; occasional
  things are in the ⋯ menu, no extra text on screen.
- The dock is one pill cut into four segments with small gaps: Pitch,
  Metronome, Player, Speed. Play is the largest control and sits in the
  middle of the Player segment, the time and Back to start on its left,
  A, B and Loop on its right. Segments have no outline; a darker well
  (`.inset`) holds one choice of several (speed presets, beats).
- Pitch and Metronome open upward (the strip with the arrow on their right
  edge, `.xp`) into a taller panel with their extra settings: cents; beats,
  Tap tempo and Follow speed. The dock keeps its height, the panel lies
  over the song and is never wider than its segment. Which are open is remembered (`pitchOpen`, `metroOpen`).
- A value is its label over the value, with + over − stacked on its right
  (`.pmv`); a changed pitch or speed shows a small reset arrow by its label,
  and a click on it puts the value back (original key, 100 %). A changed value and anything switched on or
  selected use the accent colour.
- Speed presets are 20, 35, 50, 70 and 100 %; − and + give any other speed.
- "Follow speed" plays the metronome's BPM times the speed: the BPM is the
  song's tempo (the label then reads "plays N"), and Tap undoes the speed
  so taps along the slowed song still give it.
- Colours and sizes come from the variables at the top of `index.html`
  (`--dock`, `--inset`, `--strip` for the dock) and on `footer` (`--seg`,
  `--b`, `--bw`, `--play`: segment height, button size, − / + width, Play).
- Each colour has one role: blue (`--accent`) is the player and you
  (pressed controls, changed values, the played part, the loop); teal
  (`--accent2`) is only the right hand, coral (`--accent3`) only the left;
  neutral greys are reference points (play head, waveform, ruler, markers).
  The logo is a blue note head, a stem in the play head's colour and teal
  roll bars; `icon.svg` repeats it on the dark theme's colours.
- The whole-song strip, right under the waveform, shows the view's frame
  and the loop, not the play head.
- The waveform is a strip (about 19 % of the window's height, 92 to 156
  px, `--wave`), with zoom, show the song, show the loop and add a marker in
  its bottom right corner (lit when the play head is on one: a click then removes it; a double
  click on the waveform does the same there); the piano roll takes the rest. With the roll hidden the waveform
  fills the room.
- The piano roll has two layouts (`st.rollDir`, stored as `rollDir`): `v`,
  the keys on the left and time across, sharing the waveform's view; `h`,
  the keys along the bottom (white keys all the same width, black keys
  `BLACK_W` of one on their boundary, each note exactly as wide as its key)
  and the notes falling onto them, now being the
  bottom of the notes' card (no line: the notes meet the keys there) and the waveform's zoom setting the speed.
  In both the keyboard and the notes are two cards `KEYS_GAP` apart, drawn
  on the one canvas. `rollAt(e)` reads a pointer in either layout. N shows or hides the roll
  and keeps the layout.
- The dock stays one row down to 900 px, tighter at 1180 and 1040 px; below
  that the player goes on top and the other segments share the next row
  (two rows on a phone). At 820 px and less the header loses its texts.

- The menu uses two kinds of rows: a `.line` with a label and a segmented
  switch for a choice (piano roll none, vertical or horizontal; amount of
  notes; a `.line.stack` puts a long switch under its label), and plain
  buttons for actions.
- Every value has keys to lower and raise it (pitch, cents, speed, tempo,
  volume, zoom, seeking).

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
