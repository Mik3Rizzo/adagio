<h1 align="center">Adagio</h1>

<p align="center"><b>Slow it down. Loop it. Learn it.</b></p>

<p align="center">A practice player for learning songs, in your browser or as an app, even offline.</p>

<p align="center">
  <a href="https://adagio-music.vercel.app"><img src="docs/open.svg" alt="Open Adagio"></a>
</p>

<p align="center">
  <a href="https://github.com/Mik3Rizzo/adagio/releases/latest"><img src="https://img.shields.io/github/v/release/Mik3Rizzo/adagio?label=version&color=3b63e6" alt="Latest version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Mik3Rizzo/adagio?color=3b63e6" alt="License: GNU AGPL 3.0"></a>
  <a href="https://ko-fi.com/michelerizzo"><img src="https://img.shields.io/badge/Fancy_an_espresso%3F-ff5e5b?logo=kofi&logoColor=white" alt="Fancy an espresso? Support Adagio on Ko-fi"></a>
</p>

https://github.com/user-attachments/assets/caed6edf-ecf9-4a88-90ee-c96ec1b51e1f

## What it does

- **Slow it down** without changing the pitch, or change the key.
- **Loop** the part you're stuck on.
- **Follow the notes** in sheet music, guitar tab or a piano roll as they play.
- **Mark** sections, measures, beats and chords as you listen, and write notes anywhere in the song.
- **Play along** on a MIDI keyboard and see when you hit the right notes.
- **Practise one hand** at a time on the piano.
- **Keep time** with a metronome at the song's own tempo.

Your songs, loops and marks are remembered. Export your marks to one file to move
them to another computer.

## Companion files

A recording is all you need: Adagio finds the notes in it. For exact notes
and sheet music, add a companion file of the same song. Adagio lines it up
with the recording.

| Companion | Gives you |
| --- | --- |
| **MIDI** | exact notes, bars and a sheet |
| **MusicXML** | the published sheet music |
| **Guitar Pro** | sheet music and tablature |

> No recording? Open a companion on its own and Adagio plays it.

## Credits

Copyright (C) 2026 [Michele Rizzo](https://github.com/Mik3Rizzo), free software under the [GNU AGPL 3.0](LICENSE).

Built on:

- [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT): speed and pitch
- [Basic Pitch](https://github.com/spotify/basic-pitch) by Spotify (Apache 2.0): finding the notes
- [ONNX Runtime Web](https://onnxruntime.ai) (MIT): running the model
- [alphaTab](https://alphatab.net) (MPL 2.0): sheet music and tablature
- [Bravura](https://github.com/steinbergmedia/bravura), Copyright (c) Steinberg Media Technologies GmbH (SIL OFL 1.1): the music font
- [Libre Bodoni](https://github.com/impallari/Libre-Bodoni) by Pablo Impallari and Rodrigo Fuenzalida (SIL OFL 1.1): the lettering
- [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm (CC BY 3.0), as prepared for [Tone.js Piano](https://github.com/tambien/Piano): the piano you play
- [Pachelbel's Canon](https://commons.wikimedia.org/wiki/File:Pachelbel%27s_Canon.ogg) played by [Lee Galloway](http://www.leegalloway.com/) (CC BY-SA 3.0): the demo; its score, `demo/canon.musicxml`, is written down from it and under the same licence

The libraries, the piano's recordings and the demo's are loaded from their public hosts, not kept in this repository.
