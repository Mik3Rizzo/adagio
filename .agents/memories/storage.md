# Storage
- Names keep the former app name so saved data survives: localStorage prefix `learnote:`, IndexedDB `learnote` and `learnote-songs`.
- Per song (key: name and size): marks, loop, speed, pitch, the user's tempo. A file with another name takes what is kept under its `hash` (`savedOf`).
- A recording's MIDI or score file is kept under the recording's hash and returns with it.
- The last `RECENT` files opened as the song, companions opened alone included, are in `songs`; the newest reopens at start, the demo only without one, with the splash and the tour until `welcomed` is set.
- Export (`src/backup.js`, `adagio-<date>-<time>.json`): the marks, loops and settings of every song, never the songs nor their companions (user ruling). The module's header holds the rules for changing the format; released files must keep opening. A new per-song setting goes in `saveSong`, `takeSaved`, `written` and `readSong`.
- Import replaces everything kept of every song, after a warning (user ruling), with an Undo right after.
- `keepData` asks the browser to keep the data (`navigator.storage.persist`) at the first mark or import, never at the start: Firefox asks the user. It can be refused, so the export stays the safe copy.
- `forget` clears recent songs, companions and heard grids; marks and per-song settings stay. It runs when its Undo notice ends; `forgetting` is kept meanwhile, so a page closed before does it at the next start (deleting at once and putting the records back may fail where a Blob goes with its record: not tested in Safari).
