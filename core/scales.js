// Scales, note names and the Note View keyboard layout.
// Source: Circuit Tracks User Guide v3 p26-33 (scale table p31).
export const SCALES = [
  ['Natural Minor', [0, 2, 3, 5, 7, 8, 10]],
  ['Major', [0, 2, 4, 5, 7, 9, 11]],
  ['Dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['Phrygian', [0, 1, 3, 5, 7, 8, 10]],
  ['Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ['Melodic Minor', [0, 2, 3, 5, 7, 9, 11]],
  ['Harmonic Minor', [0, 2, 3, 5, 7, 8, 11]],
  ['Bebop Dorian', [0, 3, 4, 5, 7, 9, 10]],
  ['Blues', [0, 3, 5, 6, 7, 10]],
  ['Minor Pentatonic', [0, 3, 5, 7, 10]],
  ['Hungarian Minor', [0, 2, 3, 6, 7, 8, 11]],
  ['Ukranian Dorian', [0, 2, 3, 6, 7, 9, 10]],
  ['Marva', [0, 1, 4, 6, 7, 9, 11]],
  ['Todi', [0, 1, 3, 6, 7, 8, 11]],
  ['Whole Tone', [0, 2, 4, 6, 8, 10]],
  ['Chromatic', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
].map(([name, iv]) => ({ name, iv }));
export const CHROMATIC = 15;
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const mod = (a, b) => ((a % b) + b) % b;

export function noteName(midi) { return NOTE_NAMES[mod(midi, 12)] + (Math.floor(midi / 12) - 1); }
export function parseNote(x) {
  if (typeof x === 'number' && Number.isFinite(x)) return Math.round(x);
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(x).trim());
  if (!m) throw new Error(`Bad note "${x}". Use a name like A2, C#3, Bb1, or a MIDI number.`);
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
  return base + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}
export function parseRoot(x) {
  if (typeof x === 'number') return mod(Math.round(x), 12);
  const m = /^([A-Ga-g])([#b]?)$/.exec(String(x).trim());
  if (!m) throw new Error(`Bad root "${x}". Use C, C#, D ... B.`);
  return mod(parseNote(m[1] + m[2] + '0'), 12);
}
export function scaleIndex(x) {
  if (typeof x === 'number') { if (x >= 0 && x < 16) return x | 0; throw new Error('Scale index 0-15'); }
  const k = String(x).toLowerCase().replace(/[^a-z]/g, '');
  const i = SCALES.findIndex(s => s.name.toLowerCase().replace(/[^a-z]/g, '') === k);
  if (i < 0) throw new Error(`Unknown scale "${x}". One of: ${SCALES.map(s => s.name).join(', ')}`);
  return i;
}
// Notes are stored root-relative (n = midi - root), so n % 12 == 0 is the root.
// DESIGN DECISION (manual: "normally either one semitone above or below", rule unstated):
// an out-of-scale note sounds as the nearest scale note, trying up first.
export function snap(n, scale) {
  const iv = SCALES[scale].iv;
  for (const d of [0, 1, -1, 2, -2]) if (iv.includes(mod(n + d, 12))) return n + d;
  return n;
}
export const inScale = (n, scale) => SCALES[scale].iv.includes(mod(n, 12));
// Keyboard pad (index 0-15: 0-7 = row 3 / pads 17-24, 8-15 = row 4 / pads 25-32) -> root-relative
// semitone offset from the keyboard base, or null for a dead pad.
// Row 4 is the lower octave; pad 32 == pad 17. DESIGN DECISION: scales with fewer than 7 notes
// simply continue upward (the manual does not say how they fill 8 pads).
const CHROM_ROW4 = [0, 2, 4, 5, 7, 9, 11, 12], CHROM_ROW3 = [null, 1, 3, null, 6, 8, 10, null];
export function keyOffset(padIdx, scale) {
  const row4 = padIdx >= 8, i = padIdx % 8;
  if (scale === CHROMATIC) return row4 ? CHROM_ROW4[i] : CHROM_ROW3[i];
  const iv = SCALES[scale].iv, d = row4 ? i : 7 + i;
  return 12 * Math.floor(d / iv.length) + iv[d % iv.length];
}
export const KEY_BASE = 48; // root-relative note of pad 25 at octave 0 (root C -> C3, 130.8 Hz)
