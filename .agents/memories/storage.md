# Storage
- Names keep the former app name so saved data survives: localStorage prefix `learnote:`, IndexedDB `learnote` and `learnote-songs`.
- Per song (key: name and size): markers, loop, speed, pitch, the user's tempo.
- A recording's MIDI or score file is kept under the recording's hash and returns with it.
- The last `RECENT` files opened as the song, companions opened alone included, are in `songs`; the newest reopens at start, the demo only without one, with the splash and the tour until `welcomed` is set.
- `forget` clears recent songs, companions and heard grids; markers and per-song settings stay.
