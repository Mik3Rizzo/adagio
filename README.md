<h1 align="center">Adagio</h1>

<p align="center"><b>Slow it down. Loop it. Learn it.</b></p>

<p align="center">A practice player for learning songs, in your browser.</p>

<p align="center">
  <a href="https://adagio-music.vercel.app"><img src="https://img.shields.io/badge/Open_Adagio-3b63e6?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjIuNCAzIDI0IDI0Ij48cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xOC4zNiAxMi4yM0E3LjQgNS42LTIyIDEgMCA0LjY0IDE3Ljc3IDcuNCA1LjYtMjIgMSAwIDE4LjM2IDEyLjIzWk0xNS43NiAxMS42OEE1LjQgMi41LTM4IDEgMCA3LjI0IDE4LjMyIDUuNCAyLjUtMzggMSAwIDE1Ljc2IDExLjY4WiIgZmlsbD0iI2ZmZiIvPjxwYXRoIGQ9Ik0xNy40IDEzLjlWMTkuNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8%2BPGNpcmNsZSBjeD0iMjIuNiIgY3k9IjEzLjYiIHI9IjEuOSIgZmlsbD0iI2ZmZiIvPjxjaXJjbGUgY3g9IjIyLjYiIGN5PSIxOS44IiByPSIxLjkiIGZpbGw9IiNmZmYiLz48L3N2Zz4%3D" alt="Open Adagio"></a>
  <a href="https://ko-fi.com/michelerizzo"><img src="https://img.shields.io/badge/Ko--fi-2b313a?style=for-the-badge&logo=kofi&logoColor=white" alt="Buy me a coffee on Ko-fi"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/Contribute-2b313a?style=for-the-badge&logo=github&logoColor=white" alt="Contribute: run and develop Adagio"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/AGPL_3.0-2b313a?style=for-the-badge&logo=gnu&logoColor=white" alt="Licence: GNU AGPL 3.0"></a>
  <a href="changelog/0.2.0.json"><img src="https://img.shields.io/badge/v0.2.0-2b313a?style=for-the-badge" alt="Version 0.2.0: what is new"></a>
</p>

https://github.com/user-attachments/assets/caed6edf-ecf9-4a88-90ee-c96ec1b51e1f

## What it does

- **Slow down** a recording without changing its pitch.
- **Loop** the hard bar.
- **Follow the sheet music**: the notes light up as they play.
- **See the notes** on a piano roll, one hand at a time if you like.
- **Change the key** to suit your voice or tuning.
- **Play along** on a MIDI keyboard, with a grand piano sound.
- **Keep time** with a metronome at the song's own tempo.

Your songs, loop and markers are remembered, and it works offline.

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
