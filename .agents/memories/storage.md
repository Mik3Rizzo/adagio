# Storage
- Names keep the former app name so saved data survives: localStorage prefix `learnote:`, IndexedDB `learnote` and `learnote-songs`.
- Per song (key: name and size): markers, loop, speed, pitch, the user's tempo.
- A recording's MIDI or score file is kept under the recording's hash and returns with it.
- Export: `adagio.json` (`saveData`); no import.
