// Adagio: a practice player for learning a song by slowing it down.
// Audio: Signalsmith Stretch (MIT) in an AudioWorklet does speed, pitch and
// the A–B loop on the decoded song. Notes: notes-worker.js (Basic Pitch).
// Third-party code is not kept here: each library is its published file, at a pinned
// version, from a public host (jsDelivr), and sw.js keeps it for offline use.
const STRETCH = "https://cdn.jsdelivr.net/npm/signalsmith-stretch@1.3.2/SignalsmithStretch.mjs";
import { isBlackKey, minFramesFor, RATE } from "./notes.js";
import { assignHands } from "./hands.js";
import { handsFromTracks, isMidi, readMidi, tempoPlayed, untimed } from "./score.js";
import { engrave, fitGrid } from "./engrave.js";
import { makeTour } from "./tour.js";

const VERSION = "0.2.0"; // the release: its notes are changelog/<version>.json
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const noteName = (p) => `${NAMES[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 1}`;
const fmt = (t, tenths = true) => {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return tenths ? `${m}:${s.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(s)).padStart(2, "0")}`;
};
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem("learnote:" + key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem("learnote:" + key, JSON.stringify(value));
    } catch {
      // storage unavailable: nothing kept
    }
  },
};

/* ---------- Keys ---------- */

// Every shortcut: its default key and what it does. A key is named as
// keyName() names it ("a", "Space", "Shift+ArrowUp"); the user's own keys
// are kept in "keys" and edited in the menu.
const ACTIONS = {
  play: ["Space", () => togglePlay()],
  start: ["Home", () => seek(looping() ? st.loop.a : 0)],
  back: ["ArrowLeft", () => seek(position() - 1)],
  fwd: ["ArrowRight", () => seek(position() + 1)],
  back5: ["Shift+ArrowLeft", () => seek(position() - 5)],
  fwd5: ["Shift+ArrowRight", () => seek(position() + 5)],
  speedDown: ["ArrowDown", () => setRate(st.rate - 0.01)],
  speedUp: ["ArrowUp", () => setRate(st.rate + 0.01)],
  semiDown: ["Shift+ArrowDown", () => setSemis(st.semis - 1)],
  semiUp: ["Shift+ArrowUp", () => setSemis(st.semis + 1)],
  centDown: [",", () => setCents(st.cents - 1)],
  centUp: [".", () => setCents(st.cents + 1)],
  bpmDown: ["[", () => setBpm(st.metro.bpm - 1)],
  bpmUp: ["]", () => setBpm(st.metro.bpm + 1)],
  volDown: ["9", () => setVolume(st.volume - 5)],
  volUp: ["0", () => setVolume(st.volume + 5)],
  zoomOut: ["-", () => zoom(1 / 1.6)],
  zoomIn: ["+", () => zoom(1.6)],
  fitSong: ["f", () => fitSong()],
  fitLoop: ["g", () => fitLoop()],
  setA: ["a", () => setEdge("a")],
  setB: ["b", () => setEdge("b")],
  loop: ["l", () => toggleLoop()],
  loopBack: ["PageUp", () => moveLoop(-1)],
  loopFwd: ["PageDown", () => moveLoop(1)],
  mark: ["m", () => toggleMark()],
  roll: ["n", () => showPanel("roll")],
  metro: ["k", () => metroToggle()],
  tap: ["t", () => tap()],
  open: ["o", () => openMenu()],
};
// The menu's list of them: a label, then its one or two shortcuts (down, up).
const KEY_ROWS = [
  ["Play / pause", "play"],
  ["Back to the start", "start"],
  ["Skip 1 s", "back", "fwd"],
  ["Skip 5 s", "back5", "fwd5"],
  ["Speed", "speedDown", "speedUp"],
  ["Pitch, semitone", "semiDown", "semiUp"],
  ["Pitch, cent", "centDown", "centUp"],
  ["Metronome, tempo", "bpmDown", "bpmUp"],
  ["Volume", "volDown", "volUp"],
  ["Zoom", "zoomOut", "zoomIn"],
  ["Fit the view to the song / loop", "fitSong", "fitLoop"],
  ["Loop start / end", "setA", "setB"],
  ["Loop on / off", "loop"],
  ["Move the loop a bar", "loopBack", "loopFwd"],
  ["Add / remove a marker", "mark"],
  ["Piano roll on / off", "roll"],
  ["Metronome on / off", "metro"],
  ["Tap the tempo", "tap"],
  ["Open a song", "open"],
];
const defaultKeys = () => Object.fromEntries(Object.entries(ACTIONS).map(([id, [key]]) => [id, key]));
let keymap = defaultKeys();
const NOT_KEYS = /^(Shift\+)?(Tab|Enter|Escape)$/; // never a shortcut: they move among the controls and press them
for (const [id, key] of Object.entries(store.get("keys", {}))) if (id in keymap && typeof key === "string") keymap[id] = NOT_KEYS.test(key) ? "" : key;
let capturing = null; // the shortcut waiting for its new key, in the menu
const keyName = (e) => {
  const named = e.key === " " || e.key.length > 1;
  const key = e.key === " " ? "Space" : named ? e.key : e.key.toLowerCase();
  return e.shiftKey && named ? "Shift+" + key : key;
};
const KEY_LABELS = { ArrowLeft: "\u2190", ArrowRight: "\u2192", ArrowUp: "\u2191", ArrowDown: "\u2193", "-": "\u2212" };
const keyLabel = (key) => {
  if (!key) return "none";
  const shift = key.startsWith("Shift+");
  const k = shift ? key.slice(6) : key;
  return (shift ? "Shift " : "") + (KEY_LABELS[k] ?? (k.length === 1 ? k.toUpperCase() : k));
};
// A shortcut's key for a tooltip: " (M)", or nothing when it has none.
const hint = (id) => (keymap[id] ? ` (${keyLabel(keymap[id])})` : "");
function setKeys(next) {
  keymap = next;
  store.set("keys", keymap);
  // Buttons marked data-key name their shortcut in their tooltip.
  for (const el of document.querySelectorAll("[data-key]")) {
    el.dataset.title ??= el.title;
    el.title = el.dataset.title + hint(el.dataset.key);
  }
}
// One key, one shortcut: the key is taken from whichever had it.
function bindKey(id, key) {
  const next = { ...keymap };
  for (const other in next) if (next[other] === key) next[other] = "";
  next[id] = key;
  setKeys(next);
}

const PRESETS = [0.2, 0.35, 0.5, 0.7, 1, 1.1];
const LEVELS = [
  { id: "fewer", label: "Low", title: "Only the notes heard clearly: fewer wrong notes, some quiet ones missed", onset: 0.65, frame: 0.4, min: 0.12 },
  { id: "normal", label: "Normal", title: "The best fit for most recordings", onset: 0.5, frame: 0.3, min: 0.1277 },
  { id: "more", label: "High", title: "Quiet notes too: fewer missed, some wrong ones added", onset: 0.35, frame: 0.22, min: 0.07 },
];

const st = {
  ctx: null,
  stretch: null,
  out: null,
  clicks: null,
  ready: null,
  buffer: null,
  mono: null,
  peaks: null, // [min, max] per BLOCK samples of the mono mix
  sampleRate: 44100,
  duration: 0,
  name: "",
  key: "",
  playing: false,
  pos: 0,
  anchor: { input: 0, at: 0 },
  rate: 1,
  semis: 0,
  cents: 0,
  loop: { a: null, b: null, on: false },
  marks: [],
  view: { start: 0, pps: 50 },
  follow: true,
  volume: store.get("volume", 100), // of everything
  mix: { song: 100, keys: 100, metro: 100, ...store.get("mix", {}) }, // and of each part, within it
  muted: false,
  notes: [], // the notes shown, sorted by start: `all`, or one hand's
  all: [], // every note of the song
  alone: null, // a companion file that is the song itself: { name, bytes }
  hands: "both", // the hands shown and, of a MIDI file's notes, heard: "both", "L" or "R"
  bpmMine: false, // the tempo was set by the user for this song (else read or heard)
  bars: [], // where the bars start, in seconds, when a MIDI file says
  longest: 0, // the longest note, in seconds
  notesState: "idle", // idle | loading | finding | found
  notesDone: 0,
  midi: false, // the song was made from a MIDI file: its notes are its own
  song: null, // the song's own sound; `buffer` is what plays, this or the score's
  source: "song", // what plays: "song", or "midi" (the score's notes as sound)
  sounds: {}, // notes as sound, once made, by the hands heard
  score: null, // { name, notes, bars, hands }: the song's score, when one was added
  placed: null, // how the worker placed it: { shift, heard, fit, bars }
  roll: store.get("roll", true),
  rollDir: store.get("rollDir", "h") === "v" ? "v" : "h", // v: keys on the left, time across; h: keys along the bottom, notes fall
  sheet: store.get("sheet", true), // a score file's sheet music is shown, by the roll
  part: null, // the instrument shown and heard: piano | tab (a guitar) | both; null: the song's own
  own: "piano", // the instruments its notes are for, as its file says: piano | tab | both
  keysIn: store.get("keysIn", false), // a MIDI keyboard is listened to: once asked for, as the browser may ask the user too
  wave: store.get("wave", true), // the waveform is shown (the whole-song strip always is)
  page: null, // a song made from a score file: the score read (sheet.js); a recording's is in `score`
  followPitch: store.get("followPitch", true),
  level: store.get("level", "normal"),
  metro: { on: false, bpm: store.get("bpm", 120), beats: store.get("beats", 4), accent: store.get("accent", true), clicks: [], last: 0, beat: 0, taps: [] }, // `clicks`: the ones scheduled; `last`: the time of the latest; `beat`: the free click's count,
};
const BLOCK = 256;

/* ---------- Audio ---------- */

async function ensureAudio() {
  if (st.ready) return st.ready;
  st.ready = (async () => {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    st.ctx = ctx;
    const { default: SignalsmithStretch } = await import(STRETCH);
    SignalsmithStretch.moduleUrl = STRETCH;
    const stretch = await SignalsmithStretch(ctx);
    st.out = ctx.createGain();
    st.clicks = ctx.createGain();
    st.keysOut = ctx.createGain(); // the MIDI keyboard's notes
    st.keysOut.connect(ctx.destination);
    stretch.connect(st.out).connect(ctx.destination);
    st.clicks.connect(ctx.destination);
    st.stretch = stretch;
    applyVolume();
    if (st.buffer) await loadIntoStretch();
  })();
  return st.ready;
}

// The audio clock stops when nothing sounds: the stretch node otherwise
// keeps working through silence while paused, a steady load on the CPU.
// A short wait first lets the last sounds ring out.
let sleepTimer = 0;
async function wakeAudio() {
  await ensureAudio();
  clearTimeout(sleepTimer);
  await st.ctx.resume();
}
function idleAudio() {
  clearTimeout(sleepTimer);
  // (Never while a MIDI keyboard is listened to: waking up would delay its first note.)
  sleepTimer = setTimeout(() => !st.playing && !st.metro.on && !(st.keysIn && midiAccess?.inputs.size) && st.ctx?.suspend(), 1500);
}

async function loadIntoStretch() {
  const { stretch, buffer } = st;
  if (!stretch || !buffer) return;
  await stretch.dropBuffers();
  // The node takes samples at the audio output's rate: a song decoded at
  // another rate (44.1 kHz on a 48 kHz output) would play fast and sharp,
  // ahead of the play head, so it is resampled first.
  const rate = st.ctx.sampleRate;
  let audio = buffer;
  if (buffer.sampleRate !== rate) {
    const off = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil(buffer.duration * rate), rate);
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start();
    audio = await off.startRendering();
  }
  if (st.buffer !== buffer) return; // another song was opened meanwhile
  const chans = [audio.getChannelData(0), audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0)];
  await stretch.addBuffers(chans.map((c) => c.slice()));
}

const semitones = () => st.semis + st.cents / 100;
const loopReady = () => st.loop.a !== null && st.loop.b !== null && st.loop.b > st.loop.a;
const looping = () => st.loop.on && loopReady();

function params() {
  return {
    rate: st.rate,
    semitones: semitones(),
    loopStart: looping() ? st.loop.a : 0,
    loopEnd: looping() ? st.loop.b : 0,
  };
}

// The song from `input` on, at the speed, pitch and loop now set. The node is told the time of
// the audio clock it is heard at, LEAD from now (what it needs to have the sound whole), so
// the place in the song is known from the clock alone.
// why: the times the node reports are of what it reads, about 0.12 s ahead of what is heard.
const LEAD = 0.06;
function cue(input) {
  st.anchor = { input, at: st.ctx.currentTime + LEAD, rate: st.rate, loop: looping() && { ...st.loop } };
  st.stretch.schedule({ active: true, input, outputTime: st.anchor.at, ...params() });
  metroAgain();
}
function position(at = st.ctx?.currentTime) {
  if (!st.playing || !st.ctx) return st.pos;
  const { input, rate, loop } = st.anchor;
  let t = input + Math.max(0, at - st.anchor.at) * rate;
  if (loop && t >= loop.b) t = loop.a + ((t - loop.a) % (loop.b - loop.a));
  return clamp(t, 0, st.duration);
}

let coming = null; // the play asked for that waits for the audio: a pause meanwhile calls it off
async function play() {
  if (!st.buffer) return;
  const mine = (coming = {});
  await wakeAudio();
  if (coming !== mine) return;
  coming = null;
  let from = st.pos >= st.duration - 0.05 ? 0 : st.pos;
  if (looping() && (from < st.loop.a || from >= st.loop.b)) from = st.loop.a;
  st.pos = from;
  st.playing = true;
  st.follow = true;
  cue(from);
  renderPlay();
}

function pause() {
  coming = null;
  if (!st.playing) return;
  st.pos = position();
  st.playing = false;
  st.stretch.schedule({ active: false });
  metroAgain();
  idleAudio();
  renderPlay();
}

const togglePlay = () => (st.playing ? pause() : play());

function seek(t) {
  st.pos = clamp(t, 0, st.duration);
  if (st.playing) cue(st.pos);
  keepInView(st.pos, true);
  $("now").textContent = fmt(st.pos);
  draw();
}

let resheet = 0;
function retune() {
  clearTimeout(resheet);
  resheet = setTimeout(() => (renderSheet(), draw()), 200); // drawn once for several presses
  if (st.playing) cue(position(st.ctx.currentTime + LEAD));
  saveSong();
  render();
}

function applyVolume() {
  if (!st.out) return;
  const part = (name) => (st.volume / 100) * (st.mix[name] / 100);
  st.out.gain.value = st.muted ? 0 : part("song");
  st.keysOut.gain.value = part("keys");
  st.clicks.gain.value = part("metro");
}

/* ---------- Opening a song ---------- */

// What is kept of the songs opened, in the browser (IndexedDB): the last
// RECENT songs themselves, to open again from the song menu, and each
// recording's companion file, under the hash of the recording's file. Where the
// browser won't store, nothing is kept and nothing fails.
const RECENT = 6;
const kept = (() => {
  let opened;
  const open = () =>
    (opened ??= new Promise((done, fail) => {
      const request = indexedDB.open("learnote-songs", 1);
      request.onupgradeneeded = () => ["songs", "midis"].forEach((name) => request.result.createObjectStore(name));
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    }));
  const ask = async (name, mode, what) => {
    try {
      const request = what((await open()).transaction(name, mode).objectStore(name));
      return await new Promise((done, fail) => ((request.onsuccess = () => done(request.result)), (request.onerror = () => fail(request.error))));
    } catch {
      return undefined;
    }
  };
  return {
    get: (name, key) => ask(name, "readonly", (s) => s.get(key)),
    all: (name) => ask(name, "readonly", (s) => s.getAll()),
    put: (name, key, value) => ask(name, "readwrite", (s) => s.put(value, key)),
    del: (name, key) => ask(name, "readwrite", (s) => s.delete(key)),
    clear: (name) => ask(name, "readwrite", (s) => s.clear()),
  };
})();
const text = (s) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`); // as HTML
const recentSongs = async () => ((await kept.all("songs")) ?? []).sort((a, b) => b.at - a.at);
async function remember(hash, file) {
  await kept.put("songs", hash, { hash, name: file.name, file, at: Date.now() });
  for (const old of (await recentSongs()).slice(RECENT)) kept.del("songs", old.hash);
}
const openRecent = (song) => openFile(new File([song.file], song.name, { type: song.file.type }));
// The recent songs go, with the companion files and the notes heard kept for them.
function forget() {
  kept.clear("songs");
  kept.clear("midis");
  const heard = indexedDB.open("learnote"); // the worker's (notes-worker.js)
  heard.onupgradeneeded = () => heard.transaction.abort(); // not there yet: the worker makes it
  heard.onsuccess = () => {
    heard.result.transaction("heard", "readwrite").objectStore("heard").clear();
    heard.result.close();
  };
}
// The song button's menu: the song's two files, each with its way out (one file alone is
// the song, and stays), then a file to open, the recent songs, the demo.
async function openMenu() {
  const songs = await recentSongs();
  const { score, name } = st;
  const row = (file, drop, title) => `<div class="line"><span title="${text(file)}">${text(file)}</span>${drop ? `<button data-drop="${drop}" title="${title}">Remove</button>` : ""}</div>`;
  const files = score ? `<h3>This song</h3>${row(name, score.bytes && "song", "The companion file stays, as the song")}${row(score.name, "companion", "The recording stays")}<hr>` : "";
  const recent = songs.length ? `<h3>Recent</h3>${songs.map((s, i) => `<button data-recent="${i}">${text(s.name)}</button>`).join("")}` : "";
  const html = `${files}<button data-act="file">Open a file\u2026</button>${recent}<hr><button data-act="demo">Demo: Canon in D</button>${songs.length ? `<hr><button data-act="forget">Forget the recent songs</button>` : ""}`;
  openPop($("open"), html, (d) => {
    closePop();
    if (d.drop === "song") return openFile(new File([score.bytes], score.name));
    if (d.drop === "companion") return dropCompanion();
    if (d.act === "file") return pick();
    if (d.act === "forget") return forget();
    if (d.act === "demo") return tour.leave(), openDemo();
    openRecent(songs[+d.recent]);
  });
}

// Score files (sheet music, tablature): read by sheet.js, loaded with the
// first one. Their notes then go the way a MIDI file's do.
const SHEET = /\.(musicxml|mxl|xml|gp|gp3|gp4|gp5|gpx)$/i;
let sheets = null;
const loadSheets = async () =>
  (sheets ??= await import("./sheet.js").catch((error) => {
    throw Object.assign(error, { why: "what reads scores couldn't be loaded. Check the connection and try again" });
  }));
// What is written of the song: { source, own, views, file }. `source`: its
// notes and their time; `own`: the instruments they are for; `file`: the
// score file read, if it came from one.
const paper = () => st.score?.page ?? st.page;
// The instruments notes are for, and the ones shown: any song can be seen
// for piano or for guitar, and for both when it has both.
const ownOf = (notes) => {
  const guitar = notes.some((n) => n.guitar);
  return guitar && notes.some((n) => !n.guitar) ? "both" : guitar ? "tab" : "piano";
};
const partOf = (own) => (!st.part || (st.part === "both" && own !== "both") ? own : st.part);
const page = () => paper() && viewOf(paper(), partOf(paper().own));
// The sheet for an instrument: the file's own staves or, when it has none
// for it, its notes written for it. Null when they can't be.
function viewOf(paper, part) {
  const { source, own, views, file } = paper;
  if (views[part] !== undefined) return views[part];
  if (file && (part === "both" || file.players[part].length)) return (views[part] = { ...file, tracks: part === "both" ? [file.players.piano[0], file.players.tab[0]] : file.players[part] });
  const notes = own === "both" && part !== "both" ? source.notes.filter((n) => !!n.guitar === (part === "tab")) : source.notes;
  const xml = engrave(notes, source.division, source.meters, source.bpm, part);
  views[part] = null;
  if (xml)
    try {
      views[part] = { ...sheets.readSheet(new TextEncoder().encode(xml), source.division), xml };
    } catch (error) {
      console.warn(error); // no sheet: the notes are still shown
    }
  return views[part];
}
// A window too low for all the panels (a phone held sideways, a page zoomed in) shows one,
// large: the one last asked for (`front`), else the sheet; the others stay a press away.
const low = matchMedia("(max-height:560px)");
let front = null; // "wave", "sheet" or "roll"
function shows(id) {
  if (!low.matches) return st[id];
  const one = front ?? (st.sheet ? "sheet" : "roll");
  return id === (one === "sheet" && !page() ? "roll" : one);
}
const sheetOn = () => shows("sheet") && !!page();
// A MIDI or score file's notes and bars, and of a score file what is drawn.
async function companion(raw, name) {
  let read = SHEET.test(name) ? (await loadSheets()).readSheet(raw) : null;
  const { notes, bars, division, meters, bpm } = readMidi(read ? read.midi : raw);
  read?.mark(notes);
  giveHands(notes);
  if (read) return { notes, bars, page: { source: { notes, division, meters, bpm }, own: ownOf(notes), views: {}, file: read }, division, bpm, fit: null };
  // A MIDI file on the grid is written out as a score, to show as one; one
  // played in, when it keeps a steady beat all the same.
  if (untimed(notes, division, bpm)) {
    const played = heardTempo(tempoPlayed(notes));
    return { notes, bars: [], division: 0, bpm: played, ...(await steady(notes, [played, bpm])) };
  }
  const page = await pageOf(notes, division, meters, bpm);
  return page ? { notes, bars, page, division, bpm, fit: null } : { notes, bars, division, bpm, ...(await steady(notes, [bpm])) };
}
// Which hand plays each note, where the file doesn't say: a guess. (A guitar
// beside a piano has none.)
function giveHands(notes) {
  const mine = ownOf(notes) === "both" ? notes.filter((n) => !n.guitar) : notes;
  if (!handsFromTracks(mine) && !mine.every((n) => n.hand)) assignHands(mine);
}
// Notes on a grid written as a score, to draw: null when they aren't on it.
async function pageOf(notes, division, meters, bpm) {
  await loadSheets();
  const page = { source: { notes, division, meters, bpm }, own: ownOf(notes), views: {} };
  return viewOf(page, page.own) && page;
}
// The same for notes with no grid (heard, or played in), when they keep a
// steady beat near one of the tempos: the score with its bars and ticks.
// Otherwise `fit` says how many of them do (null: too few notes to tell).
async function steady(notes, tempos) {
  let fit = null;
  for (const bpm of tempos) {
    const found = fitGrid(notes, bpm);
    if (found?.bars) return { page: await pageOf(notes, found.division, [{ tick: 0, beats: 4, unit: 4, guessed: true }], found.bpm), bars: found.bars, division: found.division, bpm: found.bpm, fit: null };
    if (found) fit = Math.max(fit ?? 0, found.share);
  }
  return { page: null, fit };
}
// A MIDI or score file, not a recording.
const isCompanion = async (file) => SHEET.test(file.name) || isMidi(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
// A file opened is the song, whatever its kind. `beside`: the companion file
// to open with it, when it is a recording.
const openFile = (file, beside = null) => file && (tour.leave(), closePop(), busy(`Opening ${file.name}\u2026`, () => readFile(file, beside)));
// Files dropped together: a recording and its companion go together.
async function openFiles(files) {
  if (files.length < 2) return openFile(files[0]);
  const companions = await Promise.all(files.map(isCompanion));
  const song = files.find((_, i) => !companions[i]);
  const beside = files.find((_, i) => companions[i]);
  return song ? openFile(song, beside) : openFile(beside);
}
const unread = (name, why) => openPop($("open"), `<p>${text(name)}: ${why}.</p>`, () => {});
// Why a file could not be read, by its name: as the song, or as a `companion`.
function whyNot(name, error, companion = false) {
  if (error.why) return error.why;
  const kind = /\.\w+$/.exec(name)?.[0].toLowerCase();
  const notes = SHEET.test(name) || /^\.midi?$/.test(kind);
  if (companion && !notes) return "it can't be a companion. Choose a MIDI, MusicXML or Guitar Pro file";
  if (notes) return "it seems damaged";
  if (SONGS.split(",").includes(kind)) return "it seems damaged, or this browser can't play its format. MP3 and WAV always work";
  return "this kind of file can't be opened. Choose a song (MP3, WAV, FLAC, M4A, OGG), a MIDI file or a score (MusicXML, Guitar Pro)";
}
let opens = 0; // the songs opened so far: only the last one chosen is shown
// Answers false when the file can't be opened: the song before it stays.
// `keep`: it goes among the recent songs.
async function readFile(file, beside, keep = true) {
  const mine = ++opens;
  const late = () => mine !== opens;
  try {
    const data = await file.arrayBuffer();
    // The file's SHA-256, to tell songs apart for sure (taken before decoding empties the data).
    const digest = crypto.subtle ? await crypto.subtle.digest("SHA-256", data) : null;
    const hash = digest && Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const key = `${file.name}|${file.size}`;
    if (await isCompanion(file)) {
      const bytes = new Uint8Array(data);
      const { notes, bars, page, bpm, fit } = await companion(bytes, file.name);
      if (late()) return true;
      if (!notes.length) return unread(file.name, "it has no notes"), false;
      await setSong(tones(notes, notes.reduce((most, n) => Math.max(most, n.ring), 0) + 1), file.name, key, null, notes, bars, page);
      if (late()) return true;
      st.alone = { name: file.name, bytes };
      st.fit = fit;
      renderNotes();
      setBpm(bpm, true);
      if (hash && keep) remember(hash, file);
      return true;
    }
    const decoder = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
    const buffer = await decoder.decodeAudioData(data);
    if (late()) return true;
    await setSong(buffer, file.name, key, hash);
    if (late()) return true;
    if (hash && keep) remember(hash, file);
    // Its companion: the one opened with it, else the one it had last time.
    const midi = beside ? { name: beside.name, bytes: new Uint8Array(await beside.arrayBuffer()) } : hash && (await kept.get("midis", hash));
    if (midi && !late()) await addCompanion(midi.name, midi.bytes);
    return true;
  } catch (error) {
    console.warn(error);
    if (late()) return true;
    if (keep || !beside) unread(file.name, whyNot(file.name, error)); // the demo's score plays in place of its recording
    return false;
  }
}
// A companion file for the recording that is open; it comes back with it.
async function addCompanion(name, bytes) {
  const { key, hash } = st;
  try {
    const { notes, bars, page, division, bpm, fit } = await companion(bytes, name);
    if (st.key !== key) return; // another song was opened meanwhile
    if (!notes.length) return unread(name, "it has no notes");
    setScore(notes, name, bars, page, division, bytes, fit, bpm);
    if (hash) kept.put("midis", hash, { name, bytes });
  } catch (error) {
    console.warn(error);
    if (st.key === key) unread(name, whyNot(name, error, true));
  }
}

// A clear notice over the views while work that takes a moment is done.
let busyNow = 0;
async function busy(text, work) {
  const el = $("busy");
  el.lastChild.textContent = text;
  el.classList.remove("hidden");
  busyNow++;
  await new Promise((done) => setTimeout(done, 30)); // the notice shows before the work
  try {
    return await work();
  } finally {
    if (!--busyNow) el.classList.add("hidden");
  }
}

// A file's name without its extension, and its kind, shown beside it.
function kindOf(name) {
  const dot = /\.([a-z0-9]+)$/i.exec(name);
  if (!dot) return [name, ""];
  const ext = dot[1].toLowerCase();
  return [name.slice(0, dot.index), ext === "mid" || ext === "midi" ? "MIDI" : ["musicxml", "mxl", "xml"].includes(ext) ? "MusicXML" : ext.toUpperCase()];
}
function setStatus(name, meta) {
  [$("fname").textContent, $("fkind").textContent] = kindOf(name);
  $("fname").title = meta ? `${name} · ${meta}` : name;
}

// `notes`: the song's own (it was made from a MIDI file), so none are looked for.
async function setSong(buffer, name, key, hash = null, notes = null, bars = [], page = null) {
  pause();
  stopNotes();
  st.buffer = st.song = buffer;
  st.source = "song";
  st.hands = "both";
  st.bars = bars;
  st.page = page;
  st.fit = null; // how few of its notes keep a steady beat, when that is why it has no sheet
  st.sampleRate = buffer.sampleRate;
  st.duration = buffer.duration;
  st.name = name;
  st.key = key;
  st.hash = hash;
  st.pos = 0;
  st.score = null;
  st.midi = !!notes;
  st.alone = null; // a companion file opened alone: set by its opener
  // The mono mix, and its peaks per block for the waveform.
  const n = buffer.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += ch[i] / buffer.numberOfChannels;
  }
  st.mono = mono;
  const blocks = Math.ceil(n / BLOCK);
  const peaks = new Float32Array(blocks * 2);
  for (let b = 0; b < blocks; b++) {
    let lo = 0;
    let hi = 0;
    for (let i = b * BLOCK, e = Math.min(n, i + BLOCK); i < e; i++) {
      const v = mono[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    peaks[2 * b] = lo;
    peaks[2 * b + 1] = hi;
  }
  st.peaks = peaks;
  songVersion++;
  // What this song had last time.
  const saved = store.get("song:" + key, {});
  st.marks = Array.isArray(saved.marks) ? saved.marks.filter((m) => m.t <= st.duration) : [];
  st.loop = saved.loop ?? { a: null, b: null, on: false };
  st.rate = saved.rate ?? 1;
  st.bpmFound = 0; // this song's own tempo: not read or heard yet
  st.bpmMine = saved.bpm > 0; // the tempo is one the user set for this song
  st.metro.bpm = st.bpmMine ? saved.bpm : store.get("bpm", 120);
  st.semis = saved.semis ?? 0;
  st.cents = saved.cents ?? 0;
  st.part = saved.part ?? null;
  setNotes([]);
  st.notesState = "idle";
  setStatus(name, `${fmt(st.duration, false)} · ${Math.round(buffer.sampleRate / 100) / 10} kHz`);
  fitSong();
  if (st.stretch) await loadIntoStretch();
  if (st.song !== buffer) return; // another song was opened meanwhile
  render();
  if (!notes) return findNotes(); // always: the notes come in while you listen
  setNotes(notes);
  st.notesState = "found";
  fitRoll();
  renderNotes();
  if (st.notes.length < st.all.length) await loadSound(); // one instrument, as last time
}

function saveSong() {
  if (!st.key || before) return; // the tour's changes aren't the user's
  store.set("song:" + st.key, { name: st.name, hash: st.hash, marks: st.marks, loop: st.loop, bpm: st.bpmMine ? st.metro.bpm : undefined, rate: st.rate, semis: st.semis, cents: st.cents, part: st.part ?? undefined });
}

// Notes as sound, each a soft piano-like tone (three harmonics, a quick
// attack, fading as a string does while held or kept by the pedal: `ring`): `seconds` of it, no louder than full scale.
// Worked out here sample by sample: thousands of oscillators take a minute.
const WAVE = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = (i / 2048) * 2 * Math.PI;
  return Math.sin(x) + 0.4 * Math.sin(2 * x) + 0.15 * Math.sin(3 * x);
});
function tones(notes, seconds) {
  const sr = 44100;
  const buffer = new AudioBuffer({ length: Math.ceil(sr * seconds), sampleRate: sr, numberOfChannels: 1 });
  const data = buffer.getChannelData(0);
  const attack = 0.005 * sr;
  const release = 0.05 * sr;
  const fade = Math.exp(Math.log(0.3) / (1.5 * sr)); // to 0.3 of the level in a second and a half
  for (const { pitch, start, end, ring = end, amplitude } of notes) {
    const level = amplitude * 0.2;
    const held = (ring - start) * sr;
    const step = ((440 * 2 ** ((pitch - 69) / 12)) / sr) * 2048;
    const from = Math.round(start * sr);
    const count = Math.min(data.length - from, Math.ceil(held + release));
    let gain = level;
    let phase = 0;
    for (let i = 0; i < count; i++) {
      const at = Math.floor(phase);
      const wave = WAVE[at] + (WAVE[at + 1] - WAVE[at]) * (phase - at);
      const edge = i < attack ? i / attack : i > held ? Math.max(0, 1 - (i - held) / release) : 1;
      data[from + i] += wave * gain * edge;
      if (i < held) gain *= fade;
      phase += step;
      if (phase >= 2048) phase -= 2048;
    }
  }
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak > 0.9) for (let i = 0; i < data.length; i++) data[i] *= 0.9 / peak;
  return buffer;
}

// Pachelbel's Canon in D, so the player opens ready to try: a piano
// recording (downloaded, not kept here) with its score, and a guitar score
// with its tablature. The recording: Lee Galloway, CC BY-SA 3.0. `wait`:
// how long for the recording, in ms. Says whether it opened.
const DEMO = "https://upload.wikimedia.org/wikipedia/commons/6/62/Pachelbel%27s_Canon.ogg"; // its recording
const openDemo = (wait = 20000) =>
  busy("Loading\u2026", async () => {
    const mine = ++opens;
    const get = async (url, wait) => {
      const answer = await fetch(url, { signal: AbortSignal.timeout(wait) });
      if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
      return new File([await answer.blob()], `Canon in D${url.slice(url.lastIndexOf("."))}`);
    };
    // Without its recording (offline, or a slow line) the score plays alone.
    const [page, song] = await Promise.all([get("demo/canon.musicxml", 60000), get(DEMO, wait)].map((p) => p.catch((error) => console.warn(error))));
    if (mine !== opens) return false;
    if (!page) return unread("Canon in D", "it couldn't be downloaded. Check the connection and try again"), false;
    return (song && (await readFile(song, page, false))) || readFile(page, null, false);
  });

/* ---------- The view: waveform, piano roll, overview ---------- */

const wave = $("wave");
const roll = $("roll");
const over = $("over");
const RULER = 22;
const KEYS_W = 44;
const KEYS_GAP = 2; // the separator between the notes and the keyboard
/* ---------- A MIDI keyboard ---------- */

// The keys held on a connected MIDI keyboard: key -> its sound (null when silent).
// They light the keyboard in the user's colour and sound as `tones` does.
const played = new Map();
let midiAccess = null;
let pedal = false;
const pedalled = new Set(); // keys let go while the pedal is down
let cycle = null; // one period of WAVE, looped at the note's rate

// A grand piano for the keys played: the Salamander Grand Piano's recordings (a Yamaha C5,
// by Alexander Holm, CC BY 3.0), every third key at a soft and a loud touch, fetched from
// the Tone.js Piano project's site when a keyboard is first listened to and kept by the
// browser from then on. Until a key's recording has come, or if none can, WAVE sounds.
const PIANO = "https://tambien.github.io/Piano/audio/";
const TOUCH = [5, 12]; // the recordings' loudness levels used, of 16: soft, loud
const grand = [new Map(), new Map()]; // per touch: recorded key -> AudioBuffer
let grandAsked = false;
async function loadGrand() {
  if (grandAsked) return;
  grandAsked = true;
  const kept = await caches?.open("adagio-piano").catch(() => null);
  // Recorded keys: A0, C1, D#1, F#1, A1 ... C8, from the middle of the keyboard outward.
  const keys = Array.from({ length: 30 }, (_, i) => 21 + 3 * i).sort((a, b) => Math.abs(a - 60) - Math.abs(b - 60));
  for (const [touch, level] of TOUCH.entries())
    for (const key of keys) {
      const url = `${PIANO}${["C", "", "", "Ds", "", "", "Fs", "", "", "A"][key % 12]}${Math.floor(key / 12) - 1}v${level}.mp3`;
      try {
        let answer = await kept?.match(url);
        if (!answer) {
          answer = await fetch(url);
          if (!answer.ok) throw new Error(answer.status);
          kept?.put(url, answer.clone());
        }
        const buffer = await st.ctx.decodeAudioData(await answer.arrayBuffer());
        // A recording opens with silence (the file's padding, the hammer's travel): it is
        // played from just before its sound, so a key is heard as it is pressed.
        const data = buffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < data.length; i += 8) peak = Math.max(peak, Math.abs(data[i]));
        let from = 0;
        while (from < data.length && Math.abs(data[from]) < peak * 0.02) from++;
        grand[touch].set(key, { buffer, from: Math.max(0, from / buffer.sampleRate - 0.002) });
      } catch {
        return void (grandAsked = false); // offline or gone: asked for again next time
      }
    }
}
// The recording for a key at a touch: the nearest recorded key's, of the touch that has it.
function recorded(key, velocity) {
  const near = 21 + 3 * Math.round((clamp(key, 21, 108) - 21) / 3);
  const touch = velocity < 72 ? 0 : 1;
  const kept = grand[touch].get(near) ?? grand[1 - touch].get(near);
  return kept && { ...kept, rate: 2 ** ((key - near) / 12) };
}

function strike(key, velocity) {
  letGo(key, true);
  let voice = null;
  const sample = st.ctx && recorded(key, velocity);
  if (sample) {
    const { ctx } = st;
    const source = new AudioBufferSourceNode(ctx, { buffer: sample.buffer, playbackRate: sample.rate });
    const gain = ctx.createGain();
    gain.gain.value = 0.25 + 0.75 * (velocity / 127) ** 2;
    source.connect(gain).connect(st.keysOut);
    source.start(0, sample.from);
    voice = { source, gain, damp: 0.12 };
  } else if (st.ctx) {
    const { ctx } = st;
    cycle ??= (() => {
      const buffer = new AudioBuffer({ length: 2048, sampleRate: ctx.sampleRate, numberOfChannels: 1 });
      buffer.copyToChannel(WAVE.subarray(0, 2048), 0);
      return buffer;
    })();
    const source = new AudioBufferSourceNode(ctx, { buffer: cycle, loop: true, playbackRate: (440 * 2 ** ((key - 69) / 12) * 2048) / ctx.sampleRate });
    const gain = ctx.createGain();
    const level = (velocity / 127) ** 1.5 * 0.25;
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(level, ctx.currentTime + 0.005);
    gain.gain.setTargetAtTime(level * 0.3, ctx.currentTime + 0.005, 1.25); // fading as a held string does
    source.connect(gain).connect(st.keysOut);
    source.start();
    voice = { source, gain };
  }
  played.set(key, voice);
  tour.refresh({ keyed: true });
  draw();
}
function letGo(key, now = false) {
  if (!played.has(key)) return;
  if (pedal && !now) return void pedalled.add(key);
  const voice = played.get(key);
  if (voice) {
    const at = st.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(at);
    voice.gain.gain.setTargetAtTime(0, at, voice.damp ?? 0.03);
    voice.source.stop(at + 1);
  }
  played.delete(key);
  pedalled.delete(key);
  draw();
}
function onMidi({ data }) {
  const [status, a, b] = data;
  const kind = status & 0xf0;
  if (kind === 0x90 && b > 0) st.ctx?.state === "running" ? strike(a, b) : wakeAudio().then(() => strike(a, b)); // at once when it can
  else if (kind === 0x80 || kind === 0x90) letGo(a);
  else if (kind === 0xb0 && a === 64) {
    pedal = b >= 64;
    if (!pedal) for (const key of [...pedalled]) letGo(key);
  }
}
// The names of the keyboards heard, or why there are none.
const keysState = () => (!midiAccess ? "" : [...midiAccess.inputs.values()].map((input) => input.name).join(", ") || "None connected");
let keysRefused = false; // the browser said no, the last time it was asked
let keysName = store.get("keysName", ""); // the keyboard last heard: named in the menu while it is off too
// A keyboard is gone, unplugged or turned off: no key's release will come from it any
// more, and the context it kept awake may sleep.
function keyboardGone() {
  pedal = false;
  for (const key of [...played.keys()]) letGo(key, true);
  idleAudio();
}
async function listenKeys(on) {
  store.set("keysIn", (st.keysIn = on));
  if (!on) {
    for (const input of midiAccess?.inputs.values() ?? []) input.onmidimessage = null;
    midiAccess = null;
    return keyboardGone();
  }
  try {
    midiAccess = await navigator.requestMIDIAccess();
    keysRefused = false;
  } catch {
    keysRefused = true;
    return void store.set("keysIn", (st.keysIn = false)); // refused
  }
  const bind = (e) => {
    if (e?.port.state === "disconnected") keyboardGone();
    for (const input of midiAccess?.inputs.values() ?? []) input.onmidimessage = onMidi;
    if (midiAccess?.inputs.size) store.set("keysName", (keysName = keysState()));
    if (midiAccess?.inputs.size) ensureAudio().then(loadGrand); // ready for the first key; nothing is fetched with no keyboard
    tour.refresh();
  };
  bind();
  midiAccess.onstatechange = bind; // a keyboard plugged in later, or out
}

let colors = {};
let rollRange = { low: 48, high: 72 };
let hoverKey = null;

// The theme's colours as the canvas needs them: resolved (light-dark()
// is only resolved on a real property), through a hidden probe.
const probe = document.createElement("i");
probe.hidden = true;
document.body.append(probe);
function readColors() {
  for (const k of ["bg", "panel", "panel2", "line", "ink", "muted", "accent", "loop", "loop-edge", "wave", "played", "roll", "rail", "left", "right", "hover-key"]) {
    probe.style.color = `var(--${k})`;
    colors[k] = getComputedStyle(probe).color;
  }
  // Text on a note's colour: dark on a light colour, white on a dark one.
  for (const k of ["left", "right", "accent"]) {
    const [r, g, b] = colors[k].match(/\d+/g).map(Number);
    colors[k + "-ink"] = 0.299 * r + 0.587 * g + 0.114 * b > 120 ? "#16181d" : "#ffffff";
  }
  for (const meta of document.querySelectorAll("meta[name=theme-color]")) meta.content = colors.bg;
  themeVersion++;
}

// A canvas sized to the device's pixels; fresh when that cleared it.
function size(canvas) {
  const r = devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  let fresh = false;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
    fresh = true;
  }
  const c = canvas.getContext("2d");
  fit(c, w, h);
  return { c, w, h, fresh };
}
// Maps w × h CSS pixels onto the whole canvas: at a scale like 150 % the
// device pixels aren't a whole number of them, and the last row or column
// would be left unpainted.
const fit = (c, w, h) => c.setTransform(c.canvas.width / (w || 1), 0, 0, c.canvas.height / (h || 1), 0, 0);

// What changes seldom (the waveform, the notes) is drawn once on an
// offscreen canvas, and again only when `key`, what it shows, changes: a
// frame copies it, far cheaper than drawing it again.
const layers = {};
let themeVersion = 0; // these count changes, for the layers' keys
let songVersion = 0;
let notesVersion = 0;
function layer(name, w, h, key, drawIt) {
  const r = devicePixelRatio || 1;
  const l = (layers[name] ??= { canvas: document.createElement("canvas"), key: null });
  key = `${w}|${h}|${r}|${themeVersion}|${key}`;
  if (l.key !== key) {
    l.key = key;
    l.canvas.width = Math.round(w * r);
    l.canvas.height = Math.round(h * r);
    const c = l.canvas.getContext("2d");
    fit(c, w, h);
    drawIt(c);
  }
  return l.canvas;
}

function setNotes(notes) {
  st.all = notes;
  st.own = ownOf(notes);
  st.sounds = {};
  showHands();
}
// The notes shown: all of them, or one instrument's, or one hand's.
function showHands() {
  const part = partOf(st.own);
  const mine = (n) => st.own !== "both" || part === "both" || !!n.guitar === (part === "tab");
  st.notes = st.all.filter((n) => mine(n) && (st.hands === "both" || onGuitar(n) || (n.hand ?? "R") === st.hands));
  st.longest = st.notes.reduce((most, n) => Math.max(most, n.end - n.start), 0);
  notesVersion++;
}
// The last note struck by a time, of them all (the sheet's cursor is on it).
function noteAt(t) {
  let lo = 0;
  let hi = st.all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (st.all[mid].start <= t + 0.02) lo = mid + 1;
    else hi = mid;
  }
  return st.all[lo - 1];
}
// The first note sounding at some time in [t0, t1] for which `pick` returns
// true, going through them in order. The notes are sorted by start and
// none is longer than st.longest, so a binary search skips those before.
function findNote(t0, t1, pick) {
  const notes = st.notes;
  const from = t0 - st.longest;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < from) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < notes.length && notes[i].start <= t1; i++) if (notes[i].end >= t0 && pick(notes[i])) return notes[i];
  return null;
}

// The view's width: the cards', whichever are shown.
const viewWidth = () => $("view").clientWidth;
const xAt = (t) => (t - st.view.start) * st.view.pps;
const tAt = (x) => st.view.start + x / st.view.pps;
const minPps = () => viewWidth() / Math.max(st.duration, 1);

function setView(start, pps) {
  const width = viewWidth();
  st.view.pps = clamp(pps, minPps(), 4000);
  st.view.start = clamp(start, 0, Math.max(0, st.duration - width / st.view.pps));
  draw();
}

function zoom(factor, atX = viewWidth() / 2) {
  const t = tAt(atX);
  const pps = clamp(st.view.pps * factor, minPps(), 4000);
  setView(t - atX / pps, pps);
}

const fitSong = () => setView(0, minPps());
function fitTo(a, b) {
  const len = b - a;
  setView(a - len * 0.05, viewWidth() / (len * 1.1));
}
const fitLoop = () => loopReady() && fitTo(st.loop.a, st.loop.b);

function keepInView(t, jump = false) {
  const w = viewWidth();
  // Looping a passage that is all in view: the view stays still.
  if (looping() && xAt(st.loop.a) >= 0 && xAt(st.loop.b) <= w) return;
  const x = xAt(t);
  if (x < 0 || x > w) setView(jump ? t - (w / st.view.pps) * 0.1 : t, st.view.pps);
  else if (!jump && x > w * 0.9) setView(t - (w / st.view.pps) * 0.1, st.view.pps);
}

function tickStep(pps) {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s * pps >= 70) return s;
  return 600;
}

// The waveform card: its layer (two, the played part in its own colour)
// and the play head over it.
function drawWave(now) {
  if (wave.classList.contains("hidden")) return;
  const { c, w, h } = size(wave);
  const { start, pps } = st.view;
  const key = `${songVersion}|${start}|${pps}|${st.loop.a}|${st.loop.b}|${st.loop.on}|${st.marks.map((m) => m.t + (m.label ?? "")).join()}`;
  c.drawImage(layer("wave", w, h, key, (o) => drawWaveLayer(o, w, h, colors.wave)), 0, 0, w, h);
  if (!st.peaks) return;
  const head = xAt(now);
  const sx = wave.width / (w || 1); // device pixels per CSS pixel
  const played = Math.round(clamp(Math.ceil(head), 0, w) * sx);
  if (played > 0) c.drawImage(layer("played", w, h, key, (o) => drawWaveLayer(o, w, h, colors.played)), 0, 0, played, wave.height, 0, 0, played / sx, h);
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(head) - 1, 0, 2, h);
}

// The waveform's lowest and highest sample per pixel column of the view,
// worked out once for both layers.
let columns = { key: null, lo: null, hi: null, count: 0 };
function waveColumns(w) {
  const key = `${w}|${songVersion}|${st.view.start}|${st.view.pps}`;
  if (columns.key === key) return columns;
  const los = new Float32Array(w);
  const his = new Float32Array(w);
  const blocksPerPx = st.sampleRate / BLOCK / st.view.pps;
  const peaks = st.peaks;
  const nb = peaks.length / 2;
  let x = 0;
  for (; x < w; x++) {
    const t0 = tAt(x);
    let lo = 0;
    let hi = 0;
    if (blocksPerPx >= 1) {
      const b0 = Math.floor((t0 * st.sampleRate) / BLOCK);
      const b1 = Math.min(nb, Math.max(b0 + 1, Math.floor(((t0 + 1 / st.view.pps) * st.sampleRate) / BLOCK)));
      for (let b = Math.max(0, b0); b < b1; b++) {
        if (peaks[2 * b] < lo) lo = peaks[2 * b];
        if (peaks[2 * b + 1] > hi) hi = peaks[2 * b + 1];
      }
    } else {
      const s0 = Math.floor(t0 * st.sampleRate);
      const s1 = Math.max(s0 + 1, Math.floor((t0 + 1 / st.view.pps) * st.sampleRate));
      for (let s = Math.max(0, s0); s < Math.min(st.mono.length, s1); s++) {
        const v = st.mono[s];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (t0 > st.duration) break;
    los[x] = lo;
    his[x] = hi;
  }
  return (columns = { key, lo: los, hi: his, count: x });
}

// Everything on the waveform card but the play head, the waveform in `color`.
function drawWaveLayer(c, w, h, color) {
  c.fillStyle = colors.panel;
  c.fillRect(0, 0, w, h);
  // Ruler.
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, RULER);
  const step = tickStep(st.view.pps);
  c.font = "11px system-ui, sans-serif";
  c.textBaseline = "middle";
  for (let t = Math.floor(st.view.start / step) * step; t < tAt(w); t += step) {
    const x = Math.round(xAt(t)) + 0.5;
    c.fillStyle = colors.line;
    c.fillRect(x, 0, 1, RULER);
    c.fillStyle = colors.muted;
    c.fillText(step < 1 ? fmt(t) : fmt(t, false), x + 4, RULER / 2);
  }
  if (!st.peaks) return;
  // Loop region.
  if (loopReady()) {
    const x1 = xAt(st.loop.a);
    const x2 = xAt(st.loop.b);
    c.globalAlpha = st.loop.on ? 1 : 0.45;
    c.fillStyle = colors.loop;
    c.fillRect(x1, RULER, x2 - x1, h - RULER);
    c.globalAlpha = 1;
  }
  // Waveform: min / max per pixel column, as one shape.
  const mid = RULER + (h - RULER) / 2;
  const amp = (h - RULER) / 2 - 6;
  const { lo, hi, count } = waveColumns(w);
  c.fillStyle = color;
  c.beginPath();
  for (let x = 0; x < count; x++) c.rect(x, mid - hi[x] * amp, 1, Math.max(1, (hi[x] - lo[x]) * amp));
  c.fill();
  drawEdges(c, h, xAt);
  drawMarks(c, w, h, xAt);
}
const TAG = 16; // a letter's width
// The loop's edges, the one alone too while the other isn't set: its letter, its x and the
// left of the letter. `at`: a time's x.
function loopTags(at) {
  const { a, b } = st.loop;
  const narrow = loopReady() && at(b) - at(a) < 2 * TAG + 2; // no room inside: the letters go either side
  const tags = [];
  if (a !== null) tags.push(["A", at(a), at(a) - (narrow ? TAG : 0)]);
  if (b !== null) tags.push(["B", at(b), at(b) - (narrow ? 0 : TAG)]);
  return tags;
}
// The loop's edges, over the waveform, with their letters on the times.
function drawEdges(c, h, at) {
  const tag = TAG;
  const tags = loopTags(at);
  c.fillStyle = colors.panel2;
  for (const [, , x] of tags) c.fillRect(x, 0, tag, RULER); // no time shows through a pale tag
  c.globalAlpha = st.loop.on ? 1 : 0.45;
  c.fillStyle = colors["loop-edge"];
  for (const [, x] of tags) c.fillRect(Math.round(x) - 1, 0, 2, h);
  c.font = "bold 11px system-ui, sans-serif";
  c.textBaseline = "middle";
  c.textAlign = "center";
  for (const [letter, , x] of tags) {
    c.fillStyle = colors["loop-edge"];
    c.beginPath();
    c.roundRect(x, 2, tag, RULER - 4, 4);
    c.fill();
    c.fillStyle = colors.panel;
    c.fillText(letter, x + tag / 2, RULER / 2);
  }
  c.textAlign = "start";
  c.globalAlpha = 1;
}
function drawMarks(c, w, h, at) {
  c.font = "bold 11px system-ui, sans-serif";
  c.textBaseline = "middle";
  st.marks.forEach((m, i) => {
    const x = Math.round(at(m.t));
    if (x < -40 || x > w + 2) return;
    // Markers are reference points: neutral, apart from the colours of the player and the hands.
    c.fillStyle = colors.muted;
    c.fillRect(x, RULER, 1.5, h - RULER);
    const label = m.label || String(i + 1);
    const tw = c.measureText(label).width + 10;
    c.beginPath();
    c.roundRect(x, 2, tw, RULER - 4, 4);
    c.fill();
    c.fillStyle = colors.panel;
    c.fillText(label, x + 5, RULER / 2);
  });
}

// The rows: where the music is (the 2nd to the 98th percentile of the notes,
// so a few stray high or low notes don't squeeze every row), a couple of
// keys either side, at least two octaves.
let fitted = null;
function fitRoll() {
  const shift = st.followPitch ? semitones() : 0;
  if (fitted === `${notesVersion}|${shift}`) return;
  fitted = `${notesVersion}|${shift}`;
  const pitches = st.all.map((n) => n.pitch + shift).sort((a, b) => a - b);
  let lo = 48;
  let hi = 72;
  if (pitches.length) {
    const at = (q) => pitches[Math.min(pitches.length - 1, Math.floor(q * pitches.length))];
    lo = pitches.length > 40 ? at(0.02) : pitches[0];
    hi = pitches.length > 40 ? at(0.98) : pitches.at(-1);
  }
  lo = Math.floor(lo) - 2;
  hi = Math.ceil(hi) + 2;
  while (hi - lo + 1 < 25) (lo--, hi - lo + 1 < 25 && hi++);
  // Whole white keys at the edges.
  if (isBlackKey(lo)) lo--;
  if (isBlackKey(hi)) hi++;
  rollRange = { low: Math.max(0, lo), high: Math.min(127, hi) };
}

const HAND = { L: "left", R: "right" };
// Whether a note is shown as a guitar's; and its colour: its hand's, or blue.
const onGuitar = (n) => partOf(st.own) === "tab" || (partOf(st.own) === "both" && !!n.guitar);
const tone = (n) => (onGuitar(n) ? "accent" : HAND[n.hand ?? "R"]);

// A key being played takes its hand's colour, the same as its notes; the hovered key is grey.
// How long before a key is struck again it goes dark, in the song's time:
// a moment at any speed, so a repeated note is seen as two.
const restrike = () => 0.07 * st.rate;
// Keys played on a MIDI keyboard as the song has them (or is about to): key -> hand.
// They take the hand's colour, and their note in the roll is brighter while held.
let hits = new Map();
const EARLY = 0.15; // seconds a key may come before its note
function brighten(c, x, y, w, h, r, name) {
  c.save();
  c.shadowColor = colors[name];
  c.shadowBlur = 6;
  c.fillStyle = colors[name];
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
  c.shadowBlur = 0;
  c.fillStyle = "rgba(255,255,255,.22)";
  c.fill();
  c.restore();
}
const keyLight = (k, sounding) => (hits.has(k) ? colors[hits.get(k)] : played.has(k) ? colors.accent : sounding.has(k) ? colors[sounding.get(k)] : k === hoverKey ? colors["hover-key"] : null);

// The vertical piano roll: its notes' layer, then the play head and the
// keyboard, which lights the keys being played.
function drawRoll(now) {
  if (roll.classList.contains("hidden")) return;
  if (st.rollDir === "h") return drawFalling(now);
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const row = h / (high - low + 1);
  const top = (p) => (high - p) * row;
  const shift = st.followPitch ? semitones() : 0;
  const key = `${notesVersion}|${low}|${high}|${shift}|${st.view.start}|${st.view.pps}`;
  c.drawImage(layer("roll", w, h, key, (o) => drawRollLayer(o, w, h, row, top, shift)), 0, 0, w, h);
  c.save();
  c.beginPath();
  c.roundRect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h, [0, 14, 14, 0]);
  c.clip();
  c.fillStyle = colors.ink;
  c.fillRect(Math.round(xAt(now)) - 1, 0, 2, h);
  c.restore();
  const sounding = new Map(); // key → the hand playing it now, of the notes in view
  const t0 = tAt(KEYS_W);
  const t1 = tAt(w);
  const again = new Set(); // keys struck again in a moment: they let go first
  hits = new Map();
  const near = []; // the notes sounding or about to: the ones a key can hit
  findNote(now, now + Math.max(restrike(), EARLY), (n) => {
    const pitch = n.pitch + shift;
    near.push(n);
    if (n.start > now) {
      if (played.has(Math.round(pitch))) hits.set(Math.round(pitch), tone(n));
      return void (n.start <= now + restrike() && again.add(Math.round(pitch)));
    }
    if (now < n.end && n.end >= t0 && n.start <= t1 && pitch >= low - 0.5 && pitch <= high + 0.5) sounding.set(Math.round(pitch), tone(n));
  });
  for (const k of again) sounding.delete(k);
  for (const [k, name] of sounding) if (played.has(k)) hits.set(k, name);
  if (hits.size) {
    const pad = row > 6 ? 1 : 0;
    const nh = Math.max(2, row - 2 * pad);
    c.save();
    c.beginPath();
    c.rect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h);
    c.clip();
    for (const n of near)
      if (hits.has(Math.round(n.pitch + shift)) && now < n.end)
        brighten(c, xAt(n.start), top(n.pitch + shift) + pad, Math.max(3, (n.end - n.start) * st.view.pps), nh, Math.min(4, nh / 2), tone(n));
    c.restore();
  }
  c.save();
  c.beginPath();
  c.roundRect(0, 0, KEYS_W, h, [14, 0, 0, 14]);
  c.clip();
  drawKeyboard(c, h, row, top, sounding);
  c.restore();
}

// The vertical roll's card and the notes in view, each named when it fits.
function drawRollLayer(c, w, h, row, top, shift) {
  const { low, high } = rollRange;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = colors.line;
  c.fillRect(KEYS_W, 0, KEYS_GAP, h);
  c.beginPath();
  c.roundRect(KEYS_W + KEYS_GAP, 0, w - KEYS_W - KEYS_GAP, h, [0, 14, 14, 0]);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, h);
  // Rails: a faint line between every two keys' rows.
  c.fillStyle = colors.rail;
  for (let k = low; k < high; k++) c.fillRect(0, Math.round(top(k)), w, 1);
  // The bars, numbered, where the song has them.
  c.font = "10px system-ui, sans-serif";
  c.textBaseline = "top";
  // (Every bar's line while they are 6 px apart, a number where there's room.)
  const apart = st.bars.length > 1 ? ((st.bars.at(-1) - st.bars[0]) / (st.bars.length - 1)) * st.view.pps : 0;
  const every = Math.max(1, 2 ** Math.ceil(Math.log2(28 / (apart || 1))));
  st.bars.forEach((bar, i) => {
    const x = Math.round(xAt(bar));
    if (x < KEYS_W || x > w || (apart < 6 && i % every)) return;
    c.fillStyle = colors.line;
    c.fillRect(x, 0, 1, h);
    if (i % every) return;
    c.fillStyle = colors.muted;
    c.fillText(String(i + 1), x + 4, 3);
  });
  const pad = row > 6 ? 1 : 0;
  c.font = `600 ${clamp(Math.floor(row) - 2, 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "middle";
  findNote(tAt(KEYS_W), tAt(w), (n) => {
    const pitch = n.pitch + shift;
    if (pitch < low - 0.5 || pitch > high + 0.5) return;
    const x = xAt(n.start);
    const nw = Math.max(3, (n.end - n.start) * st.view.pps);
    const y = top(pitch) + pad;
    const nh = Math.max(2, row - 2 * pad);
    const name = tone(n);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nh / 2));
    c.fill();
    if (row >= 11 && nw >= 26) {
      c.fillStyle = colors[name + "-ink"];
      c.fillText(noteName(Math.round(pitch)), x + 4, y + nh / 2 + 0.5);
    }
  });
}

// The keyboard, drawn like a piano turned on its side: white keys all the
// same size, seven to an octave, black keys shorter on top, each on its
// notes' row. A key being played lights up in its
// hand's colour, the hovered key too: the whole key, in its own shape.
const WHITE_AT = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 }; // C D E F G A B
function drawKeyboard(c, h, row, top, sounding) {
  const { low, high } = rollRange;
  const blackW = Math.round(KEYS_W * 0.6);
  const lightOf = (k) => keyLight(k, sounding);
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, 0, KEYS_W, h);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    // The seven white keys share their octave's twelve rows equally.
    const pc = k % 12;
    const white = 12 / 7;
    const bottom = top(k - pc) + row - WHITE_AT[pc] * white * row;
    const upper = bottom - white * row;
    const lit = lightOf(k);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(0, Math.round(upper), KEYS_W - 1, Math.round(bottom) - Math.round(upper));
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(0, Math.round(upper), KEYS_W, 1);
    if (k % 12 === 0 && row >= 5) {
      c.fillStyle = sounding.has(k) ? colors[sounding.get(k) + "-ink"] : "#5b616b";
      c.font = `600 ${clamp(Math.floor(row * 1.4), 8, 11)}px system-ui, sans-serif`;
      c.textAlign = "right";
      c.textBaseline = "middle";
      c.fillText(noteName(k), KEYS_W - 4, top(k) + row / 2 + 0.5);
      c.textAlign = "left";
    }
  }
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) continue;
    c.fillStyle = "#23262c";
    c.beginPath();
    c.roundRect(0, top(k) + 0.5, blackW, row - 1, [0, 3, 3, 0]);
    c.fill();
    const lit = lightOf(k);
    if (lit) {
      // Lit inside its dark edge, so it still reads as a black key.
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(0, top(k) + 1.5, blackW - 1, row - 3, [0, 2, 2, 0]);
      c.fill();
    }
  }
}

// The horizontal piano roll: the keyboard along the bottom and the notes
// falling onto it. White keys all the same width, black keys narrower on
// their boundary, and every note exactly as wide as its key. Now is the
// bottom of the notes' card; time runs up at the waveform's scale, so
// its zoom sets the speed, but never more than FALL_SECONDS at once.
const FALL_SECONDS = 4; // the most time the falling notes show ahead
const fallPps = (hit) => Math.max(st.view.pps, hit / FALL_SECONDS);
const BLACK_W = 0.6; // a black key's width, in white keys
const keysH = () => clamp(Math.round(roll.clientHeight * 0.24), 72, 130);
// The keys' places, worked out again only when the range or the size changes.
let geometry = { key: null };
function fallGeometry() {
  const { low, high } = rollRange;
  const cw = roll.clientWidth;
  const ch = roll.clientHeight;
  const key = `${low}|${high}|${cw}|${ch}`;
  if (geometry.key === key) return geometry;
  const whites = [];
  for (let k = low; k <= high; k++) if (!isBlackKey(k)) whites.push(k);
  const W = cw / whites.length;
  const keyTop = ch - keysH();
  const hit = keyTop - KEYS_GAP; // the bottom of the notes' card: now
  const blackH = Math.round((ch - keyTop) * 0.6);
  // A key's left edge and width.
  const boxes = new Map();
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) boxes.set(k, { x: whites.indexOf(k) * W, w: W });
    else boxes.set(k, { x: (whites.indexOf(k - 1) + 1) * W - (W * BLACK_W) / 2, w: W * BLACK_W });
  }
  const box = (k) => boxes.get(k);
  // The key under x: a black key wins where it lies on top (all of the notes' card, the keyboard's upper part).
  const keyAt = (x, y) => {
    if (y < keyTop + blackH)
      for (let k = low; k <= high; k++) {
        if (!isBlackKey(k)) continue;
        const r = box(k);
        if (x >= r.x && x < r.x + r.w) return k;
      }
    return whites[clamp(Math.floor(x / W), 0, whites.length - 1)];
  };
  return (geometry = { key, W, hit, keyTop, blackH, box, keyAt });
}
function drawFalling(now) {
  const { c, w, h } = size(roll);
  const { low, high } = rollRange;
  const { W, hit, keyTop, blackH, box } = fallGeometry();
  const pps = fallPps(hit);
  const yAt = (t) => hit - (t - now) * pps;
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = colors.line;
  c.fillRect(0, hit, w, KEYS_GAP);
  c.save();
  c.beginPath();
  c.roundRect(0, 0, w, hit, [14, 14, 0, 0]);
  c.clip();
  c.fillStyle = colors.roll;
  c.fillRect(0, 0, w, hit);
  // Rails: a faint line between every two white keys.
  c.fillStyle = colors.rail;
  for (let x = W; x < w - 1; x += W) c.fillRect(Math.round(x), 0, 1, hit);
  c.fillStyle = colors.line;
  for (const bar of st.bars) if (bar > now && yAt(bar) > 0) c.fillRect(0, Math.round(yAt(bar)), w, 1); // the bars
  const shift = st.followPitch ? semitones() : 0;
  const t1 = now + hit / pps;
  const sounding = new Map();
  c.font = `600 ${clamp(Math.floor(W / 2.6), 8, 11)}px system-ui, sans-serif`;
  c.textBaseline = "bottom";
  c.textAlign = "center";
  // White keys' notes first, so a black key's notes sit on top where they meet.
  const shown = [];
  findNote(now, t1, (n) => {
    const p = Math.round(n.pitch + shift);
    if (p >= low && p <= high) shown.push(n);
  });
  shown.sort((m, n) => isBlackKey(Math.round(m.pitch + shift)) - isBlackKey(Math.round(n.pitch + shift)));
  const again = new Set(shown.filter((n) => n.start > now && n.start <= now + restrike()).map((n) => Math.round(n.pitch + shift)));
  hits = new Map();
  for (const n of shown) {
    const k = Math.round(n.pitch + shift);
    if (played.has(k) && n.start <= now + EARLY) hits.set(k, tone(n));
  }
  for (const n of shown) {
    const k = Math.round(n.pitch + shift);
    const name = tone(n);
    if (n.start <= now && !again.has(k)) sounding.set(k, name);
    const r = box(k);
    const x = r.x + 1;
    const nw = Math.max(2, r.w - 2);
    const y = yAt(n.end);
    const nh = Math.max(3, (n.end - n.start) * pps);
    c.fillStyle = colors[name];
    c.beginPath();
    c.roundRect(x, y, nw, nh, Math.min(4, nw / 2));
    c.fill();
    if (hits.has(k) && n.start <= now + EARLY) brighten(c, x, y, nw, nh, Math.min(4, nw / 2), name);
    if (nw >= 20 && nh >= 16) {
      c.fillStyle = colors[name + "-ink"];
      c.fillText(noteName(k), x + nw / 2, Math.min(y + nh, hit) - 3);
    }
  }
  c.restore();
  c.textAlign = "left";
  // The keyboard.
  const kh = h - keyTop;
  c.save();
  c.beginPath();
  c.roundRect(0, keyTop, w, kh, [0, 0, 14, 14]);
  c.clip();
  c.fillStyle = "#fbfaf7";
  c.fillRect(0, keyTop, w, kh);
  for (let k = low; k <= high; k++) {
    if (isBlackKey(k)) continue;
    const r = box(k);
    const lit = keyLight(k, sounding);
    if (lit) {
      c.fillStyle = lit;
      c.fillRect(Math.round(r.x) + 1, keyTop, Math.round(r.x + r.w) - Math.round(r.x) - 1, kh);
    }
    c.fillStyle = "#b9bdc4";
    c.fillRect(Math.round(r.x), keyTop, 1, kh);
    if (k % 12 === 0 && W >= 14) {
      c.fillStyle = sounding.has(k) ? colors[sounding.get(k) + "-ink"] : "#5b616b";
      c.font = `600 ${clamp(Math.floor(W / 2.4), 8, 11)}px system-ui, sans-serif`;
      c.textAlign = "center";
      c.fillText(noteName(k), r.x + W / 2, h - 5);
      c.textAlign = "left";
    }
  }
  for (let k = low; k <= high; k++) {
    if (!isBlackKey(k)) continue;
    const r = box(k);
    c.fillStyle = "#23262c";
    c.beginPath();
    c.roundRect(r.x, keyTop, r.w, blackH, [0, 0, 3, 3]);
    c.fill();
    const lit = keyLight(k, sounding);
    if (lit) {
      c.fillStyle = lit;
      c.beginPath();
      c.roundRect(r.x + 1, keyTop, r.w - 2, blackH - 1, [0, 0, 2, 2]);
      c.fill();
    }
  }
  c.restore();
}

// The whole-song strip doesn't follow the play head: it is painted again
// only when the view, the loop or its size changes.
let overKey = null;
// With the waveform hidden it has the times along its top, the loop's A and B, the markers and the play head.
function drawOver(now) {
  const { c, w, h, fresh } = size(over);
  const v1 = tAt(viewWidth());
  const top = shows("wave") ? 0 : RULER;
  const head = !top || !st.duration ? -1 : Math.round((now / st.duration) * w);
  const key = `${w}|${h}|${themeVersion}|${songVersion}|${st.view.start}|${v1}|${st.loop.a}|${st.loop.b}|${st.loop.on}|${top}|${head}|${top ? st.marks.map((m) => m.t + (m.label ?? "")).join() : ""}`;
  if (key === overKey && !fresh) return;
  overKey = key;
  c.drawImage(layer("over", w, h, `${songVersion}|${top}`, (o) => drawOverLayer(o, w, h, top)), 0, 0, w, h);
  if (!st.peaks) return;
  const sx = (t) => (t / st.duration) * w;
  if (loopReady()) {
    c.fillStyle = colors["loop-edge"];
    c.globalAlpha = top && !st.loop.on ? 0.16 : 0.35; // paler when off, as on the waveform
    c.fillRect(sx(st.loop.a), top, sx(st.loop.b) - sx(st.loop.a), h - top);
    c.globalAlpha = 1;
  }
  if (top) {
    drawEdges(c, h, sx);
    drawMarks(c, w, h, sx);
  }
  if (head >= 0) {
    c.fillStyle = colors.ink;
    c.fillRect(clamp(head - 1, 0, w - 2), 0, 2, h);
  }
  // The view may reach past the song's end: its frame stays whole, inside the strip.
  const x0 = clamp(sx(st.view.start), 0, w - 6);
  const x1 = Math.min(sx(v1), w);
  c.strokeStyle = colors.accent;
  c.lineWidth = 2;
  // Rounded like the strip's own corners, so its frame is whole at both ends.
  c.beginPath();
  c.roundRect(x0 + 1, top + 1, Math.max(4, x1 - x0 - 2), h - top - 2, 7);
  c.stroke();
}

// The whole song's waveform, the loudest sample per pixel column, as one shape.
function drawOverLayer(c, w, h, top) {
  c.fillStyle = colors.panel2;
  c.fillRect(0, 0, w, h);
  if (!st.peaks) return;
  if (top) {
    // The whole song's times, as on the waveform's ruler.
    const pps = w / st.duration;
    const step = tickStep(pps);
    c.font = "11px system-ui, sans-serif";
    c.textBaseline = "middle";
    for (let t = 0; t < st.duration; t += step) {
      const x = Math.round(t * pps) + 0.5;
      c.fillStyle = colors.line;
      c.fillRect(x, 0, 1, top);
      c.fillStyle = colors.muted;
      c.fillText(step < 1 ? fmt(t) : fmt(t, false), x + 4, top / 2);
    }
    c.translate(0, top);
    h -= top;
  }
  const nb = st.peaks.length / 2;
  const per = nb / w;
  c.fillStyle = colors.wave;
  c.beginPath();
  for (let x = 0; x < w; x++) {
    let hi = 0;
    for (let b = Math.floor(x * per); b < Math.min(nb, Math.floor((x + 1) * per)); b++) hi = Math.max(hi, st.peaks[2 * b + 1], -st.peaks[2 * b]);
    c.rect(x, h / 2 - (hi * h) / 2.2, 1, Math.max(1, (hi * h) / 1.1));
  }
  c.fill();
}

/* ---------- Frames ---------- */

// Frames run only while playing, or once after a change (draw()); a frame
// paints the canvases only when something changed or the play head reached
// another pixel, so a zoomed-out view repaints a few times a second.
let frame = 0;
let dirty = true;
let paintedHead = NaN;
const nowText = $("now");
const addMark = $("addMark");
function draw() {
  dirty = true;
  if (!frame) frame = requestAnimationFrame(tick);
}
function tick() {
  frame = 0;
  let now = position();
  if (st.playing) {
    if (!looping() && now >= st.duration - 0.01) {
      pause();
      now = st.pos = st.duration;
    } else if (st.follow) keepInView(now);
  }
  // The falling notes may move faster than the waveform's play head.
  const falling = shows("roll") && st.rollDir === "h" ? fallPps(fallGeometry().hit) : 0;
  const head = Math.round(now * Math.max(st.view.pps, falling) * (devicePixelRatio || 1));
  if (dirty || head !== paintedHead) {
    dirty = false;
    paintedHead = head;
    if (ghost) playGhost(now);
    drawWave(now);
    drawRoll(now);
    if (sheetOn()) sheets.moveCursor(noteAt(now)?.tick ?? null, st.hands);
    drawOver(now);
  }
  // The page's text last, after the canvases have read their sizes.
  const time = fmt(now);
  if (nowText.textContent !== time) nowText.textContent = time;
  const here = !!markHere(now);
  const title = (here ? "Remove this marker" : "Add a marker") + hint("mark");
  if (addMark.title !== title) {
    addMark.title = title;
    addMark.setAttribute("aria-pressed", String(here));
  }
  if (st.playing && !frame) frame = requestAnimationFrame(tick);
}

/* ---------- Pointer on the views ---------- */

const tip = $("tip");
function showTip(e, text) {
  tip.classList.toggle("hidden", !text);
  if (!text) return;
  tip.textContent = text;
  const box = $("view").getBoundingClientRect();
  tip.style.left = `${Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 6)}px`;
  tip.style.top = `${e.clientY - box.top - 28}px`;
}

// The marker whose label, on the ruler, is under the pointer.
const markAt = (e) => e.offsetY < RULER && st.marks.find((m) => e.offsetX >= xAt(m.t) - 2 && e.offsetX <= xAt(m.t) + 24);
// A double click adds a marker there, or removes the one whose label it is on.
wave.addEventListener("dblclick", (e) => {
  const t = clamp(tAt(e.offsetX), 0, st.duration);
  toggleMark(t, markAt(e) || markHere(t));
});

// The edge of the loop under the pointer, "a" or "b": its letter on the ruler, or near its line.
function edgeAt(e) {
  if (!loopReady()) return null;
  const x = e.offsetX;
  const tags = loopTags(xAt);
  const letter = e.offsetY < RULER && tags.find(([, , left]) => x >= left && x <= left + TAG);
  if (letter) return letter[0].toLowerCase();
  const [a, b] = tags.map(([, at]) => Math.abs(at - x));
  return Math.min(a, b) < 8 ? (a <= b ? "a" : "b") : null;
}

let drag = null;
// Two fingers zoom and move the view, the loop as it was when the first went down; one
// finger left of the two does nothing.
const fingers = new Map(); // pointer id: x
let pinch = null; // { t, gap, pps }: the time between the two fingers, how far apart they were, the zoom then
const pinchAt = () => {
  const [x1, x2] = fingers.values();
  return { mid: (x1 + x2) / 2, gap: Math.max(20, Math.abs(x1 - x2)) };
};
// A finger down and moved: they answer whether it is one of a pinch.
const waveX = (e) => e.clientX - wave.getBoundingClientRect().left;
function fingerDown(e) {
  if (e.pointerType === "touch" && st.duration) fingers.set(e.pointerId, waveX(e));
  if (fingers.size < 2) return false;
  if (drag?.moved) (st.loop = drag.loop), render();
  drag = null;
  if (fingers.size === 2) {
    const { mid, gap } = pinchAt();
    pinch = { t: tAt(mid), gap, pps: st.view.pps };
    st.follow = false;
    showTip(null, "");
  }
  return true;
}
function fingerMove(e) {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, waveX(e));
  if (!pinch) return false;
  if (fingers.size === 2) {
    const { mid, gap } = pinchAt();
    const pps = clamp((pinch.pps * gap) / pinch.gap, minPps(), 4000);
    setView(pinch.t - mid / pps, pps);
  }
  return true;
}
wave.addEventListener("pointerdown", (e) => {
  if (!st.duration || e.button) return;
  wave.setPointerCapture(e.pointerId);
  if (fingerDown(e)) return;
  const x = e.offsetX;
  const edge = edgeAt(e);
  // `off`: from the pointer to the edge held, kept along the way.
  drag = { x, t: tAt(x), edge, off: edge ? xAt(st.loop[edge]) - x : 0, mark: markAt(e), moved: false, loop: { ...st.loop } };
});
wave.addEventListener("pointermove", (e) => {
  if (fingerMove(e)) return;
  const x = e.offsetX;
  if (!drag) {
    wave.style.cursor = edgeAt(e) ? "ew-resize" : e.offsetY < RULER ? "pointer" : "text";
    showTip(e, st.duration ? fmt(clamp(tAt(x), 0, st.duration)) : "");
    return;
  }
  if (Math.abs(x - drag.x) > 4) drag.moved = true;
  if (!drag.moved) return;
  const t = clamp(tAt(x + drag.off), 0, st.duration);
  if (drag.edge) st.loop[drag.edge] = t;
  else if (!drag.mark) st.loop = { a: Math.min(drag.t, t), b: Math.max(drag.t, t), on: true };
  if (st.loop.b !== null && st.loop.a > st.loop.b) {
    [st.loop.a, st.loop.b] = [st.loop.b, st.loop.a];
    if (drag.edge) drag.edge = drag.edge === "a" ? "b" : "a";
  }
  showTip(e, loopReady() ? `${fmt(st.loop.a)} – ${fmt(st.loop.b)}  (${(st.loop.b - st.loop.a).toFixed(2)} s)` : "");
  render();
});
function lift(e) {
  fingers.delete(e.pointerId);
  if (!fingers.size) pinch = null;
}
// The waveform's tools lie over it: a finger on them pinches with one beside them.
const tools = document.querySelector(".zoom");
for (const [name, fn] of [["pointerdown", fingerDown], ["pointermove", fingerMove], ["pointerup", lift], ["pointercancel", lift]]) tools.addEventListener(name, fn);
wave.addEventListener("pointercancel", (e) => {
  lift(e);
  if (drag?.moved) (st.loop = drag.loop), render();
  drag = null;
});
wave.addEventListener("pointerup", (e) => {
  lift(e);
  if (!drag) return;
  if (!drag.moved) seek(drag.mark ? drag.mark.t : drag.t);
  else {
    retune();
    if (looping() && (position() < st.loop.a || position() > st.loop.b)) seek(st.loop.a);
  }
  drag = null;
});
wave.addEventListener("pointerleave", () => showTip(null, ""));

function wheel(e) {
  if (!st.duration) return;
  e.preventDefault();
  const x = e.offsetX;
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) setView(st.view.start + (e.deltaX || e.deltaY) / st.view.pps, st.view.pps);
  else zoom(Math.exp(-e.deltaY * 0.002), x);
  st.follow = false;
}
wave.addEventListener("wheel", wheel, { passive: false });
roll.addEventListener("wheel", wheel, { passive: false });

let overDrag = false;
const overSeek = (e) => {
  const t = (e.offsetX / over.clientWidth) * st.duration;
  setView(t - viewWidth() / st.view.pps / 2, st.view.pps);
  st.follow = false;
};
// With the waveform hidden the strip also sets the instant: a press on its times
// (dragged along them too) or a click below them; a marker's label jumps to it.
const overTime = (e) => {
  const mark = e.offsetY < RULER && st.marks.find((m) => Math.abs(e.offsetX - (m.t / st.duration) * over.clientWidth - 10) <= 14);
  return mark ? mark.t : (e.offsetX / over.clientWidth) * st.duration;
};
over.addEventListener("pointerdown", (e) => {
  if (!st.duration || e.button) return;
  overDrag = { x: e.offsetX, times: !shows("wave") && e.offsetY < RULER, moved: false };
  over.setPointerCapture(e.pointerId);
  overDrag.times ? seek(overTime(e)) : overSeek(e);
});
over.addEventListener("pointermove", (e) => {
  if (!overDrag) return;
  if (Math.abs(e.offsetX - overDrag.x) > 3) overDrag.moved = true;
  if (!overDrag.times) overSeek(e);
  else if (overDrag.moved) seek((e.offsetX / over.clientWidth) * st.duration);
});
over.addEventListener("pointerup", (e) => {
  if (overDrag && !shows("wave") && !overDrag.times && !overDrag.moved) seek(overTime(e));
  overDrag = false;
});

const rowAt = (y) => {
  const row = roll.clientHeight / (rollRange.high - rollRange.low + 1);
  return rollRange.high - Math.floor(y / row);
};
// What is under the pointer on the piano roll, in either layout: a key on
// the keyboard, or a key and a time among the notes (and the note there).
function rollAt(e) {
  let key, t, onKeys;
  if (st.rollDir === "h") {
    const g = fallGeometry();
    key = g.keyAt(e.offsetX, e.offsetY);
    onKeys = e.offsetY > g.keyTop;
    t = position() + (g.hit - e.offsetY) / fallPps(g.hit);
  } else {
    key = rowAt(e.offsetY);
    onKeys = e.offsetX < KEYS_W;
    t = tAt(e.offsetX);
  }
  const shift = st.followPitch ? semitones() : 0;
  const note = onKeys ? null : findNote(t, t, (n) => Math.round(n.pitch + shift) === key);
  return { key, t, onKeys, note, shift };
}
roll.addEventListener("pointermove", (e) => {
  const { key, onKeys, note: n, shift } = rollAt(e);
  hoverKey = onKeys ? key : null;
  if (onKeys) showTip(e, `${noteName(key)} — click to hear it`);
  else showTip(e, n ? `${noteName(Math.round(n.pitch + shift))} · ${onGuitar(n) ? "guitar" : n.hand === "L" ? "left hand" : "right hand"} · ${fmt(n.start)}` : "");
  draw();
});
roll.addEventListener("pointerleave", () => {
  hoverKey = null;
  showTip(null, "");
  draw();
});
roll.addEventListener("click", (e) => {
  const { key, t, onKeys, note } = rollAt(e);
  if (onKeys) return playKey(key);
  seek(note ? note.start : clamp(t, 0, st.duration));
});

async function playKey(key) {
  await wakeAudio();
  const ctx = st.ctx;
  const now = ctx.currentTime;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(0.25, now + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
  g.connect(st.clicks);
  for (const [h, a, type] of [[1, 1, "triangle"], [2, 0.25, "sine"]]) {
    const o = ctx.createOscillator();
    const p = ctx.createGain();
    o.type = type;
    o.frequency.value = 440 * 2 ** ((key - 69) / 12) * h;
    p.gain.value = a;
    o.connect(p).connect(g);
    o.start(now);
    o.stop(now + 0.95);
  }
  tour.refresh({ keyed: true });
  idleAudio();
}

/* ---------- Notes ---------- */

let worker = null;
function stopNotes() {
  worker?.terminate();
  worker = null;
}
const levelOptions = () => {
  const l = LEVELS.find((x) => x.id === st.level) ?? LEVELS[1];
  return { onsetThreshold: l.onset, frameThreshold: l.frame, minFrames: minFramesFor(l.min) };
};

async function findNotes() {
  if (!st.buffer) return;
  stopNotes();
  setNotes([]);
  st.notesState = "loading";
  st.notesDone = 0;
  renderNotes();
  const len = Math.ceil(st.duration * RATE);
  const mine = (worker = new Worker(new URL("./notes-worker.js", import.meta.url), { type: "module" }));
  // The model hears 22,050 Hz mono: the browser resamples.
  const hear = async () => {
    const song = st.song;
    const off = new OfflineAudioContext(1, len, RATE);
    const src = off.createBufferSource();
    src.buffer = song;
    src.connect(off.destination);
    src.start();
    const samples = (await off.startRendering()).getChannelData(0);
    if (worker === mine) mine.postMessage({ type: "run", samples, options: levelOptions(), hash: st.hash }, [samples.buffer]);
  };
  mine.onmessage = ({ data }) => {
    if (worker !== mine) return;
    if (data.type === "need") return hear(); // not heard before
    if (data.type === "error") {
      st.notesState = "error";
      renderNotes();
      console.warn(data.message);
      return;
    }
    st.notesDone = data.done;
    if (data.type === "progress") return showProgress();
    st.placed = data.score ?? null;
    // Placed badly, a companion is shown as it is: its own notes, bars and tempo.
    const own = data.score?.poor && st.score;
    st.bars = own ? own.bars : data.score?.bars ?? [];
    if (!data.score) st.hands = "both";
    st.page = st.fit = null; // the notes heard change: their sheet is written again
    // A companion's notes have their hands already; the ones heard, a guess.
    setNotes(own ? own.notes : data.score ? data.notes : assignHands(data.notes));
    st.notesState = data.complete ? "found" : "finding";
    if (st.source === "midi") data.score ? loadSound() : setSource("song"); // other notes, another sound
    // The tempo: as the score is played here, else as heard.
    if (data.complete) setBpm(own ? own.bpm : (data.score && st.score && placedTempo()) || heardTempo(data.tempo), true);
    if (data.complete && !st.score) writeHeard();
    fitRoll();
    renderNotes();
    draw();
    tour.refresh();
  };
  mine.onerror = (e) => {
    st.notesState = "error";
    renderNotes();
    console.warn(e.message);
  };
  st.notesState = "finding";
  renderNotes();
  if (st.score) mine.postMessage({ type: "score", notes: st.score.notes, bars: st.score.bars });
  // A song heard before has its notes kept: no need to hear it again.
  if (st.hash) mine.postMessage({ type: "recall", hash: st.hash, length: len, options: levelOptions() });
  else await hear();
}

// The notes heard, written as a score when they keep a steady beat: at the
// tempo the user set, else the one heard.
async function writeHeard() {
  const notes = st.all;
  if (st.midi || st.score || st.notesState !== "found") return;
  const found = await steady(notes, [st.bpmMine && st.metro.bpm, st.bpmFound].filter(Boolean));
  if (st.all !== notes || st.score) return;
  st.page = found.page;
  st.fit = found.fit;
  st.bars = found.bars ?? [];
  renderNotes();
}
let rewriting = 0;

// A score for the song (a MIDI file's notes), or none: the worker places
// its notes on the recording, and they are shown in place of the notes found.
// `bytes`: the companion's file, to open it as the song if the recording is taken away.
function setScore(notes, name = "", bars = [], page = null, division = 480, bytes = null, fit = null, bpm = 0) {
  if (notes && !notes.length) return;
  st.score = notes && { name, notes, bars, page, division, bytes, fit, bpm };
  st.placed = null;
  worker?.postMessage({ type: "score", notes, bars });
  if (notes && worker && st.notesState === "found") st.notesState = "finding"; // while it's placed
  renderNotes();
}

// What plays: the song, or its score's notes as sound (in the song's time,
// so the place, the loop and the markers stay as they are).
async function setSource(source) {
  if (source === st.source || (source === "midi" && !(st.score && st.placed))) return;
  st.source = source;
  await loadSound();
}
// The sound for what plays: the song's own, or the notes shown as sound
// (a placed score's, or one hand of a MIDI song's).
const loadSound = () => busy(st.source === "midi" || st.midi ? "Preparing the notes' sound\u2026" : "Loading the recording\u2026", makeSound);
async function makeSound() {
  const playing = st.playing || !!coming;
  pause();
  const mine = (coming = playing ? {} : null);
  const made = st.source === "midi" || (st.midi && st.notes.length < st.all.length);
  // A placed score's notes keep `ring` in the score's own time: left out.
  st.buffer = made ? (st.sounds[`${st.hands}|${partOf(st.own)}`] ??= tones(st.midi ? st.notes : st.notes.map(({ pitch, start, end, amplitude }) => ({ pitch, start, end, amplitude })), st.duration)) : st.song;
  renderNotes();
  await loadIntoStretch();
  if (mine && coming === mine) play();
}
$("source").addEventListener("click", (e) => e.target.dataset.source && setSource(e.target.dataset.source));

// One hand alone, or both: the other hand's notes aren't shown and, where
// the notes are the sound, aren't heard.
const hasHands = () => (st.midi || !!(st.score && st.placed)) && partOf(st.own) !== "tab";
function setHands(hands) {
  if (hands === st.hands || !hasHands()) return;
  st.hands = hands;
  showHands();
  if (st.midi || st.source === "midi") loadSound();
  else renderNotes();
}

// The instrument seen and, where the notes are the sound, heard.
function setPart(part) {
  st.part = part;
  if (!hasHands()) st.hands = "both";
  saveSong();
  const before = st.notes.length;
  showHands();
  if ((st.midi || st.source === "midi") && (st.own === "both" || st.notes.length !== before)) loadSound();
  else renderNotes();
  tour.refresh();
}
const PARTS = { piano: "Piano", tab: "Guitar", both: "Both" }; // both: only where the song has both
$("part").addEventListener("click", () => {
  const html = Object.entries(PARTS).filter(([id]) => id !== "both" || st.own === "both").map(([id, label]) => `<button role="radio" data-part="${id}" aria-checked="${partOf(st.own) === id}">${$("part").querySelector({ piano: ".p", tab: ".g" }[id] ?? "none")?.outerHTML ?? '<i class="i"></i>'}<span>${label}</span><svg class="i tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`);
  openPop($("part"), html.join(""), (d) => (closePop(), setPart(d.part)), "small");
});

// A panel hidden or shown: "wave", "sheet" or "roll".
function showPanel(id) {
  if (low.matches) front = !shows(id) ? id : id === "sheet" ? "roll" : page() ? "sheet" : id === "roll" ? "wave" : "roll";
  else {
    st[id] = !st[id];
    store.set(id, st[id]);
  }
  renderNotes();
}
low.addEventListener("change", renderNotes);
addEventListener("resize", () => sheets?.fit());
$("view").addEventListener("click", (e) => {
  const eye = e.target.closest("[data-show]");
  if (eye) showPanel(eye.dataset.show);
});

// A MIDI file of the notes (120 BPM, 960 ticks a second), shifted with the
// pitch: one track per hand, right then left, as a piano score has them, and
// one for a guitar.
function midiBytes() {
  const shift = st.followPitch ? Math.round(semitones()) : 0;
  const text = (s) => [...new TextEncoder().encode(s)];
  const track = (name, mine, channel = 0, program = 0) => {
    const ev = [];
    for (const n of st.all) {
      const k = n.pitch + shift;
      if (!mine(n) || k < 0 || k > 127) continue;
      const on = Math.round(n.start * 960);
      ev.push([on, 1, k, clamp(Math.round(127 * n.amplitude), 1, 127)], [Math.max(on + 1, Math.round(n.end * 960)), 0, k, 0]);
    }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const tr = [];
    const vl = (v) => {
      const b = [v & 0x7f];
      while ((v >>= 7)) b.unshift((v & 0x7f) | 0x80);
      tr.push(...b);
    };
    const title = text(name);
    vl(0);
    tr.push(0xff, 0x03, title.length, ...title);
    vl(0);
    tr.push(0xff, 0x51, 3, 0x07, 0xa1, 0x20);
    vl(0);
    tr.push(0xc0 | channel, program);
    let last = 0;
    for (const [t, on, k, v] of ev) {
      vl(t - last);
      last = t;
      tr.push((on ? 0x90 : 0x80) | channel, k, v);
    }
    vl(0);
    tr.push(0xff, 0x2f, 0);
    const L = tr.length;
    return [0x4d, 0x54, 0x72, 0x6b, L >>> 24, (L >>> 16) & 255, (L >>> 8) & 255, L & 255, ...tr];
  };
  const hand = (h) => (n) => !(st.own === "both" && n.guitar) && (n.hand ?? "R") === h;
  const tracks = st.own === "tab" ? [] : [track("Right hand", hand("R")), track("Left hand", hand("L"))];
  if (st.own !== "piano") tracks.push(track("Guitar", (n) => !!n.guitar, 1, 25));
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, 1, 0xe0, ...tracks.flat()]);
}

// Saves a file made here.
function saveFile(name, bytes, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function saveMidi() {
  const base = (st.name.replace(/\.[^.]*$/, "") || "notes").replace(/[^\w\- ]+/g, " ").trim() || "notes";
  return saveFile(`${base}.mid`, midiBytes(), "audio/midi");
}
/* ---------- Metronome ---------- */

// The beats of the song, when its bars are known and the tempo shown is theirs: { at (its
// seconds), index, start (of a bar), count (in its bar) }. Null: the click keeps its own time.
let beats = { of: null, list: null };
function songBeats() {
  const { bars } = st;
  const source = paper()?.source;
  const { bpm } = st.metro;
  const of = [bars, source, bpm, st.bpmMine, st.bpmFound, st.notesState, st.duration];
  if (beats.of?.every((v, i) => v === of[i])) return beats.list;
  beats = { of, list: null };
  if (bars.length < 2 || !(st.midi || st.notesState === "found")) return null;
  let counts;
  if (source?.meters[0].guessed) {
    // Bars of four put to notes with no meter, at the tempo shown, its half or its double.
    const count = [2, 4, 8].find((n) => Math.abs((n * source.bpm) / (4 * bpm) - 1) < 0.05);
    if (!count) return null;
    counts = bars.map(() => count);
  } else {
    if (st.bpmMine && bpm !== st.bpmFound) return null;
    counts = source ? barCounts(source, bars.length) : bars.map((bar, i) => Math.max(1, Math.round((((bars[i + 1] ?? 2 * bar - bars[i - 1]) - bar) * st.bpmFound) / 60)));
  }
  const list = [];
  const add = (at, index, start, count) => list.push({ at, index, start, count });
  const before = (bars[1] - bars[0]) / counts[0]; // the beats go on before the first bar and after the last
  for (let i = -Math.floor(bars[0] / before); i < 0; i++) add(bars[0] + i * before, i, i % counts[0] === 0, counts[0]);
  let index = 0;
  for (let i = 0, bar = bars[0]; bar < st.duration && index < 50000; i++) {
    const count = counts[Math.min(i, counts.length - 1)];
    const length = i < bars.length - 1 ? bars[i + 1] - bars[i] : bars.at(-1) - bars.at(-2);
    for (let k = 0; k < count; k++) add(bar + (k * length) / count, index++, !k, count);
    bar = bars[i + 1] ?? bar + length;
  }
  return (beats.list = list);
}
// How many beats each bar has, by the time signatures.
function barCounts({ meters, division }, bars) {
  const counts = [];
  for (let i = 0, tick = 0; counts.length < bars; ) {
    while (meters[i + 1]?.tick <= tick) i++;
    counts.push(meters[i].beats);
    tick += (division * 4 * meters[i].beats) / meters[i].unit;
  }
  return counts;
}
// The song's beats heard between two times of the audio clock, over the loop's turn too.
function beatsBetween(from, until) {
  const found = [];
  const { loop, rate } = st.anchor;
  let at = Math.max(st.ctx.currentTime, st.anchor.at);
  let t = position();
  while (at < until) {
    const end = loop && t < loop.b ? loop.b : Infinity;
    for (const beat of songBeats()) {
      if (beat.at < t || beat.at >= end) continue;
      const when = at + (beat.at - t) / rate;
      if (when >= until) break;
      if (when >= from) found.push({ ...beat, when });
    }
    at += (end - t) / rate;
    t = loop.a;
  }
  return found;
}

function click(when, first) {
  const m = st.metro;
  const o = st.ctx.createOscillator();
  const g = st.ctx.createGain();
  o.frequency.value = first ? 1760 : 1175;
  g.gain.setValueAtTime(first ? 0.9 : 0.55, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  o.connect(g).connect(st.clicks);
  o.start(when);
  o.stop(when + 0.06);
  const flash = setTimeout(() => m.on && flashBpm(first), Math.max(0, (when - st.ctx.currentTime) * 1000));
  m.clicks = [...m.clicks.filter((c) => c.when > st.ctx.currentTime), { when, g, flash }];
  m.last = when;
}
// While the song plays, on its beats; else at a steady tempo.
function metroTick() {
  const m = st.metro;
  if (!m.on || !st.ctx) return;
  const now = st.ctx.currentTime;
  const until = now + 0.12;
  if (st.playing && songBeats()) {
    for (const beat of beatsBetween(Math.max(now, m.last + 0.05), until)) click(beat.when, m.accent && (m.beats === beat.count ? beat.start : beat.index % m.beats === 0));
    m.beat = 0;
    return;
  }
  for (let when = Math.max(now, m.last + 60 / tempo()); when < until; when += 60 / tempo()) click(when, m.accent && m.beat++ % m.beats === 0);
}
// The song's place, speed or loop changed: the clicks ahead are taken back and scheduled again.
function metroAgain() {
  const m = st.metro;
  if (!m.on || !st.ctx) return;
  const now = st.playing ? st.anchor.at : st.ctx.currentTime;
  for (const c of m.clicks) {
    if (c.when <= now) continue;
    c.g.disconnect();
    clearTimeout(c.flash);
    m.last = Math.min(m.last, c.when - 60 / tempo());
  }
  m.clicks = m.clicks.filter((c) => c.when <= now);
  metroTick();
}

// The clicks are scheduled ahead on the audio clock, from a timer that runs
// only while the metronome is on.
let metroTimer = 0;
async function metroToggle() {
  await wakeAudio();
  const m = st.metro;
  m.on = !m.on;
  m.beat = m.last = 0;
  clearInterval(metroTimer);
  if (m.on) {
    metroTick();
    metroTimer = setInterval(metroTick, 25);
  } else idleAudio();
  render();
}

// The tempo heard: the one shown, at the song's speed.
const tempo = () => st.metro.bpm * st.rate;

// `found`: the tempo is the song's own (read from its MIDI file or score,
// or heard in it), not the user's: it gives way to one they set.
function setBpm(v, found = false) {
  if (found) st.bpmFound = v > 0 ? clamp(Math.round(v), 30, 300) : 0; // the song's own: the metronome goes back to it
  if (found) st.metro.beats = fileBeats() ?? store.get("beats", 4);
  if (found && !(v > 0)) v = store.get("bpm", 120); // none found
  if (found && st.bpmMine) return render();
  st.metro.bpm = clamp(Math.round(v), 30, 300);
  if (!found) {
    st.bpmMine = true;
    store.set("bpm", st.metro.bpm);
    saveSong();
    clearTimeout(rewriting); // the notes heard may fit this tempo
    rewriting = setTimeout(writeHeard, 400);
  }
  render();
}
// The beats in a bar that a file says.
const fileBeats = () => {
  const meter = paper()?.source.meters[0];
  return meter && !meter.guessed ? meter.beats : null;
};
// A tempo heard may count half or double the beat one taps along to: it is
// folded into 50 to 200. One written in a file is taken as it is.
function heardTempo(v) {
  while (v > 0 && v < 50) v *= 2;
  while (v > 200) v /= 2;
  return v;
}
// The tempo a placed score is played at in the recording: its notes' ticks
// against where they were put (the median over stretches of 32 notes).
function placedTempo() {
  if (!st.score.division) return 0; // its ticks count no beat
  const rates = [];
  for (let i = 0; i + 32 < st.all.length; i += 8) {
    const ticks = st.all[i + 32].tick - st.all[i].tick;
    if (ticks > 0) rates.push((st.all[i + 32].start - st.all[i].start) / ticks);
  }
  rates.sort((a, b) => a - b);
  return rates.length ? 60 / (rates[rates.length >> 1] * st.score.division) : 0;
}

function tap() {
  const now = performance.now();
  const taps = st.metro.taps.filter((t) => now - t < 2500);
  taps.push(now);
  st.metro.taps = taps.slice(-6);
  if (taps.length >= 2) {
    const gaps = taps.slice(1).map((t, i) => t - taps[i]);
    // Taps follow the song as heard: undo the speed.
    setBpm(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length) / st.rate);
  }
}

// The metronome's beat: a flash of its tempo, longer on the first beat.
let flash = 0;
function flashBpm(first) {
  $("bpm").classList.add("tick");
  clearTimeout(flash);
  flash = setTimeout(() => $("bpm").classList.remove("tick"), first ? 160 : 90);
}

/* ---------- Showing it ---------- */

function renderPlay() {
  $("playIcon").innerHTML = st.playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  $("play").title = (st.playing ? "Pause" : "Play") + hint("play");
  tour.refresh();
  draw();
}

// The caption on the roll: where the notes come from or, first, what is
// wrong with them; more on hover.
function aboutNotes() {
  if (st.notesState === "error") return ["Listening failed", "The notes could not be looked for in the recording.", true];
  const heard = !st.midi && !st.score; // the notes come from the recording alone
  if (heard && !st.all.length) return ["No notes found", "Try a higher note sensitivity.", true];
  // The score sits badly on the recording: another arrangement or song.
  if (st.score && st.placed?.poor) return ["Poor match with the recording", "The file's notes don't follow the recording: they are shown at the file's own tempo.", true];
  if (heard && !st.bpmFound && !st.bpmMine) return ["No sheet: no tempo found", "Try setting the tempo.", true];
  if (paper() && !page()) return [partOf(paper().own) === "tab" ? "No tab: notes off the grid" : "No sheet: notes off the grid", "It is written only for notes on a grid of sixteenths.", true];
  const fit = st.score ? st.score.fit : st.fit;
  if (!page() && fit !== null) return ["No sheet: no steady beat", `Only ${Math.round(fit * 100)} % of the notes keep one.`, true];
  if (heard) return ["Notes heard in the recording", "Some may be wrong: a companion file has the exact ones."];
  return [SHEET.test(st.score?.name ?? st.name) ? "Notes from the score" : "Notes from the MIDI file", ""];
}

function renderNotes() {
  const el = $("notesState");
  const busy = st.notesState === "loading" || st.notesState === "finding";
  const [label, reason, warn] = busy || st.notesState === "idle" ? [] : aboutNotes();
  $("badge").classList.toggle("hidden", !label || !shows("roll"));
  $("badge").classList.toggle("warn", !!warn);
  $("badge").lastChild.textContent = label ?? "";
  $("badge").title = reason ?? "";
  if (!busy) {
    el.replaceChildren();
    el.title = "";
  } else if (!el.querySelector(".bar")) {
    el.replaceChildren();
    el.title = "Listening to the song to find its notes: you can play it meanwhile";
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.append(document.createElement("i"));
    el.append(document.createElement("span"), bar);
  }
  $("part").classList.toggle("hidden", !st.all.length);
  $("part").dataset.now = partOf(st.own);
  $("part").querySelector("span").textContent = PARTS[partOf(st.own)];
  // Song or MIDI: a choice once the song has both.
  $("source").classList.toggle("hidden", !(st.score && st.placed));
  for (const b of $("source").children) b.setAttribute("aria-pressed", String(b.dataset.source === st.source));
  $("addSong").classList.toggle("hidden", !(st.midi && st.alone));
  // The song's MIDI file, or the way to add one to a recording.
  const recording = !!st.buffer && !st.midi;
  $("addMidi").classList.toggle("hidden", !recording || !!st.score);
  $("midiKind").textContent = st.score ? kindOf(st.score.name)[1] || "Companion" : "";
  showProgress();
  for (const eye of document.querySelectorAll(".eye")) {
    const { show } = eye.dataset;
    eye.classList.toggle("hidden", show === "sheet" && !page());
    eye.setAttribute("aria-pressed", String(shows(show)));
    eye.title = `${shows(show) ? "Hide" : "Show"} the ${eye.textContent.toLowerCase()}`;
    eye.setAttribute("aria-label", eye.title);
  }
  roll.classList.toggle("hidden", !shows("roll"));
  wave.classList.toggle("hidden", !shows("wave"));
  $("sheet").classList.toggle("hidden", !sheetOn());
  renderSheet();
  draw();
}
// The sheet, in the key heard: moved with the pitch and, a companion written in another
// key than its recording's, by what it was moved to match it.
function renderSheet() {
  if (!sheetOn()) return sheets?.hideSheet();
  const by = (st.followPitch ? Math.round(semitones()) : 0) + (st.score && st.placed && !st.placed.poor ? st.placed.shift : 0);
  sheets.showSheet($("sheet"), page(), (tick) => seek((st.all.find((n) => n.tick >= tick) ?? st.all.at(-1)).start), colors, by);
}
// How far the note finder has got, on its bar.
function showProgress() {
  const fill = $("notesState").querySelector(".bar i");
  if (!fill) return;
  const percent = Math.round(st.notesDone * 100);
  fill.style.width = `${percent}%`;
  const text = st.notesState === "loading" || !st.notesDone ? "Getting ready\u2026" : st.notesDone >= 1 && st.score ? "Placing the score\u2026" : `Finding notes ${percent} %`;
  const label = $("notesState").firstChild;
  if (label.textContent !== text) label.textContent = text;
}

// A slider's fill, from its neutral value to its value (see input[type=range] in the CSS).
function paintRange(el, neutral) {
  const f = (v) => (v - el.min) / (el.max - el.min);
  const a = f(neutral);
  const b = f(+el.value);
  el.style.setProperty("--mark", a);
  el.style.setProperty("--lo", Math.min(a, b));
  el.style.setProperty("--hi", Math.max(a, b));
}

function render() {
  const signed = (v) => (v > 0 ? "+" : "") + v;
  const m = st.metro;
  $("semis").classList.toggle("changed", st.semis !== 0 || st.cents !== 0);
  $("semiVal").textContent = signed(st.semis);
  $("cents").textContent = signed(st.cents);
  $("speedVal").textContent = Math.round(st.rate * 100);
  paintRange($("volume"), 0);
  $("bpm").classList.toggle("changed", !!st.bpmFound && st.metro.bpm !== st.bpmFound);
  $("metroOn").setAttribute("aria-pressed", String(m.on));
  $("bpmVal").textContent = m.bpm;
  for (const b of $("meters").children) b.setAttribute("aria-pressed", String(m.beats === +b.dataset.beats));
  for (const b of $("presets").children) b.setAttribute("aria-pressed", String(Math.abs(st.rate - b.dataset.rate) < 1e-6));
  // The chips of the compact dock: each segment's value, and which is open.
  for (const [seg, chip, value, changed] of CHIPS) {
    $(chip).querySelector(".v span").textContent = $(value).textContent;
    $(chip).classList.toggle("changed", changed());
    $(chip).setAttribute("aria-expanded", String(sheet === seg));
    $(seg).classList.toggle("sheet", sheet === seg);
  }
  $("playerSeg").classList.toggle("sheet", sheet === "playerSeg");
  $("loopChip").setAttribute("aria-expanded", String(sheet === "playerSeg"));
  $("loopChip").setAttribute("aria-pressed", String(looping()));
  for (const [seg, btn, key] of OPENERS) {
    const open = store.get(key, false);
    $(seg).classList.toggle("open", open);
    $(btn).setAttribute("aria-expanded", String(open));
  }
  $("fitLoop").disabled = !loopReady();
  $("loopOn").setAttribute("aria-pressed", String(looping()));
  $("setA").classList.toggle("set", st.loop.a !== null);
  $("setB").classList.toggle("set", st.loop.b !== null);
  $("setA").title = st.loop.a === null ? "Loop start here" + hint("setA") : `Loop start: ${fmt(st.loop.a)} (click to move it here)`;
  $("setB").title = st.loop.b === null ? "Loop end here" + hint("setB") : `Loop end: ${fmt(st.loop.b)} (click to move it here)`;
  $("dur").textContent = fmt(st.duration, false);
  $("now").textContent = fmt(position());
  $("mute").setAttribute("aria-pressed", String(st.muted));
  $("mute").title = st.muted ? "The song is muted (the metronome isn't): turn it on" : "Mute the song (the metronome stays)";
  if (st.notesState !== "idle") fitRoll();
  draw();
  tour.refresh();
}

/* ---------- The ⋯ menu ---------- */

const pop = $("pop");
let popAnchor = null;
let byKey = false; // the last thing pressed was a key
for (const press of ["keydown", "pointerdown"]) addEventListener(press, () => (byKey = press === "keydown"), true);
const popItems = () => [...pop.querySelectorAll("button, a[href], input")];
// `wide`: the same panel under its button, made wider for reading.
function openPop(anchor, html, onPick, wide = false) {
  const was = pop.contains(document.activeElement) && JSON.stringify(document.activeElement.dataset); // drawn again: the entry the focus is on
  pop.classList.toggle("wide", wide === true);
  pop.classList.toggle("small", wide === "small");
  popAnchor?.removeAttribute("aria-expanded");
  popAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  pop.setAttribute("aria-label", anchor.getAttribute("aria-label") ?? anchor.title);
  pop.innerHTML = html;
  pop.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  // Below its button, or above it when there's no room (the control panel).
  const below = r.bottom + 6 + pop.offsetHeight <= innerHeight - 8;
  pop.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - 6 - pop.offsetHeight)}px`;
  // Under its end, where its arrow is; a wide button's, under its start.
  pop.style.left = `${clamp(r.width > pop.offsetWidth ? r.left : r.right - pop.offsetWidth, 8, innerWidth - pop.offsetWidth - 8)}px`;
  pop.onclick = (e) => {
    const item = e.target.closest("button");
    if (item) onPick(item.dataset, item);
  };
  const items = popItems();
  ((was && items.find((item) => JSON.stringify(item.dataset) === was)) || (byKey && items.find((item) => !item.dataset.drop)) || pop).focus({ preventScroll: true });
}
function closePop() {
  const inside = pop.contains(document.activeElement);
  pop.classList.add("hidden");
  popAnchor?.removeAttribute("aria-expanded");
  if (inside) popAnchor?.focus({ preventScroll: true });
  capturing = null;
}
// A press elsewhere closes it, and does nothing else on its own button, which would open it
// again, or on the song's views, which would move the song. A notice's button does its work.
let spent = null; // where that press was: its click doesn't count either
document.addEventListener(
  "pointerdown",
  (e) => {
    spent = null;
    if (pop.classList.contains("hidden") || pop.contains(e.target)) return;
    const view = e.target.closest("canvas, #sheet");
    if (view) (e.stopPropagation(), e.preventDefault()); // (prevented: no mousedown, which the sheet hears)
    spent = view ?? (popItems().length && popAnchor.contains(e.target) ? popAnchor : null);
    closePop();
  },
  true,
);
document.addEventListener("click", (e) => e.detail && spent?.contains(e.target) && e.stopPropagation(), true);
// Its keys: the arrows, Home and End move among the entries, Tab stays among them, Escape
// closes it; the player's shortcuts wait. (A shortcut's new key goes on to the page.) A notice,
// with no entries, is closed by any key, which does its work.
pop.addEventListener("keydown", (e) => {
  if (capturing) return;
  const items = popItems();
  if (!items.length && !["Escape", "Enter"].includes(e.key)) return closePop();
  e.stopPropagation();
  if (e.key === "Escape" || !items.length) return e.preventDefault(), closePop();
  const at = items.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1, Tab: e.shiftKey ? Math.max(at, 0) - 1 : at + 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  items.at(to % items.length).focus();
});

const METERS = [2, 3, 4, 6];
const meterName = (b) => (b === 6 ? "6/8" : b + "/4");

// A row that turns one thing on or off.
// The release's notes (changelog/<version>.json), read when first asked for.
let news;
const HEADINGS = { add: "Added", change: "Changed", fix: "Fixed", remove: "Removed" };
const newsHtml = () =>
  news === undefined
    ? `<p class="dim">Loading\u2026</p>`
    : news === null
      ? `<p class="dim">The notes could not be read: try again when online.</p>`
      : Object.entries(HEADINGS)
          .filter(([key]) => news.changes?.[key]?.length)
          .map(([key, heading]) => `<h3>${heading}</h3>${news.changes[key].map((c) => `<p><b>${text(c.area)}</b> ${text(c.text)}</p>`).join("")}`)
          .join("");
function showAbout() {
  moreMenu("about");
  if (news) return;
  fetch(`changelog/${VERSION}.json`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((notes) => {
      news = notes;
      if (!pop.classList.contains("hidden") && pop.querySelector("[data-news]")) moreMenu("about"); // still open on it
      if (!notes) news = undefined; // asked again next time
    });
}
// The words of the README's head and of the repository's description.
const ABOUT = `<div class="about"><div class="hero"><div class="name"><h2>${$("brand").querySelector("svg").outerHTML}adagio<small>v${VERSION}</small></h2><p>Slow it down. Loop it. Learn it.</p></div>
<div class="links"><a href="https://github.com/Mik3Rizzo/adagio" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>Source</a><a href="https://ko-fi.com/michelerizzo" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 7h13v7a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM16 9h2a3 3 0 0 1 0 6h-2"/><path fill="currentColor" d="M9.5 10.9c-.9-1.3-2.9-.6-2.9 1 0 1.5 2.9 3.4 2.9 3.4s2.9-1.9 2.9-3.4c0-1.6-2-2.3-2.9-1z"/></svg>Support</a></div></div>
<p>A practice player for learning songs, in your browser.</p>
<p class="dim">Copyright (C) 2026 Michele Rizzo, under GNU AGPL 3.0.</p>
<p class="dim built">Built on Signalsmith Stretch, Basic Pitch, ONNX Runtime Web, alphaTab, Bravura, Libre Bodoni and the Salamander Grand Piano. Demo recording by Lee Galloway.</p></div>`;
function moreMenu(view = "main") {
  const keys = (st.keysIn && keysState()) || (keysRefused ? "The browser refused it: allow MIDI in the site's settings" : keysName); // under the MIDI keyboard's switch
  const html =
    view === "about"
      ? `<button data-back>‹ Back</button>${ABOUT}<hr><h2 data-news>What's new in ${VERSION}</h2><div class="cols">${newsHtml()}</div>`
      : view === "keys"
      ? `<button data-back>‹ Back</button><h2>Keyboard shortcuts</h2><p class="dim">Click a key to change it.</p><div class="cols">${KEY_ROWS.map(
          ([label, ...ids]) =>
            `<div class="line keys">${label} <div>${ids.map((id) => `<button data-bind="${id}" aria-pressed="${capturing === id}">${capturing === id ? "Press a key" : keyLabel(keymap[id])}</button>`).join("")}</div></div>`,
        ).join("")}</div><hr><button data-act="keysReset">Back to the default keys</button>`
      : [
          `<h3>View</h3>`,
          shows("roll") ? `<div class="line">Roll <div><button data-roll="v" title="Keys on the left, time across" aria-pressed="${st.rollDir === "v"}">Sideways</button><button data-roll="h" title="Notes fall onto the keys" aria-pressed="${st.rollDir === "h"}">Falling</button></div></div>` : "",
          hasHands() ? `<div class="line">Hands <div>${[["both", "Both"], ["L", "Left"], ["R", "Right"]].map(([id, label]) => `<button data-hands="${id}" aria-pressed="${st.hands === id}">${label}</button>`).join("")}</div></div>` : "",
          // How many notes to find: only where they are heard, not read from a file.
          st.score || st.midi ? "" : `<label class="line sense" title="How readily notes are found in the recording">Note sensitivity <span><small>${LEVELS.find((l) => l.id === st.level).label}</small><input type="range" class="dots" min="0" max="${LEVELS.length - 1}" step="1" value="${LEVELS.findIndex((l) => l.id === st.level)}"></span></label>`,
          loopTags(xAt).length || st.marks.length ? `<h3>Loop and markers</h3>` : "",
          loopTags(xAt).length ? `<button data-act="clearLoop">Clear the loop</button>` : "",
          st.marks.length ? `<button data-act="clearMarks">Clear the markers</button>` : "",
          navigator.requestMIDIAccess ? `<button class="sw" role="switch" data-act="keysIn" aria-checked="${st.keysIn}" title="Play along on a MIDI keyboard: its keys light up here and sound as a grand piano${st.keysIn ? `. ${text(keysState())}` : ""}"><span>MIDI keyboard${keys ? `<br><small class="ver">${text(keys)}</small>` : ""}</span><i></i></button>` : "",
          `<h3>Save</h3>`,
          st.notes.length ? `<button data-act="midi">Notes, as MIDI</button>` : "",
          page()?.xml ? `<button data-act="xml">Sheet, as MusicXML</button>` : "",
          `<hr><div class="line">Theme <div>${["system", "light", "dark"].map((id) => `<button data-look="${id}" aria-pressed="${(document.documentElement.dataset.theme ?? "system") === id}">${id[0].toUpperCase() + id.slice(1)}</button>`).join("")}</div></div>`,
          `<hr><button data-act="tour">Take the tour</button><button data-act="keys">Keyboard shortcuts</button>`,
          `<hr><button data-act="about">About<span class="ver">v${VERSION}</span></button>`,
        ].join("");
  openPop($("brand"), html, (d) => {
    if (d.back !== undefined) return (capturing = null), moreMenu();
    if (d.act === "keys") return moreMenu("keys");
    if (d.act === "about") return showAbout();
    if (d.act === "tour") return closePop(), tour.begin(openDemo());
    if (d.act === "keysIn") return listenKeys(!st.keysIn).then(() => moreMenu());
    if (d.bind) return (capturing = capturing === d.bind ? null : d.bind), moreMenu("keys");
    if (d.act === "keysReset") return (capturing = null), setKeys(defaultKeys()), render(), moreMenu("keys");
    if (d.roll) store.set("rollDir", (st.rollDir = d.roll)), renderNotes();
    if (d.hands) setHands(d.hands);
    if (d.look) store.set("theme", (document.documentElement.dataset.theme = d.look)); // read again in index.html's head
    if (d.act === "midi") return closePop(), saveMidi();
    if (d.act === "xml") return closePop(), saveFile(`${(st.score?.name ?? st.name).replace(/\.[^.]+$/, "")}.musicxml`, new TextEncoder().encode(page().xml), "application/vnd.recordare.musicxml+xml");
    if (d.act === "clearLoop") (st.loop = { a: null, b: null, on: false }), retune();
    if (d.act === "clearMarks") (st.marks = []), saveSong(), draw();
    setTimeout(() => moreMenu(view)); // stays open, showing the change
  }, view !== "main");
  const sense = pop.querySelector(".sense input");
  if (sense)
    sense.oninput = () => {
      const level = LEVELS[+sense.value];
      sense.previousElementSibling.textContent = level.label;
      sense.title = level.title;
      store.set("level", (st.level = level.id));
      if (worker) worker.postMessage({ type: "options", options: levelOptions() });
    };
}

/* ---------- The tour ---------- */

// What tour.js asks of the player. Each stop sets the whole scene, so that going back
// is the same as going on; the demo is put back as it was at the end.
let before = null; // during the tour: how the demo was before it
let ghost = false; // the tour's demo keyboard is attached: it plays the right hand by itself, without a sound
const keyboard = () => (midiAccess?.inputs.size ? keysState() : "");
function setGhost(on) {
  if (ghost) played.clear();
  ghost = on;
}
function playGhost(now) {
  if (keyboard()) return setGhost(false); // the user's turn
  played.clear();
  if (st.playing) findNote(now, now, (n) => void (n.hand !== "L" && played.set(Math.round(n.pitch + (st.followPitch ? semitones() : 0)), null)));
}
// The passage the tour loops: the first two bars, or where they are in the recording
// while its notes, and so its bars, aren't found yet.
const passage = () => (st.bars.length > 2 ? { a: st.bars[0], b: st.bars[2] } : { a: 0.3, b: 8.9 });
// `loop`: the passage is looped; `near`: only shown close. `start`: from its start, or the
// song's. `panel`: the one shown where there is room for one. `still`: from the start, not playing. `rest`: all as it was, and not playing.
function scene({ rate = 1, loop = false, near = false, start = false, still = false, rest = false, panel = null }) {
  if (still || rest) pause();
  closePop();
  sheet = null; // the dock's open panel
  setGhost(false);
  const { a, b } = passage();
  st.rate = rest ? before.rate : rate;
  st.loop = rest ? before.loop : loop ? { a, b, on: true } : { a: null, b: null, on: false };
  retune();
  const part = rest ? before.part : "piano";
  if (part !== st.part) setPart(part);
  front = panel;
  renderNotes();
  loop || near ? fitTo(a, b) : fitSong();
  if (start || still || rest) seek(looping() ? st.loop.a : 0);
  if (!still && !rest && !st.playing && audible()) play();
}
// A drag along the waveform as the tour shows it: from `a` to `b`, the passage or, when the
// view has moved on, what is in it; where a time is (`at`), the loop marked up to it,
// then done as when the mouse lets go.
function dragging() {
  const w = viewWidth();
  const seen = ({ a, b }) => xAt(a) >= 0 && xAt(b) <= w;
  const { a, b } = seen(passage()) ? passage() : { a: tAt(w * 0.15), b: tAt(w * 0.7) };
  const box = wave.getBoundingClientRect();
  return {
    a,
    b,
    at: (t) => [box.left + xAt(t), box.top + box.height * 0.6],
    mark: (t) => ((st.loop = { a, b: t, on: true }), render()),
    done: () => (retune(), loopReady() && seek(a)),
  };
}
// A page makes no sound before the user's first click or key.
const audible = () => navigator.userActivation?.hasBeenActive ?? true;
const tour = makeTour({
  state: () => ({ finding: st.notesState === "loading" || st.notesState === "finding", playing: st.playing, rate: st.rate, looping: looping(), part: st.part, midi: !!navigator.requestMIDIAccess, keyboard: keyboard(), demo: ghost }),
  scene,
  // In a low window a stop's scene brings up its panel.
  reach: (panel) => low.matches && !!panel && (panel !== "sheet" || !!page()),
  dragging,
  key: (id) => keymap[id] && keyLabel(keymap[id]),
  enter: () => (before = { rate: st.rate, loop: st.loop, part: st.part }),
  leave() {
    scene({ rest: true });
    before = null;
    saveSong();
  },
  demo() {
    setGhost(true);
    if (!st.playing) togglePlay();
  },
  // Whether the browser let it.
  connect: () => listenKeys(true).then(() => st.keysIn),
  pick: () => pick(),
  welcomed: () => store.set("welcomed", true),
});

/* ---------- Controls ---------- */

const on = (id, fn) => $(id).addEventListener("click", fn);
const setRate = (r) => ((st.rate = clamp(Math.round(r * 100) / 100, 0.05, 2)), retune());
const setSemis = (v) => ((st.semis = clamp(v, -12, 12)), retune());
const setCents = (v) => ((st.cents = clamp(v, -50, 50)), retune());
// The bar line nearest a time, where the song has bars: the loop is set by them.
function barNear(t, after = -Infinity, before = Infinity) {
  if (!st.bars.length || t < st.bars[0] - 1 || t > st.bars.at(-1) + 1) return t; // outside the score
  let best = t;
  let gap = Infinity;
  for (const bar of st.bars) if (bar > after && bar < before && Math.abs(bar - t) < gap) [best, gap] = [bar, Math.abs(bar - t)];
  return best;
}
// The loop moved along: by a bar where the song has bars, else by its length.
function moveLoop(way) {
  if (!loopReady()) return;
  let { a, b } = st.loop;
  const i = st.bars.indexOf(a);
  const j = st.bars.indexOf(b);
  if (i >= 0 && j >= 0) {
    if (i + way < 0 || j + way >= st.bars.length) return;
    [a, b] = [st.bars[i + way], st.bars[j + way]];
  } else {
    const by = way * (b - a);
    if (a + by < 0 || b + by > st.duration) return;
    [a, b] = [a + by, b + by];
  }
  Object.assign(st.loop, { a, b });
  retune();
  seek(a);
}
// A ("a") or B ("b") put at the play head. The two may come in either order: the earlier is A.
// With both set, one put past the other begins another loop, and waits for its other end.
function setEdge(edge) {
  const t = position();
  const { a, b, on } = st.loop;
  const whole = loopReady();
  const other = whole && (edge === "a" ? t >= b : t <= a) ? null : edge === "a" ? b : a;
  if (other === null) st.loop = { a: null, b: null, on: true, [edge]: barNear(t) };
  else {
    const first = t < other || (t === other && edge === "a");
    const at = first ? barNear(t, -Infinity, other) : barNear(t, other);
    if (at === other) return noLoop();
    st.loop = { a: first ? at : other, b: first ? other : at, on: !whole || edge === "b" || on };
  }
  retune();
}
// Why there is no loop to turn on, and how to make one.
function noLoop() {
  const button = [$("loopOn"), $("loopChip")].find((el) => el.getClientRects().length);
  openPop(button, "<p>No loop yet: drag along the waveform, or press A where it starts and B where it ends.</p>", () => {});
}
function toggleLoop() {
  if (!loopReady()) return noLoop();
  st.loop.on = !st.loop.on;
  retune();
}
// The marker the play head is on, if any.
const markHere = (t = position()) => st.marks.find((m) => Math.abs(m.t - t) < 0.1);
// The marker button: adds a marker at the play head, or removes the one it
// is on (the button is lit then; a click on a marker's label goes to it).
function toggleMark(t = position(), here = markHere(t)) {
  if (!st.duration) return;
  if (here) st.marks = st.marks.filter((m) => m !== here);
  else {
    st.marks.push({ t });
    st.marks.sort((a, b) => a.t - b.t);
  }
  saveSong();
  draw();
}

// The file picker, for songs or for MIDI files alone.
const SONGS = $("file").accept;
const AUDIO = "audio/*,.mp3,.wav,.flac,.m4a,.ogg,.opus,.aac,.webm,video/mp4";
function pick(accept = SONGS, use = openFile) {
  picked = use;
  $("file").accept = accept;
  $("file").value = "";
  $("file").click();
}
on("open", () => openMenu());
// The rest of the song's box opens a song too.
document.querySelector(".songbox").addEventListener("click", (e) => !e.target.closest("button") && $("open").click());
let picked = openFile; // what the file picked is for
function dropCompanion() {
  if (st.hash) kept.del("midis", st.hash);
  setScore(null);
}
// A song that is a companion file alone gets its recording: the file stays, as the recording's companion.
on("addSong", () => {
  const { name, bytes } = st.alone;
  pick(AUDIO, (file) => openFile(file, new File([bytes], name)));
});
on("addMidi", () => pick(".mid,.midi,.musicxml,.mxl,.xml,.gp,.gp3,.gp4,.gp5,.gpx", (file) => busy(`Opening ${file.name}\u2026`, async () => addCompanion(file.name, new Uint8Array(await file.arrayBuffer())))));
$("file").addEventListener("change", (e) => e.target.files[0] && picked(e.target.files[0]));
on("play", togglePlay);
on("toStart", () => seek(looping() ? st.loop.a : 0));
on("setA", () => setEdge("a"));
on("setB", () => setEdge("b"));
on("loopOn", toggleLoop);
on("speedDown", () => setRate(st.rate - 0.01));
on("speedUp", () => setRate(st.rate + 0.01));
$("presets").addEventListener("click", (e) => e.target.dataset.rate && setRate(+e.target.dataset.rate));
on("centDown", () => setCents(st.cents - 1));
on("centUp", () => setCents(st.cents + 1));
// Pitch and Metronome open upward into their extra settings (the strip on
// their right); which are open is remembered.
const OPENERS = [
  ["pitchSeg", "pitchMore", "pitchOpen"],
  ["metroSeg", "metroMore", "metroOpen"],
];
for (const [, btn, key] of OPENERS) on(btn, () => (store.set(key, !store.get(key, false)), render()));
// When the dock doesn't fit in a row (see the CSS), pitch, tempo and speed
// are chips: one opens its controls in a panel over the dock, until it is
// pressed again, or anything outside the panel is.
const CHIPS = [
  ["pitchSeg", "pitchChip", "semiVal", () => st.semis !== 0 || st.cents !== 0],
  ["metroSeg", "metroChip", "bpmVal", () => st.metro.on],
  ["speedSeg", "speedChip", "speedVal", () => st.rate !== 1],
];
let sheet = null; // the segment whose panel is open
for (const [seg, chip] of [...CHIPS, ["playerSeg", "loopChip"]]) on(chip, () => ((sheet = sheet === seg ? null : seg), render()));
// Closed by a press elsewhere, but not on the tour's card: it would move from under the press.
addEventListener("pointerdown", (e) => sheet && !(sheet === "playerSeg" ? e.target.closest(".pside.end, #loopChip") : $(sheet).contains(e.target)) && !e.target.closest(".typing, #tour") && ((sheet = null), render()));
addEventListener("keydown", (e) => e.key === "Escape" && sheet && !e.target.closest(".typing") && ((sheet = null), render()));
function setBeats(b) {
  st.metro.beats = b;
  store.set("beats", b);
  render();
}
on("metroOn", metroToggle);
on("bpmDown", () => setBpm(st.metro.bpm - 1));
on("bpmUp", () => setBpm(st.metro.bpm + 1));
on("tap", tap);
$("meters").addEventListener("click", (e) => e.target.dataset.beats && setBeats(+e.target.dataset.beats));
// A click on a changed label puts it back: the original key, the song's own tempo.
on("semiReset", () => ((st.cents = 0), setSemis(0)));
on("bpmReset", () => {
  st.bpmMine = false;
  st.metro.bpm = st.bpmFound;
  store.set("bpm", st.metro.bpm);
  saveSong();
  render();
});
// Typing a value: a press on a number puts a field over it; Enter or
// leaving the field sets the value, Escape leaves it as it was.
const TYPED = [
  ["semiVal", () => st.semis, (v) => setSemis(Math.round(v))],
  ["cents", () => st.cents, (v) => setCents(Math.round(v))],
  ["bpmVal", () => st.metro.bpm, setBpm],
  ["speedVal", () => Math.round(st.rate * 100), (v) => setRate(v / 100)],
];
for (const [id, get, set] of TYPED) {
  const el = $(id).parentElement; // the number with its unit
  el.classList.add("typed");
  el.title = "Type a value";
  el.addEventListener("click", (e) => {
    e.stopPropagation(); // not the press on its label, which puts the value back
    const box = el.getBoundingClientRect();
    const field = document.createElement("input");
    field.className = "typing num";
    field.inputMode = "decimal";
    field.value = get();
    field.setAttribute("aria-label", "Type a value");
    field.style.left = `${box.left + box.width / 2}px`;
    field.style.top = `${box.top + box.height / 2}px`;
    let over = false;
    const end = (keep) => {
      if (over) return;
      over = true;
      const value = parseFloat(field.value.replace(",", "."));
      field.remove();
      if (keep && Number.isFinite(value)) set(value);
    };
    field.addEventListener("keydown", (k) => (k.key === "Enter" ? end(true) : k.key === "Escape" && end(false)));
    field.addEventListener("blur", () => end(true));
    el.closest("footer").append(field);
    field.select();
  });
}
on("semiDown", () => setSemis(st.semis - 1));
on("semiUp", () => setSemis(st.semis + 1));
on("zoomIn", () => zoom(1.6));
on("zoomOut", () => zoom(1 / 1.6));
on("addMark", () => toggleMark());
on("fitSong", fitSong);
on("fitLoop", fitLoop);
on("brand", () => moreMenu());
$("volume").value = st.volume;
function setVolume(v) {
  st.volume = clamp(Math.round(v), 0, 150);
  store.set("volume", st.volume);
  $("volume").value = st.volume;
  paintRange($("volume"), 0);
  applyVolume();
}
$("volume").addEventListener("input", (e) => setVolume(+e.target.value));
$("volume").addEventListener("change", (e) => byKey || e.target.blur()); // moved with the mouse: the arrows are the player's again
on("mix", () => {
  const rows = [["song", "Song"], ["keys", "MIDI keyboard"], ["metro", "Metronome"]];
  // The whole volume first: a narrow header has no room for its slider.
  const all = `<label class="line mixrow"><b>Volume</b><input type="range" min="0" max="150" value="${st.volume}" data-all></label><hr>`;
  openPop($("mix"), all + rows.map(([id, label]) => `<label class="line mixrow">${label}<input type="range" min="0" max="100" value="${st.mix[id]}" data-mix="${id}"></label>`).join(""), () => {});
  const whole = pop.querySelector("[data-all]");
  paintRange(whole, 0);
  whole.oninput = () => (setVolume(+whole.value), paintRange(whole, 0));
  for (const el of pop.querySelectorAll("[data-mix]")) {
    paintRange(el, 0);
    el.oninput = () => {
      st.mix[el.dataset.mix] = +el.value;
      store.set("mix", st.mix);
      paintRange(el, 0);
      applyVolume();
    };
  }
});
on("mute", () => ((st.muted = !st.muted), applyVolume(), render()));

// Holding − or + repeats.
for (const id of ["speedDown", "speedUp", "centDown", "centUp", "bpmDown", "bpmUp"]) {
  let timer = null;
  const b = $(id);
  const stopRepeat = () => clearTimeout(timer);
  b.addEventListener("pointerdown", () => {
    timer = setTimeout(function again() {
      b.click();
      timer = setTimeout(again, 70);
    }, 450);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, stopRepeat);
}

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (capturing) {
    // The menu is waiting for a shortcut's new key; Escape, Tab and Enter leave it as it was.
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    e.preventDefault();
    if (!NOT_KEYS.test(e.key)) bindKey(capturing, keyName(e));
    capturing = null;
    render();
    return moreMenu("keys");
  }
  const field = e.target.closest("input, select");
  if (field && !(field.type === "range" && !/^(Arrow|Page|Home|End)/.test(e.key))) return; // a slider keeps only the keys that move it
  const idOf = (key) => Object.keys(keymap).find((id) => keymap[id] === key);
  // "=" is "+" without Shift on many keyboards.
  const id = idOf(keyName(e)) ?? (e.key === "=" ? idOf("+") : undefined);
  if (!id) return;
  e.preventDefault();
  if (e.target.closest("button") && e.key === " ") e.target.blur();
  ACTIONS[id][1]();
});
setKeys(keymap);

// Dropping a file anywhere opens it.
let dragDepth = 0;
addEventListener("dragenter", (e) => (e.preventDefault(), dragDepth++, $("drop").classList.remove("hidden")));
addEventListener("dragleave", () => --dragDepth <= 0 && $("drop").classList.add("hidden"));
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("drop").classList.add("hidden");
  openFiles([...e.dataTransfer.files]);
});

new ResizeObserver(() => setView(st.view.start, st.view.pps)).observe(wave);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => (readColors(), renderNotes()));
new MutationObserver(() => (readColors(), renderNotes())).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/* ---------- Start ---------- */

// The speed presets' and the beats' buttons, made once; render() presses them.
$("presets").innerHTML = PRESETS.map((p) => `<button data-rate="${p}">${Math.round(p * 100)}</button>`).join("");
$("meters").innerHTML = METERS.map((b) => `<button data-beats="${b}">${meterName(b)}</button>`).join("");
readColors();
render();
renderPlay();
// The last song opened, else the demo, with the splash and the tour on a first visit.
busy("Loading\u2026", async () => {
  const [last] = await recentSongs();
  if (last) store.set("welcomed", true);
  if (last || store.get("welcomed", false)) document.documentElement.classList.remove("first");
  if (opens || (last && (await openRecent(last)))) return;
  if (last || store.get("welcomed", false)) return openDemo();
  await tour.begin(openDemo(5000), true); // a splash is brief
});

// A PWA's offline cache.
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// The MIDI keyboard listened to last time (the browser remembers the permission).
if (st.keysIn && navigator.requestMIDIAccess) listenKeys(true);
