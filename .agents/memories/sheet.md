# Sheet
- alphaTab only reads and draws, loaded on first use; its MIDI file of the score goes through `companion` like any MIDI file.
- `moveCursor(tick)` takes the MIDI file's ticks; alphaTab counts 960 a quarter note (`scale`, `slack`).
- `#sheet` shows one line: `showRow` hides every other line's element.
- Sounding notes: a `<style>` rule on alphaTab's beat groups (`g.b<id>`) colours heads; stems lie outside the groups and are matched by place (`lightStems`). No cursor line (user ruling: it covered the notes); a hand practised alone is the only one coloured.
- Notes get a sheet only with at least 90 % of them on a sixteenth grid (`src/engrave.js`): a MIDI file's own ticks first; failing that, and for notes heard in a recording, the steady grid `fitGrid` finds near a tempo (the user's, then the one found). The sheet is display only.
- `fitGrid` sets `tick` in sixteenths (`division` 4) and takes bar 1 at the first note, in 4/4; a fitted MIDI file's `bars` and `division` are the fit's, not the file's.
- No sheet for want of a steady beat: `st.fit` (the song's) or `st.score.fit` (the companion's) holds the share that fits, told by `#badge`.
- `st.notation` (both, notes, tab) sets the staff flags of `page.tabs` only, the staves the file writes both ways; `staveProfile` stays the default, so every other staff is drawn as its file says.
