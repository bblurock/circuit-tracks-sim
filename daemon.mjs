// Local daemon: owns the project state, serves the web UI, and exposes every command over HTTP.
// The web page and the MCP server are both clients of this process. Binds to 127.0.0.1 only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as M from './core/model.js';
import { noteName } from './core/scales.js';
import { createHost, summarize, safeName } from './core/host.js';
import { PATCHES } from './dsp/patches.js';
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

const slotFile = i => path.join(PROJ, `slot-${String(i + 1).padStart(2, '0')}.json`);
const clients = new Set();
function send(obj) { const msg = `data: ${JSON.stringify(obj)}\n\n`; for (const c of clients) c.write(msg); }
let projectCache = null;
function listProjects() {
  // rebuilt whenever either folder changes on disk (files added by hand included)
  const stamp = [LIB, PROJ].map(d => fs.existsSync(d) ? fs.statSync(d).mtimeMs : 0).join(':');
  if (projectCache && projectCache.stamp === stamp) return projectCache;
  const read = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_') && !/^slot-\d+\.json$/.test(f)).sort().map(f => {
    try { return summarize(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)) : [];
  return projectCache = { library: read(LIB), saved: read(PROJ), stamp };
}
const projectFile = name => { for (const d of [PROJ, LIB]) { const f = path.join(d, name + '.json'); if (fs.existsSync(f)) return f; } return null; };
// "Edited" is worked out from the file itself, so it is still right after the daemon restarts with an edited working copy.
const origCache = new Map();
const store = {
  loadCurrent: () => { try { return JSON.parse(fs.readFileSync(CURRENT, 'utf8')); } catch { return null; } }, // null on the first run
  saveCurrent: cur => fs.writeFileSync(CURRENT, JSON.stringify(cur)),
  slotExists: i => fs.existsSync(slotFile(i)),
  readSlot: i => JSON.parse(fs.readFileSync(slotFile(i), 'utf8')),
  writeSlot: (i, st) => fs.writeFileSync(slotFile(i), JSON.stringify(st)),
  deleteSlot: i => { // the file is moved aside, not destroyed
    if (!fs.existsSync(slotFile(i))) return; const bin = path.join(PROJ, '.deleted'); fs.mkdirSync(bin, { recursive: true });
    fs.renameSync(slotFile(i), path.join(bin, `slot-${String(i + 1).padStart(2, '0')}-${Date.now()}.json`));
  },
  listProjects,
  readProject: name => { const f = projectFile(name); return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; },
  writeProject: (name, st) => { fs.writeFileSync(path.join(PROJ, name + '.json'), JSON.stringify(st), { flag: 'wx' }); projectCache = null; },
  originalJson: name => {
    const f = projectFile(name); if (!f) return null;
    const m = fs.statSync(f).mtimeMs, c = origCache.get(f); if (c && c.m === m) return c.json;
    const json = JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8'))); origCache.set(f, { m, json }); return json;
  },
};
// Commands that need Node: audio files, ffmpeg, the pack on disk.
const NODE_COMMANDS = {
  render: (a, h) => {
    const fmt = a.format || 'flac', name = safeName(a.name || h.state.name), file = path.join(EXPORTS, `${name}.${fmt}`);
    if (!['flac', 'wav'].includes(fmt)) throw new Error('format must be flac or wav');
    const out = renderToFile(h.state, { file, format: fmt, bits: a.bits === 16 ? 16 : 24, loop: a.loop !== false, beats: a.beats, tail: a.tail ?? 2, lufs: a.lufs });
    // every render also runs the project checker, so problems surface without anyone asking
    const found = checkProject(h.state).filter(f => f.level !== 'info'); out.check = found.length ? found.map(f => `${f.level} ${f.track} ${f.text}${f.count > 1 ? ` (+${f.count - 1})` : ''}`.trim()) : 'no errors or warnings';
    return out;
  },
  import_pack: a => { if (!a.file) throw new Error('Give the path of a .circuittrackspack file'); return importPack(path.resolve(String(a.file))); },
  import_sample: a => { if (!a.file) throw new Error('Give the path of an audio file'); return importSample(path.resolve(String(a.file)), a); },
  remove_pack: () => { if (!fs.existsSync(PACK)) return 'No pack is imported.'; fs.renameSync(PACK, path.join(DATA, `pack.previous-${Date.now()}`)); loadPack(); send({ type: 'pack' }); return 'Pack removed (kept aside in the data folder). Built-in sounds are back.'; },
  describe_patch: (a, h) => { const i = a.patch ?? h.state.tracks[M.trackIndex(a.track ?? 'synth1')].patch, p = PATCHES[i]; if (!p) throw new Error(`Patch 0-${PATCHES.length - 1}`); return p.novation ? `Patch ${i}: ` + describePatch(p.raw) : `Patch ${i}: ${p.name} (built-in). ` + JSON.stringify(Object.fromEntries(Object.entries(p).filter(([k, v]) => typeof v !== 'function' && k !== 'raw'))); },
  check_project: (a, h) => report(checkProject(h.state, { render: a.render !== false })),
};
const sim = createHost({
  store, emit: send, pack: () => pack, packRev: () => packRev, clients: () => clients.size,
  transportNote: action => clients.size ? `${action} sent to ${clients.size} browser page(s). Audio starts only after the user has clicked once in the page (browser autoplay rule).` : `No browser page is connected, so nothing will sound. Open http://localhost:${PORT} first.`,
  commands: NODE_COMMANDS, readOnly: ['describe_patch', 'check_project', 'render'],
});
export const run = sim.run;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.flac': 'audio/flac', '.wav': 'audio/wav', '.json': 'application/json' };
const STATIC = ['ui', 'core', 'dsp'];
function body(req) { return new Promise((res, rej) => { let b = ''; req.on('data', d => { b += d; if (b.length > 4e6) req.destroy(); }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(new Error('Bad JSON')); } }); req.on('error', rej); }); }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  // Only local pages may talk to the daemon (blocks cross-site requests and DNS rebinding).
  const host = (req.headers.host || '').split(':')[0], origin = req.headers.origin;
  if (!['localhost', '127.0.0.1'].includes(host) || (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))) return json(403, { error: 'forbidden' });
  try {
    if (url.pathname === '/api/ping') return json(200, { ok: true, app: 'circuit-sim', rev: sim.rev });
    if (url.pathname === '/api/state') return json(200, sim.snapshot());
    if (url.pathname === '/api/pack') return json(200, pack ? { name: pack.name, patches: pack.patches, sampleNames: pack.sampleNames, sampleUrls: pack.sampleUrls, sampleRoots: pack.sampleRoots, userOnly: pack.userOnly } : { name: null });
    if (req.method === 'POST' && url.pathname === '/api/import-sample') { // the page uploads one audio file
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 80e6) return json(413, { ok: false, error: 'File larger than 80 MB' }); chunks.push(c); }
      const up = path.join(DATA, `upload-${Date.now()}.audio`); fs.writeFileSync(up, Buffer.concat(chunks));
      try { const r = importSample(up, { name: url.searchParams.get('name') || 'sample', slot: url.searchParams.get('slot') || undefined, replace: url.searchParams.get('replace') === '1' }); sim.changed(); return json(200, { ok: true, result: r }); } catch (e) { return json(200, { ok: false, error: e.message }); } finally { fs.rmSync(up, { force: true }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/import-pack') { // the page uploads the pack file itself
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 80e6) return json(413, { ok: false, error: 'Pack larger than 80 MB' }); chunks.push(c); }
      const up = path.join(DATA, `upload-${Date.now()}.circuittrackspack`); fs.writeFileSync(up, Buffer.concat(chunks));
      try { const r = importPack(up); sim.changed(); return json(200, { ok: true, result: r }); } catch (e) { return json(200, { ok: false, error: e.message }); } finally { fs.rmSync(up, { force: true }); }
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); res.write(`data: ${JSON.stringify({ type: 'state', ...sim.snapshot() })}\n\n`);
      clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (req.method === 'POST' && url.pathname === '/api/cmd') { const b = await body(req); try { return json(200, { ok: true, result: run(b.name, b.args) }); } catch (e) { return json(200, { ok: false, error: e.message }); } }
    if (req.method === 'POST' && url.pathname === '/api/press') { // from the web page: effects go back to the caller only
      const b = await body(req); try { return json(200, { ok: true, fx: sim.press(b.events) }); } catch (e) { return json(200, { ok: false, error: e.message }); }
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
