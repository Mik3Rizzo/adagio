# Adagio: project notes

Adagio is a practice player for learning a song by slowing it down: open a song, slow it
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

The page and what makes it installable (`index.html`, `sw.js`,
`manifest.webmanifest`, `icon.svg`) sit at the root, where a static host
serves them; the app's own code is in `src/`, other people's in `vendor/`,
and these notes in `docs/`. Files named below without a folder are in `src/`.

| File | What it is |
| --- | --- |
| `index.html` | The page: all the markup and CSS. Sections in order: header, the song view (waveform, overview, piano roll), the dock of controls (Pitch, Metronome, Player, Speed), the ⋯ menu's popover. Colours are CSS variables at the top (`light-dark()`, so light and dark themes). |
| `src/app.js` | Everything else on the page: audio, drawing, controls, menus, keys. Read its section headings (`/* ---------- … ---------- */`). |
| `src/notes.js` | The note finder, ported line for line from Spotify's Basic Pitch (`note_creation.py`): the model's windows, the grid of its answers, finding notes in it. Pure, no DOM. Goes beyond the original where its notes came out wrong (held notes cut into pieces, fast repeated notes merged, stubs before a note, faint notes without an onset, shadows of a note on its octave or overtones): its header lists each change, so it is no longer identical to EarBee's `src/core/notes.js`. |
| `src/notes-worker.js` | A module Worker: runs the Basic Pitch model (ONNX Runtime Web, WASM) window by window and finds the notes 30 s at a time as the answers come in. |
| `src/hands.js` | Guesses the hand for each note (chord by chord, two moving hand centres, a reach limit, splitting chords only at gaps). Pure. |
| `src/score.js` | A score for the song: reads a MIDI file's notes and places them on the recording (dynamic time warping of the score against the model's grid, then each note moved to the model's onset for its key nearby). Pure. |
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
  again. The worker sends the notes only when a 30 s part has new ones
  (else just its progress); `assignHands` runs on each of those.
- **Kept**: what the model heard in a song (the grid) is kept in IndexedDB
  (`learnote`, store `heard`) under the SHA-256 of its file, for the last 8
  songs, about 2 MB a minute; opening the song again restores it in place of
  running the model. The worker's `VERSION` drops it all when the model or
  the grid changes. The notes and a score's placing are worked out again
  from it, so changes to those need no new version.
- **Score**: a MIDI file opened or dropped while a recording is open (or
  still being read) is its score (`setScore`). The worker places it on the
  recording once the whole song is heard (`alignScore`, about a second: a
  coarse warping, then every chord moved to its onsets, in order) and sends
  its notes in place of the notes found; two tracks with notes are the two
  hands. A Song / MIDI switch then shows by the song's name (`setSource`):
  Song plays the recording, MIDI plays the placed notes as sound (`tones`),
  both in the recording's time, so the place, loop and markers hold. The
  status says "MIDI doesn't fit" when under 60 % of its notes are heard
  where they are put. Opening another song drops the score.
- **By the song** (header): the recording's MIDI file with a button to
  remove it, or "+ MIDI" to add one; Song / MIDI; and Both / L / R
  (`setHands`): one hand alone, the other's notes not shown and, where the
  notes are the sound (MIDI, or a MIDI song), not heard (`loadSound`).
  `st.all` is every note, `st.notes` those shown.
- **Remembered** (IndexedDB `learnote-songs`, `kept` in `app.js`): a
  recording's MIDI file under the recording's hash, so it comes back with
  the song; and the last 6 recordings themselves, listed by the song button
  (`openMenu`) to open again.
- **Bars**: `readMidi` gives the MIDI file's bar starts (its time signatures,
  4/4 without), `alignScore` puts them in the recording's time (`st.bars`).
  They are drawn on the roll; A and B go to the nearest bar line, and
  PageUp / PageDown move the loop a bar (its own length without bars).
- **Score files** (`sheet.js`, loaded with alphaTab from `vendor/` only when
  one is opened): MusicXML (`.musicxml`, `.mxl`, `.xml`) and Guitar Pro
  (`.gp`, `.gp3` to `.gp5`, `.gpx`). alphaTab reads the file and makes a MIDI
  file of it (`readSheet`), which goes the way any MIDI file does
  (`companion` in `app.js`): alone it is the song, with a recording it is
  placed on it. A piano score's two staves are the two hands. The sheet
  (`#sheet`, above the roll; `st.sheet`) is drawn by alphaTab (`showSheet`,
  no workers, no player) with a cursor on the last note struck: notes keep
  their MIDI `tick`, alphaTab finds the beat at a tick (`moveCursor`). A
  click on a beat goes to its first note. alphaTab's own attribution line
  in the drawing must stay (its licence terms).
- **A MIDI file's sheet** (`engrave.js`, pure): a MIDI file whose notes sit
  on the sixteenth-note grid (at least 90 % of them) is written out as
  MusicXML for a piano, one voice per hand, cut into note values and tied
  (by the dotted-quarter beat in 6/8, 9/8, 12/8), in the major key most of
  its notes are in. `companion` gives it to `readSheet` like a score file
  (with the MIDI file's `division`, so its ticks find the beats), and the
  sheet shows. The notes and sound stay the MIDI file's own. A file played
  in by hand, or the notes found in a recording, get no sheet. The menu's
  Save section ("Sheet, as MusicXML") saves it.
- **Tempo**: the metronome's tempo is the song's own unless the user set one
  for the song (`st.bpmMine`, kept with the song): read from a MIDI file or
  score opened alone, taken from how a placed score is played in the
  recording (`placedTempo`), or else heard (`tempoOf` in `notes.js`: the
  onsets' autocorrelation, refined over 8 beats; the worker sends it with
  the last notes). A tempo read or heard is brought between 50 and 200.
- **Sheet look**: alphaTab draws in the app's colours and font (`look` in
  `sheet.js`, redrawn when the theme changes) on a card like the roll's.
  Nothing may cover alphaTab's attribution in the drawing.
- **No waveform**: the whole-song strip then has the time ruler and the play
  head (`drawOver`), and the zoom pill is hidden.
- **Name**: the app was Learnote until it became Adagio. What it keeps in
  the browser still goes by the old name (localStorage `learnote:` keys,
  IndexedDB `learnote` and `learnote-songs`), so nothing saved is lost.
- **One row of sheet**: the sheet panel is as high as the line of music
  being played and shows only that line (`showRow` in `sheet.js`).
- **Panels**: the menu's Show section turns the waveform (`st.wave`), the
  piano roll and the sheet on and off, each on its own; the whole-song
  strip stays. The view's width is the page's (`viewWidth`), not the
  waveform's.
- **Saved loops** (`st.loops`, kept with the song's markers): the menu's
  "Save this loop" names the loop (by its bars, or its times) and lists
  the saved ones: a click goes to one, Delete removes it.
- **Heard before**: the page asks the worker (`recall`) before resampling;
  only on `need` does it resample and send `run`.
- **Mute** silences the song, not the metronome, which also runs while the
  song is paused.
- **MIDI alone**: a MIDI file opened over the demo or another MIDI file is the
  song itself: `tones` makes its sound (three harmonics per note, worked out
  sample by sample) and its notes are shown as they are, with no model.
- **Drawing**: three canvases share one view (`st.view.start`, `st.view.pps`):
  the waveform (peaks per 256 samples, min/max per pixel), the piano roll
  (keyboard on the left, drawn like a piano on its side), and the whole-song
  overview. Frames run only while playing or once after a change
  (`draw()` schedules `tick()`), and paint only when something changed or the
  play head reached another pixel. What changes seldom (the waveform, the
  vertical roll's notes, the overview's waveform) is kept on offscreen
  canvases (`layer()`, redrawn when their key changes) and copied each
  frame. The notes are sorted by start, so `findNote()` finds those in
  view by a binary search.
- **Idle**: nothing runs while paused. The audio clock is suspended
  1.5 s after the last sound (`idleAudio()`), since the stretch node
  otherwise keeps processing silence; `wakeAudio()` resumes it. The
  metronome schedules its clicks from a timer that runs only while it is on.
- **Saved**: per song (by name and size) in localStorage: markers, loop,
  speed, pitch. Global: volume, metronome, note level, open dock panels.
- **Inside Claude** (the published artifact) the page uses `window.claude`
  for downloads (MIDI, markers; as a `.zip`, the only allowed type) and desktop install;
  elsewhere a plain `.mid` download and the service worker.

- **Export**: the menu saves `adagio.json`: `songs`, one entry per song
  that has markers or saved loops (`song` file name, `size`, `sha256` of the
  file's bytes, `null` for the demo tune and for songs saved before hashes
  were kept, `markers` with `time` in seconds and `label`, and `loops` with
  `name`, `start` and `end` in seconds), and `shortcuts`, only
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
  The logo is a lowercase a drawn as a half note, the long slow note,
  followed by the two dots of a repeat sign; `icon.svg` repeats it on the
  dark theme's colours.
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
  that Pitch, Metronome and Speed are chips with only their label and value
  (still one row with the player; at 760 px and less A, B and the loop
  switch go behind one loop button, which opens them the same way); a chip opens its controls in a
  panel as wide as the dock, above it (`sheet`).
  A MIDI file's sustain pedal (`ring` on its notes) is heard, not drawn. At 820 px and less the header loses its texts.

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
