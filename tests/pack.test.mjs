// Decoding Circuit Tracks patches and importing a pack. The patches and samples here are made up for the test:
// no Novation content is stored in the repository.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CURVE, A, MACRO_DEST, novationPatch, patchBytes, applyMacros, toEngine, describePatch, patchName } from '../dsp/novation.js';
import { Synth, CTRL } from '../dsp/synth.js';
import { useBank, parseWav } from '../dsp/bank.js';
import { PATCHES } from '../dsp/patches.js';
import { SAMPLE_NAMES, sample } from '../dsp/drums.js';
import * as M from '../core/model.js';

// a patch as the Programmer's Reference lays it out: name, then defaults, then the fields the test sets
function makeRaw(name, set = {}) {
  const v = new Array(340).fill(0); [...name.padEnd(16)].forEach((c, i) => { v[i] = c.charCodeAt(0); });
  Object.assign(v, { [A.poly]: 2, [A.octave]: 64, [A.o1]: 2, [A.o1 + 2]: 64, [A.o1 + 6]: 64, [A.o1 + 7]: 64, [A.o2]: 2, [A.o2 + 2]: 64, [A.o2 + 6]: 64, [A.o2 + 7]: 64, [A.o1lvl]: 127, [A.preFx]: 64, [A.postFx]: 64,
    [A.ftype]: 1, [A.freq]: 127, [A.track]: 127, [A.env2Freq]: 64, [A.e1]: 64, [A.e1 + 1]: 2, [A.e1 + 2]: 90, [A.e1 + 3]: 127, [A.e1 + 4]: 40, [A.e2]: 64, [A.e2 + 1]: 2, [A.e2 + 2]: 75, [A.e2 + 3]: 35, [A.e2 + 4]: 45, [A.l1 + 5]: 68, [A.l2 + 5]: 68, [A.eqBassLvl]: 64, [A.eqTrebleLvl]: 64 });
  for (let n = 0; n < 20; n++) v[A.mod(n) + 2] = 64;
  for (let k = 0; k < 8; k++) for (let s = 0; s < 4; s++) { v[A.macro(k) + 1 + 4 * s + 2] = 127; v[A.macro(k) + 1 + 4 * s + 3] = 64; }
  for (const [k, x] of Object.entries(set)) v[k] = x;
  return v;
}
const sysex = raw => [0xF0, 0x00, 0x20, 0x29, 0x01, 0x64, 0x00, 0x00, 0x00, ...raw, 0xF7];
const wav = (n, sr = 48000, f = 200) => { const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(20000 * Math.sin(2 * Math.PI * f * i / sr) * Math.exp(-i / n * 4)), 44 + i * 2); return b; };
const peak = (patch, midi = 60) => { const sy = new Synth(44100, 1); sy.setPatch(patch); sy.noteOn(midi, 100); const L = new Float32Array(8192), R = new Float32Array(8192); for (let o = 0; o < 8192; o += CTRL) sy.render(L, R, o, CTRL); return { L, pk: Math.max(...L.map(Math.abs)) }; };

test('patch bytes: sysex wrapper, name, fields', () => {
  const raw = makeRaw('Test Lead', { [A.poly]: 0, [A.octave]: 62, [A.o1]: 12, [A.o1 + 2]: 96, [A.ftype]: 0, [A.freq]: 64, [A.res]: 40, [A.chorus]: 100 });
  assert.deepEqual(patchBytes(sysex(raw)), raw); assert.deepEqual(patchBytes(raw), raw); assert.throws(() => patchBytes([1, 2, 3]), /Not a Circuit Tracks synth patch/);
  assert.equal(patchName(raw), 'Test Lead');
  const e = toEngine(raw); assert.equal(e.mono, 1); assert.equal(e.octave, -2); assert.equal(e.o1wave, 'pulse'); assert.ok(Math.abs(e.o1pw - 0.725) < 0.01); assert.equal(e.ftype, 'lp12');
  assert.ok(Math.abs(e.cutoff - (CURVE.cutLo + 64 / 127 * CURVE.cutSpan)) < 1e-9); assert.ok(Math.abs(e.res - 40 / 127 * CURVE.res) < 1e-9); assert.ok(Math.abs(e.chorus - 100 / 127) < 1e-9);
  assert.ok(e.aA < 0.002 && e.aD > e.aR && e.aR > e.aA && e.aS === 1, 'envelope times grow with the value');
  assert.match(describePatch(raw), /Test Lead: mono, keyboard octave -2\nosc1 pulse width level 127[\s\S]*filter LP 12 dB: frequency 64, resonance 40/);
});

test('macro destinations: 71 of them, the documented ranges, and they move the right parameter', () => {
  assert.equal(MACRO_DEST.length, 71); assert.equal(new Set(MACRO_DEST).size, 71); assert.equal(MACRO_DEST[21], A.freq); assert.equal(MACRO_DEST[22], A.res); assert.equal(MACRO_DEST[26], 70); assert.equal(MACRO_DEST[51], A.mod(0) + 2); assert.equal(MACRO_DEST[70], A.mod(19) + 2);
  // knob 5 -> filter frequency +21 (as in the factory patch "Random Decay"); knob 8 -> post-FX level, which is limited to +18 dB
  const m5 = A.macro(4) + 1, m8 = A.macro(7) + 1, raw = makeRaw('Macro', { [A.freq]: 45, [A.macro(4)]: 67, [m5]: 21, [m5 + 3]: 85, [m8]: 2, [m8 + 3]: 127 });
  assert.equal(applyMacros(raw, [0, 0, 0, 0, 0, 0, 0, 0])[A.freq], 45); assert.equal(applyMacros(raw, [0, 0, 0, 0, 1, 0, 0, 0])[A.freq], 87); assert.equal(applyMacros(raw, [0, 0, 0, 0, 0.5, 0, 0, 0])[A.freq], 66);
  assert.equal(applyMacros(raw, [0, 0, 0, 0, 0, 0, 0, 1])[A.postFx], 82);
  // start/end: the knob only acts between 25% and 75% of its travel
  const r2 = makeRaw('Range', { [A.res]: 0, [A.macro(5) + 1]: 22, [A.macro(5) + 2]: 32, [A.macro(5) + 3]: 96, [A.macro(5) + 4]: 127 });
  assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(x => applyMacros(r2, [0, 0, 0, 0, 0, x, 0, 0])[A.res]), [0, 0, 62, 125, 126]);
  const p = novationPatch(raw); assert.equal(p.name, 'Macro'); assert.ok(Math.abs(p.macroInit[4] - 67 / 127) < 1e-9);
  const sy = new Synth(44100, 1); sy.setPatch(p); const c0 = sy.p.cutoff; sy.setMacro(4, 1); assert.ok(sy.p.cutoff > c0 + 0.1, 'turning the knob opens the filter');
});

test('a decoded patch plays: mod matrix, ring mod at zero oscillator level, mono and poly', () => {
  const m = A.mod(0), vib = makeRaw('Vibrato', { [m]: 7, [m + 1]: 0, [m + 2]: 127, [m + 3]: 0 });           // LFO 1 +/- -> pitch
  const e = toEngine(vib); assert.deepEqual(e.mods.map(x => [x[0], x[1], x[3]]), [['lfo1', 'one', 'pitch']]); assert.ok(Math.abs(e.mods[0][2] - 63 / 64 * CURVE.pitchSemis) < 1e-9);
  assert.ok(peak(novationPatch(vib)).pk > 0.05);
  assert.ok(peak(novationPatch(makeRaw('RingOnly', { [A.o1lvl]: 0, [A.o2lvl]: 0, [A.ring]: 127, [A.o2 + 6]: 71 }))).pk > 0.02, 'ring modulation sounds with both oscillator levels at 0');
  assert.ok(peak(novationPatch(makeRaw('Silent', { [A.o1lvl]: 0 }))).pk < 1e-6);
  const dark = peak(novationPatch(makeRaw('Dark', { [A.freq]: 30, [A.track]: 0 }))).L, open = peak(novationPatch(makeRaw('Open'))).L, hf = x => { let s = 0; for (let i = 1; i < x.length; i++) s += (x[i] - x[i - 1]) ** 2; return s; };
  assert.ok(hf(dark) < hf(open) / 20, 'a low filter frequency removes the highs');
});

test('bank: a pack replaces the patches and the kit, and removing it restores the built-in sounds', () => {
  const before = PATCHES.map(p => p.name), names = SAMPLE_NAMES.slice(), kick = sample(0, 44100);
  const w = parseWav(wav(4800)); assert.equal(w.sr, 48000); assert.equal(w.data.length, 4800); assert.ok(Math.abs(w.data[60] - 20000 / 32768 * Math.sin(2 * Math.PI * 200 * 60 / 48000) * Math.exp(-60 / 4800 * 4)) < 1e-3);
  assert.throws(() => parseWav(Buffer.from('not a wav file at all')), /Not a WAV/);
  useBank({ name: 'T', patches: [sysex(makeRaw('First')), null, [1, 2, 3]], samples: [w.data], sampleSr: [48000], sampleNames: ['MyKick'] });
  assert.equal(PATCHES.length, 256); assert.deepEqual(PATCHES.slice(0, 128).map(p => p.name), before, 'built-in patches keep their numbers');
  assert.equal(PATCHES[128].name, 'First'); assert.ok(PATCHES[128].novation); assert.equal(PATCHES[129].name, before[1], 'missing or broken patches fall back to the built-in one'); assert.equal(PATCHES[130].name, before[2]);
  assert.deepEqual(SAMPLE_NAMES.slice(0, 64), names); assert.equal(SAMPLE_NAMES[64], 'MyKick'); assert.equal(SAMPLE_NAMES.length, 128); assert.equal(sample(64, 44100).length, 4410, 'resampled from 48 kHz'); assert.deepEqual(sample(0, 44100), kick);
  assert.equal(M.patchBase(), 128); assert.equal(M.sampleBase(), 64); const fresh = M.usePackDefaults(M.newProject()); assert.deepEqual([fresh.tracks[0].patch, fresh.tracks[1].patch, fresh.tracks[4].sample, fresh.tracks[7].sample], [128, 160, 64, 72]);
  useBank(null); assert.deepEqual(PATCHES.map(p => p.name), before); assert.deepEqual(SAMPLE_NAMES, names); assert.deepEqual(sample(0, 44100), kick); assert.equal(M.patchBase(), 0);
});

// ---- the daemon importing a pack file ----
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 4500 + (process.pid % 300), BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'circuit-sim-pack-')), env = { ...process.env, CIRCUIT_SIM_PORT: String(PORT), CIRCUIT_SIM_DATA: DATA };
let daemon; const cmd = async (name, args = {}) => (await fetch(BASE + '/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, args }) })).json();
before(async () => { daemon = spawn(process.execPath, [path.join(ROOT, 'daemon.mjs')], { env, stdio: 'ignore' }); for (let i = 0; i < 50; i++) { try { if ((await (await fetch(BASE + '/api/ping')).json()).ok) return; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); } throw new Error('daemon did not start'); });
after(() => { daemon.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('daemon: import a pack file, use its sounds, describe a patch, remove it', async () => {
  const src = path.join(DATA, 'src'); fs.mkdirSync(path.join(src, 'patches'), { recursive: true }); fs.mkdirSync(path.join(src, 'samples'));
  const idx = { name: 'TestPack', product: 'circuit-tracks', version: '2.0', projects: [], patches: [], samples: [] };
  for (let i = 0; i < 128; i++) { fs.writeFileSync(path.join(src, 'patches', `patch_${i}.syx`), Buffer.from(sysex(makeRaw(`Patch ${i}`, { [A.octave]: i === 0 ? 62 : 64, [A.freq]: 40 + (i % 80) })))); idx.patches.push({ name: `Patch ${i}`, url: `patches/patch_${i}.syx` }); }
  for (let i = 0; i < 64; i++) { fs.writeFileSync(path.join(src, 'samples', `sample_${i}.wav`), wav(2400, 48000, 100 + i * 20)); idx.samples.push({ name: `Smp${i}`, url: `samples/sample_${i}.wav` }); }
  fs.writeFileSync(path.join(src, 'index.json'), JSON.stringify(idx));
  const file = path.join(DATA, 'test.circuittrackspack'); execFileSync('zip', ['-q', '-r', file, '.'], { cwd: src });
  assert.equal((await (await fetch(BASE + '/api/pack')).json()).name, null);
  assert.match((await cmd('import_pack', { file: path.join(DATA, 'nope.zip') })).error, /No such file/);
  fs.writeFileSync(path.join(DATA, 'junk.zip'), 'not a zip'); assert.match((await cmd('import_pack', { file: path.join(DATA, 'junk.zip') })).error, /Could not unzip/);
  const r = await cmd('import_pack', { file }); assert.match(r.result, /Imported pack "TestPack": 128 patches, 64 samples/);
  const st = await (await fetch(BASE + '/api/state')).json(); assert.equal(st.pack, 'TestPack');
  const pk = await (await fetch(BASE + '/api/pack')).json(); assert.equal(pk.patches.length, 128); assert.equal(pk.patches[5].length, 350); assert.equal(pk.sampleNames[7], 'Smp7');
  assert.equal((await fetch(BASE + pk.sampleUrls[3])).status, 200); assert.equal((await fetch(BASE + '/pack/index.json')).status, 404, 'only the samples are served');
  assert.match((await cmd('list_sounds')).result, /Imported pack "TestPack"[\s\S]*128 Patch 0, 129 Patch 1[\s\S]*255 Patch 127[\s\S]*Built-in synth patches[\s\S]*0 Saw Bass[\s\S]*0 Clean Kick 1[\s\S]*64 Smp0, 65 Smp1/);
  assert.match((await cmd('describe_patch', { patch: 131 })).result, /Patch 131: Patch 3: poly, keyboard octave \+0[\s\S]*filter LP 24 dB: frequency 43/);
  assert.match((await cmd('describe_patch', { patch: 0 })).result, /Patch 0: Saw Bass \(built-in\)/);
  await cmd('new_project', { name: 'p' });
  assert.match((await cmd('get_state')).result, /synth1: patch 128 Patch 0;.*octave -2[\s\S]*synth2: patch 160 Patch 32[\s\S]*drum1: sample 64 Smp0/, 'a new project starts on the pack sounds');
  assert.match((await cmd('press', { events: ['drum2', 'pad:20'] })).result, /DRUM 2/); assert.equal((await (await fetch(BASE + '/api/state')).json()).state.tracks[5].sample, 67, 'sample pads select pack samples');
  await cmd('press', { events: ['synth2', 'preset', 'pad:3'] }); assert.equal((await (await fetch(BASE + '/api/state')).json()).state.tracks[1].patch, 162, 'Preset View opens on the page of the current patch (page 2) and selects pack patches');
  await cmd('set_pattern', { track: 'synth1', steps: [{ step: 1, notes: ['C3'], gate: 4 }] }); await cmd('set_pattern', { track: 'drum1', drum: 'x---x---' });
  const out = (await cmd('render', { name: 'packed', format: 'wav' })).result; assert.ok(out.peakDb > -30 && out.nanSamples === 0); assert.ok(out.trackSharePct.synth1 > 1 && out.trackSharePct.drum1 > 1);
  assert.match((await cmd('remove_pack')).result, /Built-in sounds are back/); assert.equal((await (await fetch(BASE + '/api/state')).json()).pack, null);
  assert.match((await cmd('list_sounds')).result, /0 Saw Bass[\s\S]*0 Clean Kick 1/); assert.ok(fs.readdirSync(DATA).some(f => f.startsWith('pack.previous-')), 'the removed pack is kept aside');
  // an imported pack is still in use after the daemon restarts
  await cmd('import_pack', { file }); daemon.kill(); await new Promise(r => daemon.once('exit', r));
  daemon = spawn(process.execPath, [path.join(ROOT, 'daemon.mjs')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await (await fetch(BASE + '/api/ping')).json()).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); }
  assert.equal((await (await fetch(BASE + '/api/state')).json()).pack, 'TestPack'); assert.match((await cmd('list_sounds')).result, /128 Patch 0/);
  await cmd('remove_pack');
  // uploading the file from the page
  const up = await (await fetch(BASE + '/api/import-pack', { method: 'POST', body: fs.readFileSync(file) })).json(); assert.ok(up.ok, up.error); assert.equal((await (await fetch(BASE + '/api/state')).json()).pack, 'TestPack');
});

test('daemon: import single audio files as drum samples 64-127 without a pack; the built-in sounds stay the default', async () => {
  await cmd('remove_pack'); const st0 = await (await fetch(BASE + '/api/state')).json(); assert.equal(st0.pack, null);
  const f = path.join(DATA, 'my tone.wav'); fs.writeFileSync(f, wav(4800, 48000, 440));
  assert.match((await cmd('import_sample', { file: path.join(DATA, 'nope.wav') })).error, /No such file/);
  fs.writeFileSync(path.join(DATA, 'junk.wav'), 'not audio'); assert.match((await cmd('import_sample', { file: path.join(DATA, 'junk.wav') })).error, /Could not read that file as audio/);
  assert.match((await cmd('import_sample', { file: f })).result, /Sample "my tone" is drum sample 64 in "My samples"/);
  const st = await (await fetch(BASE + '/api/state')).json(); assert.equal(st.pack, 'My samples'); assert.ok(st.packRev > st0.packRev, 'pages are told to reload the bank');
  const pk = await (await fetch(BASE + '/api/pack')).json(); assert.equal(pk.userOnly, true); assert.equal(pk.sampleNames[0], 'my tone'); assert.equal((await fetch(BASE + pk.sampleUrls[0])).status, 200);
  assert.match((await cmd('list_sounds')).result, /64 my tone/);
  assert.match((await cmd('import_sample', { file: f, name: 'second' })).result, /drum sample 65/, 'the next free slot');
  assert.match((await cmd('import_sample', { file: f, slot: 64 })).error, /Slot 64 already holds "my tone"/); assert.match((await cmd('import_sample', { file: f, slot: 200 })).error, /64-127/);
  assert.match((await cmd('import_sample', { file: f, slot: 64, name: 'third', replace: true })).result, /"third" is drum sample 64/);
  await cmd('new_project', { name: 'q' });
  assert.match((await cmd('get_state')).result, /synth1: patch 0 Saw Bass[\s\S]*drum1: sample 0 Clean Kick 1/, 'a new project still starts on the built-in sounds');
  await cmd('press', { events: ['drum2', 'pad:20'] }); assert.equal((await (await fetch(BASE + '/api/state')).json()).state.tracks[5].sample, 3, 'sample pads still select built-in samples');
  await cmd('set_track', { track: 'drum1', sample: 64 }); await cmd('set_pattern', { track: 'drum1', drum: 'x---x---x---x---' });
  const a = (await cmd('render', { name: 'smp', format: 'wav' })).result; assert.ok(a.peakDb > -30 && a.nanSamples === 0);
  await cmd('set_track', { track: 'drum1', sample: 0 }); const b = (await cmd('render', { name: 'smp0', format: 'wav' })).result;
  assert.ok(a.bandsPct.sub < 1 && b.bandsPct.sub > 5, `the imported 440 Hz tone is played, not the built-in kick (sub ${a.bandsPct.sub}% against ${b.bandsPct.sub}%)`);
  const up = await (await fetch(BASE + '/api/import-sample?name=from%20page', { method: 'POST', body: fs.readFileSync(f) })).json(); assert.ok(up.ok, up.error); assert.match(up.result, /"from page" is drum sample 66/);
  await cmd('remove_pack'); assert.equal((await (await fetch(BASE + '/api/state')).json()).pack, null);
});
