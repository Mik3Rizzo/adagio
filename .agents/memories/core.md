# Core
Adagio: browser practice player (slow down, change key, loop, piano roll, sheet music); songs never uploaded; PWA.
Plain ES modules, no build, no framework; Web Audio worklet, module Worker, canvases; localStorage, IndexedDB.
Page files at the root; own code in `src/`; third-party code is linked, not kept.
- any task: [conventions](conventions.md)
- touching playback or `tones` in `src/app.js`: [audio](audio.md)
- touching `src/notes*.js`, `src/hands.js`, `src/score.js`, tempo: [notes](notes.md)
- touching `src/sheet.js`, `src/engrave.js`, `src/frets.js`, `#sheet`, `#part`: [sheet](sheet.md)
- touching `src/marks.js`, `st.marks`, `songBars`, `#marks`: [marks](marks.md)
- touching `index.html`, `src/tour.js`, the canvases, the dock, the menu: [ui](ui.md)
- touching `src/backup.js` or anything saved, exported or cached: [storage](storage.md)
- touching `scripts/video/`, or renaming in `src/app.js` or `index.html` what it films: [video](video.md)
