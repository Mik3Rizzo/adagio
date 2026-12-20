// Sheet music and tablature for a song: a score file (MusicXML, Guitar Pro)
// read and drawn by alphaTab. The app loads this file, and alphaTab with
// it, only when such a file is opened. alphaTab reads and draws; the notes
// go to the app as a MIDI file's would (score.js), so they are placed on a
// recording, played and looped like any MIDI file's, and the app says where
// the cursor is.

import * as alphaTab from "../vendor/alphaTab.min.mjs";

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
  s.core.smuflFontSources = new Map([[alphaTab.FontFileFormat.Woff2, new URL("../vendor/Bravura.woff2", import.meta.url).href]]);
  s.player.playerMode = alphaTab.PlayerMode.Disabled; // the app plays
  return s;
};

/**
 * A score file read: `midi`, its notes as a Standard MIDI File (for
 * score.js's `readMidi`, whose notes' `tick` then says where each is in the
 * score), `hands` (sets `hand` on those notes from a piano score's two
 * staves, the upper one the right hand; returns whether it could), `piano`
 * (whether it is such a score) and what `showSheet` draws.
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
  // Where each note is written, for a score of one instrument on two staves.
  const staves = new Map();
  if (score.tracks.length === 1 && score.tracks[0].staves.length === 2) {
    score.tracks[0].staves.forEach((staff, s) => {
      for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats) for (const note of beat.notes) staves.set(`${beat.absolutePlaybackStart}:${note.realValue}`, s);
    });
  }
  const shift = handler.tickShift;
  const hands = (notes) => {
    const found = notes.map((n) => staves.get(`${n.tick - shift}:${n.pitch}`));
    if (!notes.length || found.includes(undefined)) return false; // repeats, ornaments: not told apart
    notes.forEach((n, i) => (n.hand = found[i] ? "L" : "R"));
    return true;
  };
  // alphaTab counts 960 ticks in a quarter note. The notes of a score made
  // from a MIDI file were moved onto the grid: up to half a step each.
  const scale = division ? 960 / division : 1;
  const slack = division ? division / 8 : 0;
  return { score, midi: file.toBinary(), lookup: made.tickLookup, shift, scale, slack, hands, piano: staves.size > 0 };
}

let shown = null; // { page, el, api, cursor, heads, at }

/**
 * Draws a read score in `el` (once: again only for another score), with a
 * cursor line. A click on a beat calls `onBeat` with its tick.
 * @param {HTMLElement} el @param {ReturnType<typeof readSheet>} page
 * @param {(tick: number) => void} onBeat
 * @param {{ ink: string, muted: string }} look the colours to draw it in
 */
export function showSheet(el, page, onBeat, look) {
  if (shown?.page === page && shown.look === look.ink + look.muted) return;
  hideSheet();
  const paper = document.createElement("div");
  const cursor = document.createElement("i");
  cursor.className = "cursor";
  cursor.hidden = true;
  const heads = document.createElement("div"); // a mark on each note head sounding
  heads.className = "heads";
  // Light ink is tinted by darkening, dark ink by lightening (see the CSS).
  const [r, g, b] = look.ink.match(/\d+/g).map(Number);
  el.dataset.ink = r + g + b > 382 ? "light" : "dark";
  el.replaceChildren(paper, cursor, heads);
  const api = new alphaTab.AlphaTabApi(paper, settings(look));
  // The tracks drawn: all of a score for one or two players, else the first.
  const tracks = page.score.tracks.length <= 2 ? page.score.tracks.map((t) => t.index) : [0];
  api.beatMouseDown.on((beat) => onBeat((beat.absolutePlaybackStart + page.shift) / page.scale - page.slack));
  api.postRenderFinished.on(() => {
    if (!shown) return;
    shown.at = shown.row = null;
    showRow(api.boundsLookup?.staffSystems[0]?.realBounds);
    moveCursor(shown.tick);
  });
  api.renderScore(page.score, tracks);
  shown = { page, el, api, cursor, heads, look: look.ink + look.muted, tracks: new Set(tracks), at: null, row: null, tick: null };
}

/** Takes the drawn score away. */
export function hideSheet() {
  shown?.api.destroy();
  shown?.el.replaceChildren();
  shown = null;
}

// The panel is one line of music high and shows only that line: the one
// being played (the first before the music starts). alphaTab draws each
// line in an element of its own: the others are hidden, so nothing of the
// lines above and below (a slur, a stem) shows at the edges.
function showRow(row) {
  if (!row || (shown.row && shown.row.y === row.y && shown.row.h === row.h)) return;
  shown.row = row;
  const lines = [...(shown.el.querySelector(".at-surface")?.children ?? [])];
  const mid = row.y + row.h / 2;
  const mine = lines.find((l) => l.offsetTop <= mid && mid < l.offsetTop + l.offsetHeight);
  for (const l of lines) l.style.visibility = l === mine ? "" : "hidden";
  const top = mine ? mine.offsetTop : row.y;
  shown.el.style.height = `${Math.ceil(mine ? mine.offsetHeight : row.h)}px`;
  shown.el.scrollTo({ top });
}

/**
 * Puts the cursor on the beat sounding at a tick of the score's MIDI file,
 * and shows its line of music.
 * @param {number | null} tick
 */
export function moveCursor(tick) {
  if (!shown) return;
  shown.tick = tick;
  const found = tick === null ? null : shown.page.lookup.findBeat(shown.tracks, Math.max(0, (tick + shown.page.slack) * shown.page.scale - shown.page.shift));
  const beat = found?.beat ?? null;
  if (beat === shown.at) return;
  const bounds = beat && shown.api.boundsLookup?.findBeat(beat);
  if (!bounds) {
    shown.heads.replaceChildren();
    return void (shown.cursor.hidden = true);
  }
  shown.at = beat;
  // The note heads sounding now, on every staff.
  const beats = found.beatLookup?.highlightedBeats?.map((h) => h.beat) ?? [beat];
  shown.heads.replaceChildren(
    ...beats.flatMap((b) => (b === beat ? bounds : shown.api.boundsLookup.findBeat(b))?.notes ?? []).map(({ noteHeadBounds: n }) => {
      const mark = document.createElement("i");
      mark.style.cssText = `left:${n.x - 3}px;top:${n.y - 3}px;width:${n.w + 6}px;height:${n.h + 6}px`;
      return mark;
    }),
  );
  const line = bounds.barBounds.masterBarBounds.visualBounds;
  const { cursor } = shown;
  cursor.hidden = false;
  cursor.style.transform = `translate(${bounds.visualBounds.x}px, ${line.y}px)`;
  cursor.style.height = `${line.h}px`;
  showRow(bounds.barBounds.masterBarBounds.staffSystemBounds.realBounds);
}
