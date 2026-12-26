# Developing Adagio

## Run it

There is nothing to install or build. Serve the folder and open http://localhost:8000, or deploy it as it is to any static host:

```sh
git clone https://github.com/Mik3Rizzo/adagio && cd adagio
python -m http.server 8000
```

Modules and workers do not load from `file://`, so opening `index.html` directly does not work.

## Check a change

There are no automated tests yet. Run `node --check` on the `.js` files you changed, then try the app by hand: the list is in [conventions](../.agents/memories/conventions.md), with the other rules of the project (no build step, cache and icon versions, licences).

## Commits

One commit per reason for changing, with a one-line [Conventional Commits](https://www.conventionalcommits.org) title, for example `fix(audio): resample songs to the output rate`.

## Project memories

What the code cannot tell you is written down in `.agents/memories/`, for people and coding agents alike. Start at [core.md](../.agents/memories/core.md): it maps each part of the code to the memory to read before touching it.

Keep them lean:

- Write only what the code cannot tell: intent, gotchas, contracts between files, decisions already taken.
- One short fact per line, with file and function names as they are in the code.
- One memory per area, each linked from `core.md`.
- When a change makes a line wrong, fix or delete that line in the same commit. Never add a note beside an old one.
- Plans and ideas not done stay out of the memories.
