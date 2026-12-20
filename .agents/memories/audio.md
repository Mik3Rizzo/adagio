# Audio
- The stretch node takes samples at the output's rate: `loadIntoStretch` resamples first, else the song plays fast and sharp.
- The audio context is suspended 1.5 s after the last sound (`idleAudio`): the node otherwise keeps processing silence.
- `st.song` is the recording; `st.buffer` is what plays (the recording, or notes as sound from `tones`).
- The MIDI source plays in the recording's time, so position, loop and markers hold across Song / MIDI.
- Mute silences the song, not the metronome. "Follow speed": BPM times speed; Tap undoes the speed.
- Slow work runs inside `busy(text, work)`, which shows `#busy`.
- The played piano's recordings come from `tambien.github.io/Piano` and are kept by the page in the `adagio-piano` cache; `sw.js` leaves that host alone.
- MIDI keyboard (`listenKeys`, `strike`): a MIDI message is not a user gesture, so its sound needs one click on the page first; held keys keep the context awake.
