// The simulator's command host: project state, the front panel, and every command the page and the MCP server send.
// Storage is passed in, so the same host runs in the Node daemon (files) and in the browser-only demo (localStorage).
//
// store (all synchronous):
//   loadCurrent() -> {state, panel} | null        saveCurrent({state, panel})
//   slotExists(i) / readSlot(i) / writeSlot(i, state) / deleteSlot(i)      the 64 device project slots
//   listProjects() -> {library: [summary], saved: [summary]}
//   readProject(name) -> state | null              saved projects first, then the library
//   writeProject(name, state)                      only called for a name that is not in use
//   originalJson(name) -> string | null            the stored project as JSON.stringify(JSON.parse(file)), for "edited"
// hooks: emit(msg) sends to connected pages; pack() -> {name} | null; packRev() -> number; clients() -> number;
//   commands: extra commands for this host ({name: (args, host) => result}); readOnly: names among them that change nothing.
import * as M from './model.js';
import { TRACKS } from './model.js';
import { SCALES } from './scales.js';
import { newPanel, press, gridText, BUTTONS } from './panel.js';
import { cycleBeats } from './sequencer.js';
import { PATCHES, PATCH_COUNT } from '../dsp/patches.js';
import { SAMPLE_NAMES } from '../dsp/drums.js';

export const summarize = (name, st) => { const beats = cycleBeats(st); return { name, tempo: st.tempo, beats, seconds: +(beats * 60 / st.tempo).toFixed(1), note: st.note || '' }; };
export const safeName = n => { const s = String(n || '').replace(/[^\w\- ]/g, '').trim().slice(0, 60); if (!s) throw new Error('Name must contain letters, digits, spaces, - or _'); return s; };

// Parse the compact press notation used by the MCP tool.
export function parseEvents(list) {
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
const withWarnings = (text, w) => w?.length ? `${text}\nWarnings:\n- ${w.join('\n- ')}` : text;

export function createHost({ store, emit = () => {}, pack = () => null, packRev = () => 0, clients = () => 0, transportNote, commands = {}, readOnly = [] }) {
  const h = { state: M.newProject(), panel: newPanel(), rev: 0 };
  const cur = store.loadCurrent();
  if (cur?.state?.version === 1) { h.state = cur.state; h.panel = { ...newPanel(), track: cur.panel?.track ?? 0, slot: cur.panel?.slot ?? 0 }; }

  const slots = () => Array.from({ length: 64 }, (_, i) => store.slotExists(i));
  // "Edited" means the working copy differs from the stored project of the same name (library or saved).
  function isDirty() { let o = null; try { o = store.originalJson(safeName(h.state.name)); } catch { /* unnamed */ } return o !== null && JSON.stringify(h.state) !== o; }
  h.snapshot = () => ({ rev: h.rev, state: h.state, panel: h.panel, slots: slots(), projects: store.listProjects(), dirty: isDirty(), pack: pack()?.name ?? null, packRev: packRev() });
  let saveTimer = null;
  h.changed = () => { h.rev++; emit({ type: 'state', ...h.snapshot() }); clearTimeout(saveTimer); saveTimer = setTimeout(() => store.saveCurrent({ state: h.state, panel: h.panel }), 300); };

  function doFx(fx) {
    const audio = [];
    for (const f of fx) {
      if (f.fx === 'save') store.writeSlot(f.slot, h.state);
      else if (f.fx === 'deleteSlot') { store.deleteSlot(f.slot); h.state = M.newProject(`slot ${f.slot + 1}`); h.panel.playing = false; audio.push({ fx: 'stop' }); } // Clear + the current project pad (UG p95)
      else if (f.fx === 'load') { h.state = store.slotExists(f.slot) ? store.readSlot(f.slot) : M.newProject(`slot ${f.slot + 1}`); h.panel.playing = false; audio.push({ fx: 'stop' }); }
      else audio.push(f);
    }
    return audio;
  }
  // Events from the web page: the audio effects go back to the caller only.
  h.press = events => { const audio = []; for (const ev of events) audio.push(...doFx(press(h.state, h.panel, ev))); h.changed(); return audio; };

  const COMMANDS = {
    get_state: () => M.describe(h.state, PATCHES, SAMPLE_NAMES) + `\nLoop length: ${cycleBeats(h.state)} beats (${+(cycleBeats(h.state) * 60 / h.state.tempo).toFixed(2)} s). Browser pages connected: ${clients()}. Panel: track ${TRACKS[h.panel.track].id}, view ${h.panel.view}${h.panel.playing ? ', playing' : ''}.`,
    get_grid: () => gridText(h.state, h.panel),
    list_sounds: () => [
      ...(pack() ? [`Imported pack "${pack().name}" (patches 128-255 decoded from its files, samples 64-127 played as they are): ` + PATCHES.slice(128).map((p, i) => `${128 + i} ${p.name}`).join(', ')] : []),
      `Built-in synth patches (${PATCH_COUNT} authored; slots repeat): ` + PATCHES.slice(0, 17).map((p, i) => `${i} ${p.name}`).join(', ') + ' | ' + PATCHES.slice(32, 49).map((p, i) => `${32 + i} ${p.name}`).join(', '),
      'Patches 0-16 are monophonic basses/leads (16 = Stab Bass, set from a recording), 32-48 polyphonic keys/plucks/pads (48 = Fifth Keys: each key sounds its note plus the fifth above).',
      'Synth macros 1-8: Oscillator, Oscillator Mod, Amp Envelope, Filter Envelope, Filter Frequency, Resonance, Modulation, FX (0..1).',
      (pack() ? 'Drum samples (0-63 built-in, 64-127 from the pack): ' : 'Drum samples: ') + SAMPLE_NAMES.map((n, i) => `${i} ${n}`).join(', '),
      'Drum macros: 2 Pitch (0.5 = original), 4 Decay (1 = full length), 6 Distortion, 8 EQ (0.5 = flat, lower = darker, higher = thinner).',
      'Scales: ' + SCALES.map(s => s.name).join(', '),
      'Reverb presets 1-8: ' + M.REVERBS.join(', '), 'Delay presets 1-16: ' + M.DELAYS.join(', '),
      'Side chain presets 0 (off) - 7 (deepest). Rates: ' + M.RATES.map(r => r.name).join(', ') + '. Directions: ' + M.DIRS.join(', '),
    ].join('\n'),
    new_project: a => { h.state = M.usePackDefaults(M.newProject(a.name || 'untitled')); h.panel = newPanel(); if (Object.keys(a).length) M.setProject(h.state, a); emit({ type: 'fx', fx: [{ fx: 'stop' }] }); return 'New empty project.'; },
    set_project: a => { M.setProject(h.state, a); return `OK: ${h.state.tempo} BPM, swing ${h.state.swing}, root ${h.state.root}, ${SCALES[h.state.scale].name}`; },
    set_pattern: a => { const w = M.setPattern(h.state, a), ti = M.trackIndex(a.track); return withWarnings(`OK ${TRACKS[ti].id}: ` + M.describePattern(h.state, ti, (a.pattern ?? h.state.tracks[ti].chain[0] + 1) - 1), w); },
    set_step: a => withWarnings('OK', M.setStep(h.state, a)),
    set_automation: a => { M.setAutomation(h.state, a); return 'OK'; },
    set_track: a => { M.setTrack(h.state, a); return 'OK'; },
    set_fx: a => { M.setFx(h.state, a); return `OK: reverb ${M.REVERBS[h.state.fx.reverb]}, delay ${M.DELAYS[h.state.fx.delay]}`; },
    set_sidechain: a => { M.setSidechain(h.state, a); return 'OK'; },
    set_master: a => { M.setMaster(h.state, a); return 'OK'; },
    set_chain: a => { M.setChain(h.state, a); h.state.sceneChain = null; return 'OK'; },
    copy_pattern: a => { M.copyPattern(h.state, a); return 'OK'; },
    scene: a => { if (a.store) M.storeScene(h.state, a.store); if (a.clear) M.clearScene(h.state, a.clear); if (a.select || a.from) M.selectScene(h.state, { scene: a.select, from: a.from, to: a.to }); return `OK. Loop length now ${cycleBeats(h.state)} beats.`; },
    press: a => { const audio = []; for (const ev of parseEvents(a.events)) audio.push(...doFx(press(h.state, h.panel, ev))); if (audio.length) emit({ type: 'fx', fx: audio }); return gridText(h.state, h.panel); },
    // SIMULATOR ADDITION (the device has no such control): look at / edit one bar on all tracks at once, and optionally
    // loop just that bar for audition. The view uses View Lock; the loop is a playback override in the page and leaves
    // the project (chains, scenes, export) untouched.
    focus_bar: a => {
      const p = h.panel, loopWas = p.focusLoop;
      if (a.bar === null || a.bar === 0 || a.follow) { p.viewLock = false; p.viewPat = null; p.focusLoop = null; }
      else {
        if (a.bar != null) { const b = Math.round(Number(a.bar)); if (!(b >= 1 && b <= 8)) throw new Error('bar must be 1-8 (or null to follow playback again)'); p.viewLock = true; p.viewPat = h.state.tracks.map(() => b - 1); if (p.focusLoop != null) p.focusLoop = b - 1; }
        if (a.loop != null) { if (!a.loop) p.focusLoop = null; else { const b = p.viewLock && p.viewPat ? p.viewPat[p.track] : null; if (b == null) throw new Error('Choose a bar first (bar: 1-8), then loop it'); p.focusLoop = b; } }
      }
      h.changed();
      // while playing, take effect at once; a project that plays a scene chain has to start again to leave or re-enter it
      if (p.playing && p.focusLoop !== loopWas) emit({ type: 'fx', fx: h.state.sceneChain ? [{ fx: 'play', restart: true }] : TRACKS.map((_, i) => ({ fx: 'switchNow', track: i })) });
      const b = p.viewLock && p.viewPat ? p.viewPat[p.track] + 1 : null;
      return b == null ? 'Following playback; no bar is locked or looped.' : `Showing and editing bar ${b} on all tracks${p.focusLoop != null ? `, and looping bar ${p.focusLoop + 1} in the page (the project is not changed)` : ''}.`;
    },
    transport: a => {
      if (!['play', 'stop'].includes(a.action)) throw new Error('action must be "play" or "stop"');
      h.panel.playing = a.action === 'play'; emit({ type: 'fx', fx: [h.panel.playing ? { fx: 'play', restart: true } : { fx: 'stop' }] });
      return transportNote ? transportNote(a.action) : `${a.action} sent.`;
    },
    list_projects: () => { const p = store.listProjects(), row = x => `  ${x.name} — ${x.tempo} BPM, ${x.seconds} s${x.note ? ' — ' + x.note : ''}`; return `Library (read-only):\n${p.library.map(row).join('\n') || '  (none)'}\nSaved (local):\n${p.saved.map(row).join('\n') || '  (none)'}\nCurrent: "${h.state.name}"`; },
    save_project: a => {
      if (!a.name) throw new Error('Give a new name. Projects are never overwritten; every save creates a new project.');
      const name = safeName(a.name);
      if (store.readProject(name)) throw new Error(`"${name}" already exists. Projects are never overwritten: choose a name that is not in use.`);
      h.state.name = name; if (a.note != null) h.state.note = String(a.note).slice(0, 400);
      store.writeProject(name, h.state);
      return `Saved as new project "${name}".`;
    },
    load_project: a => {
      const st = store.readProject(safeName(a.name)), p = store.listProjects();
      if (!st) throw new Error(`No project "${a.name}". Library: ${p.library.map(x => x.name).join(', ') || 'none'}. Saved: ${p.saved.map(x => x.name).join(', ') || 'none'}`);
      h.state = st; h.panel = { ...newPanel(), slot: h.panel.slot }; emit({ type: 'fx', fx: [{ fx: 'stop' }] });
      const pk = pack(), other = h.state.pack && pk && pk.name !== h.state.pack ? `\nNote: this project was made with the pack "${h.state.pack}", but "${pk.name}" is imported, so its pack sounds are different ones.` : h.state.pack && !pk ? `\nNote: this project uses sounds from the pack "${h.state.pack}", which is not imported; built-in sounds play in their place.` : '';
      return `Loaded "${h.state.name}".${other}\n` + COMMANDS.get_state();
    },
  };
  for (const [k, fn] of Object.entries(commands)) COMMANDS[k] = a => fn(a, h);
  const READ_ONLY = new Set(['get_state', 'get_grid', 'list_sounds', 'list_projects', ...readOnly]);
  h.run = function run(name, args = {}) {
    if (name === 'batch') { const out = []; for (const c of args.commands || []) { try { const r = run(c.name, c.args || {}); out.push(`${c.name}: ${typeof r === 'string' ? r : JSON.stringify(r)}`); } catch (e) { out.push(`${c.name}: ERROR ${e.message}`); } } return out.join('\n'); }
    const fn = COMMANDS[name]; if (!fn) throw new Error(`Unknown command "${name}"`);
    const r = fn(args); if (!READ_ONLY.has(name)) h.changed(); return r;
  };
  return h;
}
