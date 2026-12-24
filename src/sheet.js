// Sheet music and tablature for a song: a score file (MusicXML, Guitar Pro)
// read and drawn by alphaTab. The app loads this file, and alphaTab with
// it, only when such a file is opened. alphaTab reads and draws; the notes
// go to the app as a MIDI file's would (score.js), so they are placed on a
// recording, played and looped like any MIDI file's, and the app says where
// the song is, to colour its notes.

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

let shown = null; // { page, el, api, lit, stems, at, hands }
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
 * Draws a read score in `el` (once: again only for another score), with a
 * colour on the notes sounding. A click on a beat calls `onBeat` with its tick.
 * @param {HTMLElement} el @param {ReturnType<typeof readSheet>} page
 * @param {(tick: number) => void} onBeat
 * @param {{ ink: string, muted: string }} look the colours to draw it in
 */
export function showSheet(el, page, onBeat, look) {
  const key = look.ink + look.muted;
  if (shown?.page === page && shown.key === key) return;
  hideSheet();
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
  });
  api.renderScore(page.score, page.tracks);
  shown = { page, el, api, lit, stems: [], key, tracks: new Set(page.tracks), at: null, row: null, tick: null };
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
  for (const row of rows) {
    const line = lineOf(row);
    if (!line) continue;
    const staff = staffOf(row) - line.offsetTop;
    above = Math.max(above, staff);
    below = Math.max(below, line.offsetHeight - staff);
  }
  if (!below) return;
  const paper = shown.el.firstElementChild;
  paper.style.padding = `${Math.ceil(above)}px 0 ${Math.ceil(below)}px`; // the first and last lines can be scrolled to their level
  shown.el.style.height = `${Math.ceil(above + below)}px`;
}

// The panel shows only the line being played (the first before the music starts): the
// others are hidden, so nothing of the lines above and below (a slur, a stem) shows
// at the edges.
function showRow(row) {
  if (!row || shown.row === row) return;
  shown.row = row;
  const mine = lineOf(row);
  for (const l of shown.el.querySelector(".at-surface")?.children ?? []) l.style.visibility = l === mine ? "" : "hidden";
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
  const found = tick === null ? null : shown.page.lookup.findBeat(shown.tracks, Math.max(0, (tick + shown.page.slack) * shown.page.scale - shown.page.shift));
  const beat = found?.beat ?? null;
  if (beat === shown.at) return;
  const bounds = beat && shown.api.boundsLookup?.findBeat(beat);
  if (!bounds) {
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
