// Local daemon: owns the project state, serves the web UI, and exposes every command over HTTP.
// The web page and the MCP server are both clients of this process. Binds to 127.0.0.1 only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from './core/model.js';
import { TRACKS } from './core/model.js';
import { SCALES, noteName } from './core/scales.js';
import { newPanel, press, gridText, BUTTONS } from './core/panel.js';
import { cycleBeats } from './core/sequencer.js';
import { PATCHES, PATCH_COUNT } from './dsp/patches.js';
import { SAMPLE_NAMES } from './dsp/drums.js';
import { renderToFile } from './render.mjs';
import { execFileSync } from 'node:child_process';
import { detectPitch, useBank, parseWav } from './dsp/bank.js';
import { describePatch } from './dsp/novation.js';
import { checkProject, report } from './check.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const PORT = Number(process.env.CIRCUIT_SIM_PORT) || 4180;
// library/ holds the read-only projects shipped with the simulator. Everything the user saves goes to the local
// data folder and is never overwritten: a save needs a name that is not in use.
const DATA = process.env.CIRCUIT_SIM_DATA || ROOT, LIB = path.join(ROOT, 'library');
const PROJ = path.join(DATA, 'projects'), EXPORTS = path.join(DATA, 'exports'), CURRENT = path.join(PROJ, '_current.json');
fs.mkdirSync(PROJ, { recursive: true }); fs.mkdirSync(EXPORTS, { recursive: true });

// ---------- imported sound pack (local only) ----------
// A .circuittrackspack file is a zip: index.json, patches/patch_N.syx (128), samples/sample_N.wav (64), projects/.
// It is unpacked into the local data folder, never into the repository; nothing from it is redistributed.
const PACK = path.join(DATA, 'pack');
let pack = null, packRev = 0; // {name, patches:[byte arrays], sampleNames, sampleUrls, userOnly}; packRev counts changes so pages reload the bank
function loadPack() {
  pack = null; useBank(null); packRev++;
  const idxFile = path.join(PACK, 'index.json'); if (!fs.existsSync(idxFile)) return null;
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')), inside = u => { const f = path.resolve(PACK, String(u)); if (!f.startsWith(PACK + path.sep)) throw new Error('Pack index points outside the pack'); return f; };
  const patches = (idx.patches || []).slice(0, 128).map(p => { try { return Array.from(fs.readFileSync(inside(p.url))); } catch { return null; } });
  const samples = [], sampleSr = [], sampleUrls = [], sampleRoots = [];
  (idx.samples || []).slice(0, 64).forEach((sm, i) => { try { const w = parseWav(fs.readFileSync(inside(sm.url))); samples[i] = w.data; sampleSr[i] = w.sr; sampleUrls[i] = '/pack/' + String(sm.url).replace(/^\/+/, ''); sampleRoots[i] = sm.root !== undefined ? sm.root : idx.userOnly ? detectPitch(w.data, w.sr) : null; } catch { samples[i] = null; } });
  const sampleNames = (idx.samples || []).slice(0, 64).map(x => String(x?.name || '').slice(0, 40)), userOnly = !!idx.userOnly;
  useBank({ name: idx.name, patches, samples, sampleSr, sampleNames, sampleRoots, userOnly });
  pack = { name: String(idx.name || 'pack').slice(0, 60), patches, sampleNames, sampleUrls, sampleRoots, userOnly };
  return pack;
}
function importPack(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`No such file: ${file}`);
  const tmp = path.join(DATA, `pack.incoming-${Date.now()}`); fs.mkdirSync(tmp, { recursive: true });
  try { execFileSync('unzip', ['-q', '-o', file, '-d', tmp], { stdio: 'pipe' }); } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Could not unzip the pack: ' + String(e.stderr || e.message).slice(0, 200)); }
  if (!fs.existsSync(path.join(tmp, 'index.json'))) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Not a Circuit Tracks pack: no index.json inside'); }
  if (fs.existsSync(PACK)) fs.renameSync(PACK, path.join(DATA, `pack.previous-${Date.now()}`)); // the previous pack is kept aside, not deleted
  fs.renameSync(tmp, PACK); loadPack(); send({ type: 'pack' });
  return `Imported pack "${pack.name}": ${pack.patches.filter(Boolean).length} patches, ${pack.sampleUrls.filter(Boolean).length} samples. It is stored locally and is not part of the repository.`;
}
// One audio file becomes one drum sample (numbers 64-127). Without a pack, a local bank "My samples" is started for it;
// with a pack, the sample goes into a free slot of that pack. Converted to 16-bit mono 44.1 kHz with ffmpeg, 30 s at most.
function importSample(file, a = {}) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`No such file: ${file}`);
  const idxFile = path.join(PACK, 'index.json'), idx = fs.existsSync(idxFile) ? JSON.parse(fs.readFileSync(idxFile, 'utf8')) : { name: 'My samples', userOnly: true, patches: [], samples: [] };
  idx.samples = Array.from({ length: 64 }, (_, i) => idx.samples?.[i] ?? null);
  let slot = a.slot == null ? idx.samples.findIndex(x => !x?.url) : Math.round(Number(a.slot)) - 64;
  if (a.slot == null && slot < 0) throw new Error('All 64 sample slots (64-127) are in use: name a slot and pass replace:true to put the sample there');
  if (!(slot >= 0 && slot < 64)) throw new Error('slot must be 64-127');
  if (idx.samples[slot]?.url && !a.replace) throw new Error(`Slot ${slot + 64} already holds "${idx.samples[slot].name || 'a sample'}": pass replace:true, or leave slot out to use a free one`);
  fs.mkdirSync(path.join(PACK, 'samples'), { recursive: true });
  const rel = `samples/user_${slot}_${Date.now()}.wav`; // a replaced file is left where it is, not deleted
  try { execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-t', '30', '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', path.join(PACK, rel)], { stdio: 'pipe' }); }
  catch (e) { throw new Error('Could not read that file as audio: ' + String(e.stderr || e.message).trim().split('\n').pop().slice(0, 160)); }
  const name = String(a.name || path.basename(file).replace(/\.[^.]+$/, '')).slice(0, 40), w = parseWav(fs.readFileSync(path.join(PACK, rel))), root = detectPitch(w.data, w.sr);
  idx.samples[slot] = { name, url: rel, root }; // root: the note it sounds at (null = no clear pitch), used when it is played as a sample instrument
  fs.writeFileSync(idxFile, JSON.stringify(idx)); loadPack(); send({ type: 'pack' });
  return `Sample "${name}" is drum sample ${slot + 64} in "${pack.name}"${root != null ? ` (pitch detected: ${noteName(Math.round(root))})` : ' (no clear pitch detected)'}. It is stored locally and is not part of the repository.`;
}
try { loadPack(); } catch (e) { console.error('The imported pack could not be loaded:', e.message); } // an imported pack stays in use across restarts

let state = M.newProject(), panel = newPanel(), rev = 0;
try { const j = JSON.parse(fs.readFileSync(CURRENT, 'utf8')); if (j.state?.version === 1) { state = j.state; panel = { ...newPanel(), track: j.panel?.track ?? 0, slot: j.panel?.slot ?? 0 }; } } catch { /* first run */ }

const clients = new Set();
const slotFile = i => path.join(PROJ, `slot-${String(i + 1).padStart(2, '0')}.json`);
const slots = () => Array.from({ length: 64 }, (_, i) => fs.existsSync(slotFile(i)));
// "Edited" means the working copy differs from the stored project of the same name (library or saved). It is worked
// out from the file itself, so it is still right after the daemon restarts with an edited working copy.
const origCache = new Map();
function originalJson(name) {
  const f = projectFile(name); if (!f) return null;
  const m = fs.statSync(f).mtimeMs, c = origCache.get(f); if (c && c.m === m) return c.json;
  const json = JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8'))); origCache.set(f, { m, json }); return json;
}
function isDirty() { let o = null; try { o = originalJson(safeName(state.name)); } catch { /* unnamed */ } return o !== null && JSON.stringify(state) !== o; }
const snapshot = () => ({ rev, state, panel, slots: slots(), projects: listProjects(), dirty: isDirty(), pack: pack ? pack.name : null, packRev });
function send(obj) { const msg = `data: ${JSON.stringify(obj)}\n\n`; for (const c of clients) c.write(msg); }
let saveTimer = null;
function changed() { rev++; send({ type: 'state', ...snapshot() }); clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFileSync(CURRENT, JSON.stringify({ state, panel })), 300); }
let projectCache = null;
function listProjects() {
  // rebuilt whenever either folder changes on disk (files added by hand included)
  const stamp = [LIB, PROJ].map(d => fs.existsSync(d) ? fs.statSync(d).mtimeMs : 0).join(':');
  if (projectCache && projectCache.stamp === stamp) return projectCache;
  const read = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_') && !/^slot-\d+\.json$/.test(f)).sort().map(f => {
    try { const st = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), beats = cycleBeats(st); return { name: f.slice(0, -5), tempo: st.tempo, beats, seconds: +(beats * 60 / st.tempo).toFixed(1), note: st.note || '' }; } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)) : [];
  return projectCache = { library: read(LIB), saved: read(PROJ), stamp };
}
const projectFile = name => { for (const d of [PROJ, LIB]) { const f = path.join(d, name + '.json'); if (fs.existsSync(f)) return f; } return null; };
const safeName = n => { const s = String(n || '').replace(/[^\w\- ]/g, '').trim().slice(0, 60); if (!s) throw new Error('Name must contain letters, digits, spaces, - or _'); return s; };

// Parse the compact press notation used by the MCP tool.
function parseEvents(list) {
  const out = [];
  for (const raw of [].concat(list)) {
    if (raw && typeof raw === 'object') { out.push(raw); continue; }
    let s = String(raw).trim().toLowerCase(), mode = 'tap';
    const m = /^(hold|release):(.*)$/.exec(s); if (m) { mode = m[1]; s = m[2]; }
    let ev;
    const kv = /^(knob|master):([a-z0-9]+)=([\d.]+)$/.exec(s);
    if (kv) { out.push(kv[1] === 'knob' ? { t: 'knob', n: +kv[2], v: +kv[3] } : { t: 'master', id: kv[2], v: +kv[3] }); continue; }
    const pm = /^pad:(\d+)$/.exec(s);
    if (pm) ev = { t: 'pad', n: +pm[1] }; else if (BUTTONS.includes(s)) ev = { t: 'button', id: s };
    else throw new Error(`Cannot parse "${raw}". Use a button name (${BUTTONS.join(', ')}), pad:N, hold:<x>, release:<x>, knob:N=0..1, master:filter=0..1, master:volume=0..1`);
    // an explicit hold ... release pair is a long press; a plain name is a short tap
    if (mode !== 'release') out.push({ ...ev, down: true }); if (mode !== 'hold') out.push({ ...ev, down: false, ...(mode === 'release' ? { long: true } : {}) });
  }
  return out;
}
function doFx(fx, exclude) {
  const audio = [];
  for (const f of fx) {
    if (f.fx === 'save') { fs.writeFileSync(slotFile(f.slot), JSON.stringify(state)); }
    else if (f.fx === 'deleteSlot') { // Clear + the current project pad (UG p95). The file is moved aside, not destroyed.
      if (fs.existsSync(slotFile(f.slot))) { const bin = path.join(PROJ, '.deleted'); fs.mkdirSync(bin, { recursive: true }); fs.renameSync(slotFile(f.slot), path.join(bin, `slot-${String(f.slot + 1).padStart(2, '0')}-${Date.now()}.json`)); }
      state = M.newProject(`slot ${f.slot + 1}`); panel.playing = false; audio.push({ fx: 'stop' });
    }
    else if (f.fx === 'load') { if (fs.existsSync(slotFile(f.slot))) { state = JSON.parse(fs.readFileSync(slotFile(f.slot), 'utf8')); } else { state = M.newProject(`slot ${f.slot + 1}`); } panel.playing = false; audio.push({ fx: 'stop' }); }
    else audio.push(f);
  }
  return audio;
}
const withWarnings = (text, w) => w?.length ? `${text}\nWarnings:\n- ${w.join('\n- ')}` : text;

const COMMANDS = {
  get_state: () => M.describe(state, PATCHES, SAMPLE_NAMES) + `\nLoop length: ${cycleBeats(state)} beats (${+(cycleBeats(state) * 60 / state.tempo).toFixed(2)} s). Browser pages connected: ${clients.size}. Panel: track ${TRACKS[panel.track].id}, view ${panel.view}${panel.playing ? ', playing' : ''}.`,
  get_grid: () => gridText(state, panel),
  list_sounds: () => [
    ...(pack ? [`Imported pack "${pack.name}" (patches 128-255 decoded from its files, samples 64-127 played as they are): ` + PATCHES.slice(128).map((p, i) => `${128 + i} ${p.name}`).join(', ')] : []),
    `Built-in synth patches (${PATCH_COUNT} authored; slots repeat): ` + PATCHES.slice(0, 17).map((p, i) => `${i} ${p.name}`).join(', ') + ' | ' + PATCHES.slice(32, 49).map((p, i) => `${32 + i} ${p.name}`).join(', '),
    'Patches 0-16 are monophonic basses/leads (16 = Stab Bass, set from a recording), 32-48 polyphonic keys/plucks/pads (48 = Fifth Keys: each key sounds its note plus the fifth above).',
    'Synth macros 1-8: Oscillator, Oscillator Mod, Amp Envelope, Filter Envelope, Filter Frequency, Resonance, Modulation, FX (0..1).',
    (pack ? 'Drum samples (0-63 built-in, 64-127 from the pack): ' : 'Drum samples: ') + SAMPLE_NAMES.map((n, i) => `${i} ${n}`).join(', '),
    'Drum macros: 2 Pitch (0.5 = original), 4 Decay (1 = full length), 6 Distortion, 8 EQ (0.5 = flat, lower = darker, higher = thinner).',
    'Scales: ' + SCALES.map(s => s.name).join(', '),
    'Reverb presets 1-8: ' + M.REVERBS.join(', '), 'Delay presets 1-16: ' + M.DELAYS.join(', '),
    'Side chain presets 0 (off) - 7 (deepest). Rates: ' + M.RATES.map(r => r.name).join(', ') + '. Directions: ' + M.DIRS.join(', '),
  ].join('\n'),
  new_project: a => { state = M.usePackDefaults(M.newProject(a.name || 'untitled')); panel = newPanel(); if (Object.keys(a).length) M.setProject(state, a); send({ type: 'fx', fx: [{ fx: 'stop' }] }); return 'New empty project.'; },
  set_project: a => { M.setProject(state, a); return `OK: ${state.tempo} BPM, swing ${state.swing}, root ${state.root}, ${SCALES[state.scale].name}`; },
  set_pattern: a => { const w = M.setPattern(state, a); return withWarnings(`OK ${TRACKS[M.trackIndex(a.track)].id}: ` + M.describePattern(state, M.trackIndex(a.track), (a.pattern ?? state.tracks[M.trackIndex(a.track)].chain[0] + 1) - 1), w); },
  set_step: a => withWarnings('OK', M.setStep(state, a)),
  set_automation: a => { M.setAutomation(state, a); return 'OK'; },
  set_track: a => { M.setTrack(state, a); return 'OK'; },
  set_fx: a => { M.setFx(state, a); return `OK: reverb ${M.REVERBS[state.fx.reverb]}, delay ${M.DELAYS[state.fx.delay]}`; },
  set_sidechain: a => { M.setSidechain(state, a); return 'OK'; },
  set_master: a => { M.setMaster(state, a); return 'OK'; },
  set_chain: a => { M.setChain(state, a); state.sceneChain = null; return 'OK'; },
  copy_pattern: a => { M.copyPattern(state, a); return 'OK'; },
  scene: a => { if (a.store) M.storeScene(state, a.store); if (a.clear) M.clearScene(state, a.clear); if (a.select || a.from) M.selectScene(state, { scene: a.select, from: a.from, to: a.to }); return `OK. Loop length now ${cycleBeats(state)} beats.`; },
  press: a => { const audio = []; for (const ev of parseEvents(a.events)) audio.push(...doFx(press(state, panel, ev))); if (audio.length) send({ type: 'fx', fx: audio }); return gridText(state, panel); },
  // SIMULATOR ADDITION (the device has no such control): look at / edit one bar on all tracks at once, and optionally
  // loop just that bar for audition. The view uses View Lock; the loop is a playback override in the page and leaves
  // the project (chains, scenes, export) untouched.
  focus_bar: a => {
    const loopWas = panel.focusLoop;
    if (a.bar === null || a.bar === 0 || a.follow) { panel.viewLock = false; panel.viewPat = null; panel.focusLoop = null; }
    else {
      if (a.bar != null) { const b = Math.round(Number(a.bar)); if (!(b >= 1 && b <= 8)) throw new Error('bar must be 1-8 (or null to follow playback again)'); panel.viewLock = true; panel.viewPat = state.tracks.map(() => b - 1); if (panel.focusLoop != null) panel.focusLoop = b - 1; }
      if (a.loop != null) { if (!a.loop) panel.focusLoop = null; else { const b = panel.viewLock && panel.viewPat ? panel.viewPat[panel.track] : null; if (b == null) throw new Error('Choose a bar first (bar: 1-8), then loop it'); panel.focusLoop = b; } }
    }
    changed();
    // while playing, take effect at once; a project that plays a scene chain has to start again to leave or re-enter it
    if (panel.playing && panel.focusLoop !== loopWas) send({ type: 'fx', fx: state.sceneChain ? [{ fx: 'play', restart: true }] : TRACKS.map((_, i) => ({ fx: 'switchNow', track: i })) });
    const b = panel.viewLock && panel.viewPat ? panel.viewPat[panel.track] + 1 : null;
    return b == null ? 'Following playback; no bar is locked or looped.' : `Showing and editing bar ${b} on all tracks${panel.focusLoop != null ? `, and looping bar ${panel.focusLoop + 1} in the page (the project is not changed)` : ''}.`;
  },
  transport: a => {
    if (!['play', 'stop'].includes(a.action)) throw new Error('action must be "play" or "stop"');
    panel.playing = a.action === 'play'; send({ type: 'fx', fx: [panel.playing ? { fx: 'play', restart: true } : { fx: 'stop' }] });
    return clients.size ? `${a.action} sent to ${clients.size} browser page(s). Audio starts only after the user has clicked once in the page (browser autoplay rule).` : `No browser page is connected, so nothing will sound. Open http://localhost:${PORT} first.`;
  },
  render: a => {
    const fmt = a.format || 'flac', name = safeName(a.name || state.name), file = path.join(EXPORTS, `${name}.${fmt}`);
    if (!['flac', 'wav'].includes(fmt)) throw new Error('format must be flac or wav');
    const out = renderToFile(state, { file, format: fmt, bits: a.bits === 16 ? 16 : 24, loop: a.loop !== false, beats: a.beats, tail: a.tail ?? 2, lufs: a.lufs });
    // every render also runs the project checker, so problems surface without anyone asking
    const found = checkProject(state).filter(f => f.level !== 'info'); out.check = found.length ? found.map(f => `${f.level} ${f.track} ${f.text}${f.count > 1 ? ` (+${f.count - 1})` : ''}`.trim()) : 'no errors or warnings';
    return out;
  },
  import_pack: a => { if (!a.file) throw new Error('Give the path of a .circuittrackspack file'); return importPack(path.resolve(String(a.file))); },
  import_sample: a => { if (!a.file) throw new Error('Give the path of an audio file'); const r = importSample(path.resolve(String(a.file)), a); changed(); return r; },
  remove_pack: () => { if (!fs.existsSync(PACK)) return 'No pack is imported.'; fs.renameSync(PACK, path.join(DATA, `pack.previous-${Date.now()}`)); loadPack(); send({ type: 'pack' }); return 'Pack removed (kept aside in the data folder). Built-in sounds are back.'; },
  describe_patch: a => { const i = a.patch ?? state.tracks[M.trackIndex(a.track ?? 'synth1')].patch, p = PATCHES[i]; if (!p) throw new Error(`Patch 0-${PATCHES.length - 1}`); return p.novation ? `Patch ${i}: ` + describePatch(p.raw) : `Patch ${i}: ${p.name} (built-in). ` + JSON.stringify(Object.fromEntries(Object.entries(p).filter(([k, v]) => typeof v !== 'function' && k !== 'raw'))); },
  check_project: a => report(checkProject(state, { render: a.render !== false })),
  list_projects: () => { const p = listProjects(), row = x => `  ${x.name} — ${x.tempo} BPM, ${x.seconds} s${x.note ? ' — ' + x.note : ''}`; return `Library (read-only):\n${p.library.map(row).join('\n') || '  (none)'}\nSaved (local):\n${p.saved.map(row).join('\n') || '  (none)'}\nCurrent: "${state.name}"`; },
  save_project: a => {
    if (!a.name) throw new Error('Give a new name. Projects are never overwritten; every save creates a new project.');
    const name = safeName(a.name);
    if (projectFile(name)) throw new Error(`"${name}" already exists. Projects are never overwritten: choose a name that is not in use.`);
    state.name = name; if (a.note != null) state.note = String(a.note).slice(0, 400);
    fs.writeFileSync(path.join(PROJ, name + '.json'), JSON.stringify(state), { flag: 'wx' }); projectCache = null;
    return `Saved as new project "${name}".`;
  },
  load_project: a => {
    const f = projectFile(safeName(a.name)), p = listProjects();
    if (!f) throw new Error(`No project "${a.name}". Library: ${p.library.map(x => x.name).join(', ') || 'none'}. Saved: ${p.saved.map(x => x.name).join(', ') || 'none'}`);
    state = JSON.parse(fs.readFileSync(f, 'utf8')); panel = { ...newPanel(), slot: panel.slot }; send({ type: 'fx', fx: [{ fx: 'stop' }] });
    const other = state.pack && pack && pack.name !== state.pack ? `\nNote: this project was made with the pack "${state.pack}", but "${pack.name}" is imported, so its pack sounds are different ones.` : state.pack && !pack ? `\nNote: this project uses sounds from the pack "${state.pack}", which is not imported; built-in sounds play in their place.` : '';
    return `Loaded "${state.name}".${other}\n` + COMMANDS.get_state();
  },
};
const READ_ONLY = new Set(['get_state', 'get_grid', 'list_sounds', 'list_projects', 'describe_patch', 'check_project', 'render']);
export function run(name, args = {}) {
  if (name === 'batch') { const out = []; for (const c of args.commands || []) { try { const r = run(c.name, c.args || {}); out.push(`${c.name}: ${typeof r === 'string' ? r : JSON.stringify(r)}`); } catch (e) { out.push(`${c.name}: ERROR ${e.message}`); } } return out.join('\n'); }
  const fn = COMMANDS[name]; if (!fn) throw new Error(`Unknown command "${name}"`);
  const r = fn(args); if (!READ_ONLY.has(name)) changed(); return r;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.flac': 'audio/flac', '.wav': 'audio/wav', '.json': 'application/json' };
const STATIC = ['ui', 'core', 'dsp'];
function body(req) { return new Promise((res, rej) => { let b = ''; req.on('data', d => { b += d; if (b.length > 4e6) req.destroy(); }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(new Error('Bad JSON')); } }); req.on('error', rej); }); }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  // Only local pages may talk to the daemon (blocks cross-site requests and DNS rebinding).
  const host = (req.headers.host || '').split(':')[0], origin = req.headers.origin;
  if (!['localhost', '127.0.0.1'].includes(host) || (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))) return json(403, { error: 'forbidden' });
  try {
    if (url.pathname === '/api/ping') return json(200, { ok: true, app: 'circuit-sim', rev });
    if (url.pathname === '/api/state') return json(200, snapshot());
    if (url.pathname === '/api/pack') return json(200, pack ? { name: pack.name, patches: pack.patches, sampleNames: pack.sampleNames, sampleUrls: pack.sampleUrls, sampleRoots: pack.sampleRoots, userOnly: pack.userOnly } : { name: null });
    if (req.method === 'POST' && url.pathname === '/api/import-sample') { // the page uploads one audio file
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 80e6) return json(413, { ok: false, error: 'File larger than 80 MB' }); chunks.push(c); }
      const up = path.join(DATA, `upload-${Date.now()}.audio`); fs.writeFileSync(up, Buffer.concat(chunks));
      try { const r = importSample(up, { name: url.searchParams.get('name') || 'sample', slot: url.searchParams.get('slot') || undefined, replace: url.searchParams.get('replace') === '1' }); changed(); return json(200, { ok: true, result: r }); } catch (e) { return json(200, { ok: false, error: e.message }); } finally { fs.rmSync(up, { force: true }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/import-pack') { // the page uploads the pack file itself
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 80e6) return json(413, { ok: false, error: 'Pack larger than 80 MB' }); chunks.push(c); }
      const up = path.join(DATA, `upload-${Date.now()}.circuittrackspack`); fs.writeFileSync(up, Buffer.concat(chunks));
      try { const r = importPack(up); changed(); return json(200, { ok: true, result: r }); } catch (e) { return json(200, { ok: false, error: e.message }); } finally { fs.rmSync(up, { force: true }); }
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); res.write(`data: ${JSON.stringify({ type: 'state', ...snapshot() })}\n\n`);
      clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (req.method === 'POST' && url.pathname === '/api/cmd') { const b = await body(req); try { return json(200, { ok: true, result: run(b.name, b.args) }); } catch (e) { return json(200, { ok: false, error: e.message }); } }
    if (req.method === 'POST' && url.pathname === '/api/press') { // from the web page: effects go back to the caller only
      const b = await body(req), audio = []; try { for (const ev of b.events) audio.push(...doFx(press(state, panel, ev))); } catch (e) { return json(200, { ok: false, error: e.message }); }
      changed(); return json(200, { ok: true, fx: audio });
    }
    const rel = url.pathname === '/' ? 'ui/index.html' : decodeURIComponent(url.pathname).replace(/^\//, '');
    const file = rel.startsWith('exports/') ? path.resolve(EXPORTS, rel.slice(8)) : rel.startsWith('pack/samples/') ? path.resolve(PACK, rel.slice(5)) : path.resolve(ROOT, rel);
    if (!(file.startsWith(EXPORTS + path.sep) || file.startsWith(path.join(PACK, 'samples') + path.sep) || STATIC.some(d => file.startsWith(path.join(ROOT, d) + path.sep)))) { res.writeHead(404); return res.end('Not found'); }
    fs.readFile(file, (e, data) => { if (e) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); });
  } catch (e) { json(500, { error: e.message }); }
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.on('error', e => { if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is in use: the simulator is probably already running at http://localhost:${PORT}`); process.exit(0); } throw e; });
  server.listen(PORT, '127.0.0.1', () => console.log(`Circuit sim: http://localhost:${PORT}`));
}
