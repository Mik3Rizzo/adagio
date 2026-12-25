// Where a guitar would play notes that don't say it (a MIDI file's, a piano
// score's, those heard in a recording): a string and a fret for each, chord
// by chord. A guess at the fingering, one of many: each chord takes a grip
// the hand can reach, and of those the ones that are low on the neck and
// move the hand least (the cheapest way through them all). Pure.

export const TUNING = [64, 59, 55, 50, 45, 40]; // the open strings, the first the highest
export const TOP = 19; // the highest fret used
const SPAN = 4; // frets the hand reaches across
const FINGERS = 4;
const KEEP = 12; // grips weighed for each chord
const MOVE = 0.6; // what moving the hand by a fret costs
const HIGH = 0.15; // and each fret up the neck

// Every way to hold these pitches at once, each on its own string.
function grips(pitches, tuning) {
  const found = [];
  const go = (i, held) => {
    if (i === pitches.length) {
      const frets = held.map((h) => h.fret).filter(Boolean);
      const low = frets.length ? Math.min(...frets) : 0;
      const high = Math.max(0, ...frets);
      // One finger lies across the strings at the lowest fret.
      if (high - low > SPAN || frets.filter((f) => f > low).length + (frets.length ? 1 : 0) > FINGERS) return;
      found.push({ held, low, cost: (high - low) / 2 + high * HIGH });
      return;
    }
    tuning.forEach((open, s) => {
      const fret = pitches[i] - open;
      if (fret >= 0 && fret <= TOP && !held.some((h) => h.string === s + 1)) go(i + 1, [...held, { pitch: pitches[i], string: s + 1, fret }]);
    });
  };
  go(0, []);
  return found.sort((a, b) => a.cost - b.cost).slice(0, KEEP);
}

/**
 * A grip for each chord. Notes outside the guitar's range move by octaves
 * into it; of a chord no hand can hold, inner notes are left out.
 * @param {number[][]} chords the pitches struck together, in order
 * @param {number[]} [tuning] the open strings, the first the highest
 * @returns {{ pitch: number, string: number, fret: number }[][]} string 1 the highest
 */
export function finger(chords, tuning = TUNING) {
  const known = new Map(); // the same chord has the same grips
  const steps = chords.map((chord) => {
    const id = chord.join();
    if (known.has(id)) return known.get(id);
    const inRange = chord.map((p) => {
      while (p < tuning.at(-1)) p += 12;
      while (p > tuning[0] + TOP) p -= 12;
      return p;
    });
    const pitches = [...new Set(inRange)].sort((a, b) => a - b);
    let ways = pitches.length <= tuning.length ? grips(pitches, tuning) : [];
    while (!ways.length && pitches.length > 1) {
      pitches.splice(pitches.length > 2 ? Math.floor(pitches.length / 2) : 0, 1);
      if (pitches.length <= tuning.length) ways = grips(pitches, tuning);
    }
    known.set(id, ways);
    return ways;
  });
  // The cheapest way through: for each grip, the best one before it. (Open
  // strings leave the hand where it was.)
  let before = [];
  const trail = steps.map((ways) => {
    const now = ways.map((grip) => {
      let best = { total: 0, from: -1, at: grip.low };
      before.forEach((b, i) => {
        const total = b.total + (grip.low && b.at ? Math.abs(grip.low - b.at) * MOVE : 0);
        if (best.from < 0 || total < best.total) best = { total, from: i, at: grip.low || b.at };
      });
      return { ...best, total: best.total + grip.cost, held: grip.held };
    });
    before = now;
    return now;
  });
  const out = [];
  let i = before.reduce((least, b, k) => (b.total < before[least].total ? k : least), 0);
  for (let k = trail.length - 1; k >= 0; k--) {
    out[k] = trail[k][i].held;
    i = trail[k][i].from;
  }
  return out;
}
