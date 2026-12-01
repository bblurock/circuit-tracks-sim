// Reads a Circuit Tracks synth patch (the 340-byte block documented in the Programmer's Reference v3, p16-22) and
// turns it into parameters for this engine.
//
// What is certain: the byte layout (official table) and the meaning of each field.
// What is verified here rather than documented: the numbering of the 71 macro destinations. Novation does not publish
// it; the list below was checked against the 128 patches of a factory pack, where it makes a macro point at a
// configured mod-matrix slot in 258 of 259 cases and puts filter frequency / resonance / the amp envelope on the knobs
// whose panel legends say so.
// What is our own choice (DESIGN DECISIONS): every curve from a 0-127 value to Hz, seconds or depth, and the stand-ins
// for waveforms this engine does not have (the PW saws, virtual sync and the wavetables are approximated).
import { makePatch } from './synth.js';

// byte addresses inside the 340-byte patch
export const A = {
  category: 16, genre: 17, poly: 32, porta: 33, preGlide: 34, octave: 35,
  o1: 36, o2: 45, // each: wave, interpolate, pulse width index, vsync, density, density detune, semitones, cents, pitch bend
  o1lvl: 54, o2lvl: 55, ring: 56, noise: 57, preFx: 58, postFx: 59,
  routing: 60, drive: 61, driveType: 62, ftype: 63, freq: 64, track: 65, res: 66, qNorm: 67, env2Freq: 68,
  e1: 69, e2: 74,  // velocity, attack, decay, sustain, release
  e3: 79,          // delay, attack, decay, sustain, release
  l1: 84, l2: 92,  // waveform, phase, slew, delay, delay sync, rate, rate sync, flags
  dist: 100, chorus: 102, eqBassLvl: 106, eqTrebleLvl: 110, distType: 116, chType: 118, chRate: 119, chFb: 121, chDepth: 122, chDelay: 123,
  mod: n => 124 + 4 * n,     // n = 0..19: source 1, source 2, depth, destination
  macro: k => 204 + 17 * k,  // k = 0..7: position, then four slots of destination, start, end, depth
};
// macro destination number -> byte address it moves
export const MACRO_DEST = [A.porta, A.preFx, A.postFx,
  37, 38, 39, 40, 41, 42, 43, 46, 47, 48, 49, 50, 51, 52,           // osc 1 and osc 2: interpolate, PW, vsync, density, detune, semitones, cents
  A.o1lvl, A.o2lvl, A.ring, A.noise, A.freq, A.res, A.drive, A.track, A.env2Freq,
  70, 71, 72, 73, 75, 76, 77, 78, 79, 80, 81, 82, 83,               // env 1 ADSR, env 2 ADSR, env 3 delay + ADSR
  89, 90, 86, 97, 98, 94,                                           // LFO 1 rate, rate sync, slew; LFO 2 the same
  A.dist, A.chorus, A.chRate, A.chFb, A.chDepth, A.chDelay,
  ...Array.from({ length: 20 }, (_, n) => A.mod(n) + 2)];           // mod matrix depths 1-20
export const WAVE_NAMES = ['sine', 'triangle', 'sawtooth', 'saw 9:1 PW', 'saw 8:2 PW', 'saw 7:3 PW', 'saw 6:4 PW', 'saw 5:5 PW', 'saw 4:6 PW', 'saw 3:7 PW', 'saw 2:8 PW', 'saw 1:9 PW', 'pulse width', 'square',
  'sine table', 'analogue pulse', 'analogue sync', 'triangle-saw blend', 'digital nasty 1', 'digital nasty 2', 'digital saw-square', 'digital vocal 1', 'digital vocal 2', 'digital vocal 3', 'digital vocal 4', 'digital vocal 5', 'digital vocal 6', 'random collection 1', 'random collection 2', 'random collection 3'];
// stand-ins in this engine for the 30 Novation waves
const WAVE = ['sine', 'tri', 'saw', 'saw', 'saw', 'saw', 'saw', 'saw', 'saw', 'saw', 'saw', 'saw', 'pulse', 'pulse', 'sine', 'pulse', 'nasal', 'tri', 'nasal', 'glass', 'hollow', 'vocal', 'vocal', 'vocal', 'vocal', 'vocal', 'vocal', 'glass', 'bell', 'organ'];
const FTYPE = ['lp12', 'lp24', 'bp', 'bp', 'hp12', 'hp24'];
const SRC = { 0: 'one', 4: 'vel', 5: 'key', 6: 'lfo1u', 7: 'lfo1', 8: 'lfo2u', 9: 'lfo2', 10: 'aenv', 11: 'fenv', 12: 'env3' };
// destination -> [engine destination, value at full depth]
const DST = [['pitch', 12], ['o1pitch', 12], ['o2pitch', 12], null, null, ['pw1', 0.45], ['pw2', 0.45], ['o1lvl', 1], ['o2lvl', 1], ['noise', 0.5], ['ring', 1], ['drive', 1], ['cutoff', 0.6], ['res', 0.6], ['l1rate', 1], ['l2rate', 1], null, null];

// The conversion curves from 0-127 values to physical quantities. Novation does not publish them. These constants
// are in one place so they can be calibrated against a recording of a patch whose bytes are known (see README).
// CALIBRATED on one case only: the factory patch "OldChord" against a recording of a real unit playing it (four solo
// chords; two fitted, two held out). Mean spectrogram error went from 24 dB with first-guess curves to 5.3 dB on the
// fitted chords and 5.5 dB on the held-out ones. Several values sit at the edge of their search range, and the other
// 127 patches have not been checked, so treat these as provisional.
export const CURVE = {
  attMin: 0.001, attDecades: 3.7,   // attack time = attMin * 10^(value/127 * attDecades) seconds (not fitted)
  envMin: 0.05, envDecades: 4.2,    // decay and release time, same form
  pitchSemis: 1.5,                  // mod-matrix depth of +-64 on a pitch destination, in semitones
  cutLo: 0.3, cutSpan: 0.875,       // filter frequency 0..127 -> position on the engine's 20 Hz-20 kHz scale
  res: 0.6, dist: 0.34, drive: 1, fenv: 0.1, level: 0.6,
};
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const bi = v => (v - 64) / 64;                                   // 0..127 around 64 -> -1..+1
const seconds = v => CURVE.envMin * Math.pow(10, v / 127 * CURVE.envDecades), attack = v => CURVE.attMin * Math.pow(10, v / 127 * CURVE.attDecades);
const lfoHz = v => 0.02 * Math.pow(10, v / 127 * 3);             // 0 -> 0.02 Hz, 68 -> 0.8 Hz, 127 -> 20 Hz

export const patchName = raw => String.fromCharCode(...raw.slice(0, 16)).replace(/[^\x20-\x7e]/g, ' ').trim();
// The 350-byte "Replace Current Patch" sysex message (9-byte header, patch, F7) or the bare 340 bytes.
export function patchBytes(buf) {
  const b = Array.from(buf);
  if (b.length === 340) return b;
  if (b.length === 350 && b[0] === 0xF0 && b[1] === 0 && b[2] === 0x20 && b[3] === 0x29 && b[349] === 0xF7) return b.slice(9, 349);
  throw new Error(`Not a Circuit Tracks synth patch (${b.length} bytes)`);
}
// Each macro knob moves up to four parameters: over the part of its travel between start and end, by depth.
export function applyMacros(raw, pos) {
  const v = raw.slice();
  for (let k = 0; k < 8; k++) for (let s = 0; s < 4; s++) {
    const a = A.macro(k) + 1 + 4 * s, dest = raw[a], st = raw[a + 1], en = raw[a + 2], depth = raw[a + 3] - 64, adr = MACRO_DEST[dest];
    if (!depth || adr == null) continue;
    const t = en > st ? clamp((pos[k] * 127 - st) / (en - st), 0, 1) : 0;
    const [lo, hi] = adr === A.preFx || adr === A.postFx ? [52, 82] : [0, 127]; // the two level fields only span -12..+18 dB
    v[adr] = clamp(Math.round(v[adr] + depth * 2 * t), lo, hi);
  }
  return v;
}
function osc(v, a, n) {
  const w = v[a], pwIdx = bi(v[a + 2]);
  return { [`o${n}wave`]: WAVE[w] || 'saw', [`o${n}pw`]: w === 12 ? clamp(0.5 + pwIdx * 0.45, 0.05, 0.95) : w === 15 ? 0.35 : 0.5,
    [`o${n}dens`]: v[a + 4] / 127, [`o${n}det`]: 0.02 + v[a + 5] / 127 * 0.5, [`o${n}semi`]: v[a + 6] - 64, [`o${n}cents`]: v[a + 7] - 64 };
}
export function toEngine(v) {
  const env = (a, p) => ({ [p + 'A']: attack(v[a + 1]), [p + 'D']: seconds(v[a + 2]), [p + 'S']: v[a + 3] / 127, [p + 'R']: seconds(v[a + 4]) });
  const mods = [];
  for (let n = 0; n < 20; n++) {
    const a = A.mod(n), d = DST[v[a + 3]], depth = bi(v[a + 2]), s1 = SRC[v[a]], s2 = SRC[v[a + 1]];
    if (!d || !depth || !s1 || !s2 || (s1 === 'one' && s2 === 'one' && false)) continue;
    mods.push([s1, s2, depth * (d[0].endsWith('pitch') ? CURVE.pitchSemis : d[1]), d[0]]);
  }
  const lfoWave = w => ['sine', 'tri', 'saw', 'square', 'sh'][w] || 'sine';
  return {
    mono: v[A.poly] === 2 ? 0 : 1, porta: Math.pow(v[A.porta] / 127, 3) * 2, octave: v[A.octave] - 64,
    ...osc(v, A.o1, 1), ...osc(v, A.o2, 2),
    o1lvl: v[A.o1lvl] / 127, o2lvl: v[A.o2lvl] / 127, ring: v[A.ring] / 127, noise: v[A.noise] / 127 * 0.5, sub: 0,
    ftype: FTYPE[v[A.ftype]] || 'lp24', cutoff: CURVE.cutLo + v[A.freq] / 127 * CURVE.cutSpan, res: v[A.res] / 127 * CURVE.res, drive: v[A.drive] / 127 * CURVE.drive, ktrack: v[A.track] / 127, fenv: bi(v[A.env2Freq]) * CURVE.fenv,
    ...env(A.e1, 'a'), aVel: clamp(bi(v[A.e1]), 0, 1), ...env(A.e2, 'f'), fVel: clamp(bi(v[A.e2]), 0, 1),
    eA: attack(v[A.e3 + 1]), eD: seconds(v[A.e3 + 2]), eS: v[A.e3 + 3] / 127, eR: seconds(v[A.e3 + 4]),
    l1wave: lfoWave(v[A.l1]), l1rate: lfoHz(v[A.l1 + 5]), l1delay: Math.pow(v[A.l1 + 3] / 127, 2) * 5,
    l2wave: lfoWave(v[A.l2]), l2rate: lfoHz(v[A.l2 + 5]), l2delay: Math.pow(v[A.l2 + 3] / 127, 2) * 5,
    mods, dist: v[A.dist] / 127 * CURVE.dist, chorus: v[A.chorus] / 127, chRate: 0.05 * Math.pow(10, v[A.chRate] / 127 * 2.2),
    eqLo: bi(v[A.eqBassLvl]) * 12, eqHi: bi(v[A.eqTrebleLvl]) * 12,
    gain: Math.pow(10, (clamp(v[A.preFx], 52, 82) - 64 + clamp(v[A.postFx], 52, 82) - 64) / 20) * CURVE.level, // pre and post FX levels are in dB around 64
  };
}
// A patch object the Synth accepts: its tone is recomputed from the raw bytes whenever a macro moves.
export function novationPatch(buf) {
  const raw = patchBytes(buf), base = toEngine(raw);
  return { ...makePatch({ name: patchName(raw) || 'unnamed', ...base, macros: [[], [], [], [], [], [], [], []] }), novation: true, raw,
    macroInit: Array.from({ length: 8 }, (_, k) => raw[A.macro(k)] / 127),
    apply(pos) { return { ...this, ...toEngine(applyMacros(raw, pos)) }; } };
}
// Human-readable dump of one patch, for inspection.
export function describePatch(buf) {
  const v = patchBytes(buf), e = toEngine(v), kn = ['Oscillator', 'Oscillator Mod', 'Amp Envelope', 'Filter Envelope', 'Filter Frequency', 'Resonance', 'Modulation', 'FX'];
  const DN = ['portamento', 'pre-FX level', 'post-FX level', 'osc1 interpolate', 'osc1 pulse width', 'osc1 vsync', 'osc1 density', 'osc1 density detune', 'osc1 semitones', 'osc1 cents', 'osc2 interpolate', 'osc2 pulse width', 'osc2 vsync', 'osc2 density', 'osc2 density detune', 'osc2 semitones', 'osc2 cents',
    'osc1 level', 'osc2 level', 'ring mod', 'noise', 'filter frequency', 'resonance', 'drive', 'key tracking', 'env2 to filter', 'amp attack', 'amp decay', 'amp sustain', 'amp release', 'filter-env attack', 'filter-env decay', 'filter-env sustain', 'filter-env release', 'env3 delay', 'env3 attack', 'env3 decay', 'env3 sustain', 'env3 release',
    'LFO1 rate', 'LFO1 sync', 'LFO1 slew', 'LFO2 rate', 'LFO2 sync', 'LFO2 slew', 'distortion', 'chorus level', 'chorus rate', 'chorus feedback', 'chorus depth', 'chorus delay', ...Array.from({ length: 20 }, (_, n) => `mod ${n + 1} depth`)];
  const lines = [`${patchName(v)}: ${['mono', 'mono (auto-glide)', 'poly'][v[A.poly]]}, keyboard octave ${v[A.octave] - 64 >= 0 ? '+' : ''}${v[A.octave] - 64}`,
    `osc1 ${WAVE_NAMES[v[A.o1]]} level ${v[A.o1lvl]}, osc2 ${WAVE_NAMES[v[A.o2]]} level ${v[A.o2lvl]} (${v[A.o2 + 6] - 64} semitones, ${v[A.o2 + 7] - 64} cents), ring ${v[A.ring]}, noise ${v[A.noise]}`,
    `filter ${['LP 12', 'LP 24', 'BP 6/6', 'BP 12/12', 'HP 12', 'HP 24'][v[A.ftype]]} dB: frequency ${v[A.freq]}, resonance ${v[A.res]}, drive ${v[A.drive]}, tracking ${v[A.track]}, envelope ${v[A.env2Freq] - 64}`,
    `amp envelope A${v[70]} D${v[71]} S${v[72]} R${v[73]}; filter envelope A${v[75]} D${v[76]} S${v[77]} R${v[78]}`,
    `distortion ${v[A.dist]}, chorus ${v[A.chorus]}`];
  e.mods.forEach(m => lines.push(`mod: ${m[0]}${m[1] !== 'one' ? ' x ' + m[1] : ''} -> ${m[3]} (${+m[2].toFixed(2)})`));
  for (let k = 0; k < 8; k++) { const t = []; for (let s = 0; s < 4; s++) { const a = A.macro(k) + 1 + 4 * s; if (v[a + 3] !== 64) t.push(`${DN[v[a]] ?? '?'} ${v[a + 3] - 64 > 0 ? '+' : ''}${v[a + 3] - 64}`); } lines.push(`macro ${k + 1} ${kn[k]} (at ${v[A.macro(k)]}): ${t.join(', ') || '-'}`); }
  return lines.join('\n');
}
