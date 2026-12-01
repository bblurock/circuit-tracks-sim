// Browser-only demo: the simulator host runs inside the page instead of in the daemon. Nothing leaves the browser.
// The working copy, the 64 device slots and saved projects live in this browser's localStorage; the library is
// fetched once from the static site. Needs Node, so not here: the MCP server, FLAC export, pack and sample import.
import { createHost, summarize } from '/core/host.js';
import { renderPcm, wavData } from '/dsp/offline.js';

const KEY = 'circuit-sim:';
const ls = {
  get: k => { try { const v = localStorage.getItem(KEY + k); return v == null ? null : JSON.parse(v); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch { return false; } }, // full or blocked: the session still works
  del: k => { try { localStorage.removeItem(KEY + k); } catch { /* blocked */ } },
  keys: () => { try { return Object.keys(localStorage).filter(k => k.startsWith(KEY)).map(k => k.slice(KEY.length)); } catch { return []; } },
};
const memory = new Map(); // used when localStorage is unavailable (private windows, blocked storage)
const get = k => ls.get(k) ?? memory.get(k) ?? null, set = (k, v) => { memory.set(k, v); ls.set(k, v); };

const ready = (async () => {
  const names = await (await fetch('/library/index.json')).json(), library = new Map();
  await Promise.all(names.map(async n => { try { library.set(n, await (await fetch(`/library/${encodeURIComponent(n)}.json`)).json()); } catch { /* skipped */ } }));
  const savedNames = () => [...new Set([...ls.keys(), ...memory.keys()])].filter(k => k.startsWith('project:')).map(k => k.slice(8));
  const sorted = list => list.sort((a, b) => a.name.localeCompare(b.name));
  const store = {
    loadCurrent: () => get('current'), saveCurrent: cur => set('current', cur),
    slotExists: i => get('slot:' + i) != null, readSlot: i => get('slot:' + i), writeSlot: (i, st) => set('slot:' + i, st),
    deleteSlot: i => { memory.delete('slot:' + i); ls.del('slot:' + i); },
    listProjects: () => ({ library: sorted([...library].map(([n, st]) => summarize(n, st))), saved: sorted(savedNames().map(n => summarize(n, get('project:' + n)))) }),
    readProject: name => { const st = get('project:' + name) ?? library.get(name); return st ? structuredClone(st) : null; },
    writeProject: (name, st) => set('project:' + name, structuredClone(st)),
    originalJson: name => { const st = get('project:' + name) ?? library.get(name); return st ? JSON.stringify(st) : null; },
  };
  return createHost({
    store, emit: m => listeners.forEach(f => f(m)), clients: () => listeners.size,
    transportNote: action => `${action} sent to this page.`,
  });
})();
const listeners = new Set();
const ok = async f => { try { return { ok: true, ...(await f(await ready)) }; } catch (e) { return { ok: false, error: e.message }; } };
const notHere = what => async () => ({ ok: false, error: `${what} needs the local version (npm run sim). This web demo runs only in your browser.` });

export const demo = true;
export const press = body => ok(h => ({ fx: h.press(body.events) }));
export const cmd = (name, args = {}) => ok(h => ({ result: h.run(name, args) }));
export const packInfo = async () => ({ name: null });
export const importPack = notHere('Importing a pack');
export const importSample = notHere('Importing a sample');
export function subscribe(onMessage, onError) {
  ready.then(h => { listeners.add(onMessage); onMessage({ type: 'state', ...h.snapshot() }); }, e => onError('Could not start the simulator: ' + e.message));
}
let lastUrl = null;
export async function exportLoop(format) {
  if (format !== 'wav') return notHere('FLAC export')();
  return ok(h => {
    const pcm = renderPcm(h.state, { loop: true }), name = `${String(h.state.name || 'loop').replace(/[^\w\- ]/g, '').trim() || 'loop'}.wav`;
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = URL.createObjectURL(new Blob([wavData(pcm.L, pcm.R, pcm.sr, 16)], { type: 'audio/wav' }));
    return { href: lastUrl, name, result: { format: 'wav', bits: 16, sampleRate: pcm.sr, beats: pcm.beats, seconds: +(pcm.L.length / pcm.sr).toFixed(2) } };
  });
}
