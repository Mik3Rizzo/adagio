# The demo video
- `scripts/video/make.mjs` films the app through `HANDLE` and a patched `position()`, both by names of `src/app.js`; `scripts/video/video.html` reads its element ids, `st` and `data-rate`: rename them there too. Quick check: `node scripts/video/make.mjs stills 1 16.5`.
- `.vercelignore` keeps what the app does not load off the website, `scripts/` and `.github/` included (user ruling).
- The video is never committed (user ruling): it is an attachment of the closed issue 2, "Demo video", which is never deleted; its link is in `README.md`.
