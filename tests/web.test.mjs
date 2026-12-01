// The browser-only demo: the shared command host on an in-memory store, the WAV encoder, and the static build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHost, summarize } from '../core/host.js';
import { renderPcm, wavData } from '../dsp/offline.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'library', name + '.json'), 'utf8'));

function memoryHost() {
  const library = new Map([['paper-lantern', lib('paper-lantern')]]), saved = new Map(), slots = new Map(), msgs = [];
  let current = null;
  const store = {
    loadCurrent: () => current, saveCurrent: c => { current = c; },
    slotExists: i => slots.has(i), readSlot: i => structuredClone(slots.get(i)), writeSlot: (i, s) => slots.set(i, structuredClone(s)), deleteSlot: i => slots.delete(i),
    listProjects: () => ({ library: [...library].map(([n, s]) => summarize(n, s)), saved: [...saved].map(([n, s]) => summarize(n, s)) }),
    readProject: n => structuredClone(saved.get(n) ?? library.get(n) ?? null), writeProject: (n, s) => saved.set(n, structuredClone(s)),
    originalJson: n => { const s = saved.get(n) ?? library.get(n); return s ? JSON.stringify(s) : null; },
  };
  return { h: createHost({ store, emit: m => msgs.push(m) }), msgs, saved, slots };
}

test('the command host runs without Node storage: load, edit (marked edited), save as new, never overwrite', () => {
  const { h, msgs, saved } = memoryHost();
  assert.match(h.run('load_project', { name: 'paper-lantern' }), /Loaded "paper-lantern"/);
  assert.equal(h.snapshot().dirty, false);
  h.run('set_project', { tempo: 100 }); assert.equal(h.snapshot().dirty, true);
  assert.match(h.run('save_project', { name: 'mine' }), /Saved as new project "mine"/); assert.equal(saved.get('mine').tempo, 100);
  assert.throws(() => h.run('save_project', { name: 'paper-lantern' }), /already exists/);
  assert.ok(msgs.some(m => m.type === 'state') && msgs.some(m => m.type === 'fx'));
  assert.throws(() => h.run('render', {}), /Unknown command/); // Node-only commands are not part of the shared host
});

test('the command host: panel presses, device slots and focus_bar work the same as in the daemon', () => {
  const { h, slots } = memoryHost();
  h.run('load_project', { name: 'paper-lantern' });
  const fx = h.press([{ t: 'button', id: 'play', down: true }, { t: 'button', id: 'play', down: false }]);
  assert.ok(fx.some(f => f.fx === 'play')); assert.equal(h.panel.playing, true);
  h.press([{ t: 'button', id: 'save', down: true }, { t: 'button', id: 'save', down: false }, { t: 'button', id: 'save', down: true }, { t: 'button', id: 'save', down: false }]);
  assert.equal(slots.size, 1);
  assert.match(h.run('focus_bar', { bar: 2, loop: true }), /looping bar 2/); assert.equal(h.snapshot().dirty, false);
});

test('wavData writes standard 16- and 24-bit PCM, negative samples included', () => {
  const L = Float32Array.from([0, 0.5, -0.5, -1, 1]), R = Float32Array.from([0.25, -0.25, 0, 0.1, -0.1]);
  for (const bits of [16, 24]) {
    const b = wavData(L, R, 44100, bits), v = new DataView(b.buffer), bps = bits / 8, max = 2 ** (bits - 1) - 1;
    assert.equal(String.fromCharCode(...b.slice(0, 4)), 'RIFF'); assert.equal(v.getUint16(34, true), bits); assert.equal(b.length, 44 + L.length * 2 * bps);
    const at = (i, ch) => { const p = 44 + (i * 2 + ch) * bps; return bits === 16 ? v.getInt16(p, true) : (v.getUint8(p) | v.getUint8(p + 1) << 8 | v.getInt8(p + 2) << 16); };
    L.forEach((x, i) => assert.equal(at(i, 0), Math.round(x * max))); R.forEach((x, i) => assert.equal(at(i, 1), Math.round(x * max)));
  }
  const pcm = renderPcm(lib('paper-lantern'), { beats: 2 }); assert.ok(pcm.L.some(x => x !== 0));
});

test('the web build is static: no Node modules reach the page, and it talks to the in-page host', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-web.mjs')], { stdio: 'pipe' });
  const dist = path.join(ROOT, 'dist'), files = fs.readdirSync(dist, { recursive: true }).filter(f => f.endsWith('.js'));
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(dist, f), 'utf8'), /from ['"]node:|require\(/, f);
  assert.match(fs.readFileSync(path.join(dist, 'ui', 'transport.js'), 'utf8'), /transport-web\.js/);
  const names = JSON.parse(fs.readFileSync(path.join(dist, 'library', 'index.json'), 'utf8'));
  assert.ok(names.includes('first-light')); for (const n of names) assert.ok(fs.existsSync(path.join(dist, 'library', n + '.json')));
  assert.ok(fs.existsSync(path.join(dist, 'index.html')) && fs.existsSync(path.join(dist, '_headers')));
  // the repository's own page still talks to the daemon
  assert.match(fs.readFileSync(path.join(ROOT, 'ui', 'transport.js'), 'utf8'), /\/api\/press/);
});
