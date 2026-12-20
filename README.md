<h1 align="center">Adagio</h1>

<p align="center"><b>Slow it down. Loop it. Learn it.</b></p>

<p align="center">A practice player for learning songs, in your browser.<br>Nothing is uploaded.</p>

<p align="center">
  <a href="https://ADAGIO-URL-HERE"><img src="https://img.shields.io/badge/Open_Adagio-3b63e6?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjIuNCAzIDI0IDI0Ij48cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xOC4zNiAxMi4yM0E3LjQgNS42LTIyIDEgMCA0LjY0IDE3Ljc3IDcuNCA1LjYtMjIgMSAwIDE4LjM2IDEyLjIzWk0xNS43NiAxMS42OEE1LjQgMi41LTM4IDEgMCA3LjI0IDE4LjMyIDUuNCAyLjUtMzggMSAwIDE1Ljc2IDExLjY4WiIgZmlsbD0iI2ZmZiIvPjxwYXRoIGQ9Ik0xNy40IDEzLjlWMTkuNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8%2BPGNpcmNsZSBjeD0iMjIuNiIgY3k9IjEzLjYiIHI9IjEuOSIgZmlsbD0iI2ZmZiIvPjxjaXJjbGUgY3g9IjIyLjYiIGN5PSIxOS44IiByPSIxLjkiIGZpbGw9IiNmZmYiLz48L3N2Zz4%3D" alt="Open Adagio"></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL_3.0-2b313a?style=flat-square" alt="Licence: GNU AGPL 3.0"></a>
  <a href="https://ko-fi.com/michelerizzo"><img src="https://img.shields.io/badge/Ko--fi-buy_me_a_coffee-6f95ff?style=flat-square" alt="Buy me a coffee on Ko-fi"></a>
</p>

## What it does

<table>
<tr>
<td width="33%" valign="top"><b>Slow down</b><br>a recording without changing its pitch.</td>
<td width="33%" valign="top"><b>Loop</b><br>the hard bar.</td>
<td width="33%" valign="top"><b>Follow the sheet music</b><br>with a cursor on the note being played.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>See the notes</b><br>on a piano roll, one hand at a time if you like.</td>
<td width="33%" valign="top"><b>Change the key</b><br>to suit your voice or tuning.</td>
<td width="33%" valign="top"><b>Keep time</b><br>with a metronome at the song's own tempo.</td>
</tr>
</table>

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

## Run it yourself

Nothing to build. Serve the folder, or deploy it as it is to any static host:

```sh
git clone https://github.com/Mik3Rizzo/adagio && cd adagio
python -m http.server 8000
```

To work on it, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

Copyright (C) 2026 [Michele Rizzo](https://github.com/Mik3Rizzo), free software under the [GNU AGPL 3.0](LICENSE).

Built on:

- [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT): speed and pitch
- [Basic Pitch](https://github.com/spotify/basic-pitch) by Spotify (Apache 2.0): finding the notes
- [ONNX Runtime Web](https://onnxruntime.ai) (MIT): running the model
- [alphaTab](https://alphatab.net) (MPL 2.0): sheet music and tablature
- [Bravura](https://github.com/steinbergmedia/bravura), Copyright (c) Steinberg Media Technologies GmbH (SIL OFL 1.1): the music font
- [Libre Bodoni](https://github.com/impallari/Libre-Bodoni) by Pablo Impallari and Rodrigo Fuenzalida (SIL OFL 1.1): the lettering
