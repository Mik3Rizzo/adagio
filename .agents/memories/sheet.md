# Sheet
- alphaTab only reads and draws, loaded on first use; its MIDI file of the score goes through `companion` like any MIDI file.
- `moveCursor(tick)` takes the MIDI file's ticks; alphaTab counts 960 a quarter note (`scale`, `slack`).
- `#sheet` shows one line: `showRow` hides every other line's element.
- Sounding note heads: `.heads` elements from `noteHeadBounds` (needs `core.includeNoteBounds`), blend mode by `data-ink`.
- A MIDI file gets a sheet only with at least 90 % of its notes on the sixteenth grid (`src/engrave.js`); the sheet is display only.
