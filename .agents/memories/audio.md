# Audio
- The stretch node takes samples at the output's rate: `loadIntoStretch` resamples first, else the song plays fast and sharp.
- The audio context is suspended 1.5 s after the last sound (`idleAudio`): the node otherwise keeps processing silence.
- `st.song` is the recording; `st.buffer` is what plays (the recording, or notes as sound from `tones`).
- The MIDI source plays in the recording's time, so position, loop and markers hold across Song / MIDI.
- The volume scales the song, the MIDI keyboard and the metronome, each with its own level (`st.mix`); Mute silences the song only. "Follow speed": BPM times speed; Tap undoes the speed.
- Slow work runs inside `busy(text, work)`, which shows `#busy`.
- The played piano's recordings come from `tambien.github.io/Piano` and are kept by the page in the `adagio-piano` cache; `sw.js` leaves that host alone.
- MIDI keyboard (`listenKeys`, `strike`): a MIDI message is not a user gesture, so its sound needs one click on the page first; `st.keysIn` is off until asked for (the tour's play-along stop, the menu), as the browser may ask the user for permission; the recordings load and the context stays awake only while a keyboard is connected (`keyboardGone`, unplugged or turned off, lets go of its keys and calls `idleAudio`), and each recording plays from its first sound (`from`), both to cut the delay.
