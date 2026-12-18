# Learnote

Learn a song by slowing it down: play it slower without changing the pitch, change the
key, loop the hard part between A and B, and see the notes on a piano roll,
found automatically and split into right and left hand.

Runs in any modern browser, on desktop and phone. Nothing is uploaded: the
song is played and analysed on your own device.

## Run it locally

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Publish it

Upload this folder to any static host (GitHub Pages, Netlify, Cloudflare
Pages). Over HTTPS it can be installed as an app and works offline.

## Keys

Space play / pause · [ ] loop start / end · L loop on / off · ← → move 1 s ·
↑ ↓ pitch · , . speed · M marker · N piano roll · K metronome · T tap tempo

## Credits

- [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT): speed and pitch
- [Basic Pitch](https://github.com/spotify/basic-pitch) by Spotify (Apache 2.0): finding the notes
- [ONNX Runtime Web](https://onnxruntime.ai) (MIT): running the model
