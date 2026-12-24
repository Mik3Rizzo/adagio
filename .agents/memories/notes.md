# Notes
- `src/notes.js` ports Basic Pitch's `note_creation.py`; its header lists each deliberate departure.
- The model's grid is kept in IndexedDB by file SHA-256. Bump the worker's `VERSION` when the model or grid changes; notes and score placing are recomputed from the grid and need no bump.
- The page sends `recall` first and resamples only on `need`.
- A score opened with a recording is placed on it (`alignScore`) and replaces the notes found. It is lined up at several speeds: a score faster than the recording lines up seconds off at its own.
- `poor` ("Poor match"): the share of notes heard can't tell, another song in the same key reaches 85 %; the score must also fit better than played backwards. The companion's own notes, bars and tempo are then shown (user ruling).
- `st.all` (every note) and `st.notes` (shown) stay sorted by start: `findNote` and `noteAt` rely on it.
- Tempo order: user's (`st.bpmMine`), file's, placed score's (`placedTempo`), heard (`tempoOf`); a MIDI file played in with no tempo (`untimed`: 120, notes off its ticks' grid) counts as heard, by its notes (`tempoPlayed`); only a heard tempo is folded into 50 to 200 (`heardTempo`), a written or placed one is taken as it is.
