// Sheet music and tablature for a song: a score file (MusicXML, Guitar Pro)
// read and drawn by alphaTab. The app loads this file, and alphaTab with
// it, only when such a file is opened. alphaTab reads and draws; the notes
// go to the app as a MIDI file's would (score.js), so they are placed on a
// recording, played and looped like any MIDI file's, and the app says where
// the song is, to colour its notes.

import { finger, TOP } from "./frets.js";
import * as alphaTab from "https://cdn.jsdelivr.net/npm/@coderline/alphatab@1.9.0/dist/alphaTab.min.mjs";

// `look`: the app's colours, as CSS "rgb(r, g, b)", to draw the score in:
// { ink, muted }. Its text is set in the app's own font.
const settings = (look) => {
  const s = new alphaTab.Settings();
  if (look) {
    const colour = (css, alpha = 255) => new alphaTab.model.Color(...css.match(/\d+/g).slice(0, 3).map(Number), alpha);
    const r = s.display.resources;
    r.mainGlyphColor = r.scoreInfoColor = colour(look.ink);
    r.secondaryGlyphColor = colour(look.ink, 110);
    r.staffLineColor = colour(look.muted, 150);
    r.barSeparatorColor = colour(look.muted);
    r.barNumberColor = colour(look.muted);
    for (const name of ["titleFont", "subTitleFont", "wordsFont", "copyrightFont", "barNumberFont", "markerFont", "effectFont", "directionsFont", "fingeringFont"]) {
      const font = r[name];
      r[name] = new alphaTab.model.Font("system-ui", font.size, font.style, font.weight);
    }
    s.display.padding = [14, 10];
  }
  s.core.includeNoteBounds = true; // where each note head is, to light the ones sounding
  s.core.useWorkers = false; // drawn here: a score is a few pages
  s.core.enableLazyLoading = true; // only the lines in view are drawn; all are laid out, so every beat has its place
  s.core.smuflFontSources = new Map([[alphaTab.FontFileFormat.Woff2, "https://cdn.jsdelivr.net/npm/@coderline/alphatab@1.9.0/dist/font/Bravura.woff2"]]);
  s.player.playerMode = alphaTab.PlayerMode.Disabled; // the app plays
  return s;
};

/**
 * A score file read: `midi`, its notes as a Standard MIDI File (for
 * score.js's `readMidi`, whose notes' `tick` then says where each is in the
 * score), `mark` (sets `guitar` on those notes, for the instruments with
 * strings, and `hand` from a piano's two staves, the upper one the right
 * hand), `players` (the tracks of each kind, two at most) and what
 * `showSheet` draws, `tracks` among it. Strings are drawn in tablature.
 * @param {Uint8Array} bytes
 * @param {number} [division] for a score made from a MIDI file (engrave.js):
 *   that file's ticks in a quarter note, the ticks `moveCursor` is then given
 */
export function readSheet(bytes, division = 0) {
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings());
  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file, true);
  const made = new alphaTab.midi.MidiFileGenerator(score, null, handler);
  made.generate();
  const strings = score.tracks.filter((t) => t.staves.some((s) => s.isStringed));
  const others = score.tracks.filter((t) => !strings.includes(t) && !t.staves.some((s) => s.isPercussion));
  for (const track of strings)
    for (const staff of track.staves) {
      staff.showTablature = true;
      staff.showStandardNotation = false;
    }
  const players = { piano: others.slice(0, 2).map((t) => t.index), tab: strings.slice(0, 2).map((t) => t.index) };
  // Where each note is written, for one piano on two staves.
  const staves = new Map();
  if (others.length === 1 && others[0].staves.length === 2) {
    others[0].staves.forEach((staff, s) => {
      for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats) for (const note of beat.notes) staves.set(`${beat.absolutePlaybackStart}:${note.realValue}`, s);
    });
  }
  const shift = handler.tickShift;
  const plucked = new Set(strings.flatMap((t) => [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel]));
  const mark = (notes) => {
    for (const n of notes) n.guitar = plucked.has(n.channel);
    const mine = notes.filter((n) => !n.guitar);
    const found = mine.map((n) => staves.get(`${n.tick - shift}:${n.pitch}`));
    if (found.includes(undefined)) return; // repeats, ornaments: not told apart
    mine.forEach((n, i) => (n.hand = found[i] ? "L" : "R"));
  };
  // alphaTab counts 960 ticks in a quarter note. The notes of a score made
  // from a MIDI file were moved onto the grid: up to half a step each.
  const scale = division ? 960 / division : 1;
  const slack = division ? division / 8 : 0;
  const tracks = [...others, ...strings].slice(0, 2).map((t) => t.index);
  return { score, players, tracks, midi: file.toBinary(), lookup: made.tickLookup, shift, scale, slack, mark };
}

const written = new WeakMap(); // each score moved: { by, keys, notes, staves }, what its file says and how far it is moved now
// A key's sharps (flats below 0) so many semitones up, the way it has fewest of them.
function keyBy(fifths, by) {
  const k = (((fifths + by * 7) % 12) + 12) % 12;
  return k > 6 ? k - 12 : k;
}
// Moves a read score by so many semitones from what its file says: the notes on their
// staves, the key signatures, and the frets.
function transpose(score, by) {
  if (!written.has(score)) written.set(score, { by: 0, keys: new Map(), notes: new Map(), staves: new Map() });
  const first = written.get(score);
  if (first.by === by) return;
  first.by = by;
  const otherKey = by % 12 !== 0;
  for (const staff of score.tracks.flatMap((track) => track.staves)) {
    if (staff.isPercussion) continue;
    const beats = [];
    for (const bar of staff.bars) {
      if (!first.keys.has(bar)) first.keys.set(bar, bar.keySignature);
      const key = first.keys.get(bar);
      bar.keySignature = otherKey ? keyBy(key, by) : key;
      for (const voice of bar.voices) beats.push(...voice.beats.filter((beat) => beat.notes.length));
    }
    const notes = beats.flatMap((beat) => beat.notes);
    for (const n of notes) {
      if (!first.notes.has(n)) first.notes.set(n, { string: n.string, fret: n.fret, accidentalMode: n.accidentalMode, isVisible: n.isVisible });
      Object.assign(n, first.notes.get(n));
      if (otherKey) n.accidentalMode = alphaTab.model.NoteAccidentalMode.Default; // spelled for the new key
    }
    if (!staff.isStringed) {
      if (!first.staves.has(staff)) first.staves.set(staff, staff.displayTranspositionPitch);
      staff.displayTranspositionPitch = first.staves.get(staff) - by;
    } else moveFrets(staff, beats, notes, by);
  }
}
// On the same strings when every note has a fret there, else fingered again. (alphaTab
// counts the strings from the lowest.)
function moveFrets(staff, beats, notes, by) {
  const top = notes.reduce((most, n) => Math.max(most, n.fret), TOP);
  if (notes.every((n) => n.fret + by >= 0 && n.fret + by <= top)) for (const n of notes) n.fret += by;
  else {
    const { capo, tuning } = staff;
    const open = tuning.map((pitch) => pitch + capo);
    const pitch = (n) => open[tuning.length - n.string] + n.fret + by;
    const held = finger(beats.map((beat) => beat.notes.map(pitch)), open);
    beats.forEach((beat, i) => {
      const free = [...held[i]];
      const places = beat.notes.map((n) => {
        const at = free.findIndex((h) => (h.pitch - pitch(n)) % 12 === 0);
        return at < 0 ? null : free.splice(at, 1)[0];
      });
      beat.notes.forEach((n, k) => {
        if (places[k]) [n.string, n.fret] = [tuning.length + 1 - places[k].string, places[k].fret];
        else n.isVisible = false; // no hand can hold it with the others
      });
    });
  }
  for (const beat of beats) {
    const byString = beat.notes.toSorted((a, b) => a.string - b.string);
    [beat.minStringNote, beat.maxStringNote] = [byString[0], byString.at(-1)];
    beat.noteStringLookup.clear();
    for (const n of byString) beat.noteStringLookup.set(n.string, n);
  }
}

let shown = null; // { page, el, api, lit, stems, at, hands, lines, above, below, need, tries }
// The thin upright lines of a drawn line of music: stems among them.
const uprights = new WeakMap();
function thin(svg) {
  if (!uprights.has(svg))
    uprights.set(
      svg,
      [...svg.querySelectorAll(":scope > rect")].map((el) => ({ el, x: +el.getAttribute("x"), y: +el.getAttribute("y"), w: +el.getAttribute("width"), h: +el.getAttribute("height") })).filter((r) => r.w < 3 && r.h > r.w),
    );
  return uprights.get(svg);
}
/**
 * Colours the stems of a beat's notes: alphaTab draws them outside the beat's
 * group, so they are found by place, on a head's side and reaching it.
 */
function lightStems(id, colour) {
  for (const g of shown.el.querySelectorAll(`g.b${id}`)) {
    const heads = [...g.children].map((head) => /translate\(([-\d.]+)[ ,]+([-\d.]+)/.exec(head.getAttribute("transform") ?? "")).filter(Boolean);
    for (const r of thin(g.ownerSVGElement))
      if (heads.some(([, x, y]) => r.x > +x - 1 && r.x < +x + 13 && +y > r.y - 4 && +y < r.y + r.h + 4)) {
        r.el.style.fill = colour;
        shown.stems.push(r.el);
      }
  }
}
function unlight() {
  shown.lit.textContent = "";
  for (const stem of shown.stems) stem.style.fill = "";
  shown.stems = [];
}

/**
 * Draws a read score in `el` (once: again only for another score or key), with a
 * colour on the notes sounding. A click on a beat calls `onBeat` with its tick.
 * @param {HTMLElement} el @param {ReturnType<typeof readSheet>} page
 * @param {(tick: number) => void} onBeat
 * @param {{ ink: string, muted: string }} look the colours to draw it in
 * @param {number} by the semitones it is moved by from what is written
 */
export function showSheet(el, page, onBeat, look, by = 0) {
  const key = look.ink + look.muted + by;
  if (shown?.page === page && shown.key === key) return fit();
  hideSheet();
  transpose(page.score, by);
  const paper = document.createElement("div");
  const lit = document.createElement("style"); // colours the notes sounding
  el.replaceChildren(paper, lit);
  const api = new alphaTab.AlphaTabApi(paper, settings(look));
  api.beatMouseDown.on((beat) => onBeat((beat.absolutePlaybackStart + page.shift) / page.scale - page.slack));
  api.postRenderFinished.on(() => {
    if (!shown) return;
    shown.at = shown.row = null;
    const rows = api.boundsLookup?.staffSystems ?? [];
    steady(rows);
    showRow(rows[0]);
    moveCursor(shown.tick);
    resize();
  });
  api.renderScore(page.score, page.tracks);
  shown = { page, el, api, lit, stems: [], key, tracks: new Set(page.tracks), at: null, row: null, tick: null, lines: new Set(), above: 0, below: 0, need: 0, tries: 0 };
}

/** Takes the drawn score away. */
export function hideSheet() {
  shown?.api.destroy();
  shown?.el.replaceChildren();
  shown = null;
}

// alphaTab draws each line of music in an element of its own.
function lineOf(row) {
  const mid = row.realBounds.y + row.realBounds.h / 2;
  return [...(shown.el.querySelector(".at-surface")?.children ?? [])].find((l) => l.offsetTop <= mid && mid < l.offsetTop + l.offsetHeight);
}
const staffOf = (row) => row.bars[0].bars[0].visualBounds.y; // where its upper staff begins

// Lines differ in height, by how far their notes go above and below the staves. The panel
// has room for all of them, with the upper staff at one level, so nothing moves from
// one line to the next.
function steady(rows) {
  let above = 0;
  let below = 0;
  shown.lines = new Set(); // the lines of music, among the score's title and notices
  for (const row of rows) {
    const line = lineOf(row);
    if (!line) continue;
    shown.lines.add(line);
    const staff = staffOf(row) - line.offsetTop;
    above = Math.max(above, staff);
    below = Math.max(below, line.offsetHeight - staff);
  }
  if (!below) return;
  Object.assign(shown, { above: Math.ceil(above), below: Math.ceil(below), need: Math.ceil(above + below) });
  shown.el.style.height = `${Math.ceil(shown.need / shown.api.settings.display.scale)}px`; // what it takes at full size: it gets less where there is less
  pad();
}

// Room around the lines, so that the first and the last can be scrolled to their level.
function pad() {
  const { el, above, below } = shown;
  el.firstElementChild.style.padding = `${above}px 0 ${Math.max(below, el.clientHeight - above)}px`;
}

// Where the panel has less room than a line needs, the sheet is drawn smaller, down to
// SMALLEST. Its lines then break elsewhere, so it may take more than once.
const SMALLEST = 0.6;
function resize() {
  const { api, need, el } = shown;
  const { display } = api.settings;
  const room = el.clientHeight;
  const scale = Math.min(1, Math.max(SMALLEST, Math.floor(((display.scale * room) / need) * 50) / 50));
  if (!need || !room || shown.tries > 3 || (need > room + 1 ? scale >= display.scale : scale < display.scale + 0.06)) return;
  shown.tries++;
  display.scale = scale;
  api.updateSettings();
  // (Not from inside the drawing before it: alphaTab would leave that one's lines in place.)
  setTimeout(() => shown?.api === api && api.render());
}
/** Fits the sheet to its panel, whose height may have changed. */
export function fit() {
  if (!shown) return;
  shown.tries = 0;
  if (shown.need) {
    pad();
    const { row } = shown;
    shown.row = null;
    showRow(row);
  }
  resize();
}

// The panel shows the line being played (the first before the music starts) and, where it
// is taller than one line, the next ones that fit whole: the others are hidden, so nothing
// of them (a slur, a stem) shows at the edges.
function showRow(row) {
  if (!row || shown.row === row) return;
  shown.row = row;
  const mine = lineOf(row);
  const end = staffOf(row) - shown.above + shown.el.clientHeight; // where the panel ends, among the lines
  let after = false;
  for (const l of shown.el.querySelector(".at-surface")?.children ?? []) {
    l.style.visibility = l === mine || (after && shown.lines.has(l) && l.offsetTop + l.offsetHeight <= end) ? "" : "hidden";
    after ||= l === mine;
  }
  shown.el.scrollTo({ top: staffOf(row) }); // the paper starts `above` lower
}

/**
 * Colours the notes sounding at a tick of the score's MIDI file, and shows
 * their line of music.
 * @param {number | null} tick
 * @param {"both" | "L" | "R"} hands the hands practised: only theirs are coloured
 */
export function moveCursor(tick, hands = shown?.hands ?? "both") {
  if (!shown) return;
  shown.tick = tick;
  if (hands !== shown.hands) shown.at = null; // coloured again for these hands
  shown.hands = hands;
  if (tick === null && shown.row) showRow(shown.api.boundsLookup?.staffSystems[0]); // before the first note
  const found = tick === null ? null : shown.page.lookup.findBeat(shown.tracks, Math.max(0, (tick + shown.page.slack) * shown.page.scale - shown.page.shift));
  const beat = found?.beat ?? null;
  if (beat === shown.at) return;
  const bounds = beat && shown.api.boundsLookup?.findBeat(beat);
  if (!bounds) {
    shown.at = null;
    return unlight();
  }
  shown.at = beat;
  // The note heads sounding now, on every staff.
  const beats = found.beatLookup?.highlightedBeats?.map((h) => h.beat) ?? [beat];
  // Their notes, stems included but not the ledger lines (the rects), take their hand's colour (a piano's upper staff is the
  // right hand). alphaTab draws each beat in groups of class "b<id>", and draws a line
  // of music only once it is in view: a rule colours them whenever they are drawn.
  unlight();
  shown.lit.textContent = beats
    .map((b) => {
      const staff = b.voice.bar.staff;
      const hand = staff.track.staves.length === 2 ? (staff.index ? "L" : "R") : null;
      if (hand && hands !== "both" && hand !== hands) return "";
      const colour = `var(--${hand ? (hand === "L" ? "left" : "right") : "accent"})`;
      lightStems(b.id, colour);
      return `#sheet g.b${b.id} :not(rect)[fill]:not([fill=none]){fill:${colour}}#sheet g.b${b.id} [stroke]:not([stroke=none]){stroke:${colour}}`;
    })
    .join("");
  showRow(bounds.barBounds.masterBarBounds.staffSystemBounds);
}
