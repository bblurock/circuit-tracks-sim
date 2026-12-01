// Integration tests: a real daemon on its own port and data folder, driven over HTTP and through the MCP server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 4191 + (process.pid % 200), BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'circuit-sim-test-')), env = { ...process.env, CIRCUIT_SIM_PORT: String(PORT), CIRCUIT_SIM_DATA: DATA };
let daemon;
const cmd = async (name, args = {}) => (await fetch(BASE + '/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, args }) })).json();
const state = async () => (await fetch(BASE + '/api/state')).json();
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const libHashes = () => Object.fromEntries(fs.readdirSync(path.join(ROOT, 'library')).map(f => [f, sha(path.join(ROOT, 'library', f))]));

before(async () => {
  daemon = spawn(process.execPath, [path.join(ROOT, 'daemon.mjs')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await (await fetch(BASE + '/api/ping')).json()).ok) return; } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('daemon did not start');
});
after(() => { daemon.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('library is listed, loadable and read-only; saving never overwrites', async () => {
  const before = libHashes();
  let s = await state();
  assert.ok(s.projects.library.some(p => p.name === 'paper-lantern') && s.projects.library.length >= 4); assert.deepEqual(s.projects.saved, []);
  assert.match((await cmd('list_projects')).result, /Library \(read-only\):[\s\S]*paper-lantern — 92 BPM, 20.9 s/);
  assert.ok((await cmd('load_project', { name: 'paper-lantern' })).ok);
  s = await state(); assert.equal(s.state.name, 'paper-lantern'); assert.equal(s.dirty, false);
  await cmd('set_project', { tempo: 100 }); assert.equal((await state()).dirty, true);
  // no name, a library name, and an existing saved name are all refused
  assert.match((await cmd('save_project', {})).error, /never overwritten/);
  assert.match((await cmd('save_project', { name: 'paper-lantern' })).error, /already exists/);
  assert.match((await cmd('save_project', { name: 'blue-city' })).error, /already exists/);
  assert.ok((await cmd('save_project', { name: 'my lantern', note: 'faster' })).ok);
  s = await state(); assert.equal(s.state.name, 'my lantern'); assert.equal(s.dirty, false);
  assert.deepEqual(s.projects.saved.map(p => [p.name, p.tempo, p.note]), [['my lantern', 100, 'faster']]);
  await cmd('set_project', { tempo: 60 });
  assert.match((await cmd('save_project', { name: 'my lantern' })).error, /already exists/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, 'projects', 'my lantern.json'), 'utf8')).tempo, 100, 'the saved file is untouched');
  assert.ok((await cmd('save_project', { name: 'my lantern 2' })).ok);
  assert.ok((await cmd('load_project', { name: 'my lantern' })).ok); assert.equal((await state()).state.tempo, 100);
  assert.match((await cmd('load_project', { name: 'nope' })).error, /No project "nope"\. Library: .*Saved: my lantern, my lantern 2/);
  assert.ok((await cmd('save_project', { name: '../evil' })).ok); // path characters are stripped, so this cannot leave the projects folder
  assert.ok(fs.existsSync(path.join(DATA, 'projects', 'evil.json')) && !fs.existsSync(path.join(DATA, 'evil.json')));
  assert.match((await cmd('save_project', { name: '///' })).error, /Name must contain/);
  assert.deepEqual(libHashes(), before, 'library files are byte-identical after all of this');
  assert.equal((await state()).projects.library.find(p => p.name === 'paper-lantern').tempo, 92);
});

test('an edited working copy is marked as edited, even after a restart, and the original can be restored', async () => {
  const before = libHashes();
  await cmd('load_project', { name: 'paper-lantern' }); assert.equal((await state()).dirty, false);
  await fetch(BASE + '/api/press', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [{ t: 'master', id: 'filter', v: 0.2 }] }) });
  let s = await state(); assert.equal(s.state.master.filter, -0.6); assert.equal(s.dirty, true);
  await new Promise(r => setTimeout(r, 450)); // let the working copy be written
  daemon.kill(); await new Promise(r => daemon.once('exit', r));
  daemon = spawn(process.execPath, [path.join(ROOT, 'daemon.mjs')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await (await fetch(BASE + '/api/ping')).json()).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); }
  s = await state(); assert.equal(s.state.name, 'paper-lantern'); assert.equal(s.state.master.filter, -0.6, 'the working copy survives'); assert.equal(s.dirty, true, 'and is still marked as edited');
  assert.deepEqual(libHashes(), before, 'the library file itself was never touched');
  await cmd('load_project', { name: 'paper-lantern' }); s = await state(); assert.equal(s.state.master.filter, 0); assert.equal(s.dirty, false);
  await cmd('new_project', { name: 'scratch' }); assert.equal((await state()).dirty, false, 'a project with no stored original is not "edited"');
});

test('commands, batch errors, press effects and the state stream', async () => {
  assert.ok((await cmd('new_project', { name: 't', tempo: 108, root: 'A' })).ok);
  assert.equal((await cmd('nope')).ok, false);
  assert.match((await cmd('set_project', { tempo: 999 })).error, /40-240/);
  const b = await cmd('batch', { commands: [{ name: 'set_pattern', args: { track: 'drum1', drum: 'x---x---x---x---' } }, { name: 'set_step', args: { track: 'synth1', step: 99, notes: ['A2'] } }, { name: 'set_track', args: { track: 'drum1', level: 90 } }] });
  assert.match(b.result, /set_pattern: OK drum1[\s\S]*set_step: ERROR Step must be 1-32[\s\S]*set_track: OK/);
  assert.match((await cmd('get_state')).result, /108 BPM[\s\S]*drum1: sample 0 Clean Kick 1; level 90[\s\S]*x--- x--- x--- x---/);
  assert.match((await cmd('list_sounds')).result, /Fifth Keys[\s\S]*Clean Kick 1[\s\S]*Natural Minor[\s\S]*Small Chamber[\s\S]*Slapback Fast/);
  assert.match((await cmd('press', { events: ['drum2', 'pad:19', 'pad:5', 'velocity', 'pad:5'] })).result, /DRUM 2 · VELOCITY · STEP 5 · 96/);
  assert.match((await cmd('press', { events: ['bogus'] })).error, /Cannot parse/);
  assert.match((await cmd('get_grid')).result, /DRUM 2 · VELOCITY/);
  assert.match((await cmd('transport', { action: 'play' })).result, /No browser page is connected/);
  assert.equal((await state()).panel.playing, true); await cmd('transport', { action: 'stop' });
  // the page's own presses get their audio effects back in the response
  const r = await (await fetch(BASE + '/api/press', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [{ t: 'button', id: 'synth1', down: true }, { t: 'pad', n: 25, down: true, vel: 100 }] }) })).json();
  assert.equal(r.fx[0].fx, 'noteOn'); assert.equal(r.fx[0].midi, 45); // A2 on the default bass patch
  // server-sent events: a snapshot on connect, another after a change
  const res = await fetch(BASE + '/api/events'), reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
  const next = async () => { for (;;) { const i = buf.indexOf('\n\n'); if (i >= 0) { const m = JSON.parse(buf.slice(5, i)); buf = buf.slice(i + 2); return m; } const { value } = await reader.read(); buf += dec.decode(value); } };
  const first = await next(); assert.equal(first.type, 'state');
  await cmd('set_project', { tempo: 111 }); const second = await next();
  assert.equal(second.state.tempo, 111); assert.equal(second.rev, first.rev + 1); await reader.cancel();
});

test('render writes into the data folder and is downloadable; nothing else is', async () => {
  await cmd('new_project', { name: 'r' }); await cmd('set_pattern', { track: 'drum1', drum: 'x---x---x---x---' });
  const r = (await cmd('render', { name: 'clip', format: 'wav', bits: 16 })).result;
  assert.equal(r.file, path.join(DATA, 'exports', 'clip.wav')); assert.equal(r.seconds, 2); assert.equal(r.sampleRate, 44100); assert.ok(r.seam.ok);
  const dl = await fetch(BASE + '/exports/clip.wav'); assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'audio/wav'); assert.equal((await dl.arrayBuffer()).byteLength, r.bytes);
  assert.match((await cmd('render', { format: 'mp3' })).error, /flac or wav/);
  for (const p of ['/exports/../daemon.mjs', '/exports/%2e%2e/projects/_current.json', '/projects/_current.json', '/daemon.mjs', '/library/blue-city.json', '/package.json'])
    assert.equal((await fetch(BASE + p)).status, 404, p);
  for (const p of ['/', '/ui/app.js', '/core/panel.js', '/dsp/engine.js']) assert.equal((await fetch(BASE + p)).status, 200, p);
});

test('focus_bar (simulator addition): lock every track on one bar, loop it for audition without changing the project', async () => {
  await cmd('new_project', { name: 'bars' });
  await cmd('set_pattern', { track: 'drum1', pattern: 1, drum: 'x---x---x---x---' }); await cmd('set_pattern', { track: 'drum1', pattern: 3, drum: 'x-x-x-x-x-x-x-x-' });
  await cmd('set_pattern', { track: 'synth1', pattern: 3, steps: [{ step: 2, notes: ['C3'] }] }); await cmd('set_chain', { track: 'drum1', from: 1, to: 4 }); await cmd('set_chain', { track: 'synth1', from: 1, to: 4 });
  const before = JSON.stringify((await (await fetch(BASE + '/api/state')).json()).state);
  assert.match((await cmd('focus_bar', { loop: true })).error, /Choose a bar first/);
  assert.match((await cmd('focus_bar', { bar: 9 })).error, /1-8/);
  assert.match((await cmd('focus_bar', { bar: 3 })).result, /Showing and editing bar 3 on all tracks\.$/);
  let st = await (await fetch(BASE + '/api/state')).json(); assert.equal(st.panel.viewLock, true); assert.deepEqual(st.panel.viewPat, Array(8).fill(2)); assert.equal(st.panel.focusLoop, null);
  // what is shown and edited is bar 3: the grid of Drum 1 shows its eight hits, and a step pressed there lands in pattern 3
  await cmd('press', { events: ['drum1', 'pad:2'] }); st = await (await fetch(BASE + '/api/state')).json();
  assert.ok(st.state.tracks[4].patterns[2].steps[1], 'the edit went to pattern 3'); assert.equal(st.state.tracks[4].patterns[0].steps[1], null);
  await cmd('press', { events: ['pad:2'] }); // take it out again
  assert.match((await cmd('focus_bar', { loop: true })).result, /looping bar 3 in the page \(the project is not changed\)/);
  st = await (await fetch(BASE + '/api/state')).json(); assert.equal(st.panel.focusLoop, 2);
  assert.equal(JSON.stringify(st.state), before, 'the project itself is untouched: chains still 1-4'); assert.deepEqual(st.state.tracks[4].chain, [0, 3]);
  await cmd('focus_bar', { bar: 1 }); assert.equal((await (await fetch(BASE + '/api/state')).json()).panel.focusLoop, 0, 'the loop follows the chosen bar');
  const r = (await cmd('render', { name: 'bars', format: 'wav' })).result; assert.ok(Math.abs(r.seconds - 8) < 0.01, `export is the whole 4-bar chain (${r.seconds} s), not the looped bar`);
  assert.match((await cmd('focus_bar', { bar: null })).result, /Following playback/); st = await (await fetch(BASE + '/api/state')).json();
  assert.equal(st.panel.viewLock, false); assert.equal(st.panel.focusLoop, null); assert.equal(JSON.stringify(st.state), before);
});

test('only local pages may call the daemon', async () => {
  const post = h => fetch(BASE + '/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: '{"name":"get_state"}' });
  assert.equal((await post({ Origin: 'http://evil.example' })).status, 403);
  assert.equal((await post({ Origin: `http://localhost:${PORT}` })).status, 200);
  const raw = await new Promise(res => { const s = spawn('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: evil.example', BASE + '/api/state']); let o = ''; s.stdout.on('data', d => { o += d; }); s.on('close', () => res(o)); });
  assert.equal(raw, '403');
});

test('MCP server: handshake, tool list, calls in order, errors', async () => {
  const p = spawn(process.execPath, [path.join(ROOT, 'mcp.mjs')], { env, stdio: ['pipe', 'pipe', 'inherit'] }), rl = readline.createInterface({ input: p.stdout }), wait = new Map(); let id = 0;
  rl.on('line', l => { const j = JSON.parse(l); wait.get(j.id)?.(j); });
  const rpc = (method, params) => new Promise(res => { const i = ++id; wait.set(i, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(init.result.protocolVersion, '2025-06-18'); assert.equal(init.result.serverInfo.name, 'circuit-sim');
  p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const tools = (await rpc('tools/list')).result.tools, names = tools.map(t => t.name);
  for (const n of ['get_state', 'list_sounds', 'new_project', 'set_project', 'set_pattern', 'set_step', 'set_automation', 'set_track', 'set_fx', 'set_sidechain', 'set_master', 'set_chain', 'copy_pattern', 'scene', 'press', 'get_grid', 'transport', 'render', 'list_projects', 'save_project', 'load_project', 'batch']) assert.ok(names.includes(n), n);
  for (const t of tools) { assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.length > 20); }
  // fired without waiting: must still run in order
  const calls = [rpc('tools/call', { name: 'new_project', arguments: { name: 'mcp', tempo: 77 } }), rpc('tools/call', { name: 'set_pattern', arguments: { track: 'synth1', steps: [{ step: 1, notes: ['C3', 'F#3'] }] } }), rpc('tools/call', { name: 'get_state', arguments: {} })];
  const [, sp, gs] = await Promise.all(calls);
  assert.match(sp.result.content[0].text, /F#3 is not in C Natural Minor; it will sound as G3/);
  assert.match(gs.result.content[0].text, /Project "mcp": 77 BPM[\s\S]*1:C3\+G3/);
  const bad = await rpc('tools/call', { name: 'set_fx', arguments: { reverb: 99 } }); assert.equal(bad.result.isError, true); assert.match(bad.result.content[0].text, /Reverb preset 1-8/);
  assert.equal((await rpc('nope/method')).error.code, -32601); assert.deepEqual((await rpc('ping')).result, {});
  p.kill();
});
