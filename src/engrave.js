// A MIDI file's notes written as sheet music: MusicXML for a piano, the
// right hand on the upper staff, for a guitar, in tablature, or for both. A MIDI file says when keys go down and up,
// not how that is written, so this works only for a file whose notes sit on
// the sixteenth-note grid (made in a notation or sequencer program, not
// played in): each hand, and the guitar, becomes one voice, a chord lasting until its keys
// come up or the hand's next chord, cut at the bar lines and into the note
// values that fit, tied. Pure.

import { finger, TUNING } from "./frets.js";

const UNITS = 4; // grid steps (sixteenths) in a quarter note
const ON_GRID = 0.2; // of a step: how far from the grid a note may start
const MOST = 0.9; // the part of the notes that must start on the grid
// Note values in steps, longest first, each with the grid it may start on.
const VALUES = [
  [16, "whole", 0, 4],
  [12, "half", 1, 4],
  [8, "half", 0, 4],
  [6, "quarter", 1, 2],
  [4, "quarter", 0, 2],
  [3, "eighth", 1, 1],
  [2, "eighth", 0, 1],
  [1, "16th", 0, 1],
];
const compound = (meter) => meter.unit === 8 && meter.beats % 3 === 0;
// The seven steps of each key's major scale, to choose the key and spell the notes.
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const FLATS = [["C", 0], ["D", -1], ["D", 0], ["E", -1], ["E", 0], ["F", 0], ["G", -1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]];

/**
 * MusicXML for a MIDI file's notes, or null when they aren't on the grid
 * (or there are none).
 * @param {{ tick: number, ticks: number, pitch: number, hand?: "L" | "R", guitar?: boolean }[]} notes each with its hand
 * @param {number} division the file's ticks in a quarter note
 * @param {{ tick: number, beats: number, unit: number }[]} meters its time signatures, in order, the first at tick 0
 * @param {number} bpm its first tempo
 * @param {"piano" | "tab" | "both"} part what they are written for; "both": the `guitar` notes in tablature, the others for piano
 * @returns {string | null}
 */
export function engrave(notes, division, meters, bpm, part = "piano") {
  if (!notes.length) return null;
  const step = division / UNITS;
  const on = notes.filter((n) => Math.abs(n.tick / step - Math.round(n.tick / step)) <= ON_GRID).length;
  if (on < notes.length * MOST) return null;
  const at = (tick) => Math.round(tick / step);
  const end = notes.reduce((most, n) => Math.max(most, at(n.tick + n.ticks)), 1);

  // The bars: where each starts, in steps, and its time signature.
  const bars = [];
  for (let i = 0; i < meters.length; i++) {
    const length = (meters[i].beats * UNITS * 4) / meters[i].unit;
    if (!Number.isInteger(length) || length < 1) return null;
    const until = meters[i + 1] ? at(meters[i + 1].tick) : end;
    for (let from = at(meters[i].tick); from < until; from += length) bars.push({ from, length, meter: meters[i] });
  }
  if (!bars.length) return null;

  // The key: the major scale most of the notes are in.
  let fifths = 0;
  let most = -1;
  for (const f of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
    const tonic = (((f * 7) % 12) + 12) % 12;
    const inKey = notes.filter((n) => MAJOR.includes((((n.pitch - tonic) % 12) + 12) % 12)).length;
    if (inKey > most) [most, fifths] = [inKey, f];
  }
  const names = fifths < 0 ? FLATS : SHARPS;
  const pitch = (p) => {
    const [letter, alter] = names[p % 12];
    return `<pitch><step>${letter}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${Math.floor(p / 12) - 1}</octave></pitch>`;
  };

  // A hand's music, or the guitar's, as one line: chords and rests, end to end.
  const line = (mine) => {
    const chords = new Map(); // by start
    for (const n of notes) {
      if (!mine(n)) continue;
      const from = at(n.tick);
      const chord = chords.get(from) ?? chords.set(from, { from, to: from + 1, pitches: new Set() }).get(from);
      chord.to = Math.max(chord.to, at(n.tick + n.ticks));
      chord.pitches.add(n.pitch);
    }
    const sorted = [...chords.values()].sort((a, b) => a.from - b.from);
    const parts = []; // { from, to, pitches } with no pitches for a rest
    let here = 0;
    sorted.forEach((chord, i) => {
      const next = sorted[i + 1]?.from ?? Infinity;
      let to = Math.min(chord.to, next);
      if (next !== Infinity && next - to < (next - chord.from) / 2) to = next; // let go only a little before the next: held to it
      if (chord.from > here) parts.push({ from: here, to: chord.from });
      parts.push({ from: chord.from, to, pitches: [...chord.pitches].sort((a, b) => a - b) });
      here = to;
    });
    return parts;
  };

  // One bar of a line, as MusicXML notes.
  const written = (parts, bar, staff) => {
    const out = [];
    const stop = bar.from + bar.length;
    let here = bar.from;
    const put = (from, to, part) => {
      // Cut into note values, each on the grid it may start on.
      for (let p = from; p < to; ) {
        // (In 6/8, 9/8, 12/8 the beat is a dotted quarter: a value stays
        // inside a beat, or starts on one and fills whole beats.)
        const inBeat = (p - bar.from) % 6;
        const fits = ([v, , , grid]) => v <= to - p && (compound(bar.meter) ? inBeat + v <= 6 || (inBeat === 0 && v % 6 === 0) : (p - bar.from) % grid === 0);
        const [steps, type, dot] = VALUES.find(fits);
        const tail = `<duration>${steps}</duration>`;
        const shape = `<voice>${staff}</voice><type>${type}</type>${dot ? "<dot/>" : ""}<staff>${staff}</staff>`;
        if (!part?.pitches) out.push(`<note><rest/>${tail}${shape}</note>`);
        else {
          const before = p > part.from; // tied from the piece before
          const after = p + steps < part.to; // and to the next
          const ties = `${before ? '<tie type="stop"/>' : ""}${after ? '<tie type="start"/>' : ""}`;
          const tied = `${before ? '<tied type="stop"/>' : ""}${after ? '<tied type="start"/>' : ""}`;
          part.pitches.forEach((k, i) => {
            const at = part.held?.[i];
            const marks = tied + (at ? `<technical><string>${at.string}</string><fret>${at.fret}</fret></technical>` : "");
            out.push(`<note>${i ? "<chord/>" : ""}${pitch(k)}${tail}${ties}${shape}${marks && `<notations>${marks}</notations>`}</note>`);
          });
        }
        p += steps;
      }
    };
    for (const part of parts) {
      if (part.to <= bar.from || part.from >= stop) continue;
      const from = Math.max(part.from, bar.from);
      if (from > here) put(here, from, null);
      put(from, Math.min(part.to, stop), part);
      here = Math.min(part.to, stop);
    }
    if (here === bar.from) return `<note><rest measure="yes"/><duration>${bar.length}</duration><voice>${staff}</voice><staff>${staff}</staff></note>`;
    if (here < stop) put(here, stop, null);
    return out.join("");
  };

  const isGuitar = (n) => part === "tab" || (part === "both" && !!n.guitar);
  const parts = [];
  if (part !== "tab")
    parts.push({
      name: "Piano",
      lines: ["R", "L"].map((hand) => line((n) => !isGuitar(n) && (n.hand ?? "R") === hand)),
      staves: '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>',
    });
  if (part !== "piano") {
    const music = line(isGuitar);
    const chords = music.filter((p) => p.pitches);
    finger(chords.map((p) => p.pitches)).forEach((held, i) => {
      chords[i].held = held;
      chords[i].pitches = held.map((h) => h.pitch);
    });
    const tuning = [...TUNING].reverse().map((p, i) => {
      const [letter] = names[p % 12];
      return `<staff-tuning line="${i + 1}"><tuning-step>${letter}</tuning-step><tuning-octave>${Math.floor(p / 12) - 1}</tuning-octave></staff-tuning>`;
    });
    parts.push({ name: "Guitar", lines: [music], staves: `<clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>${TUNING.length}</staff-lines>${tuning.join("")}</staff-details>` });
  }
  const music = parts.map(({ lines, staves }, p) => {
    const measures = bars.map((bar, i) => {
      const time = `<time><beats>${bar.meter.beats}</beats><beat-type>${bar.meter.unit}</beat-type></time>`;
      const tempo = `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(bpm)}"/></direction>`;
      const first = i === 0 ? `<attributes><divisions>${UNITS}</divisions><key><fifths>${fifths}</fifths></key>${time}${staves}</attributes>${p ? "" : tempo}` : bar.meter !== bars[i - 1].meter ? `<attributes>${time}</attributes>` : "";
      return `<measure number="${i + 1}">${first}${lines.map((l, s) => written(l, bar, s + 1)).join(`<backup><duration>${bar.length}</duration></backup>`)}</measure>`;
    });
    return `<part id="P${p + 1}">\n${measures.join("\n")}\n</part>`;
  });
  const list = parts.map(({ name }, p) => `<score-part id="P${p + 1}"><part-name>${name}</part-name></score-part>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="3.1"><part-list>${list.join("")}</part-list>${music.join("\n")}</score-partwise>\n`;
}

const SEARCH = 0.04; // how far from the tempo given the steady one is looked for
const TRIES = 4000; // tempos tried at most
const SAMPLE = 1500; // notes the tempo is found on at most

/**
 * A grid for notes that have none (heard in a recording, or played in):
 * the steady tempo near `bpm`, or near its double, whose sixteenths most
 * of them start on. When enough do for `engrave`, sets `tick` and `ticks`
 * on each, in sixteenths from the first note, where bar 1 is taken to
 * start, in 4/4.
 * @param {{ start: number, end: number, tick?: number, ticks?: number }[]} notes sorted by start; changed in place
 * @param {number} bpm
 * @returns {{ share: number, bpm?: number, division?: number, bars?: number[] } | null}
 *   the share of the notes on the grid; with enough of them, its tempo, its
 *   ticks in a quarter note and the bars' seconds. Null: too few notes to tell.
 */
export function fitGrid(notes, bpm) {
  if (notes.length < 8 || !(bpm > 0)) return null;
  const first = notes[0].start;
  const length = notes.at(-1).start - first;
  if (!(length > 0)) return null;
  const some = notes.length > SAMPLE ? Array.from({ length: SAMPLE }, (_, i) => notes[Math.floor((i * notes.length) / SAMPLE)]) : notes;
  let best = { share: 0 };
  for (const base of [bpm, bpm * 2]) {
    // Tempos close enough that the grid slips a tenth of a step at most between two of them.
    const tries = Math.min(TRIES, Math.ceil((SEARCH * 2 * base * length) / 1.5) + 1);
    let most = -1;
    let step = 0;
    let offset = 0;
    for (let i = 0; i < tries; i++) {
      const turn = (2 * Math.PI * base * (1 - SEARCH + (2 * SEARCH * i) / Math.max(1, tries - 1)) * UNITS) / 60;
      let x = 0;
      let y = 0;
      for (const n of some) {
        x += Math.cos(turn * (n.start - first));
        y += Math.sin(turn * (n.start - first));
      }
      if (x * x + y * y > most) [most, step, offset] = [x * x + y * y, (2 * Math.PI) / turn, first + Math.atan2(y, x) / turn];
    }
    const at = (t) => (t - offset) / step;
    const share = notes.filter((n) => Math.abs(at(n.start) - Math.round(at(n.start))) <= ON_GRID).length / notes.length;
    if (share > best.share) best = { share, step, offset };
    if (share >= MOST) break;
  }
  if (best.share < MOST) return { share: best.share };
  let { step, offset } = best;
  // A tempo 3/2 or 5/2 of the music's fits too when the notes are sparse:
  // most then start on every third or fifth step, in truth the eighths of
  // a slower grid, which is taken.
  for (const m of [5, 3]) {
    const steps = notes.map((n) => Math.round((n.start - offset) / step));
    const turn = Array.from({ length: m }, (_, c) => c).find((c) => steps.filter((k) => (((k - c) % m) + m) % m === 0).length >= notes.length * MOST);
    if (turn === undefined) continue;
    offset += turn * step;
    step *= m / 2;
  }
  const from =Math.round((first - offset) / step);
  for (const n of notes) {
    n.tick = Math.round((n.start - offset) / step) - from;
    n.ticks = Math.max(1, Math.round((n.end - n.start) / step));
  }
  const bars = [];
  const end = notes.reduce((most, n) => Math.max(most, n.end), 0);
  for (let t = offset + from * step; t < end && bars.length < 5000; t += step * UNITS * 4) bars.push(t);
  return { share: best.share, bpm: 60 / (step * UNITS), division: UNITS, bars };
}
