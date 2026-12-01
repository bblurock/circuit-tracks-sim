// One test per discrepancy found by the independent audit against the User Guide v3 (numbers = audit items).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { newPanel, press, leds } from '../core/panel.js';
import { Sequencer } from '../core/sequencer.js';
import { Engine } from '../dsp/engine.js';
import { noteName } from '../core/scales.js';

const ev = x => { const m = /^(hold|release):(.*)$/.exec(x), id = m ? m[2] : x; return [m?.[1], /^pad:/.test(id) ? { t: 'pad', n: +id.slice(4) } : { t: 'button', id }]; };
const tap = (s, p, ...xs) => { const fx = []; for (const x of xs) { if (typeof x !== 'string') { fx.push(...press(s, p, x)); continue; } const [mode, e] = ev(x); if (mode !== 'release') fx.push(...press(s, p, { ...e, down: true })); if (mode !== 'hold') fx.push(...press(s, p, { ...e, down: false, ...(mode ? { long: true } : {}) })); } return fx; };
const fresh = () => [M.newProject(), newPanel()];
const WHITE = '#f4f4f0', RED = '#f03c30', GREEN = '#30cc6c', SAND = '#e8d4a0';
const lum = c => c ? parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16) : 0;
// run the sequencer in small slices, calling `at[beat]` hooks, and collect events with absolute beat times
function run(s, beats, hooks = {}) { const q = new Sequencer(), out = []; q.reset(s); for (let b = 0; b < beats - 1e-9; b += 0.125) { hooks[b]?.(q); q.advance(s, 0.125, e => out.push({ ...e, t: +(b + e.t).toFixed(4) })); } return out; }
const times = (evs, track) => evs.filter(e => e.track === track && e.type !== 'macro').map(e => e.t);

test('1: while playing, edits go to the pattern that is shown (the one playing)', () => {
  const [s, p] = fresh(); M.setChain(s, { track: 'drum1', from: 1, to: 2 });
  tap(s, p, 'drum1', 'play'); const pos = { pattern: 1, step: 3, tick: 0, beat: 4.75 };
  tap(s, p, { t: 'pad', n: 10, down: true, pos }, { t: 'pad', n: 10, down: false, pos });
  assert.ok(s.tracks[4].patterns[1].steps[9]?.hits, 'hit written to pattern 2'); assert.equal(s.tracks[4].patterns[0].steps[9], null);
  assert.equal(leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 1, step: 3 }) }).pads[9], '#3c78fc');
});

test('2, 3: arrows. Mixer: ▼ = pan, ▲ = level. Paged views: ▼ = next page', () => {
  const [s, p] = fresh();
  tap(s, p, 'mixer'); assert.equal(leds(s, p).buttons.down, WHITE); tap(s, p, 'down'); assert.equal(p.mixerMode, 'pan'); assert.equal(leds(s, p).buttons.up, WHITE); tap(s, p, 'up'); assert.equal(p.mixerMode, 'level');
  tap(s, p, 'patterns', 'down'); assert.equal(p.patPage, 1); tap(s, p, 'up'); assert.equal(p.patPage, 0);
  tap(s, p, 'projects', 'down'); assert.equal(p.projPage, 1);
  tap(s, p, 'synth1', 'preset', 'down', 'down'); assert.equal(p.presetPage, 2); tap(s, p, 'drum1', 'down'); assert.equal(p.samplePage[0], 1);
});

test('4: a Scene selected while playing starts when Drum 1 finishes its pattern, all tracks from the top', () => {
  const s = M.newProject();
  M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' }); M.setPattern(s, { track: 'synth1', length: 32, steps: [{ step: 1, notes: ['C3'] }, { step: 25, notes: ['G3'] }] });
  M.setPattern(s, { track: 'drum1', pattern: 2, drum: 'x-x-------------' }); M.setPattern(s, { track: 'synth1', pattern: 2, steps: [{ step: 1, notes: ['D#3'] }] });
  M.storeScene(s, 1); M.setChain(s, { track: 'drum1', from: 2 }); M.setChain(s, { track: 'synth1', from: 2 }); M.storeScene(s, 2); M.selectScene(s, { scene: 1 });
  const e = run(s, 9, { 1: () => M.selectScene(s, { scene: 2 }) });
  assert.deepEqual(times(e, 4), [0, 1, 2, 3, 4, 4.5, 8, 8.5], 'Drum 1 changes at its own pattern end (beat 4)');
  assert.deepEqual(e.filter(x => x.track === 0).map(x => [x.t, noteName(x.midi)]), [[0, 'C3'], [4, 'D#3'], [8, 'D#3']], 'Synth 1 (32 steps) changes at beat 4 too and never reaches its step 25');
});

test('5: Shift + pattern pad switches at once from the next step; with View Lock it picks the viewed pattern', () => {
  const [s, p] = fresh();
  M.setPattern(s, { track: 'drum1', pattern: 1, drum: 'x---x---x---x---' }); M.setPattern(s, { track: 'drum1', pattern: 2, drum: '-x-x-x-x-x-x-x-x' });
  tap(s, p, 'patterns', 'play');
  const fx = tap(s, p, 'hold:shift', 'pad:13', 'release:shift'); assert.deepEqual(fx, [{ fx: 'switchNow', track: 4 }]); assert.deepEqual(s.tracks[4].chain, [1, 1]);
  const s2 = M.newProject(); M.setPattern(s2, { track: 'drum1', pattern: 1, drum: 'x---x---x---x---' }); M.setPattern(s2, { track: 'drum1', pattern: 2, drum: '-x-x-x-x-x-x-x-x' });
  const e = run(s2, 4, { 1.625: q => { M.setChain(s2, { track: 'drum1', from: 2 }); q.switchNow(s2, 4); } });
  assert.deepEqual(times(e, 4), [0, 1, 1.75, 2.25, 2.75, 3.25, 3.75], 'pattern 2 from step 8 on, not from its step 1');
  tap(s, p, 'hold:shift', 'patterns', 'release:shift'); assert.equal(p.viewLock, true); assert.equal(leds({ ...s }, p).pads[12], WHITE);
  tap(s, p, 'hold:shift', 'pad:5', 'release:shift'); assert.equal(p.viewPat[4], 0); assert.deepEqual(s.tracks[4].chain, [1, 1], 'chain untouched');
  tap(s, p, 'drum1'); assert.equal(leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 1, step: 0 }) }).pads[0], '#3c78fc', 'shows pattern 1 although pattern 2 plays');
});

test('6: a sync-rate or direction change while playing waits for the current cycle to finish', () => {
  const s = M.newProject(); M.setPattern(s, { track: 'drum1', drum: 'x-x-x-x-x-x-x-x-' });
  const e = run(s, 8, { 1: () => { s.tracks[4].patterns[0].rate = 2; s.tracks[4].patterns[0].dir = 1; } });
  assert.deepEqual(times(e, 4).slice(0, 10), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4.5, 5.5], 'still 1/16 forwards until beat 4, then 1/8 reversed');
});

test('7: tie-forward joins a later note of the same pitch; a tied gate-16 note is a drone', () => {
  const attacks = (setup, beats) => { const s = M.newProject(); setup(s); const eng = new Engine(44100); let n = 0; const orig = eng.synths[0].noteOn.bind(eng.synths[0]); eng.synths[0].noteOn = (...a) => { n++; return orig(...a); };
    eng.setState(s); eng.play(true); const L = new Float32Array(2048), R = new Float32Array(2048); for (let i = 0; i < beats * 0.5 * 44100 / 2048; i++) eng.process(L, R); return n; };
  assert.equal(attacks(s => M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 4, tie: true }, { step: 5, notes: ['C3'], gate: 4 }] }), 3.9), 1, 'tied into the next C3');
  assert.equal(attacks(s => M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 4 }, { step: 5, notes: ['C3'], gate: 4 }] }), 3.9), 2, 'without the tie it retriggers');
  assert.equal(attacks(s => M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 4, tie: true }, { step: 5, notes: ['D3'], gate: 4 }] }), 3.9), 2, 'a different pitch is a new note');
  assert.equal(attacks(s => M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 16, tie: true }] }), 12), 1, 'three passes, one attack');
});

test('8: live recording keeps the micro step, the sample played, and the held length', () => {
  const [s, p] = fresh(); tap(s, p, 'drum2', 'rec', 'play', 'hold:shift', 'rec', 'release:shift'); assert.equal(p.recQuant, false);
  const at = (n, step, tick) => tap(s, p, { t: 'pad', n, down: true, pos: { pattern: 0, step, tick, beat: step / 4 } }, { t: 'pad', n, down: false, pos: { pattern: 0, step, tick, beat: step / 4 } });
  at(20, 2, 4); at(18, 6, 0);
  const st = s.tracks[5].patterns[0].steps; assert.equal(st[2].hits, 1 << 4, 'unquantised: micro step 5'); assert.equal(st[2].sample, 3); assert.equal(st[6].sample, 1); assert.equal(s.tracks[5].sample, 1);
  tap(s, p, 'hold:shift', 'rec', 'release:shift'); at(18, 8, 4); assert.equal(st[8].hits, 1, 'quantised: on the step'); assert.equal(st[8].sample, null);
  tap(s, p, 'synth1'); press(s, p, { t: 'pad', n: 25, down: true, pos: { pattern: 0, step: 4, tick: 2, beat: 1 } }); press(s, p, { t: 'pad', n: 25, down: false, pos: { pattern: 0, step: 7, tick: 0, beat: 1.75 } });
  assert.equal(s.tracks[0].patterns[0].steps[4].notes[0].g, 18, 'held for three steps');
});

test('9: sample pads. Hold one and press steps to place it; long presses only look or listen', () => {
  const [s, p] = fresh(); tap(s, p, 'drum1', 'hold:pad:20', 'pad:3', 'pad:7', 'release:pad:20');
  const st = s.tracks[4].patterns[0].steps; assert.equal(st[2].sample, 3); assert.equal(st[6].sample, 3); assert.equal(s.tracks[4].sample, 0, 'active sample unchanged');
  assert.equal(leds(s, p).pads[2], '#fc6cb4');
  tap(s, p, 'hold:pad:3'); assert.equal(leds(s, p).pads[19], RED, 'the held step shows its sample pad in red'); tap(s, p, 'release:pad:3'); assert.ok(st[2]?.hits, 'a long press does not delete the hit');
  tap(s, p, 'pad:3'); assert.equal(st[2], null, 'a short tap does');
  tap(s, p, 'hold:pad:22', 'release:pad:22'); assert.equal(s.tracks[4].sample, 0, 'long press plays without selecting'); tap(s, p, 'pad:22'); assert.equal(s.tracks[4].sample, 5);
});

test('10: both arrows together return to the patch octave; the keyboard stops at the ends of the range', () => {
  const [s, p] = fresh(); tap(s, p, 'synth1', 'up', 'up', 'up'); assert.equal(s.tracks[0].octave, 2);
  tap(s, p, 'hold:up', 'hold:down', 'release:up', 'release:down'); assert.equal(s.tracks[0].octave, -1, 'Saw Bass default');
  s.tracks[0].octave = 5; let L = leds(s, p); assert.equal(L.pads[23], null, 'above MIDI 127: dead'); assert.deepEqual(tap(s, p, 'pad:24'), []);
  s.tracks[0].octave = -6; L = leds(s, p); assert.equal(L.pads[24], null); assert.deepEqual(tap(s, p, 'pad:25'), []); assert.ok(L.pads[23], 'the top pad (C-1) still works');
});

test('11: Record + held step + knob edits that step even while playing', () => {
  const [s, p] = fresh(); tap(s, p, 'synth1', 'rec', 'play', 'hold:pad:10'); press(s, p, { t: 'knob', n: 5, v: 0.7, pos: { pattern: 0, step: 12 } });
  const st = s.tracks[0].patterns[0].steps; assert.equal(st[9].auto[4], 0.7); assert.equal(st[12], null);
});

test('12: Velocity View shows the range when notes on a step differ', () => {
  const [s, p] = fresh(); M.setStep(s, { track: 'synth1', step: 1, notes: [{ note: 'C3', vel: 56 }, { note: 'D#3', vel: 104 }] });
  tap(s, p, 'synth1', 'velocity', 'pad:1'); const bar = leds(s, p).pads.slice(16);
  assert.deepEqual(bar.map(c => c === SAND ? 'B' : c ? 'd' : '.').join(''), 'BBBBBBBdddddd...', 'bright to the lowest (56), dim up to the highest (104)');
});

test('13: Micro Step View selects, auditions and moves individual notes', () => {
  const [s, p] = fresh(); M.setStep(s, { track: 'synth1', step: 1, notes: ['C3', 'D#3', 'G3'] });
  tap(s, p, 'synth1', 'hold:shift', 'gate', 'release:shift', 'pad:1'); assert.equal(p.view, 'micro');
  const fx = tap(s, p, 'pad:26'); assert.equal(fx[0].fx, 'audition'); assert.deepEqual(fx[0].notes, [51]);
  tap(s, p, 'pad:20'); assert.deepEqual(s.tracks[0].patterns[0].steps[0].notes.map(n => n.m), [0, 3, 0]);
  const L = leds(s, p).pads; assert.ok(lum(L[25]) > lum(L[24]) && lum(L[25]) > lum(L[26]), 'selected note bright'); assert.ok(lum(L[19]) > lum(L[16]));
  tap(s, p, 'pad:26', 'pad:18'); assert.deepEqual(s.tracks[0].patterns[0].steps[0].notes.map(n => n.m), [1, 1, 1], 'nothing selected = all notes');
});

test('14: Scene pads. Green only while the patterns match; Duplicate copies a Scene', () => {
  const [s, p] = fresh(); tap(s, p, 'mixer'); assert.equal(leds(s, p).pads[16], GREEN, 'new project: scene 1 selected and matching');
  M.setChain(s, { track: 'drum1', from: 2 }); tap(s, p, 'hold:shift', 'pad:18', 'release:shift', 'pad:18'); assert.equal(leds(s, p).pads[17], GREEN);
  M.setChain(s, { track: 'drum1', from: 3 }); assert.equal(leds(s, p).pads[17], WHITE, 'patterns changed: stored, no longer current');
  tap(s, p, 'hold:duplicate', 'pad:18', 'pad:22', 'release:duplicate'); assert.deepEqual(s.scenes[5], s.scenes[1]); assert.equal(s.scene, 1, 'not selected by the copy');
});

test('15, 16: Clear + current project pad deletes; Shift functions of Tempo, Save, Clear, Projects', () => {
  const [s, p] = fresh(); tap(s, p, 'projects'); p.slot = 8;
  assert.deepEqual(tap(s, p, 'hold:clear', 'pad:9'), [{ fx: 'deleteSlot', slot: 8 }]); assert.deepEqual(tap(s, p, 'pad:4', 'release:clear'), []);
  tap(s, p, 'hold:shift'); for (const ts of [0, 500, 1000, 1500]) press(s, p, { t: 'button', id: 'tempo', down: true, ts });
  assert.equal(s.tempo, 120); for (const ts of [5000, 5400, 5800]) press(s, p, { t: 'button', id: 'tempo', down: true, ts }); assert.equal(s.tempo, 150, 'three taps 400 ms apart'); assert.equal(p.view, 'projects');
  tap(s, p, 'save'); assert.equal(p.saveArmed, false, 'Shift + Save is Setup, not a save');
  assert.equal(leds(s, p).buttons.clear, '#43110d'); tap(s, p, 'clear'); assert.equal(p.click, true); assert.equal(leds(s, p).buttons.clear, GREEN);
  tap(s, p, 'projects'); assert.equal(p.view, 'projects'); tap(s, p, 'release:shift');
});

test('16: the click is a tick on every quarter note', () => {
  const eng = new Engine(44100), L = new Float32Array(44100), R = new Float32Array(44100); eng.setState(M.newProject()); eng.click = true; eng.play(true); eng.process(L, R);
  const e = (a, b) => { let s = 0; for (let i = a * 441 | 0; i < (b * 441 | 0); i++) s += L[i] * L[i]; return s; };
  assert.ok(e(0, 3) > 1e-3 && e(50, 53) > 1e-3 && e(10, 45) < 1e-9 && e(60, 95) < 1e-9, 'ticks at 0 and 0.5 s (120 BPM), silence between');
  eng.click = false; eng.play(true); L.fill(0); eng.process(L, R); assert.ok(e(0, 100) < 1e-12);
});

test('17: Preset View. Drum sample page follows, no preview while recording, MIDI tracks select patches like a synth (simulator addition)', () => {
  const [s, p] = fresh(); tap(s, p, 'drum1', 'preset', 'pad:20'); assert.equal(s.tracks[4].sample, 19); assert.equal(p.samplePage[0], 1);
  tap(s, p, 'synth1', 'preset'); assert.equal(tap(s, p, 'pad:3')[0].fx, 'audition'); tap(s, p, 'rec', 'play'); assert.deepEqual(tap(s, p, 'pad:4'), []); assert.equal(s.tracks[0].patch, 3);
  tap(s, p, 'midi1', 'preset', 'pad:6'); assert.equal(s.tracks[2].patch, 37, 'opens on the page of its patch (36) and selects there'); assert.equal(leds(s, p).pads[5], WHITE);
});

test('18: the step display follows the cursor to page 2; a muted track\'s steps play when pressed', () => {
  const [s, p] = fresh(); M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---x---x---x---x-x-' }); tap(s, p, 'drum1', 'play');
  const L = leds(s, p, { playing: true, positions: Array(8).fill({ pattern: 0, step: 20 }) }); assert.equal(L.pads[4], WHITE); assert.equal(L.pads[14], '#3c78fc', 'page 2 shown'); assert.equal(L.buttons.page, '#fa8c1e');
  assert.deepEqual(tap(s, p, { t: 'pad', n: 1, down: true }), [], 'playing, not muted: silent'); tap(s, p, { t: 'pad', n: 1, down: false, long: true });
  s.tracks[4].mute = true; assert.equal(tap(s, p, { t: 'pad', n: 1, down: true })[0].fx, 'drum');
});

test('19, 21: chaining the same pad across pages; the Step Page button', () => {
  const [s, p] = fresh(); tap(s, p, 'patterns', 'hold:pad:1', 'down', 'release:pad:1'); assert.deepEqual(s.tracks[0].chain, [0, 4]);
  tap(s, p, 'synth1'); assert.equal(leds(s, p).buttons.page, '#112247'); tap(s, p, 'page'); assert.equal(s.tracks[0].patterns[0].end, 31); assert.equal(leds(s, p).buttons.page, '#3c78fc', 'bright blue = page 1');
  tap(s, p, 'page'); assert.equal(leds(s, p).buttons.page, '#fa8c1e', 'orange = page 2');
});

test('22: tempo digits are the User Guide glyphs', () => {
  const [s, p] = fresh(); s.tempo = 124; tap(s, p, 'tempo'); const g = leds(s, p).pads, rows = [0, 1, 2, 3].map(r => g.slice(r * 8, r * 8 + 8).map(c => c ? '#' : '.').join(''));
  assert.deepEqual(rows, ['#..###..', '#...##.#', '#..#.###', '#..##..#']); // "1" in columns 1-2, "2" in 3-5, "4" in 6-8
});

test('23: cosmetics. Scales root pad, pan LEDs, Pattern Octave limit, FX on/off pad, forbidden duplicate', () => {
  const [s, p] = fresh(); tap(s, p, 'scales'); let L = leds(s, p); assert.equal(L.pads[8], '#1830aa', 'root C: darker blue'); assert.equal(L.pads[9], '#3c78fc'); assert.ok(lum(L.pads[1]) < 150, 'C# not in C minor: dim');
  tap(s, p, 'mixer', 'down'); s.tracks[0].pan = -1; s.tracks[1].pan = 1; L = leds(s, p); assert.equal(L.knobLeds[0], '#3c78fc'); assert.equal(L.knobLeds[1], '#fc6cb4'); assert.equal(L.knobLeds[2], WHITE);
  M.setStep(s, { track: 'synth1', step: 1, notes: [120] }); tap(s, p, 'synth1', 'hold:shift', 'up', 'release:shift'); assert.equal(leds(s, p).buttons.up, RED); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].n, 120);
  tap(s, p, 'note'); assert.equal(leds(s, p).buttons.up, null);
  tap(s, p, 'fx'); assert.equal(leds(s, p).pads[24], WHITE); tap(s, p, 'pad:25'); assert.equal(s.fx.bypass, true); assert.ok(lum(leds(s, p).pads[24]) < 250);
  const wet = byp => { const q = M.newProject(); q.fx.bypass = byp; q.master.compressor = false; M.setTrack(q, { track: 'drum2', reverb: 127, delay: 127, sample: 9 }); M.setPattern(q, { track: 'drum2', drum: 'x---------------' }); const e = new Engine(44100), a = new Float32Array(44100), b = new Float32Array(44100); e.setState(q); e.play(true); e.process(a, b); let x = 0; for (let i = 8000; i < 30000; i++) x += a[i] * a[i]; return x; };
  assert.ok(wet(false) > 1e-3 && wet(true) < 1e-8, 'bypass silences reverb and delay');
  M.setPattern(s, { track: 'drum1', drum: 'x---' }); tap(s, p, 'patterns', 'hold:duplicate', 'pad:5', 'pad:1', 'release:duplicate'); assert.ok(!s.tracks[0].patterns[0].steps[0]?.hits, 'drum to synth: ignored, no error');
});
