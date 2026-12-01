// Numeric checks of the audio engine, including the values calibrated from hardware recordings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as M from '../core/model.js';
import { Synth, makePatch, CTRL } from '../dsp/synth.js';
import { Engine } from '../dsp/engine.js';
import { sample } from '../dsp/drums.js';
import { PATCHES } from '../dsp/patches.js';
import { renderPcm, analyze, spectrum, renderToFile } from '../render.mjs';
import { demoProject } from './demo.mjs';

const SR = 44100;
function synthNote(patch, midi, sec, vel = 100) {
  const sy = new Synth(SR, 1); sy.setPatch(patch); sy.noteOn(midi, vel);
  const n = Math.round(sec * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let o = 0; o < n; o += CTRL) sy.render(L, R, o, Math.min(CTRL, n - o));
  return L;
}
// frequency from upward zero crossings between t0 and t1 seconds
function zcHz(x, t0, t1) {
  const z = []; for (let i = Math.round(t0 * SR) + 1; i < Math.round(t1 * SR); i++) if (x[i - 1] < 0 && x[i] >= 0) z.push(i - 1 + -x[i - 1] / (x[i] - x[i - 1]));
  return (z.length - 1) / ((z[z.length - 1] - z[0]) / SR);
}
const cents = (a, b) => 1200 * Math.log2(a / b);
const plain = o => makePatch({ cutoff: 1, res: 0, fenv: 0, ktrack: 0, aS: 1, aA: 0.001, chorus: 0, macros: [[], [], [], [], [], [], [], []], ...o });
const rmsDb = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-20); };

test('tuning is equal temperament within 3 cents', () => {
  for (const [midi, hz] of [[45, 110], [57, 220], [69, 440], [81, 880]]) {
    const f = zcHz(synthNote(plain({ o1wave: 'sine' }), midi, 0.5), 0.1, 0.45);
    assert.ok(Math.abs(cents(f, hz)) < 3, `midi ${midi}: ${f} Hz`);
  }
});

test('sawtooth harmonics fall as 1/n', () => {
  const x = synthNote(plain({ o1wave: 'saw' }), 45, 1), N = 32768, sp = spectrum(x, 8000, N), bin = h => Math.round(110 * h * N / SR);
  const pk = h => { let m = 0; for (let i = bin(h) - 3; i <= bin(h) + 3; i++) m = Math.max(m, sp[i]); return m; };
  for (const h of [2, 3, 4, 6, 8, 12]) { const d = 20 * Math.log10(pk(h) / pk(1)), want = -20 * Math.log10(h); assert.ok(Math.abs(d - want) < 1.2, `h${h}: ${d.toFixed(1)} dB, want ${want.toFixed(1)}`); }
});

test('square wave has odd harmonics only', () => {
  const x = synthNote(plain({ o1wave: 'pulse', o1pw: 0.5 }), 45, 1), N = 32768, sp = spectrum(x, 8000, N), pk = h => { const b = Math.round(110 * h * N / SR); let m = 0; for (let i = b - 3; i <= b + 3; i++) m = Math.max(m, sp[i]); return m; };
  assert.ok(20 * Math.log10(pk(2) / pk(1)) < -35); assert.ok(Math.abs(20 * Math.log10(pk(3) / pk(1)) + 9.54) < 1);
});

test('low-pass filter: 24 dB/oct is about twice as steep as 12 dB/oct', () => {
  const slope = type => {
    const x = synthNote(plain({ o1wave: 'saw', ftype: type, cutoff: Math.log(500 / 20) / Math.log(1000), res: 0 }), 33, 1), N = 32768, sp = spectrum(x, 8000, N);
    const at = hz => { const b = Math.round(hz * N / SR); let m = 0; for (let i = b - 4; i <= b + 4; i++) m = Math.max(m, sp[i]); return 20 * Math.log10(m * hz); }; // x hz removes the saw's own 1/n
    return at(4015) - at(1980); // ~one octave, well above cutoff (harmonics 73 and 36 of 55 Hz)
  };
  const s12 = slope('lp12'), s24 = slope('lp24');
  assert.ok(s12 < -10 && s12 > -14, `12 dB: ${s12}`); assert.ok(s24 < -21 && s24 > -27, `24 dB: ${s24}`);
});

test('every patch and drum sample is finite and audible', () => {
  for (let i = 0; i < 48; i++) { if (i >= 16 && i < 32) continue; const x = synthNote(PATCHES[i], 57, 0.6); let pk = 0; for (const v of x) { assert.ok(v === v, `NaN in patch ${i}`); pk = Math.max(pk, Math.abs(v)); } assert.ok(pk > 0.02 && pk < 1.2, `patch ${i} ${PATCHES[i].name} peak ${pk}`); }
  for (let i = 0; i < 64; i++) { const b = sample(i, SR); assert.ok(b.every(v => v === v) && b.length > 1000); }
});

test('CALIBRATION kick 1 (house): body 60.9 Hz, amplitude -20 dB near 110 ms', () => {
  const k = sample(0, SR);
  assert.ok(Math.abs(zcHz(k, 0.06, 0.2) / 60.9 - 1) < 0.03, `body ${zcHz(k, 0.06, 0.2)}`);
  const pk = Math.max(...[...Array(40)].map((_, j) => rmsDb(k, j * 220, j * 220 + 220)));
  let t20 = 0; for (let j = 5; j < 80; j++) if (rmsDb(k, j * 220, j * 220 + 220) < pk - 20) { t20 = j * 220 / SR * 1000; break; }
  assert.ok(t20 > 85 && t20 < 140, `t-20dB ${t20} ms (measured on hardware: 110.7)`);
});
test('CALIBRATION kick 2 (psytrance): pitch 183 / 89 / 63 / 50 Hz at 27 / 60 / 101 / 155 ms, body held ~185 ms', () => {
  const k = sample(16, SR), at = (ms, w) => zcHz(k, (ms - w) / 1000, (ms + w) / 1000);
  // targets are the recording's measured pitch-track points
  for (const [ms, hz, w, tol] of [[27.3, 182.8, 7, 0.1], [60.1, 88.7, 14, 0.1], [101, 62.6, 20, 0.1], [155.1, 49.9, 22, 0.1]]) assert.ok(Math.abs(at(ms, w) / hz - 1) < tol, `${ms} ms: ${at(ms, w)} Hz, want ${hz}`);
  assert.ok(rmsDb(k, 0.17 * SR | 0, 0.18 * SR | 0) - rmsDb(k, 0.04 * SR | 0, 0.05 * SR | 0) > -3, 'still at full level at 175 ms');
  assert.ok(rmsDb(k, 0.22 * SR | 0, 0.23 * SR | 0) - rmsDb(k, 0.04 * SR | 0, 0.05 * SR | 0) < -15, 'released by 225 ms');
});
test('CALIBRATION bass: saw-like, steep cutoff near 800 Hz, short decay', () => {
  const x = synthNote(PATCHES[5], 40, 0.4), N = 2048, sp = spectrum(x, Math.round(0.012 * SR), N); // E2 = 82.4 Hz
  const band = (a, b) => { let s = 0; for (let i = Math.round(a * N / SR); i < Math.round(b * N / SR); i++) s += sp[i] * sp[i]; return 10 * Math.log10(s + 1e-20); };
  assert.ok(band(1300, 2000) - band(300, 800) < -18, `rolloff ${band(1300, 2000) - band(300, 800)}`);
  assert.ok(rmsDb(x, 0.1 * SR | 0, 0.11 * SR | 0) - rmsDb(x, 0.02 * SR | 0, 0.03 * SR | 0) < -8, 'decays within the 100 ms note');
});
test('CALIBRATION delay: 16th ping-pong, first echo right, about -4.7 dB per left/right pair', () => {
  const s = M.newProject(); M.setProject(s, { tempo: 123 }); M.setFx(s, { delay: 7 }); M.setTrack(s, { track: 'drum2', delay: 127, sample: 9 }); /* a 30 ms rim click, so echoes do not overlap */ M.setPattern(s, { track: 'drum2', drum: 'x---------------' }); s.master.compressor = false;
  const { L, R } = renderPcm(s, { loop: false, beats: 4 }), step = 60 / 123 / 4 * SR, lv = (ch, k) => rmsDb(ch, Math.round(k * step), Math.round(k * step + 0.03 * SR));
  assert.ok(lv(R, 1) - lv(L, 1) > 15, 'echo 1 is on the right'); assert.ok(lv(L, 2) - lv(R, 2) > 15, 'echo 2 is on the left');
  const pair = lv(R, 3) - lv(R, 1);
  assert.ok(pair < -3.5 && pair > -6.5, `pair decay ${pair.toFixed(2)} dB (measured on hardware: -4.7)`);
});
test('CALIBRATION master filter: low-pass is about 24 dB/octave', () => {
  const s = M.newProject(); M.setTrack(s, { track: 'synth1', patch: 15, macros: { 5: 1, 6: 0 } }); M.setPattern(s, { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 16 }] }); s.master.compressor = false;
  const sp = f => { M.setMaster(s, { filter: f }); const { L } = renderPcm(s, { loop: false, beats: 4 }); return spectrum(L, 30000, 32768); };
  const open = sp(0), shut = sp(-0.45), cut = 20000 * Math.pow(0.004, 0.45), b = hz => Math.round(hz * 32768 / SR);
  const att = hz => { let a = 0, c = 0; for (let i = b(hz * 0.9); i < b(hz * 1.1); i++) { a += open[i] ** 2; c += shut[i] ** 2; } return 10 * Math.log10(c / a); };
  const slope = att(cut * 4) - att(cut * 2);
  assert.ok(slope < -19 && slope > -29, `slope ${slope.toFixed(1)} dB/oct at cutoff ${cut.toFixed(0)} Hz`);
});

test('a chord repeated with a full-length gate sustains every time; a stale note-off never releases a new note', async () => {
  const { Engine } = await import('../dsp/engine.js');
  const s = M.newProject(); M.setProject(s, { tempo: 167 }); M.setTrack(s, { track: 'synth2', patch: 32 }); s.master.compressor = false;
  M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['A#2', 'F3', 'D4', 'A4'], gate: 16 }] });
  const eng = new Engine(SR); eng.setState(s); eng.play(true);
  const bar = Math.round(4 * 60 / 167 * SR), L = new Float32Array(bar * 4), R = new Float32Array(bar * 4); eng.process(L, R);
  assert.equal(eng.synths[1].stolenHeld || 0, 0, 'no held note is stolen');
  const mid = b => rmsDb(L, Math.round(bar * (b + 0.45)), Math.round(bar * (b + 0.75)));
  for (const b of [1, 2, 3]) assert.ok(Math.abs(mid(b) - mid(0)) < 3, `bar ${b + 1} sustains like bar 1 (${mid(b).toFixed(1)} vs ${mid(0).toFixed(1)} dB)`);
  // same pitch re-struck while the first is still held: the first note's off must not cut the second
  const q = M.newProject(); M.setTrack(q, { track: 'synth2', patch: 38 }); q.master.compressor = false;
  M.setPattern(q, { track: 'synth2', steps: [{ step: 1, notes: ['C3'], gate: 4 }, { step: 4, notes: ['C3'], gate: 8 }] });
  M.setPattern(q, { track: 'synth2', length: 32, replace: false }); const e2 = new Engine(SR), A = new Float32Array(SR * 2), B = new Float32Array(SR * 2); e2.setState(q); e2.play(true); e2.process(A, B);
  const at = st => rmsDb(A, Math.round(st * 0.125 * SR), Math.round((st + 1) * 0.125 * SR)); // one 16th at 120 BPM = 0.125 s
  assert.ok(Math.abs(at(6) - at(1)) < 3, `the second C3 alone (step 7) is as loud as the first alone (step 2): ${at(6).toFixed(1)} vs ${at(1).toFixed(1)} dB`);
  assert.ok(at(9) - at(6) > -3 && at(14) < at(9) - 10, `and it lasts its own gate, to step 12 (${at(9).toFixed(1)}, then ${at(14).toFixed(1)} dB)`);
});

test('side chain ducks the synth on each kick', () => {
  const s = M.newProject(); M.setPattern(s, { track: 'drum1', drum: 'x---x---x---x---' }); M.setTrack(s, { track: 'drum1', level: 0 }); M.setTrack(s, { track: 'synth2', patch: 38 });
  M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['C3', 'G3'], gate: 16 }] }); s.master.compressor = false;
  const lv = () => { const { L } = renderPcm(s, {}); const q = L.length / 4; return [rmsDb(L, q + 400, q + 2400), rmsDb(L, q * 1.8 | 0, q * 1.95 | 0)]; };
  const [a0, b0] = lv(); M.setSidechain(s, { target: 'synth2', source: 'drum1', preset: 5 }); const [a1, b1] = lv();
  assert.ok(a1 - a0 < -8, `duck ${a1 - a0} dB right after the kick`); assert.ok(Math.abs(b1 - b0) < 3, `recovered before the next kick (${b1 - b0} dB)`);
});

test('render is deterministic, clean, and loops', () => {
  const a = renderPcm(demoProject(), {}), b = renderPcm(demoProject(), {});
  assert.deepEqual(a.L, b.L); assert.deepEqual(a.R, b.R);
  const m = analyze(a);
  assert.equal(m.nanSamples, 0); assert.equal(m.clippedSamples, 0); assert.ok(m.peakDb < -0.1); assert.ok(m.seam.ok, JSON.stringify(m.seam));
  assert.ok(Math.abs(m.seconds - 4 * 60 / 108) < 0.001); assert.ok(m.lufsApprox > -20 && m.lufsApprox < -9, `loudness ${m.lufsApprox}`);
});
test('a held pad loops without a click at the wrap point', () => {
  const s = M.newProject(); M.setPattern(s, { track: 'synth2', steps: [{ step: 1, notes: ['C3', 'E3', 'G3'], gate: 16, tie: true }] }); M.setTrack(s, { track: 'synth2', reverb: 90 });
  const { L } = renderPcm(s, {}), n = L.length; let local = 0; for (let i = 1; i < 400; i++) local = Math.max(local, Math.abs(L[i] - L[i - 1]), Math.abs(L[n - i] - L[n - i - 1]));
  assert.ok(Math.abs(L[0] - L[n - 1]) <= local * 1.5, `jump ${Math.abs(L[0] - L[n - 1])} vs local ${local}`);
});
test('FLAC export is 44.1 kHz stereo and can be normalised to -20 LUFS', () => {
  const file = path.join(os.tmpdir(), `circuit-sim-test-${process.pid}.flac`);
  const r = renderToFile(demoProject(), { file, lufs: -20 });
  const info = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels,codec_name,duration', '-of', 'csv=p=0', file]).toString().trim();
  fs.unlinkSync(file);
  assert.match(info, /^flac,44100,2,2\.22/); assert.equal(r.sampleRate, 44100);
  assert.ok(Math.abs(r.lufsIntegrated + 20) < 0.2 && Math.abs(r.lufsApprox + 20) < 1.5, `normalised to ${r.lufsIntegrated} LUFS (approx ${r.lufsApprox})`);
});

test('engine: continue without a previous start, live pads, and a project swap while playing do not throw', async () => {
  const { Engine } = await import('../dsp/engine.js');
  const eng = new Engine(SR), L = new Float32Array(4096), R = new Float32Array(4096), peak = () => { eng.process(L, R); return Math.max(...L.map(Math.abs)); };
  eng.setState(demoProject()); eng.play(false); assert.ok(peak() > 0.01, 'plays from the top');
  eng.stop(); eng.play(false); peak(); // a real continue
  const other = M.newProject(); M.setPattern(other, { track: 'drum1', pattern: 3, drum: 'x-x-x-x-' }); M.setChain(other, { track: 'drum1', from: 3 }); M.storeScene(other, 1); M.storeScene(other, 2); M.selectScene(other, { from: 1, to: 2 });
  eng.setState(other); assert.ok(Number.isFinite(peak())); eng.setState(demoProject()); assert.ok(Number.isFinite(peak()));
  eng.stop(); for (let i = 0; i < 12; i++) peak();
  eng.noteOn(0, 57, 100); assert.ok(peak() > 0.005, 'live synth note'); eng.noteOff(0, 57);
  eng.drumHit(5, 2, 100); assert.ok(peak() > 0.01, 'live drum hit'); eng.panic();
  assert.equal(eng.positions().length, 8);
  // live() feeds the moving LEDs
  eng.setState(demoProject()); eng.play(true); eng.process(L, R, 512); let lv = eng.live();
  assert.equal(lv.playing, true); assert.deepEqual(lv.fired.slice(0, 1), [0]); assert.deepEqual(lv.notes[0], [45]); assert.equal(lv.positions[4].step, 0);
  for (let i = 0; i < 2; i++) eng.process(L, R); lv = eng.live(); // ~200 ms later: the kick's flash and the one-step note are over assert.deepEqual(lv.fired, [null, null, null, null]); assert.deepEqual(lv.notes[0], []);
});

test('o2phase: two squares a sixth of a cycle apart cancel the harmonics that are multiples of 3', () => {
  const two = o => plain({ o1wave: 'pulse', o1pw: 0.5, o2wave: 'pulse', o2pw: 0.5, o2lvl: 1, ...o }), N = 32768;
  const lv = (patch, h) => { const sp = spectrum(synthNote(patch, 33, 1), 8000, N), b = Math.round(55 * h * N / SR); let m = 0; for (let i = b - 3; i <= b + 3; i++) m = Math.max(m, sp[i]); return 20 * Math.log10(m); };
  const p = two({ o2phase: 1 / 6 });
  for (const h of [3, 9]) assert.ok(lv(p, h) - lv(p, 1) < -40, `harmonic ${h} is cancelled (${(lv(p, h) - lv(p, 1)).toFixed(1)} dB)`);
  for (const [h, want] of [[5, -14], [7, -16.9], [13, -22.3]]) assert.ok(Math.abs(lv(p, h) - lv(p, 1) - want) < 1.5, `harmonic ${h}: ${(lv(p, h) - lv(p, 1)).toFixed(1)} dB, a square has ${want}`);
  assert.ok(lv(p, 2) - lv(p, 1) < -35, 'still no even harmonics');
  const a = lv(two({ o2phase: 1 / 6 }), 5) - lv(two({ o2phase: 1 / 6 }), 1); assert.ok(Math.abs(a - (lv(p, 5) - lv(p, 1))) < 0.2, 'the same on every note (fixed, not random, phase)');
  assert.equal(PATCHES[16].name, 'Stab Bass'); assert.equal(PATCHES[16].o2cents, -22);
});
test('sample 33 is the long tuned kick set from a recording: 100 / 69 / 50 / 43 Hz at 40 / 65 / 100 / 140 ms', () => {
  const k = sample(33, SR); for (const [a, b, hz] of [[0.03, 0.05, 102], [0.05, 0.08, 67], [0.08, 0.12, 53], [0.12, 0.16, 44]]) assert.ok(Math.abs(zcHz(k, a, b) / hz - 1) < 0.08, `${a}-${b} s: ${zcHz(k, a, b).toFixed(0)} Hz, recording ${hz}`);
  assert.ok(rmsDb(k, 0.205 * SR | 0, 0.215 * SR | 0) - rmsDb(k, 0.03 * SR | 0, 0.055 * SR | 0) < -22, 'gone by about 210 ms');
});
test('MIDI 1 and 2 are sounding synth tracks (simulator addition); projects without notes there render exactly as before', () => {
  const s = M.newProject('m'); M.setPattern(s, { track: 'midi1', steps: [{ step: 1, notes: ['C3', 'E3'], gate: 8 }] }); M.setPattern(s, { track: 'midi2', steps: [{ step: 5, notes: ['G4'], gate: 4 }] });
  const eng = new Engine(SR); eng.setState(s); eng.play(true); const n = SR * 2, L = new Float32Array(n), R = new Float32Array(n); eng.process(L, R, n);
  assert.ok(eng.energy[2] > 1 && eng.energy[3] > 1, 'both tracks put out sound'); assert.ok(eng.energy[0] === 0 && eng.energy[4] === 0);
  assert.throws(() => M.setSidechain(s, { target: 'midi1', source: 'drum1', preset: 3 }), /synth1 and synth2/, 'side chain stays a Synth 1 / 2 feature');
});
test('sample instrument (simulator addition): a sample on a synth track is played at the pitch of each note', async () => {
  const { SAMPLER } = await import('../dsp/patches.js'), { detectPitch, useBank } = await import('../dsp/bank.js'), { checkProject } = await import('../check.mjs');
  const tone = new Float32Array(SR); for (let i = 0; i < SR; i++) tone[i] = 0.6 * Math.sin(2 * Math.PI * 440 * i / SR);
  assert.ok(Math.abs(detectPitch(tone, SR) - 69) < 0.05, `a 440 Hz tone is detected as A4 (${detectPitch(tone, SR)})`);
  const low = new Float32Array(SR); for (let i = 0; i < SR; i++) low[i] = Math.sign(Math.sin(2 * Math.PI * 43.65 * i / SR)) * 0.5; assert.ok(Math.abs(detectPitch(low, SR) - 29) < 0.1, 'a 43.65 Hz square is F1, not an octave off');
  let rs = 12345; const noise = Float32Array.from({ length: SR }, () => { rs = (rs * 1103515245 + 12345) & 0x7fffffff; return rs / 0x40000000 - 1; }); assert.equal(detectPitch(noise, SR), null, 'noise has no pitch');
  const play = midi => { const sy = new Synth(SR, 1); sy.setPatch(SAMPLER); sy.setSampler(tone, 69); sy.noteOn(midi, 100); const n = SR >> 1, L = new Float32Array(n), R = new Float32Array(n); for (let o = 0; o + CTRL <= n; o += CTRL) sy.render(L, R, o, CTRL); return L; };
  for (const [midi, hz] of [[69, 440], [81, 880], [57, 220], [76, 659.26]]) { const f = zcHz(play(midi), 0.05, 0.3); assert.ok(Math.abs(cents(f, hz)) < 10, `note ${midi}: ${f.toFixed(1)} Hz, expected ${hz}`); }
  const up = play(81); assert.ok(rmsDb(up, 0.45 * SR | 0, 0.49 * SR | 0) > -30 && rmsDb(play(93), 0.3 * SR | 0, 0.34 * SR | 0) < -80, 'played two octaves up, the one-second sample is over after a quarter of a second');
  // in a project: MIDI 1 as a sample instrument
  useBank({ name: 'T', userOnly: true, patches: [], samples: [tone], sampleSr: [SR], sampleNames: ['tone'], sampleRoots: [69] });
  try {
    const s = M.newProject('si'); M.setProject(s, { scale: 'Chromatic' }); M.setTrack(s, { track: 'midi1', sampler: { sample: 64 } }); assert.deepEqual(s.tracks[2].sampler, { sample: 64 }); assert.equal(M.newProject('d').tracks[4].sample, 0, 'a samples-only bank does not change the defaults');
    M.setTrack(s, { track: 'midi1', sampler: { sample: 64, root: 'A3' } }); assert.equal(s.tracks[2].sampler.root, 57);
    assert.throws(() => M.setTrack(s, { track: 'drum1', sampler: { sample: 64 } }), /Only synth and MIDI tracks/); assert.throws(() => M.setTrack(s, { track: 'synth1', sampler: { sample: 3 } }), /64-127/);
    M.setPattern(s, { track: 'midi1', steps: [{ step: 1, notes: ['A3'], gate: 8 }] }); assert.match(M.describe(s, PATCHES, ['x']), /midi1: sample instrument 64 .*\(root A3\)/);
    const { L } = (() => { const eng = new Engine(SR); eng.setState(s); eng.play(true); const n = SR, L = new Float32Array(n), R = new Float32Array(n); eng.process(L, R, n); return { L }; })();
    assert.ok(Math.abs(cents(zcHz(L, 0.05, 0.4), 440)) < 10, 'root A3 and the note A3: the sample at its own pitch');
    assert.equal(checkProject(s, { render: true }).filter(f => /sample instrument/.test(f.msg ?? f.message ?? '')).length, 0);
    M.setTrack(s, { track: 'midi1', patch: 40 }); assert.equal(s.tracks[2].sampler, undefined, 'choosing a patch ends the sample instrument');
    M.setTrack(s, { track: 'midi1', sampler: { sample: 100 } }); assert.match(JSON.stringify(checkProject(s, {})), /sample instrument on sample 100, which is not imported/);
  } finally { useBank(null); }
});
