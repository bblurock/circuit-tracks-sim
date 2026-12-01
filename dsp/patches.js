// Our own patch set (NOT the Novation factory patches, which are unpublished).
// 128 slots like the hardware: 4 pages of 32. Page 1 = monophonic basses and leads (Synth 1 default = slot 0),
// page 2 = polyphonic keys, plucks and pads (Synth 2 default = slot 32). Each page has 16 authored patches;
// slots 17-32 of a page repeat 1-16, and pages 3-4 repeat pages 1-2.
// `octave` is the keyboard's default octave for the patch (it moves the pads, not the stored notes).
// Macro legends match the panel: 1 Oscillator, 2 Oscillator Mod, 3 Amp Envelope, 4 Filter Envelope,
// 5 Filter Frequency, 6 Resonance, 7 Modulation, 8 FX. A patch's tone = its macroInit positions.
import { makePatch } from './synth.js';

const mono = o => makePatch({ mono: 1, aVel: 0.4, ...o });
const MONO = [
  mono({ name: 'Saw Bass', octave: -1, sub: 0.7, fenv: 0.3, fD: 0.22, fS: 0.1, aD: 0.5, aS: 0.7, ktrack: 0.3, macroInit: [0, 0, 0.05, 0.42, 0.42, 0.12, 0, 0] }),
  mono({ name: 'Sub Bass', octave: -1, o1wave: 'tri', sub: 0.9, ktrack: 0.2, fD: 0.3, aS: 0.9, macroInit: [0, 0, 0.06, 0.15, 0.3, 0.05, 0, 0],
    macros: [[['o2lvl', 0, 0.6]], , , , [['cutoff', 0.1, 0.8]]] , o2wave: 'saw', o2semi: 12 }),
  mono({ name: 'Square Bass', octave: -1, o1wave: 'pulse', o1pw: 0.5, sub: 0.4, fD: 0.18, fS: 0.15, macros: [[['o1pw', 0.5, 0.1]]], macroInit: [0.1, 0, 0.05, 0.5, 0.4, 0.2, 0, 0] }),
  mono({ name: 'Acid Line', octave: -1, porta: 0.06, fD: 0.16, fS: 0.05, aD: 0.3, aS: 0.6, drive: 0.35, ktrack: 0.4, macros: [[['o1pw', 0.5, 0.1], ['drive', 0.2, 0.9]], , , [['fenv', 0, 0.75]], [['cutoff', 0.2, 0.85]], [['res', 0.2, 0.96]]], macroInit: [0.2, 0, 0.04, 0.6, 0.35, 0.75, 0, 0] }),
  mono({ name: 'Reese', octave: -1, o2lvl: 1, o2cents: 14, o1cents: -14, sub: 0.3, fS: 0.6, fD: 0.6, macros: [[['o2cents', 4, 40], ['o1cents', -4, -40]]], macroInit: [0.3, 0, 0.1, 0.2, 0.38, 0.1, 0.25, 0.35] }),
  // CALIBRATED to a hardware recording of a psytrance bass (E2): saw-like, steep low-pass near 800 Hz whose
  // cutoff falls ~0.7 octave over the note, attack ~10 ms, amplitude decay time constant ~50 ms, one-step gate.
  mono({ name: 'Tight Bass', octave: -1, sub: 0, aA: 0.01, aD: 0.23, aS: 0, fA: 0.002, fD: 0.1, fS: 0, ktrack: 0.3, aVel: 0.3, macroInit: [0, 0, 0.02, 0.115, 0.42, 0.33, 0, 0] }),
  mono({ name: 'Bell Bass', octave: -1, o1wave: 'bell', sub: 0.6, aD: 0.6, aS: 0.2, fD: 0.4, macroInit: [0, 0, 0.1, 0.4, 0.55, 0.05, 0, 0.1] }),
  mono({ name: 'Rubber', octave: -1, o1wave: 'tri', o2wave: 'pulse', o2lvl: 0.5, o2pw: 0.35, porta: 0.04, fD: 0.25, macroInit: [0, 0, 0.08, 0.5, 0.4, 0.3, 0, 0] }),
  mono({ name: 'Saw Lead', o2lvl: 0.8, o2cents: 9, porta: 0.03, aS: 0.85, fS: 0.5, l1delay: 0.25, macroInit: [0.35, 0.25, 0.12, 0.3, 0.68, 0.15, 0, 0.3] }),
  mono({ name: 'Square Lead', o1wave: 'pulse', porta: 0.04, aS: 0.9, fS: 0.6, l1delay: 0.3, macros: [[['o1pw', 0.5, 0.12]]], macroInit: [0, 0.3, 0.12, 0.25, 0.62, 0.1, 0, 0.25] }),
  mono({ name: 'Nasal Lead', o1wave: 'nasal', o2wave: 'saw', o2lvl: 0.3, o2semi: 12, porta: 0.05, fS: 0.5, macros: [[['o2lvl', 0, 0.9]]], macroInit: [0.3, 0.2, 0.15, 0.35, 0.7, 0.2, 0, 0.3] }),
  mono({ name: 'Soft Lead', o1wave: 'tri', o2wave: 'sine', o2lvl: 0.6, o2semi: 12, porta: 0.06, aA: 0.02, aS: 0.9, l1delay: 0.4, macros: [[['o2lvl', 0, 1]]], macroInit: [0.5, 0.2, 0.2, 0.15, 0.6, 0.05, 0, 0.3] }),
  mono({ name: 'Wobble', octave: -1, o2lvl: 0.7, o2cents: 8, sub: 0.5, l2rate: 3, mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0.2], ['lfo2', 'pw', 0]], macros: [, , , , , , [['mod1', 0, 0.35], ['l2rate', 0.5, 12]]], macroInit: [0.2, 0, 0.1, 0.1, 0.4, 0.45, 0.5, 0.1] }),
  mono({ name: 'PWM Lead', o1wave: 'pulse', o2wave: 'pulse', o2lvl: 0.8, o2cents: 12, l2rate: 0.8, mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0], ['lfo2', 'pw', 0.3]], porta: 0.03, macros: [[['mod2', 0, 0.42]]], macroInit: [0.7, 0.15, 0.15, 0.3, 0.65, 0.1, 0, 0.4] }),
  mono({ name: 'Organ Bass', octave: -1, o1wave: 'organ', sub: 0.4, aS: 1, fS: 0.8, macroInit: [0, 0, 0.06, 0.1, 0.6, 0.05, 0, 0.15] }),
  mono({ name: 'Noise Sweep', noise: 0.8, o1lvl: 0.25, ftype: 'bp', aA: 0.05, aS: 1, fD: 1.2, fS: 0, macros: [[['noise', 0.2, 1], ['o1lvl', 0.6, 0]]], macroInit: [0.8, 0, 0.3, 0.6, 0.4, 0.5, 0, 0.3] }),
];
// Slot 16 (page 1, pad 17). SET FROM MEASUREMENT of a recorded bass stab on F1: its 3rd and 9th harmonics are weak while
// the 5th, 7th and 13th are present and there are no even harmonics. That is two squares about 1/6 of a cycle apart
// (o2phase), not a filtered single square. Filter, resonance and low-shelf were then searched to match the levels of
// six harmonics: 2.6 dB rms error (7.9 dB with a square plus sine). Envelope times are the measured ones.
const STAB = mono({ name: 'Stab Bass', octave: -1, o1wave: 'pulse', o1pw: 0.5, o2wave: 'pulse', o2pw: 0.5, o2semi: 0, o2cents: -22, o2lvl: 1, o2phase: 0.04, sub: 0, ftype: 'lp12', ktrack: 0,
  cutoff: 0.38, res: 0.9, fenv: 0, fA: 0.002, fD: 0.17, fS: 0, fR: 0.05, aA: 0.05, aD: 0.1, aS: 0.9, aR: 0.04, aVel: 0.5, eqLo: -10, gain: 2.2,
  macros: [[['o2phase', -0.2, 0.28]], , [['aR', 0.02, 0.6]], [['fenv', 0, 0.5]], [['cutoff', 0.14, 0.62]], [['res', 0, 0.9]], , [['chorus', 0, 0.6]]],
  macroInit: [0.5, 0, 0.034, 0, 0.5, 1, 0, 0] });
const poly = o => makePatch({ aVel: 0.7, ...o });
// FITTED (fit.mjs) to four solo chords of a real Circuit Tracks recording: two used for fitting, two held out.
// Mean spectrogram error fell from 8.9 to 4.8 dB on the fitted chords and from 8.7 to 6.0 dB on the held-out ones.
// What mattered, by ablation: an odd-harmonic ("hollow") oscillator instead of a sine (2.9 dB), the low boost / high cut
// (0.5 dB), and reverb plus a little stereo spread for the width. Each key sounds its note plus the fifth above.
const FIFTH = poly({ name: 'Fifth Keys', o1wave: 'hollow', o2wave: 'sine', o2lvl: 0.5, o2semi: 7, ftype: 'lp12', cutoff: 0.42, res: 0.165, ktrack: 0.1, fenv: 0.21,
  aA: 0.004, aD: 3.22, aS: 0.35, aR: 10, aVel: 0.4, fD: 0.03, fS: 0.3, chorus: 0.1, eqLo: 5.4, eqHi: -10.2, spread: 0.15, gain: 1,
  macros: [[['o2lvl', 0.1, 0.9]], , [['aR', 1.5, 12]], [['fenv', 0, 0.5]], [['cutoff', 0.12, 0.72]], [['res', 0, 0.9]], , [['chorus', 0, 0.6]]],
  macroInit: [0.5, 0, 0.81, 0.42, 0.5, 0.183, 0, 0.167] });
const POLY = [
  poly({ name: 'Warm Pad', o2lvl: 0.9, o2cents: 11, o1cents: -7, aA: 0.25, aS: 0.85, fA: 0.4, fD: 1.5, fS: 0.5, l2rate: 0.25, mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0.03], ['lfo2', 'pw', 0]], gain: 0.8, macros: [, , [['aR', 0.1, 4], ['aA', 0.005, 0.9]]], macroInit: [0.25, 0, 0.35, 0.3, 0.5, 0.1, 0.1, 0.55] }),
  poly({ name: 'Soft Keys', o1wave: 'tri', o2wave: 'sine', o2lvl: 0.5, o2semi: 12, aD: 1.4, aS: 0.25, fD: 0.6, fS: 0.2, ktrack: 0.7, macros: [[['o2lvl', 0, 1]]], macroInit: [0.5, 0, 0.2, 0.45, 0.55, 0.05, 0, 0.25] }),
  poly({ name: 'Pluck', o2wave: 'pulse', o2lvl: 0.4, o2semi: 12, aD: 0.35, aS: 0, aR: 0.25, fD: 0.18, fS: 0, macroInit: [0, 0, 0.12, 0.65, 0.42, 0.15, 0, 0.2] }),
  poly({ name: 'Glass Bell', o1wave: 'glass', o2wave: 'sine', o2lvl: 0.4, o2semi: 19, aD: 1.8, aS: 0, fS: 0.6, macros: [[['o2lvl', 0, 0.9]]], gain: 0.8, macroInit: [0.4, 0, 0.3, 0.2, 0.8, 0.05, 0, 0.35] }),
  poly({ name: 'String Pad', o1dens: 0.5, o2lvl: 0.7, o2semi: 12, o2cents: 6, aA: 0.18, aS: 0.9, fS: 0.7, gain: 0.7, macroInit: [0.5, 0.1, 0.3, 0.2, 0.62, 0.1, 0, 0.5] }),
  poly({ name: 'PWM Pad', o1wave: 'pulse', o2wave: 'pulse', o2lvl: 0.8, o2cents: 8, aA: 0.2, aS: 0.9, l2rate: 0.35, mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0], ['lfo2', 'pw', 0.3]], macros: [[['mod2', 0.05, 0.42]]], gain: 0.75, macroInit: [0.7, 0, 0.35, 0.2, 0.52, 0.12, 0, 0.45] }),
  poly({ name: 'Organ', o1wave: 'organ', aA: 0.005, aS: 1, aR: 0.08, fS: 0.9, macros: [[['o2lvl', 0, 0.6]]], o2wave: 'organ', o2semi: 12, gain: 0.8, macroInit: [0.2, 0, 0.03, 0.05, 0.7, 0.05, 0, 0.4] }),
  poly({ name: 'Vox Pad', o1wave: 'vocal', o2wave: 'vocal', o2lvl: 0.7, o2cents: 10, aA: 0.3, aS: 0.9, fS: 0.8, gain: 0.9, macroInit: [0.3, 0.1, 0.4, 0.1, 0.7, 0.05, 0, 0.6] }),
  poly({ name: 'Stab', o1dens: 0.35, o2lvl: 0.6, o2semi: 7, aD: 0.3, aS: 0, aR: 0.2, fD: 0.2, fS: 0, drive: 0.2, gain: 0.8, macroInit: [0.35, 0, 0.1, 0.6, 0.5, 0.25, 0, 0.3] }),
  poly({ name: 'Kalimba', o1wave: 'sine', o2wave: 'bell', o2lvl: 0.35, o2semi: 12, aD: 0.7, aS: 0, aR: 0.4, fD: 0.15, macros: [[['o2lvl', 0, 0.9]]], macroInit: [0.35, 0, 0.2, 0.4, 0.7, 0.05, 0, 0.15] }),
  poly({ name: 'Hollow Keys', o1wave: 'hollow', aD: 1, aS: 0.3, fD: 0.5, fS: 0.3, macros: [[['o2lvl', 0, 0.7]]], o2wave: 'tri', o2semi: -12, macroInit: [0.3, 0, 0.2, 0.35, 0.6, 0.1, 0, 0.3] }),
  poly({ name: 'Dream Pad', o1wave: 'tri', o2wave: 'saw', o2lvl: 0.5, o2cents: 12, aA: 0.6, aS: 0.9, fA: 1.2, fD: 2, fS: 0.6, l2rate: 0.15, mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0.06], ['lfo2', 'pw', 0]], macros: [[['o2lvl', 0, 1]], , [['aR', 0.3, 6], ['aA', 0.01, 1.5]]], gain: 0.85, macroInit: [0.5, 0, 0.45, 0.3, 0.45, 0.15, 0.2, 0.7] }),
  poly({ name: 'Bright Pluck', o1wave: 'pulse', o1pw: 0.25, o2lvl: 0.5, o2semi: 12, aD: 0.28, aS: 0, aR: 0.2, fD: 0.14, fS: 0, macros: [[['o1pw', 0.5, 0.1]]], macroInit: [0.6, 0, 0.1, 0.7, 0.55, 0.3, 0, 0.3] }),
  poly({ name: 'Mallet', o1wave: 'sine', o2wave: 'sine', o2lvl: 0.3, o2semi: 24, aD: 0.5, aS: 0, aR: 0.35, noise: 0.05, fD: 0.05, macros: [[['o2lvl', 0, 0.8]]], macroInit: [0.35, 0, 0.15, 0.5, 0.75, 0.05, 0, 0.2] }),
  poly({ name: 'Choir', o1wave: 'vocal', o2wave: 'saw', o2lvl: 0.25, o2semi: 12, o1dens: 0.3, aA: 0.35, aS: 0.9, l1rate: 5.5, l1delay: 0.5, gain: 0.9, macroInit: [0.3, 0.15, 0.4, 0.1, 0.62, 0.1, 0, 0.6] }),
  // slot 48 (page 2, pad 17): each key sounds its note plus the fifth above; dark, quick attack, long ring-out
  FIFTH,
  poly({ name: 'Air Pad', o1wave: 'sine', o2wave: 'tri', o2lvl: 0.4, o2semi: 12, noise: 0.12, ftype: 'lp12', aA: 0.5, aS: 0.9, macros: [[['noise', 0, 0.5]]], gain: 0.9, macroInit: [0.25, 0, 0.5, 0.15, 0.6, 0.2, 0.1, 0.6] }),
];
const POLY_PAGE = [...POLY.filter(p => p !== FIFTH), FIFTH]; // 17 authored: pads 1-16, then Fifth Keys on pad 17
export const PATCHES = Array.from({ length: 128 }, (_, i) => (i % 64) < 32 ? (i % 32 === 16 ? STAB : MONO[i % 16]) : (i % 32 === 16 ? FIFTH : POLY_PAGE[i % 16]));
export const PATCH_COUNT = 34;
// SIMULATOR ADDITION: the patch under a sample instrument (a synth track whose sound source is an imported sample).
// Neutral: filter open, the note lasts as long as it is held. Macros: 2 attack, 3 release, 4 filter envelope,
// 5 filter frequency, 6 resonance, 7 distortion, 8 chorus.
export const SAMPLER = makePatch({ name: 'Sample instrument', o1lvl: 1, o2lvl: 0, sub: 0, ftype: 'lp12', cutoff: 1, res: 0, ktrack: 0, fenv: 0, fA: 0.002, fD: 0.2, fS: 0, fR: 0.1,
  aA: 0.002, aD: 0.1, aS: 1, aR: 0.05, aVel: 0.5, gain: 3,
  macros: [[], [['aA', 0.002, 0.5]], [['aR', 0.01, 1.5]], [['fenv', 0, 0.6]], [['cutoff', 0.15, 1]], [['res', 0, 0.9]], [['dist', 0, 0.6]], [['chorus', 0, 0.6]]],
  macroInit: [0, 0, 0.027, 0, 1, 0, 0, 0] });
