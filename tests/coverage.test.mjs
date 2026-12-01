// Features not exercised by the other files, so that every panel function has a test.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { newPanel, press, leds, knobs, gridText } from '../core/panel.js';
import { schedule, cycleBeats } from '../core/sequencer.js';
import { noteName } from '../core/scales.js';
import { PATCHES } from '../dsp/patches.js';

const tap = (s, p, ...xs) => { const fx = []; for (const x of xs) { if (typeof x !== 'string') { fx.push(...press(s, p, x)); continue; } const m = /^(hold|release):(.*)$/.exec(x), id = m ? m[2] : x, e = /^pad:/.test(id) ? { t: 'pad', n: +id.slice(4) } : { t: 'button', id }; if (!m || m[1] === 'hold') fx.push(...press(s, p, { ...e, down: true })); if (!m || m[1] === 'release') fx.push(...press(s, p, { ...e, down: false, ...(m ? { long: true } : {}) })); } return fx; };
const fresh = () => [M.newProject(), newPanel()];
const names = fx => fx.filter(f => f.fx === 'noteOn').map(f => noteName(f.midi));

test('Expanded Note View: four octaves, or two in Chromatic; Expanded Drum View plays the four drums', () => {
  const [s, p] = fresh(); M.setProject(s, { scale: 'Major' }); M.setTrack(s, { track: 'synth2', octave: 0 });
  tap(s, p, 'synth2', 'note'); assert.equal(p.expand, true); assert.equal(leds(s, p).buttons.note, '#f0be28');
  assert.deepEqual(names(tap(s, p, 'pad:25', 'pad:32', 'pad:17', 'pad:9', 'pad:1', 'pad:8')), ['C3', 'C4', 'C4', 'C5', 'C6', 'C7']);
  assert.ok(leds(s, p).pads.every(Boolean), 'no step display: all 32 pads are keys');
  M.setProject(s, { scale: 'Chromatic' }); assert.deepEqual(names(tap(s, p, 'pad:25', 'pad:26', 'pad:18', 'pad:9', 'pad:10', 'pad:2')), ['C3', 'D3', 'C#3', 'C4', 'D4', 'C#4']);
  assert.equal(leds(s, p).pads[16], null); assert.equal(leds(s, p).pads[0], null, 'piano gaps are dead pads');
  tap(s, p, 'note'); assert.equal(p.expand, false); assert.deepEqual(names(tap(s, p, 'pad:17')), [], 'pad 17 is dead in Chromatic');
  tap(s, p, 'drum2', 'hold:shift', 'note', 'release:shift'); const fx = tap(s, p, 'pad:29', 'pad:32', 'pad:20');
  assert.deepEqual(fx.map(f => [f.track, f.sample]), [[4, 0], [7, 8]]); assert.equal(leds(s, p).pads.filter(Boolean).length, 4);
});

test('Fixed velocity, struck velocity, and a drum ghost hit from Velocity View', () => {
  const [s, p] = fresh(); tap(s, p, 'synth1', 'hold:pad:1'); press(s, p, { t: 'pad', n: 25, down: true, vel: 40 }); tap(s, p, 'release:pad:1');
  assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].v, 40);
  tap(s, p, 'hold:shift', 'velocity', 'release:shift'); assert.equal(p.fixedVel, true); tap(s, p, 'hold:pad:2'); press(s, p, { t: 'pad', n: 26, down: true, vel: 40 }); tap(s, p, 'release:pad:2');
  assert.equal(s.tracks[0].patterns[0].steps[1].notes[0].v, 96); assert.equal(s.tracks[0].patterns[0].steps[0].notes[0].v, 40, 'earlier notes untouched');
  tap(s, p, 'hold:shift'); assert.equal(leds(s, p).buttons.velocity, '#30cc6c'); tap(s, p, 'release:shift');
  tap(s, p, 'drum1', 'velocity', 'pad:7'); const fx = tap(s, p, 'pad:19'); assert.equal(s.tracks[4].patterns[0].steps[6].v, 24); assert.equal(fx[0].fx, 'drum'); assert.equal(fx[0].vel, 24);
});

test('Pattern Settings: start point with Shift, out-of-range colours, steps cannot be cleared here', () => {
  const [s, p] = fresh(); M.setPattern(s, { track: 'drum1', drum: 'x-x-x-x-x-x-x-x-' }); tap(s, p, 'drum1', 'settings', 'pad:12', 'hold:shift', 'pad:3');
  const pt = s.tracks[4].patterns[0]; assert.deepEqual([pt.start, pt.end], [2, 11]); assert.equal(leds(s, p).pads[2], '#e8d4a0', 'Shift shows the start point'); tap(s, p, 'release:shift');
  const L = leds(s, p).pads; assert.equal(L[11], '#e8d4a0'); assert.equal(L[0], '#43110d', 'data outside the range: dim red'); assert.equal(L[1], null, 'empty outside the range: dark'); assert.equal(L[13], null);
  tap(s, p, 'hold:clear', 'pad:5', 'release:clear'); assert.ok(pt.steps[4]?.hits, 'Clear does nothing in this view'); assert.equal(pt.end, 4);
  assert.deepEqual(schedule(s, 2).filter(e => e.track === 4).map(e => e.t * 4), [0, 2, 3, 5, 6], 'steps 3-5 loop');
});

test('Step Page with Clear and Duplicate; Pattern Octave; Mutate from the panel', () => {
  const [s, p] = fresh(); M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'] }, { step: 4, notes: ['G3'] }] }); M.setAutomation(s, { track: 'synth1', macro: 5, values: [0.3] });
  tap(s, p, 'synth1', 'hold:duplicate', 'page', 'release:duplicate'); const pt = s.tracks[0].patterns[0];
  assert.equal(pt.end, 31); assert.deepEqual(pt.steps[16], pt.steps[0]); assert.equal(pt.steps[16].auto[4], 0.3, 'automation copied too'); assert.deepEqual(pt.steps[19].notes, pt.steps[3].notes);
  tap(s, p, 'hold:clear', 'page', 'release:clear'); assert.equal(pt.end, 15); assert.ok(pt.steps[16], 'data on 17-32 is kept');
  tap(s, p, 'hold:shift', 'up', 'release:shift'); assert.deepEqual(schedule(s, 1).filter(e => e.track === 0 && e.type === 'note').map(e => noteName(e.midi)), ['C4', 'G4']); assert.equal(leds(s, p).buttons.up, null);
  tap(s, p, 'hold:shift', 'duplicate', 'release:shift'); assert.equal(pt.steps.slice(0, 16).filter(x => x?.notes.length).length, 2);
});

test('Patterns View from the panel: select, clear, copy; scene chain and clear from Mixer View', () => {
  const [s, p] = fresh(); M.setPattern(s, { track: 'drum1', pattern: 1, drum: 'x---' }); M.setPattern(s, { track: 'drum2', pattern: 3, drum: 'x-x-' });
  tap(s, p, 'patterns', 'pad:22'); assert.deepEqual(s.tracks[5].chain, [2, 2]);
  tap(s, p, 'hold:duplicate', 'pad:5', 'pad:14', 'release:duplicate'); assert.ok(s.tracks[5].patterns[1].steps[0]?.hits, 'drum 1 pattern 1 copied to drum 2 pattern 2');
  tap(s, p, 'hold:clear', 'pad:22', 'release:clear'); assert.ok(!s.tracks[5].patterns[2].steps.some(Boolean));
  const L = leds(s, p).pads; assert.ok(L[4] && L[13], 'patterns with data are lit');
  tap(s, p, 'mixer', 'hold:shift', 'pad:17', 'pad:18', 'pad:19', 'release:shift', 'hold:pad:17', 'pad:19', 'release:pad:17'); assert.deepEqual(s.sceneChain, [0, 2]);
  assert.deepEqual(leds(s, p).pads.slice(16, 20), ['#30cc6c', '#30cc6c', '#30cc6c', '#243060']);
  tap(s, p, 'hold:clear', 'pad:18', 'release:clear'); assert.equal(s.scenes[1], null);
  tap(s, p, 'hold:shift'); assert.equal(leds(s, p).pads[16], '#f0be28'); assert.equal(leds(s, p).pads[17], '#43350b', 'gold: bright if stored, dim if not'); tap(s, p, 'release:shift');
});

test('knob positions per view, master knobs, drum macros, Clear + knob removes automation', () => {
  const [s, p] = fresh(); assert.deepEqual(knobs(s, p, PATCHES), PATCHES[0].macroInit);
  press(s, p, { t: 'knob', n: 5, v: 0.8 }); assert.equal(knobs(s, p, PATCHES)[4], 0.8); assert.equal(leds(s, p).knobLeds[0], '#9c6cfc');
  tap(s, p, 'drum1'); assert.deepEqual(knobs(s, p, PATCHES), [0, 0.5, 0, 1, 0, 0, 0, 0.5]); assert.deepEqual(leds(s, p).knobLeds.map(Boolean), [false, true, false, true, false, true, false, true]);
  press(s, p, { t: 'knob', n: 2, v: 0.75 }); assert.equal(s.tracks[4].macros[1], 0.75);
  tap(s, p, 'midi1'); press(s, p, { t: 'knob', n: 1, v: 0.25 }); assert.equal(s.tracks[2].macros[0], 0.25, 'MIDI tracks are synth tracks in the simulator: their macros work'); assert.equal(knobs(s, p)[0], 0.25);
  tap(s, p, 'fx', 'pad:17'); press(s, p, { t: 'knob', n: 2, v: 0.5 }); assert.equal(s.tracks[1].reverb, 64); tap(s, p, 'pad:3'); press(s, p, { t: 'knob', n: 2, v: 1 }); assert.equal(s.tracks[1].delay, 127); assert.equal(s.tracks[1].reverb, 64);
  assert.equal(knobs(s, p)[1], 1); assert.equal(leds(s, p).knobLeds[0], '#fab48c');
  tap(s, p, 'tempo'); press(s, p, { t: 'knob', n: 2, v: 1 }); assert.equal(s.swing, 80); assert.equal(leds(s, p).knobLeds[1], '#fa8c1e');
  press(s, p, { t: 'master', id: 'filter', v: 0.25 }); assert.equal(s.master.filter, -0.5); press(s, p, { t: 'master', id: 'volume', v: 0.4 }); assert.equal(s.master.volume, 0.4);
  tap(s, p, 'synth1'); M.setAutomation(s, { track: 'synth1', macro: 5, values: [0.1, 0.9] }); tap(s, p, 'hold:clear'); press(s, p, { t: 'knob', n: 5, v: 0.2 }); tap(s, p, 'release:clear');
  assert.ok(!s.tracks[0].patterns[0].steps.some(x => x?.auto), 'automation of that macro removed for the whole pattern');
  assert.throws(() => press(s, p, { t: 'knob', n: 9, v: 0 }), /Knob 1-8/); assert.throws(() => press(s, p, { t: 'pad', n: 33, down: true }), /Pad 1-32/); assert.throws(() => press(s, p, { t: 'button', id: 'x', down: true }), /Unknown button/);
});

test('Projects View and Save: slot effects; gridText; view buttons and their LEDs', () => {
  const [s, p] = fresh(); assert.deepEqual(tap(s, p, 'save'), []); assert.equal(leds(s, p).buttons.save, '#f4f4f0'); assert.deepEqual(tap(s, p, 'save'), [{ fx: 'save', slot: 0 }]);
  tap(s, p, 'save', 'note'); assert.equal(p.saveArmed, false, 'any other button aborts');
  tap(s, p, 'projects'); assert.deepEqual(tap(s, p, 'pad:7'), [{ fx: 'load', slot: 6 }]); tap(s, p, 'save'); assert.deepEqual(tap(s, p, 'pad:9'), [{ fx: 'save', slot: 8 }]);
  const L = leds(s, p, { slots: Array.from({ length: 64 }, (_, i) => i === 2) }); assert.equal(L.pads[8], '#f4f4f0'); assert.equal(L.pads[2], '#3c78fc'); assert.equal(L.pads[3], '#112247');
  assert.match(gridText(s, p), /^PROJECTS · PAGE 1\n[.oW# ]+\n/);
  for (const [btn, view] of [['scales', 'scales'], ['mixer', 'mixer'], ['fx', 'fx'], ['tempo', 'tempo'], ['preset', 'preset'], ['patterns', 'patterns'], ['velocity', 'velocity'], ['gate', 'gate'], ['settings', 'settings']]) { tap(s, p, btn); assert.equal(p.view, view); assert.ok(leds(s, p).buttons[btn], btn + ' lit'); }
  tap(s, p, 'settings'); assert.equal(p.view, 'prob'); tap(s, p, 'fx', 'fx'); assert.equal(p.view, 'sidechain'); assert.equal(leds(s, p).buttons.fx, '#f0be28');
  tap(s, p, 'drum3'); assert.equal(p.view, 'note'); tap(s, p, 'gate', 'gate'); assert.equal(p.view, 'gate', 'drums have no separate Micro Step view');
  assert.deepEqual(tap(s, p, 'play'), [{ fx: 'play', restart: true }]); assert.equal(leds(s, p).buttons.play, '#30cc6c'); assert.deepEqual(tap(s, p, 'play'), [{ fx: 'stop' }]);
  assert.deepEqual(tap(s, p, 'hold:shift', 'play', 'release:shift'), [{ fx: 'play', restart: false }]); tap(s, p, 'rec'); assert.equal(leds(s, p).buttons.rec, '#f03c30');
});

test('model commands not covered elsewhere: copy, automation, side chain, master, scene clear, chain validation', () => {
  const s = M.newProject(); M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3', 'D#3', 'G3'], gate: 2.5, vel: 70, micro: 2, prob: 37.5, tie: true }] });
  const st = s.tracks[0].patterns[0].steps[0]; assert.deepEqual(st.notes[0], { n: 48, v: 70, g: 15, m: 2 }); assert.equal(st.prob, 3); assert.equal(st.tie, true);
  M.copyPattern(s, { track: 'synth1', from: 1, to: 4, toTrack: 'synth2' }); assert.deepEqual(s.tracks[1].patterns[3].steps[0], st);
  M.setStep(s, { track: 'synth1', step: 1, gate: 1, vel: 127 }); assert.equal(st.notes[2].g, 6); assert.equal(st.notes[2].v, 127); M.setStep(s, { track: 'synth1', step: 1, notes: [] }); assert.equal(s.tracks[0].patterns[0].steps[0], null);
  assert.throws(() => M.setStep(s, { track: 'synth1', step: 1, notes: ['C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3'] }), /At most 6/);
  M.setAutomation(s, { track: 'drum1', macro: 2, values: [0.2, null, 0.8] }); assert.deepEqual(schedule(s, 1).filter(e => e.type === 'macro').map(e => [e.t * 4, e.macro, e.value]), [[0, 1, 0.2], [2, 1, 0.8]]);
  M.setSidechain(s, { target: 'synth2', source: 'drum3', preset: 6 }); assert.deepEqual(s.sidechain.synth2, { source: 2, preset: 6 }); assert.throws(() => M.setSidechain(s, { target: 'drum1', preset: 1 }), /synth1 and synth2/);
  M.setMaster(s, { filter: -3, volume: 2, compressor: false }); assert.deepEqual(s.master, { filter: -1, volume: 1, compressor: false });
  assert.throws(() => M.setChain(s, { track: 'drum1', from: 3, to: 2 }), /contiguous/); assert.throws(() => M.setFx(s, { delay: 17 }), /1-16/); assert.throws(() => M.setTrack(s, { track: 'drum1', patch: 3 }), /Only synth/);
  M.setTrack(s, { track: 'synth2', patch: 0 }); assert.equal(s.tracks[1].octave, -1, 'the keyboard moves to the patch octave'); assert.equal(s.tracks[1].macros, null);
  M.storeScene(s, 3); M.clearScene(s, 3); assert.equal(s.scenes[2], null); assert.equal(cycleBeats(M.newProject()), 4);
  assert.match(M.describe(s, PATCHES), /synth2: patch 0 Saw Bass/);
});
