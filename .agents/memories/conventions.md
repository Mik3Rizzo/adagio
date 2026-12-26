# Conventions
- No build, no installed dependencies, nothing heavy in the repo: a library is its published file at a pinned version on jsDelivr (URL in the importing file), credited in `README.md` with its licence; `sw.js` keeps it in `adagio-libs`. `vendor/` holds only what has no public copy.
- Run: `python -m http.server 8000` (not `file://`). Check: `node --check` on changed `.js`, then by hand (the demo opens, its instruments switch, a recording's notes appear, play, loop, speed, pitch, menu, 380 px, light and dark). No tests.
- Served file changed: bump `CACHE` in `sw.js`; new served file: add to its `FILES`; a library's URL changed: also in its `LIB_FILES`, for offline use after one visit. `icon.svg` changed: bump `?v=` in `index.html` and `manifest.webmanifest`.
- Copyrighted test songs are never committed: copies are `*.tmp.*`, deleted after the check.
- alphaTab's credit in the drawn score stays visible (its terms): never hide, cover or crop it.
- Ideas not done: `TODO.md` (ignored).
- Release: version in `VERSION` (`src/app.js`), notes in `changelog/X.Y.Z.json` (shown by the menu, listed in `FILES` of `sw.js`), tag `vX.Y.Z` with its GitHub release (the version badge in `README.md` shows the latest), subject `chore(release): vX.Y.Z`; `main` is the bump branch.
- Hosted on Vercel Hobby, support link included (user ruling); if Vercel objects, GitHub Pages allows donation buttons in writing.
- Visits: Vercel Web Analytics, `/_vercel/insights/script.js` in `index.html`, served by Vercel only (404 on a local server is expected), turned on in the project's Analytics page; page views only, Hobby has no custom events.
