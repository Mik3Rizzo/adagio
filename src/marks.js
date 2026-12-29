// The user's marks on a song: where its sections, measures and beats start. A section
// starts a measure too. A note is a text at any point and a chord a
// chord's name, apart from them. A list of marks is sorted by time and never changed in place:
// each change makes a new one.

/** @typedef {{ t: number, kind: "section" | "measure" | "beat" | "note" | "chord", name?: string, color?: string }} Mark
 * `name`: a section's, a note's text, or a chord's as it is in the recording; `color`: one picked for a section */

const RANK = { beat: 0, measure: 1, section: 2 };
const starts = (m) => m.kind in RANK; // a section, a measure or a beat
export const isMark = (m) => m?.t >= 0 && (starts(m) || ((m.kind === "note" || m.kind === "chord") && !!m.name));
const sorted = (marks) => marks.sort((a, b) => a.t - b.t);

const SAME = 0.1; // seconds: closer than this, two marks are the same instant

/**
 * A mark added at `t`. On one that is there already, the higher kind stays.
 * @param {Mark[]} marks
 * @param {Mark["kind"]} kind
 * @param {number} t
 */
export function addMark(marks, kind, t) {
  const there = marks.find((m) => starts(m) && Math.abs(m.t - t) < SAME);
  if (there && RANK[there.kind] >= RANK[kind]) return marks;
  return sorted([...marks.filter((m) => m !== there), { t: there?.t ?? t, kind }]);
}

/**
 * A section added from `a` to `b`, in place of those that start in between. What was there at `b`
 * goes on after it, by a section of the same name. When from `a` to `b` is a section already, the
 * marks as they are.
 * @param {Mark[]} marks
 * @param {number} a
 * @param {number} b
 * @param {number} duration
 */
export function addSection(marks, a, b, duration) {
  const at = (t) => (m) => Math.abs(m.t - t) < SAME;
  const sections = marks.filter((m) => m.kind === "section");
  const first = sections.find(at(a));
  const next = sections.find(at(b));
  const last = sections.findLast((m) => m.t < b && m !== next); // the one playing up to `b`
  const toEnd = b > duration - SAME;
  if (first && first === last && (next || toEnd)) return marks;
  const others = marks
    .filter((m) => !starts(m) || !(at(a)(m) || at(b)(m)))
    .map((m) => (m.kind === "section" && m.t > a && m.t < b ? { t: m.t, kind: "measure" } : m)); // it started a measure too
  const measured = marks.some((m) => m.kind === "measure");
  return sorted([
    ...others.filter((m) => measured || m.kind !== "measure"),
    first && first !== last ? { ...first, t: a } : { t: a, kind: "section" },
    ...(toEnd ? [] : [{ ...(next ?? last), t: b, kind: "section" }]),
  ]);
}

/**
 * A mark moved to `t`. Dropped within `near` seconds of another, the two become one, of the
 * higher kind and at the other's time; two sections stay two, a note never becomes one with another, and a chord takes the place of
 * the one that was there.
 * @param {Mark[]} marks
 * @param {Mark} mark
 * @param {number} t
 * @param {number} near
 */
export function moveMark(marks, mark, t, near = 0) {
  const others = marks.filter((m) => m !== mark);
  const apart = (m) => Math.abs(m.t - t);
  if (!starts(mark)) return sorted([...others.filter((m) => !(near && mark.kind === "chord" && m.kind === "chord" && apart(m) < SAME)), { ...mark, t }]);
  const there = others.filter((m) => starts(m) && apart(m) < near && !(m.kind === "section" && mark.kind === "section")).sort((a, b) => apart(a) - apart(b))[0];
  if (there && RANK[there.kind] >= RANK[mark.kind]) return others;
  return sorted([...others.filter((m) => m !== there), { ...mark, t: there?.t ?? t }]);
}

/**
 * A mark changed to `next`, or removed without one; a mark not in the list yet is added.
 * @param {Mark[]} marks
 * @param {Mark} mark
 * @param {Mark} [next]
 */
export const changeMark = (marks, mark, next) => sorted([...marks.filter((m) => m !== mark), ...(next ? [next] : [])]);

// Sections of one name are the same part of the song, unnamed ones each their own.
const partOf = (section) => section.name?.trim().toLowerCase() || section;

/**
 * The colour of each section: one for each part, in the palette's order, but where one was
 * picked. A pick changes no other part's.
 * @param {Mark[]} sections
 * @param {string[]} palette
 */
export function partColors(sections, palette) {
  const colors = new Map();
  let next = 0;
  let last;
  for (const section of sections) {
    const part = partOf(section);
    if (!colors.has(part)) {
      if (palette[next % palette.length] === last) next++; // told apart from the one before it
      colors.set(part, palette[next++ % palette.length]);
    }
    last = colors.get(part);
  }
  for (const section of [...sections].reverse()) if (palette.includes(section.color)) colors.set(partOf(section), section.color);
  return sections.map((section) => colors.get(partOf(section)));
}

/**
 * A colour picked for a section, and so for all of its name.
 * @param {Mark[]} marks
 * @param {Mark} section
 * @param {string} color
 */
export const colorPart = (marks, section, color) => marks.map((m) => (m.kind === "section" && partOf(m) === partOf(section) ? { ...m, color } : m));

const PITCHES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
// The usual names of the chords on each key: major ones, and minor ones.
const MAJOR = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const CHORD = /^([A-Ga-g])([#b]?)((?:maj|min|dim|aug|sus|add|omit|no|alt|[mM\d+\-\u00b0\u00f8\u0394#b(),])*)(?:\/([A-Ga-g])([#b]?))?$/;
/**
 * A chord's name `by` semitones higher, its first letter a capital; a text that isn't a chord
 * stays as it is.
 * @param {string} name
 * @param {number} by
 */
export function moveChord(name, by) {
  const found = CHORD.exec(name.replace(/\u266f/g, "#").replace(/\u266d/g, "b"));
  if (!found) return name;
  const [, root, sign, kind, bass, bassSign] = found;
  const names = /^m(?!aj)/.test(kind) ? MINOR : MAJOR;
  const moved = (letter, accidental) => {
    letter = letter.toUpperCase();
    return by % 12 ? names[(((PITCHES[letter] + { "#": 1, b: -1, "": 0 }[accidental] + by) % 12) + 12) % 12] : letter + accidental;
  };
  return moved(root, sign) + kind + (bass ? "/" + moved(bass, bassSign) : "");
}

/**
 * A score's marks put on a recording of it: each where the notes around it are played. A chord is
 * named as it sounds there.
 * @param {Mark[]} marks
 * @param {{ start: number }[]} from the notes, in the score's seconds
 * @param {{ start: number }[]} to the same ones, in the recording's
 * @param {number} shift semitones the recording is higher by
 */
export function carryMarks(marks, from, to, shift) {
  const [a, b] = [from, to].map((notes) => notes.map((n) => n.start).sort((x, y) => x - y));
  const last = a.length - 1;
  const at = (t) => {
    const i = a.findLastIndex((start) => start <= t);
    if (i < 0) return b[0] + t - a[0];
    if (i === last) return b[last] + t - a[last];
    return b[i] + ((b[i + 1] - b[i]) * (t - a[i])) / (a[i + 1] - a[i]);
  };
  return sorted(marks.map((m) => ({ ...m, t: Math.max(0, at(m.t)), ...(m.kind === "chord" && { name: moveChord(m.name, shift) }) })));
}

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const LONGEST = 8; // seconds: no measure is longer
const ALIKE = 0.25; // measures this near in length keep the same tempo

/**
 * The measures marked: their starts and their usual length. Null until two of them in a row are
 * about as long: a single one, or one near a section, says nothing of the song's tempo; nor do
 * sections alone.
 * @param {Mark[]} marks
 * @returns {{ bars: number[], length: number } | null}
 */
export function measuresOf(marks) {
  if (!marks.some((m) => m.kind === "measure")) return null;
  const bars = marks.filter((m) => m.kind === "section" || m.kind === "measure").map((m) => m.t);
  const lengths = bars.slice(1).map((t, i) => t - bars[i]).filter((length) => length <= LONGEST);
  const length = median(lengths);
  return lengths.filter((l) => Math.abs(l / length - 1) < ALIKE).length > 1 ? { bars, length } : null;
}

/**
 * The song's beats by its marked measures. A measure has the beats marked in it, else as many
 * as the last one that has some, evenly; `count` when none has. Where no measure is
 * marked for a while, and before the first and after the last, they go on at their usual length;
 * beats marked there count once they are as many: the measure may still be being marked.
 * @param {Mark[]} marks
 * @param {{ bars: number[], length: number }} measures
 * @param {number} count
 * @param {number} duration
 * @returns {{ beats: { at: number, start: boolean, between: boolean }[], bpm: number }}
 *   `start`: of a measure; `between`: worked out between two marked measures; `bpm`: the usual tempo.
 */
export function beatsOf(marks, { bars, length }, count, duration) {
  const taps = marks.filter((m) => m.kind === "beat").map((m) => m.t);
  const tapsIn = (from, to) => taps.filter((t) => t > from && t < to);
  const spans = []; // the measures: { at, end, marked }
  for (let i = Math.floor(bars[0] / length); i > 0; i--) spans.push({ at: bars[0] - i * length, end: bars[0] - (i - 1) * length });
  bars.forEach((at, i) => {
    const end = bars[i + 1] ?? at + length;
    const ratio = (end - at) / length;
    const parts = ratio > 1.75 ? Math.round(ratio) : 1; // some measures in it weren't marked
    for (let k = 0; k < parts; k++) spans.push({ at: at + (k * (end - at)) / parts, end: at + ((k + 1) * (end - at)) / parts, marked: parts === 1 && i < bars.length - 1 });
  });
  for (let at = bars.at(-1) + length; at < duration; at += length) spans.push({ at, end: at + length });
  const first = spans.map(({ at, end, marked }) => (marked ? tapsIn(at, end).length : 0)).find((n) => n > 0);
  if (first) count = first + 1;
  const beats = [];
  const tempos = [];
  for (const { at, end, marked } of spans) {
    let own = tapsIn(at, end);
    if (!marked && own.length !== count - 1) own = [];
    if (own.length) count = own.length + 1;
    const inner = own.length ? own : Array.from({ length: count - 1 }, (_, k) => at + ((k + 1) * (end - at)) / count);
    [at, ...inner].forEach((t, k) => t < duration && beats.push({ at: t, start: !k, between: !!marked && !!k && !own.length }));
    if (marked) tempos.push((60 * count) / (end - at));
  }
  return { beats, bpm: median(tempos) ?? 0 };
}
