// Sequencer and model behaviour. The acceptance pattern is the one demonstrated in the tutorial video
// (108 BPM, A natural minor): kick 1/5/9/13, snare 5/13, hats 3/7/11/15, Synth 1 on 1,4,7,9,11,12,15.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { schedule, cycleBeats } from '../core/sequencer.js';
import { keyOffset, noteName, KEY_BASE } from '../core/scales.js';

const STEP = 0.25;
function demo() {
  const s = M.newProject('demo');
  M.setProject(s, { tempo: 108, root: 'A', scale: 'Natural Minor' });
  M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' });
  M.setPattern(s, { track: 'drum2', drum: '----x-------x---' });
  M.setPattern(s, { track: 'drum3', drum: '--x---x---x---x-' });
  const notes = { 1: 'A2', 4: 'A2', 7: 'C3', 9: 'A2', 11: 'E3', 12: 'D3', 15: 'C3' };
  M.setPattern(s, { track: 'synth1', steps: Object.entries(notes).map(([step, n]) => ({ step: +step, notes: [n] })) });
  return s;
}
const of = (evs, track, type = 'note') => evs.filter(e => e.track === M.trackIndex(track) && e.type === type);
const steps = evs => evs.map(e => Math.round(e.t / STEP) + 1);

test('demo pattern: steps and pitches', () => {
  const ev = schedule(demo(), 4);
  assert.deepEqual(steps(of(ev, 'drum1', 'drum')), [1, 5, 9, 13]);
  assert.deepEqual(steps(of(ev, 'drum2', 'drum')), [5, 13]);
  assert.deepEqual(steps(of(ev, 'drum3', 'drum')), [3, 7, 11, 15]);
  const s1 = of(ev, 'synth1');
  assert.deepEqual(steps(s1), [1, 4, 7, 9, 11, 12, 15]);
  assert.deepEqual(s1.map(e => noteName(e.midi)), ['A2', 'A2', 'C3', 'A2', 'E3', 'D3', 'C3']);
  assert.equal(of(ev, 'drum1', 'drum')[0].sample, 0);
  assert.equal(of(ev, 'drum2', 'drum')[0].sample, 2);
});

test('loops identically', () => {
  const ev = schedule(demo(), 8), a = ev.filter(e => e.t < 4), b = ev.filter(e => e.t >= 4);
  assert.equal(a.length, b.length);
  a.forEach((e, i) => { assert.ok(Math.abs(b[i].t - 4 - e.t) < 1e-9); assert.equal(b[i].midi, e.midi); });
  assert.equal(cycleBeats(demo()), 4);
});

test('swing 67 at 108 BPM delays an off-16th by 47 ms', () => {
  const s = demo(); M.setProject(s, { swing: 67 });
  const e = of(schedule(s, 4), 'synth1').find(e => noteName(e.midi) === 'D3'); // step 12 (even-numbered)
  const ms = (e.t - 11 * STEP) * 60 / 108 * 1000;
  assert.ok(Math.abs(ms - 47.2) < 0.5, `got ${ms}`);
  const on = of(schedule(s, 4), 'synth1').find(e => noteName(e.midi) === 'E3'); // step 11 (odd) does not move
  assert.ok(Math.abs(on.t - 10 * STEP) < 1e-9);
});
test('swing below 50 moves even steps earlier', () => {
  const s = demo(); M.setProject(s, { swing: 40 });
  const e = of(schedule(s, 4), 'synth1').find(e => noteName(e.midi) === 'D3');
  assert.ok(Math.abs(e.t - (11 - 0.2) * STEP) < 1e-9, `got ${e.t}`);
});

test('drum micro steps 1,3,5 give three hits a third of a step apart', () => {
  const s = demo(); M.setStep(s, { track: 'drum2', step: 13, micro: [1, 3, 5] });
  const h = of(schedule(s, 4), 'drum2', 'drum').filter(e => e.t >= 3);
  assert.equal(h.length, 3);
  const ms = (h[1].t - h[0].t) * 60 / 108 * 1000;
  assert.ok(Math.abs(ms - 46.3) < 0.1 && Math.abs(h[2].t - h[1].t - (h[1].t - h[0].t)) < 1e-9);
});

test('probability 50% plays about half the bars and is all-or-nothing', () => {
  const s = demo(); M.setStep(s, { track: 'synth1', step: 11, prob: 50 });
  const n = of(schedule(s, 4 * 400), 'synth1').filter(e => noteName(e.midi) === 'E3').length;
  assert.ok(n > 160 && n < 240, `got ${n} of 400`);
  assert.deepEqual(schedule(s, 64), schedule(s, 64), 'same seed, same result');
});

test('gate, velocity, synth micro step', () => {
  const s = demo(); M.setStep(s, { track: 'synth1', step: 1, gate: 8, vel: 48, micro: 3 });
  const e = of(schedule(s, 4), 'synth1')[0];
  assert.equal(e.dur, 8 * STEP); assert.equal(e.vel, 48); assert.ok(Math.abs(e.t - 0.5 * STEP) < 1e-9);
});

test('pattern end, rate and direction', () => {
  let s = demo(); M.setPattern(s, { track: 'synth1', end: 8, replace: false });
  assert.deepEqual(steps(of(schedule(s, 4), 'synth1')), [1, 4, 7, 9, 12, 15]); // steps 1-8 twice per bar
  s = demo(); M.setPattern(s, { track: 'synth1', rate: '1/8', replace: false });
  const half = of(schedule(s, 8), 'synth1');
  assert.deepEqual(half.map(e => e.t), [0, 3, 6, 8, 10, 11, 14].map(k => k * 0.5));
  assert.equal(half[0].dur, 0.5);
  s = demo(); M.setPattern(s, { track: 'synth1', dir: 'reverse', replace: false });
  assert.deepEqual(of(schedule(s, 4), 'synth1').map(e => noteName(e.midi)), ['C3', 'D3', 'E3', 'A2', 'C3', 'A2', 'A2']);
  s = demo(); M.setPattern(s, { track: 'synth1', dir: 'ping-pong', end: 4, replace: false });
  assert.deepEqual(steps(of(schedule(s, 9 * STEP), "synth1")), [1, 4, 5, 8, 9]); // 1 2 3 4 4 3 2 1 1: both end steps repeat (as on hardware)
});

test('polymetric cycle length', () => {
  const s = demo(); M.setPattern(s, { track: 'drum3', end: 12, replace: false });
  assert.equal(cycleBeats(s), 12); // lcm(16, 12) steps = 48 steps
});

test('scale change re-maps notes non-destructively; root change transposes', () => {
  const s = demo();
  M.setProject(s, { scale: 'Major' });
  assert.deepEqual(of(schedule(s, 4), 'synth1').map(e => noteName(e.midi)), ['A2', 'A2', 'C#3', 'A2', 'E3', 'D3', 'C#3']);
  M.setProject(s, { scale: 'Natural Minor' });
  assert.equal(noteName(of(schedule(s, 4), 'synth1')[2].midi), 'C3');
  M.setProject(s, { root: 'C' });
  assert.equal(noteName(of(schedule(s, 4), 'synth1')[0].midi), 'C2');
});

test('out-of-scale note warns', () => {
  const s = demo();
  const w = M.setStep(s, { track: 'synth1', step: 2, notes: ['C#3'] });
  assert.match(w[0], /C#3 is not in A Natural Minor; it will sound as D3/);
});

test('chains, queued pattern change, scenes', () => {
  const s = demo();
  M.setPattern(s, { track: 'synth1', pattern: 2, steps: [{ step: 1, notes: ['D3'] }] });
  M.setChain(s, { track: 'synth1', from: 1, to: 2 });
  const ev = of(schedule(s, 8), 'synth1');
  assert.equal(noteName(ev.filter(e => e.t >= 4)[0].midi), 'D3'); assert.equal(ev.filter(e => e.t >= 4).length, 1);
  assert.equal(cycleBeats(s), 8);
  M.storeScene(s, 1);
  M.setChain(s, { track: 'synth1', from: 2 }); M.setTrack(s, { track: 'drum1', mute: false });
  M.setPattern(s, { track: 'drum1', pattern: 2, clear: true }); M.setChain(s, { track: 'drum1', from: 2 });
  M.storeScene(s, 2);
  M.selectScene(s, { from: 1, to: 2 });
  assert.equal(cycleBeats(s), 12); // scene 1 = 2 bars, scene 2 = 1 bar
  const all = schedule(s, 24);
  const kicks = of(all, 'drum1', 'drum').map(e => e.t);
  assert.ok(kicks.every(t => (t % 12) < 8), 'no kick in scene 2');
  assert.equal(of(all, 'synth1').filter(e => e.t >= 8 && e.t < 12).length, 1);
});

test('mute silences a track; mutate keeps the notes', () => {
  const s = demo(); M.setTrack(s, { track: 'drum1', mute: true });
  assert.equal(of(schedule(s, 4), 'drum1', 'drum').length, 0);
  const before = of(schedule(s, 4), 'synth1').map(e => e.midi).sort();
  M.mutate(s, 0, 0, () => 0.37);
  assert.deepEqual(of(schedule(s, 4), 'synth1').map(e => e.midi).sort(), before);
});

test('keyboard layout', () => {
  // row 4 (pads 25-32) = idx 8-15, row 3 (pads 17-24) = idx 0-7
  assert.deepEqual([8, 9, 10, 11, 12, 13, 14, 15].map(i => keyOffset(i, 0)), [0, 2, 3, 5, 7, 8, 10, 12]);
  assert.equal(keyOffset(0, 0), keyOffset(15, 0)); assert.equal(keyOffset(7, 0), 24);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(i => keyOffset(i, 15)), [null, 1, 3, null, 6, 8, 10, null]);
  assert.equal(keyOffset(0, 9), keyOffset(15, 9)); // pentatonic: pad 17 == pad 32
  assert.equal(noteName(KEY_BASE + 9), 'A3');
});

test('validation errors are explicit', () => {
  const s = demo();
  assert.throws(() => M.setProject(s, { tempo: 300 }), /40-240/);
  assert.throws(() => M.setStep(s, { track: 'synth1', step: 40, notes: ['A2'] }), /1-32/);
  assert.throws(() => M.setPattern(s, { track: 'synth1', drum: 'x---' }), /drum tracks/);
  assert.throws(() => M.copyPattern(s, { track: 'synth1', from: 1, toTrack: 'drum1', to: 1 }), /cannot be copied/);
});

test('describe lists each used pattern under its own number', () => {
  const s = demo();
  M.setPattern(s, { track: 'synth1', pattern: 8, steps: [{ step: 2, notes: ['E3'], gate: 2, prob: 50 }] });
  const d = M.describe(s);
  assert.match(d, /p1 \[1-16 1\/16 forwards\] 1:A2, 4:A2, 7:C3/); assert.match(d, /p8 \[1-16 1\/16 forwards\] 2:E3 g2 p50%/);
  assert.match(d, /drum1: .*\n  p1 \[1-16 1\/16 forwards\] x--- x--- x--- x---/);
});

test('every scene of a scene chain starts all tracks from the top, so the chain repeats exactly', () => {
  const s = M.newProject();
  M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'] }] });              // 16 steps: defines the scene length (4 beats)
  M.setPattern(s, { track: 'drum4', drum: 'x----------', length: 11 });                    // 11 steps, same in both scenes
  M.setPattern(s, { track: 'drum1', pattern: 2, drum: 'x---------------' });
  M.storeScene(s, 1); M.setChain(s, { track: 'drum1', from: 2 }); M.storeScene(s, 2); M.selectScene(s, { from: 1, to: 2 });
  const ev = schedule(s, 8);
  assert.deepEqual(of(ev, 'drum4', 'drum').map(e => e.t / STEP), [0, 11, 16, 27]);         // restarted when scene 2 begins at step 16
  const two = schedule(s, 16).filter(e => e.type === 'drum'), a = two.filter(e => e.t < 8), b = two.filter(e => e.t >= 8);
  assert.deepEqual(b.map(e => [e.track, +(e.t - 8).toFixed(6)]), a.map(e => [e.track, +e.t.toFixed(6)]), 'the second pass of the chain is identical to the first'); assert.equal(cycleBeats(s), 8);
  assert.deepEqual(of(ev, 'drum1', 'drum').map(e => e.t / STEP), [16]);                    // changed chain starts with the scene
});

test('swing follows the 16th-note grid: slower rates are never moved, odd-length tracks stay in the groove', () => {
  const s = M.newProject(); M.setProject(s, { swing: 60 });
  M.setPattern(s, { track: 'drum4', drum: '---x-------x', rate: '1/4', length: 12 });   // quarter notes: beats 3 and 11
  M.setPattern(s, { track: 'drum3', drum: 'xxxx', rate: '1/8', length: 4 });            // straight 8ths
  M.setPattern(s, { track: 'drum2', drum: 'xxx', length: 3 });                          // 3-step loop of 16ths
  const ev = schedule(s, 12), t = tr => of(ev, tr, 'drum').map(e => +e.t.toFixed(4));
  assert.deepEqual(t('drum4'), [3, 11], 'quarter-note hits land on the beat');
  assert.deepEqual(t('drum3').slice(0, 4), [0, 0.5, 1, 1.5], '8th notes are not swung');
  assert.deepEqual(t('drum2').slice(0, 6), [0, 0.3, 0.5, 0.8, 1, 1.3], 'every second 16th is late by 0.05 beat, whichever step of the loop it is');
});
