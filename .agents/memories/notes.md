# Notes
- `src/notes.js` ports Basic Pitch's `note_creation.py`; its header lists each deliberate departure.
- The model's grid is kept in IndexedDB by file SHA-256. Bump the worker's `VERSION` when the model or grid changes; notes and score placing are recomputed from the grid and need no bump.
- The page sends `recall` first and resamples only on `need`.
- A score opened with a recording is placed on it (`alignScore`) and replaces the notes found; under 60 % heard: "MIDI doesn't fit".
- `st.all` (every note) and `st.notes` (shown) stay sorted by start: `findNote` and `noteAt` rely on it.
- Tempo order: user's (`st.bpmMine`), file's, placed score's (`placedTempo`), heard (`tempoOf`); a found tempo is folded into 50 to 200.
- `vendor/basic-pitch-model.mjs` is the model as base64: the Claude artifact host cannot serve `.onnx`.
