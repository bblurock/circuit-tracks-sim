// Regression tests for the audible faults found by the independent audit (numbers = its finding numbers).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../core/model.js';
import { Engine } from '../dsp/engine.js';
import { DrumVoice, sample } from '../dsp/drums.js';
import { renderPcm } from '../render.mjs';
import { schedule } from '../core/sequencer.js';
import { checkProject } from '../check.mjs';
import { demoProject } from './demo.mjs';

const SR = 44100;
const rmsDb = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-20); };
const maxJump = (x, a = 1, b = x.length) => { let m = 0; for (let i = Math.max(1, a); i < b; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };

test('1: re-triggering a drum that is still sounding does not click, whatever the EQ macro', () => {
  for (const eq of [0.3, 0.5, 0.75]) {
    const v = new DrumVoice(SR); v.set(0.5, 1, 0, eq); const out = new Float32Array(SR), k = sample(1, SR); // a long kick
    let o = 0; const run = n => { for (let e = o + n; o < e; o += 16) v.render(out, o, 16); };
    v.hit(k, 127); run(4416); const before = maxJump(out, 16, o); for (let r = 0; r < 6; r++) { v.hit(k, 127); run(2208); }
    // the kick's own first samples are its steepest; a re-trigger must not add a step beyond that
    assert.ok(maxJump(out, 4400, o) <= before * 1.6 + 0.01, `EQ ${eq}: largest step ${maxJump(out, 4400, o).toFixed(3)} after re-triggers, ${before.toFixed(3)} in a single hit`);
  }
});

test('6: a tied note on a monophonic patch comes back after another note interrupted it', () => {
  const s = M.newProject(); M.setTrack(s, { track: 'synth1', patch: 1 }); s.master.compressor = false;
  M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 16, tie: true }, { step: 9, notes: ['G3'], gate: 2 }] });
  const eng = new Engine(SR); let attacks = []; const sy = eng.synths[0], on = sy.noteOn.bind(sy); sy.noteOn = (m, ...a) => { attacks.push(m); return on(m, ...a); };
  eng.setState(s); eng.play(true); const L = new Float32Array(SR * 8), R = new Float32Array(SR * 8); eng.process(L, R);
  assert.deepEqual(attacks.slice(0, 8), [48, 55, 48, 55, 48, 55, 48, 55], 'C3 is struck again every bar after G3 took the voice');
});

test('8: the side-chain ducker recovers even while its synth is silent', () => {
  const lvl = sc => { const s = M.newProject(); s.master.compressor = false; M.setTrack(s, { track: 'synth2', patch: 38 }); M.setPattern(s, { track: 'drum1', drum: 'x---------------' }); M.setTrack(s, { track: 'drum1', level: 0 });
    M.setPattern(s, { track: 'synth2', steps: [{ step: 9, notes: ['C3'], gate: 4 }] }); if (sc) M.setSidechain(s, { target: 'synth2', source: 'drum1', preset: 4 });
    const { L } = renderPcm(s, { loop: false, beats: 4 }); return rmsDb(L, Math.round(1.03 * SR), Math.round(1.1 * SR)); }; // the note starts 1 s after the kick
  assert.ok(Math.abs(lvl(true) - lvl(false)) < 1, `a note one second after the kick is not ducked (${lvl(true).toFixed(1)} vs ${lvl(false).toFixed(1)} dB)`);
});

test('9: automating drum distortion, drum EQ or the chorus does not click', () => {
  // a ringing kick while one macro alternates every step: no step may be sharper than the sound has at either setting held still
  const k = sample(1, SR), run = setting => { const v = new DrumVoice(SR), out = new Float32Array(SR / 2); v.set(...setting(0)); v.hit(k, 127); let o = 0;
    for (let st = 0; o < out.length - 16; st++) { v.set(...setting(st)); for (let e = Math.min(out.length - 16, o + 2756); o < e; o += 16) v.render(out, o, 16); } return maxJump(out, 600, o); };
  for (const [name, a, b] of [['distortion', [0.5, 1, 0, 0.5], [0.5, 1, 1, 0.5]], ['EQ', [0.5, 1, 0, 0.1], [0.5, 1, 0, 0.9]]]) {
    const still = Math.max(run(() => a), run(() => b)), moving = run(st => st % 2 ? b : a);
    assert.ok(moving <= still * 1.5 + 0.01, `${name}: largest step ${moving.toFixed(3)} while alternating, ${still.toFixed(3)} held still`);
  }
  const s = M.newProject(); s.master.compressor = false; M.setTrack(s, { track: 'synth2', patch: 38 }); M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['C3'], gate: 16 }] });
  M.setAutomation(s, { track: 'synth2', macro: 8, values: Array.from({ length: 16 }, (_, i) => i % 2) });
  const plain = structuredClone(s); M.setAutomation(plain, { track: 'synth2', macro: 8, clear: true }); M.setTrack(plain, { track: 'synth2', macros: { 8: 1 } });
  const d2 = x => { let m = 0; for (let i = 2; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return m; };
  const a = d2(renderPcm(s, { loop: false, beats: 4 }).L.subarray(2000)), b = d2(renderPcm(plain, { loop: false, beats: 4 }).L.subarray(2000));
  assert.ok(a < b * 3, `chorus automation adds no sharp edges (curvature ${a.toExponential(2)} vs ${b.toExponential(2)} without automation)`);
});

test('10: prob 1 means one lit pad (12.5 %), fractions and percentages still work', () => {
  const s = M.newProject(), at = p => { M.setStep(s, { track: 'drum1', step: 1, hit: true, prob: p }); return s.tracks[4].patterns[0].steps[0].prob; };
  assert.deepEqual([1, 4, 8, 12.5, 50, 100, 0.5, 0.25].map(at), [1, 4, 8, 1, 4, 8, 4, 2]);
  const n = schedule(s, 4 * 800).filter(e => e.track === 4).length; M.setStep(s, { track: 'drum1', step: 1, prob: 1 }); const m = schedule(s, 4 * 800).filter(e => e.track === 4).length;
  assert.ok(m > 60 && m < 150, `fires about one pass in eight (${m} of 800)`); assert.ok(n > 150);
});

test('7: the loop export keeps the level of the first hit', () => {
  // compared with the same pass without the 30 ms wrap fade: the fade must not soften the downbeat
  const s = demoProject(), loop = renderPcm(s, {}), raw = renderPcm(s, { xfade: false }), w = Math.round(0.005 * SR);
  for (let k = 0; k < 6; k++) { const a = rmsDb(loop.L, k * w, (k + 1) * w), b = rmsDb(raw.L, k * w, (k + 1) * w); assert.ok(Math.abs(a - b) < 2, `window ${k * 5}-${k * 5 + 5} ms: ${a.toFixed(1)} dB with the fade, ${b.toFixed(1)} dB without`); }
  assert.deepEqual(loop.L.subarray(400), raw.L.subarray(400), 'after the 8 ms fade the file is the second pass exactly');
  assert.ok(Math.abs(loop.L[0] - loop.L[loop.L.length - 1]) < 0.06, 'and the wrap point is still continuous');
});

test('3: the checker reports a master compressor that is being overdriven', () => {
  const s = demoProject(); for (const t of s.tracks) t.level = 127; s.master.volume = 0.3;
  assert.ok(checkProject(s, { render: true }).some(f => f.level === 'warn' && /master compressor is working very hard/.test(f.text)));
  assert.ok(!checkProject(demoProject(), { render: true }).some(f => /very hard/.test(f.text)));
});
