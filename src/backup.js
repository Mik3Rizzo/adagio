// What the user made of every song, in one file, `adagio-<date>-<time>.json`: marks, loops and
// settings. Never the songs themselves (user ruling): each is known by its file.
//
// The format is a promise: files saved today must open in years.
// - `version` is the least an app must know to read the file. An app refuses one above its own
//   and reads every one below.
// - Something new that an app of before can do without (a setting, a field) is only added: it is passed
//   over there, and has a default here where a file doesn't have it.
// - Something new that would be misread or lost there without a word (a kind of mark) takes the
//   next version, but only in the files that have it.
// - What a name means never changes, nor is a name used again.
// The names in the JSON are the format's, not the app's; times are in seconds. `settings` is in each
// song, so that the app's own can come to be beside `songs`.
import { isMark } from "./marks.js";

const VERSION = 1;
export const isBackup = (name) => /\.json$/i.test(name);

/** @typedef {{ marks: object[], loop: { a: number | null, b: number | null, on: boolean }, rate: number, semis: number, cents: number, bpm?: number, part?: string }} Saved
 *   what the app keeps of a song
 * @typedef {{ name: string, size: number, hash?: string, saved: Saved }} Song  `hash`: of its file, once known */

const problem = (why) => Object.assign(new Error(why), { why });

/**
 * @param {Song[]} songs
 * @returns {string}
 */
export const writeBackup = (songs) => JSON.stringify({ format: "adagio", version: VERSION, songs: songs.map(written) });
const written = ({ name, size, hash, saved: { marks, loop, rate, semis, cents, bpm, part } }) => ({
  file: { name, size, sha256: hash },
  marks: (marks ?? []).map(({ t, kind, name, color }) => ({ time: t, kind, name, color })),
  loop: loop && (loop.a !== null || loop.b !== null) ? { start: loop.a, end: loop.b, on: loop.on } : undefined,
  settings: { speed: rate, semitones: semis, cents, tempo: bpm, instrument: part },
});

/**
 * Reads a file of any version up to this one. What is in it is checked: it may come from anyone.
 * Throws an error with a `why` for the user.
 * @param {string} text
 * @returns {Song[]}
 */
export function readBackup(text) {
  let info;
  try {
    info = JSON.parse(text);
  } catch {
    throw problem("it seems damaged");
  }
  if (info?.format !== "adagio" || !(info.version >= 1)) throw problem("it wasn't saved by Adagio");
  if (info.version > VERSION) throw problem("it was saved by a newer Adagio. Reload the page to update this one, then import it again");
  // What is here is replaced by it: one song that can't be read, and none is.
  if (!Array.isArray(info.songs) || !info.songs.every((song) => song?.file?.name && song.file.size >= 0)) throw problem("it seems damaged");
  if (!info.songs.length) throw problem("it has no songs");
  return info.songs.map(readSong);
}
const number = (value, least, most, other) => (Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : other);
const words = (value, most) => (typeof value === "string" && value ? value.slice(0, most) : undefined);
function readSong({ file, marks, loop, settings }) {
  const { speed, semitones, cents, tempo, instrument } = settings ?? {};
  let [a, b] = [loop?.start, loop?.end].map((value) => number(value, 0, Infinity, null));
  if (a !== null && b !== null && a >= b) a = b = null;
  return {
    name: String(file.name),
    size: Number(file.size),
    hash: words(file.sha256, 64),
    saved: {
      marks: (Array.isArray(marks) ? marks : [])
        .map((m) => ({ t: number(m?.time, 0, Infinity, NaN), kind: m?.kind, name: words(m?.name, 200), color: words(m?.color, 20) }))
        .filter(isMark)
        .sort((a, b) => a.t - b.t),
      loop: { a, b, on: loop?.on === true },
      rate: number(speed, 0.05, 2, 1),
      semis: Math.round(number(semitones, -12, 12, 0)),
      cents: Math.round(number(cents, -50, 50, 0)),
      bpm: number(tempo, 30, 300, undefined),
      part: ["piano", "tab", "both"].includes(instrument) ? instrument : undefined,
    },
  };
}
