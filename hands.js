// Which hand would play each note: a guess, since the recording only says
// which pitches sound. The notes are taken in time order, chord by chord
// (notes starting within CHORD_SECONDS of each other); each hand has a
// centre that follows where it has been playing. A chord is split where the
// notes below go to the left hand and the rest to the right, choosing the
// split that keeps each note closest to its hand's centre and each hand
// within a stretch it can reach (REACH semitones), and parting the hands
// where the chord has a gap; then the centres move
// towards the notes just played, staying at least GAP apart.

const CHORD_SECONDS = 0.05;
const REACH = 14; // a ninth: more than a hand spans comfortably
const GAP = 5; // the hands' centres never cross or meet
const FOLLOW = 0.25; // how far a centre moves towards each chord
const SPLIT_GAP = 7; // a chord is split between the hands only across a gap like this

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Sets `hand` ("L" or "R") on each note (sorted by start; changed in place).
 * @param {{ start: number, pitch: number, hand?: "L" | "R" }[]} notes
 */
export function assignHands(notes) {
  if (!notes.length) return notes;
  // Start the hands either side of the music's middle.
  const middle = median(notes.map((n) => n.pitch));
  let left = median(notes.filter((n) => n.pitch < middle).map((n) => n.pitch)) ?? middle - 12;
  let right = median(notes.filter((n) => n.pitch >= middle).map((n) => n.pitch)) ?? middle + 7;
  if (right - left < GAP) [left, right] = [middle - GAP, middle + GAP];

  for (let i = 0; i < notes.length; ) {
    let j = i + 1;
    while (j < notes.length && notes[j].start - notes[i].start <= CHORD_SECONDS) j++;
    const chord = notes.slice(i, j).sort((a, b) => a.pitch - b.pitch);
    const pitches = chord.map((n) => n.pitch);
    let best = 0;
    let bestCost = Infinity;
    for (let k = 0; k <= pitches.length; k++) {
      const lows = pitches.slice(0, k);
      const highs = pitches.slice(k);
      let cost = 0;
      for (const p of lows) cost += Math.abs(p - left);
      for (const p of highs) cost += Math.abs(p - right);
      if (lows.length && lows.at(-1) - lows[0] > REACH) cost += 100;
      if (highs.length && highs.at(-1) - highs[0] > REACH) cost += 100;
      // Hands part at a gap: splitting notes close together (a chord's
      // shape) costs more the closer they are.
      if (k > 0 && k < pitches.length) cost += 3 * Math.max(0, SPLIT_GAP - (pitches[k] - pitches[k - 1]));
      if (cost < bestCost) [best, bestCost] = [k, cost];
    }
    chord.forEach((n, k) => (n.hand = k < best ? "L" : "R"));
    const lows = pitches.slice(0, best);
    const highs = pitches.slice(best);
    if (lows.length) left += FOLLOW * (lows.reduce((a, b) => a + b, 0) / lows.length - left);
    if (highs.length) right += FOLLOW * (highs.reduce((a, b) => a + b, 0) / highs.length - right);
    if (right - left < GAP) {
      const mid = (left + right) / 2;
      [left, right] = [mid - GAP / 2, mid + GAP / 2];
    }
    i = j;
  }
  return notes;
}
