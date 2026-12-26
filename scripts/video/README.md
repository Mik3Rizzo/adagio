# The video

The video in the main README, filmed from the app itself: a real browser runs it, frame by frame, so a new look of the app only takes a new run.

## Make it

It needs Node, FFmpeg, and Python with NumPy. From the root of the repository:

```sh
npm install --no-save --no-package-lock playwright-core
npx playwright-core install chromium
node scripts/video/make.mjs
python scripts/video/check.py
```

It takes some minutes and writes `scripts/video/out/adagio.mp4`, which git ignores: the video is kept on GitHub as an attachment, not in the repository.

`check.py` looks for flashes and measures the sound against the notes and the keys lit; look at `out/check.png` and listen to the video too.

To see single frames while changing something, at 1 and 16.5 seconds:

```sh
node scripts/video/make.mjs stills 1 16.5
```

## Change it

- `timeline.json`: when each scene starts, and which part of the song plays when, at what speed and pitch. Times are in seconds.
- `video.html`: the scenes, with their titles, camera and what they do in the app.
- `make.mjs`: serves the app with a handle on it, slows the music with the app's own library, films and encodes. The handle uses names of `src/app.js`: when one is renamed there, rename it here.
- `mix.py`: puts the music together.

## Publish it

Edit [the demo video issue](https://github.com/Mik3Rizzo/adagio/issues/2), drop the new file in place of the old one and put its link in the main README. The issue stays closed, and is not to be deleted: the video goes with it.

The credit on the last frame stays, and goes with the video wherever it is posted: the recording is under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), which asks for it and puts the video under the same licence.
