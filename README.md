# Adagio

**Slow it down. Loop it. Learn it.**

A practice player for learning songs, in your browser. Nothing is uploaded.

**[Open Adagio](https://ADAGIO-URL-HERE)**

## What it does

- **Slow down** a recording without changing its pitch.
- **Loop** the hard bar, and save your loops.
- **Follow the sheet music**, with a cursor on the note being played.
- **See the notes** on a piano roll, one hand at a time if you like.
- **Change the key** to suit your voice or tuning.
- **Keep time** with a metronome at the song's own tempo.

Your songs, loops and markers are remembered, and it works offline.

## Companion files

A recording is all you need: Adagio finds the notes in it. For exact notes
and sheet music, add a companion file of the same song. Adagio lines it up
with the recording.

| Companion | Gives you |
| --- | --- |
| MIDI | exact notes, bars and a sheet |
| MusicXML | the published sheet music |
| Guitar Pro | sheet music and tablature |

No recording? Open a companion on its own and Adagio plays it.

## Run it yourself

There is nothing to build or install. Serve the folder and open it:

```
git clone https://github.com/Mik3Rizzo/adagio
cd adagio
python -m http.server 8000
```

Then go to http://localhost:8000. To host it, deploy the folder as it is to
any static host (Vercel, Netlify, GitHub Pages).

## Credits

Copyright (C) 2026 [Michele Rizzo](https://github.com/Mik3Rizzo). Free software under the
[GNU AGPL 3.0](LICENSE): use it, change it and share it, as long as your
version stays open under the same licence.

If Adagio helps you practise, you can [buy me a coffee on Ko-fi](https://ko-fi.com/michelerizzo).

Adagio stands on these open source projects, each under its own licence:

- [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT): speed and pitch
- [Basic Pitch](https://github.com/spotify/basic-pitch) by Spotify (Apache 2.0): finding the notes
- [ONNX Runtime Web](https://onnxruntime.ai) (MIT): running the model
- [alphaTab](https://alphatab.net) (MPL 2.0): sheet music and tablature
- [Bravura](https://github.com/steinbergmedia/bravura), Copyright (c) Steinberg Media Technologies GmbH ([SIL OFL 1.1](https://openfontlicense.org)): the music font
