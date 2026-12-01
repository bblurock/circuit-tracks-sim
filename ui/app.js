// Web front panel. All logic lives in core/panel.js (shared with the MCP `press` tool); this file only
// draws LEDs, forwards mouse events to the daemon, and feeds the audio worklet.
import { leds, knobs } from '/core/panel.js';
import { describe, TRACKS } from '/core/model.js';
import { noteName } from '/core/scales.js';
import { cycleBeats } from '/core/sequencer.js';
import { PATCHES } from '/dsp/patches.js';
import { SAMPLE_NAMES } from '/dsp/drums.js';
import { useBank, parseWav } from '/dsp/bank.js';
import { BUTTON_HELP, viewHelp, padHelp, knobHelp, modNote, LESSONS, setLang, getLang } from '/ui/help.js';

// ---------- language of the guide: English, or Traditional Chinese ----------
// The saved choice wins; otherwise a browser set to Chinese starts in Chinese and every other browser in English.
{ let l = null; try { l = localStorage.getItem('circuit-lang'); } catch { /* blocked storage */ } setLang(l || ((navigator.languages || [navigator.language]).some(x => /^zh/i.test(x || '')) ? 'zh' : 'en')); }
const T = (zh, en) => getLang() === 'zh' ? zh : en;
import * as api from '/ui/transport.js';

const $ = id => document.getElementById(id);
let errUntil = 0, snap = null, live = { playing: false, positions: [] }, ctx = null, node = null, latchedPad = null;

// ---------- audio ----------
async function initAudio() {
  if (ctx) { if (ctx.state !== 'running') await ctx.resume(); return; }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('/ui/worklet.js');
  node = new AudioWorkletNode(ctx, 'circuit', { numberOfInputs: 0, outputChannelCount: [2] });
  node.port.onmessage = e => { live = { ...live, ...e.data }; };
  node.connect(ctx.destination);
  if (bank !== undefined) node.port.postMessage({ pack: bank });
  if (snap) node.port.postMessage({ state: engineState(snap), click: !!snap.panel.click, fx: snap.panel.playing ? [{ fx: 'play', restart: true }] : [] });
  $('audio').textContent = `Audio on · ${ctx.sampleRate} Hz`; $('audio').className = 'ok';
}
const toAudio = fx => { if (node && fx?.length) node.port.postMessage({ fx }); };
addEventListener('pointerdown', () => { initAudio().catch(e => { $('audio').textContent = 'Audio failed: ' + e.message; }); }, { capture: true });

// ---------- daemon ----------
async function press(events) {
  // where the selected track is playing, so edits and live recording land on the pattern, step and micro step shown
  const lp = live.playing ? live.positions?.[snap.panel.track] : null, pos = lp ? { pattern: lp.pattern, step: lp.step, tick: Math.floor((((live.beat || 0) * 4) % 1) * 6), beat: live.beat } : null;
  const body = { events: events.map(ev => ev.t === 'button' ? { ...ev, ts: performance.now(), ...(pos ? { pos } : {}) } : pos && (ev.t === 'pad' || ev.t === 'knob') ? { ...ev, pos } : ev) };
  const j = await api.press(body);
  if (!j.ok) { $('title').textContent = 'Error: ' + j.error; errUntil = performance.now() + 4000; return; }
  toAudio(j.fx);
}
// ---------- sound bank: the built-in sounds, or an imported Circuit Tracks pack ----------
let bank, bankLoaded; // bank: undefined = not known yet, null = built-in, object = pack
async function loadBank(name) {
  bankLoaded = name; let b = null;
  if (name) {
    const p = await api.packInfo(), samples = [], sampleSr = [];
    await Promise.all((p.sampleUrls || []).map(async (u, i) => { if (!u) return; try { const w = parseWav(await (await fetch(u)).arrayBuffer()); samples[i] = w.data; sampleSr[i] = w.sr; } catch { samples[i] = null; } }));
    b = { name: p.name, patches: p.patches, samples, sampleSr, sampleNames: p.sampleNames, sampleRoots: p.sampleRoots, userOnly: p.userOnly };
  }
  bank = b; useBank(b); node?.port.postMessage({ pack: b }); soundKey = ''; listKey = '';
  $('bankName').textContent = b ? (b.userOnly ? `built-in sounds + ${b.samples.filter(Boolean).length} of your samples` : `${b.name} (imported pack)`) : 'built-in sounds'; $('packRemove').hidden = !b;
  if (snap) onState(snap);
}
$('packFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; $('packMsg').textContent = 'Importing…';
  const j = await api.importPack(f);
  $('packMsg').textContent = j.ok ? j.result : 'Import failed: ' + j.error; e.target.value = '';
});
$('sampleFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; $('packMsg').textContent = 'Importing…';
  const j = await api.importSample(f);
  $('packMsg').textContent = j.ok ? j.result + ' Pick it in the sound list of a drum track.' : 'Import failed: ' + j.error; e.target.value = '';
});
$('packRemove').onclick = async () => { const j = await cmd('remove_pack'); $('packMsg').textContent = j.ok ? j.result : j.error; };
// ---------- bar strip (simulator addition): pick one bar on all tracks, loop it for audition ----------
// What the audio engine plays: the project, or, while a bar is looped, a copy in which every track's chain is that bar.
const engineState = s => s.panel.focusLoop == null ? s.state : { ...s.state, sceneChain: null, tracks: s.state.tracks.map(t => ({ ...t, chain: [s.panel.focusLoop, s.panel.focusLoop] })) };
const lockedBar = s => s.panel.viewLock && s.panel.viewPat && s.panel.viewPat.every(v => v === s.panel.viewPat[0]) ? s.panel.viewPat[0] : null;
const focusBar = async args => { const j = await cmd('focus_bar', args); if (!j.ok) say(j.error, false); };
{
  const box = $('bars'), lab = document.createElement('span'); lab.textContent = 'Bar'; lab.className = 'lab'; box.append(lab);
  for (let i = 0; i < 8; i++) { const b = document.createElement('button'); b.type = 'button'; b.dataset.bar = i; b.textContent = i + 1; b.dataset.tip = i + 1; b.onclick = () => focusBar({ bar: i + 1 }); box.append(b); }
  const lp = document.createElement('button'); lp.type = 'button'; lp.id = 'barLoop'; lp.textContent = 'Loop';  lp.onclick = () => focusBar({ loop: snap?.panel.focusLoop == null }); box.append(lp);
  const fo = document.createElement('button'); fo.type = 'button'; fo.id = 'barFollow'; fo.textContent = 'Follow';  fo.onclick = () => focusBar({ bar: null }); box.append(fo);
}
function drawBars(s) {
  const sel = lockedBar(s), loop = s.panel.focusLoop;
  for (const b of $('bars').querySelectorAll('button[data-bar]')) { const i = +b.dataset.bar; b.classList.toggle('has', s.state.tracks.some(t => t.patterns[i].steps.some(st => st && (st.notes?.length || st.hits)))); b.classList.toggle('sel', i === sel); b.classList.toggle('loop', i === loop); b.setAttribute('aria-pressed', i === sel); }
  $('barLoop').classList.toggle('on', loop != null); $('barLoop').setAttribute('aria-pressed', loop != null); $('barLoop').disabled = sel == null && loop == null; $('barFollow').disabled = sel == null && loop == null && !s.panel.viewLock;
}
// the sound of the selected track, chosen by name
let soundKey = '';
function drawSound(s) {
  const ti = s.panel.track, t = s.state.tracks[ti], kind = TRACKS[ti].kind, key = [ti, bankLoaded, kind].join(':'), sel = $('soundSel');
  if (key !== soundKey) {
    soundKey = key; sel.textContent = '';
    // groups: the imported pack first (if any), then the built-in sounds; values are the real patch / sample numbers
    const names = kind === 'synth' ? PATCHES.map(p => p.name) : kind === 'drum' ? SAMPLE_NAMES : [], per = kind === 'synth' ? 32 : 16, split = kind === 'synth' ? 128 : 64;
    const group = (label, from, to, skipRepeats) => { const og = document.createElement('optgroup'), seen = new Set(); og.label = label; for (let i = from; i < to; i++) { if (skipRepeats && seen.has(names[i])) continue; seen.add(names[i]); const o = document.createElement('option'); o.value = i; o.textContent = `${i - from + 1}  ${names[i]}`; og.append(o); } if (og.children.length) sel.append(og); };
    if (names.length > split && !(kind === 'synth' && bank?.userOnly)) for (let g = 0; split + g * per < names.length; g++) group(`${bank?.name || 'Pack'} · ${kind === 'synth' ? 'page' : 'kit'} ${g + 1}`, split + g * per, Math.min(names.length, split + (g + 1) * per));
    if (kind === 'synth' && bank?.samples?.some(Boolean)) { // simulator addition: an imported sample as the sound source of a synth track
      const og = document.createElement('optgroup'); og.label = 'My samples · play as an instrument';
      bank.samples.forEach((b, i) => { if (!b) return; const o = document.createElement('option'); o.value = 's' + (64 + i); o.textContent = `${i + 1}  ${bank.sampleNames?.[i] || 'Sample ' + (i + 1)}`; og.append(o); }); sel.append(og);
    }
    if (kind === 'synth') { group('Built-in · basses and leads', 0, 32, true); group('Built-in · keys and pads', 32, 64, true); } else for (let g = 0; g < 4 && kind === 'drum'; g++) group(`Built-in · kit ${g + 1}`, g * 16, g * 16 + 16);
    $('soundLabel').textContent = kind === 'synth' ? `${TRACKS[ti].name} sound` : `${TRACKS[ti].name} sample`;
  }
  const smp = kind === 'synth' ? t.sampler : null, cur = String(smp ? 's' + smp.sample : kind === 'synth' ? t.patch : t.sample); if (document.activeElement !== sel && sel.value !== cur) sel.value = cur;
  // root note of a sample instrument: the note at which the sample plays at its own speed
  const rb = $('samplerRootBox'), ri = $('samplerRoot'); rb.hidden = !smp;
  if (smp && document.activeElement !== ri) { const r = smp.root ?? bank?.sampleRoots?.[smp.sample - 64] ?? 60; ri.value = noteName(Math.round(r)); }
}
$('soundSel').addEventListener('change', async e => {
  const ti = snap.panel.track, kind = TRACKS[ti].kind, raw = e.target.value, v = +raw;
  const j = await cmd('set_track', raw[0] === 's' ? { track: ti, sampler: { sample: +raw.slice(1) } } : kind === 'synth' ? { track: ti, patch: v } : { track: ti, sample: v }); if (!j.ok) say(j.error, false); e.target.blur();
});

$('samplerRoot').addEventListener('change', async e => {
  const ti = snap.panel.track, smp = snap.state.tracks[ti].sampler; if (!smp) return;
  const j = await cmd('set_track', { track: ti, sampler: { sample: smp.sample, root: e.target.value.trim() } }); if (!j.ok) say(j.error, false); e.target.blur();
});

function onState(s) {
  const bankKey = s.pack ? s.pack + '#' + (s.packRev || 0) : null; // packRev changes when a sample is added to the bank
  if (bankKey !== bankLoaded) loadBank(bankKey); // undefined at first, so this also runs once without a pack
  snap = s; node?.port.postMessage({ state: engineState(s), click: !!s.panel.click }); drawProjects(s); drawSound(s); drawBars(s); drawGuide(s);
  $('describe').textContent = describe(s.state, PATCHES, SAMPLE_NAMES);
  const beats = cycleBeats(s.state);
  $('info').textContent = `${s.state.name} · ${s.state.tempo} BPM · loop ${beats} beats (${(beats * 60 / s.state.tempo).toFixed(1)} s)`;
}
api.subscribe(m => { if (m.type === 'state') onState(m); else if (m.type === 'fx') toAudio(m.fx); }, msg => { $('title').textContent = msg; });
// the browser-only demo has no daemon: hide what needs Node and say where the full version is
if (api.demo) { document.body.classList.add('demo'); for (const id of ['exportFlac']) $(id).hidden = true; for (const el of document.querySelectorAll('.filebtn')) el.hidden = true; $('demoNote').hidden = false; }

// ---------- sidebar: library (read-only) and locally saved projects ----------
const cmd = api.cmd;
let listKey = '';
function drawProjects(s) {
  if (!s.projects) return; // an older daemon is still running
  const key = JSON.stringify([s.projects, s.state.name, s.dirty]); if (key === listKey) return; listKey = key;
  for (const [id, items] of [['libList', s.projects.library], ['savedList', s.projects.saved]]) {
    const ul = $(id); ul.textContent = '';
    if (!items.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'none yet'; ul.append(li); }
    for (const p of items) {
      const li = document.createElement('li'), b = document.createElement('button'), t = document.createElement('b'), d = document.createElement('span');
      const edited = p.name === s.state.name && s.dirty;
      t.textContent = p.name + (edited ? ' (edited)' : ''); d.textContent = edited ? 'working copy differs · click to restore the original' : `${p.tempo} BPM · ${p.seconds} s`; b.title = p.note || ''; b.append(t, d);
      if (p.name === s.state.name) b.className = 'current';
      b.onclick = async () => {
        if (snap.dirty && !confirm(p.name === snap.state.name ? `Discard your changes and restore the original "${p.name}"?` : `"${snap.state.name}" has changes that are not saved. Load "${p.name}" anyway?`)) return;
        const j = await cmd('load_project', { name: p.name }); if (!j.ok) say(j.error, false);
      };
      li.append(b); ul.append(li);
    }
  }
}
$('newProject').onclick = async () => {
  if (snap.dirty && !confirm(`"${snap.state.name}" has changes that are not saved. Start a new project anyway?`)) return;
  const j = await cmd('new_project', { name: 'untitled' }); if (!j.ok) say(j.error, false);
};
const say = (text, ok) => { $('saveMsg').textContent = text; $('saveMsg').className = ok ? 'ok' : ''; };
$('saveForm').addEventListener('submit', async e => {
  e.preventDefault(); const name = $('saveName').value.trim(); if (!name) return say('Type a new name first.', false);
  const j = await cmd('save_project', { name }); if (j.ok) { $('saveName').value = ''; say(j.result, true); } else say(j.error, false);
});

// ---------- build the panel ----------
const KNOBS = [['volume', 'Master Volume', 1, 1], [2, '2 Oscillator Mod', 3, 1], [4, '4 Filter Envelope', 5, 1], [6, '6 Resonance', 7, 1], [8, '8 FX', 9, 1],
  [1, '1 Oscillator', 2, 2], [3, '3 Amp Envelope', 4, 2], [5, '5 Filter Frequency', 6, 2], [7, '7 Modulation', 8, 2], ['filter', 'Master Filter', 10, 2]];
const knobEls = {};
for (const [id, label, col, row] of KNOBS) {
  const el = document.createElement('div'); el.className = 'knob'; el.style.gridColumn = `${col} / span 1`; el.style.gridRow = row;
  el.innerHTML = `<div class="dial" role="slider" aria-label="${label}"><i></i></div><div class="led"></div><span>${label}</span><small></small>`;
  $('knobs').append(el); knobEls[id] = el;
  const dial = el.firstChild; let drag = null, last = 0;
  const set = v => {
    v = Math.max(0, Math.min(1, v)); el.dataset.v = v; paintKnob(id, v);
    const now = performance.now(); if (now - last < 30) { clearTimeout(set.t); set.t = setTimeout(() => set(v), 35); return; } last = now;
    press([typeof id === 'number' ? { t: 'knob', n: id, v } : { t: 'master', id, v }]);
  };
  dial.addEventListener('pointerdown', e => { dial.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: +el.dataset.v || 0 }; el._drag = true; });
  dial.addEventListener('pointermove', e => { if (drag) set(drag.v + (drag.y - e.clientY) / 160); });
  const end = () => { drag = null; setTimeout(() => { el._drag = false; }, 150); };
  dial.addEventListener('pointerup', end); dial.addEventListener('pointercancel', end);
  dial.addEventListener('wheel', e => { e.preventDefault(); set((+el.dataset.v || 0) - Math.sign(e.deltaY) * 0.02); }, { passive: false });
  if (id === 'filter') dial.addEventListener('dblclick', () => set(0.5));
}
function paintKnob(id, v) { knobEls[id].querySelector('i').style.transform = `rotate(${-135 + v * 270}deg)`; }

const TOP = [['scales', 'Scales'], ['down', '▼'], ['up', '▲'], ['page', '1–16<br>17–32'], ['tempo', 'Tempo<br>Swing', 'Tap'], ['clear', 'Clear', 'Click'], ['duplicate', 'Duplicate', 'Mutate'], ['save', 'Save'], ['projects', 'Projects'], ['shift', 'Shift']];
const SECOND = [['preset', 'Preset'], ...TRACKS.map(t => [t.id, t.name]), ['patterns', 'Patterns', null, 'View Lock']];
const LEFT = [['note', 'Note', null, 'Expand'], ['velocity', 'Velocity', null, 'Fixed'], ['gate', 'Gate', null, 'Micro Step'], ['settings', 'Pattern<br>Settings', null, 'Probability']];
const RIGHT = [['mixer', 'Mixer'], ['fx', 'FX', null, 'Side Chain'], ['rec', '● Rec', null, 'Rec Quantise'], ['play', '▶']];
const LATCH = new Set(['shift', 'clear', 'duplicate']);
const btnEls = {}, padEls = [];
function button([id, label, sh, sub], cls = '') {
  const b = document.createElement('button'); b.className = 'btn ' + cls; b.dataset.id = id;
  b.innerHTML = `${sh ? `<span class="sh">${sh}</span>` : ''}<span>${label}</span>${sub ? `<small>${sub}</small>` : ''}`;
  b.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (id === 'up' || id === 'down') { press([{ t: 'button', id, down: true }]); const rel = () => { press([{ t: 'button', id, down: false }]); b.removeEventListener('pointerup', rel); b.removeEventListener('pointerleave', rel); }; b.addEventListener('pointerup', rel); b.addEventListener('pointerleave', rel); return; }
    if (LATCH.has(id)) { const on = !snap.panel[id === 'duplicate' ? 'dup' : id]; press([{ t: 'button', id, down: on }]); return; }
    press([{ t: 'button', id, down: true }, { t: 'button', id, down: false }]);
  });
  btnEls[id] = b; return b;
}
const grid = $('grid');
TOP.forEach(x => { const b = button(x, 'toprow'); grid.append(b); });
SECOND.forEach(x => grid.append(button(x, 'tall')));
for (let r = 0; r < 4; r++) {
  grid.append(button(LEFT[r], 'tall'));
  for (let c = 0; c < 8; c++) {
    const n = r * 8 + c + 1, p = document.createElement('button'); p.className = 'padc'; p.setAttribute('aria-label', `Pad ${n}`);
    let down = 0;
    p.addEventListener('contextmenu', e => { // right-click: keep a pad held so a second pad can be clicked
      e.preventDefault();
      if (latchedPad === n) { latchedPad = null; press([{ t: 'pad', n, down: false, long: true }]); } else { if (latchedPad) press([{ t: 'pad', n: latchedPad, down: false, long: true }]); latchedPad = n; press([{ t: 'pad', n, down: true }]); }
    });
    p.addEventListener('pointerdown', e => { if (e.button !== 0 || latchedPad === n) return; e.preventDefault(); p.setPointerCapture(e.pointerId); down = performance.now(); press([{ t: 'pad', n, down: true, vel: 96 }]); });
    const up = () => { if (down) { const long = performance.now() - down > 500; down = 0; press([{ t: 'pad', n, down: false, long }]); } };
    p.addEventListener('pointerup', up); p.addEventListener('pointercancel', up);
    padEls.push(p); grid.append(p);
  }
  grid.append(button(RIGHT[r], 'tall'));
}
addEventListener('keydown', e => {
  if (e.repeat || e.target.closest?.('input,textarea')) return;
  if (e.altKey && /^Digit[0-8]$/.test(e.code)) { e.preventDefault(); return focusBar({ bar: +e.code.slice(5) || null }); }
  if (e.altKey && e.code === 'KeyL') { e.preventDefault(); return focusBar({ loop: snap?.panel.focusLoop == null }); }
  if (e.code === 'Space') { e.preventDefault(); press([{ t: 'button', id: 'play', down: true }, { t: 'button', id: 'play', down: false }]); }
  if (e.key === 'Shift') press([{ t: 'button', id: 'shift', down: true }]);
});
addEventListener('keyup', e => { if (e.key === 'Shift' && !e.target.closest?.('input,textarea')) press([{ t: 'button', id: 'shift', down: false }]); });

// ---------- draw ----------
// Redraws only when its inputs changed, and writes to the page only what differs from the last frame:
// an idle page then costs nothing (no style changes means no repaint).
const put = (el, key, v, write) => { if (el['_' + key] !== v) { el['_' + key] = v; write(v); } };
let drawn = {};
function draw() {
  requestAnimationFrame(draw);
  if (!snap) return;
  const err = performance.now() <= errUntil, drag = Object.values(knobEls).some(e => e._drag);
  if (!drag && drawn.snap === snap && drawn.live === live && drawn.latched === latchedPad && drawn.err === err) return;
  drawn = { snap, live, latched: latchedPad, err };
  const L = leds(snap.state, snap.panel, { ...live, playing: live.playing && snap.panel.playing, slots: snap.slots });
  L.pads.forEach((c, i) => { const el = padEls[i]; put(el, 'c', c, v => { el.style.background = v || ''; }); put(el, 'latched', latchedPad === i + 1, v => el.classList.toggle('latched', v)); });
  for (const [id, el] of Object.entries(btnEls)) put(el, 'c', L.buttons[id] || null, c => { el.style.background = c || ''; el.classList.toggle('lit', !!c && lum(c) > 110); });
  { const now = live.playing && snap.panel.playing ? live.positions?.[snap.panel.track]?.pattern : null; for (const b of $('bars').querySelectorAll('button[data-bar]')) put(b, 'now', +b.dataset.bar === now, v => b.classList.toggle('now', v)); } // the bar now playing on the selected track
  const kv = knobs(snap.state, snap.panel, PATCHES), knob = (id, v) => { const el = knobEls[id]; if (el._drag) el._v = undefined; else put(el, 'v', v, x => { el.dataset.v = x; paintKnob(id, x); }); }; // after a drag, paint the stored value again
  for (let k = 1; k <= 8; k++) {
    const el = knobEls[k], led = el.querySelector('.led'), num = el.querySelector('small'); knob(k, kv[k - 1]);
    put(led, 'c', L.knobLeds[k - 1] || '', v => { led.style.background = v; });
    put(num, 't', L.knobLeds[k - 1] ? String(Math.round(kv[k - 1] * 127)) : '', v => { num.textContent = v; });
  }
  knob('volume', snap.state.master.volume); knob('filter', (snap.state.master.filter + 1) / 2);
  const fl = knobEls.filter.querySelector('.led'); put(fl, 'c', Math.abs(snap.state.master.filter) < 0.02 ? '#555' : '#8fc8ff', v => { fl.style.background = v; });
  if (err) $('title')._t = null; else put($('title'), 't', L.title, v => { $('title').textContent = v; }); // an error message was written elsewhere
}
const lum = c => 0.3 * parseInt(c.slice(1, 3), 16) + 0.6 * parseInt(c.slice(3, 5), 16) + 0.1 * parseInt(c.slice(5, 7), 16);
requestAnimationFrame(draw);

// ---------- export ----------
async function exportLoop(format) {
  const btns = [$('exportFlac'), $('exportWav')]; btns.forEach(b => { b.disabled = true; });
  try {
    const j = await api.exportLoop(format); if (!j.ok) throw new Error(j.error);
    const a = $('download'); a.href = j.href; a.download = j.name; a.textContent = `Download ${j.name}`; a.hidden = false;
    $('report').hidden = false; $('report').textContent = JSON.stringify(j.result, null, 1);
  } catch (e) { $('report').hidden = false; $('report').textContent = 'Export failed: ' + e.message; }
  btns.forEach(b => { b.disabled = false; });
}
$('exportFlac').onclick = () => exportLoop('flac'); $('exportWav').onclick = () => exportLoop('wav');

// ---------- guide: what this view is, what the pointed-at control does, and step-by-step lessons ----------
let hover = null, guideKey = '', hoverKey = '';
const hoverOn = (el, h) => { el.addEventListener('pointerenter', () => { hover = h; drawHover(); }); el.addEventListener('pointerleave', () => { if (hover === h) { hover = null; drawHover(); } }); };
for (const [id, el] of Object.entries(btnEls)) hoverOn(el, { kind: 'btn', id });
padEls.forEach((el, i) => hoverOn(el, { kind: 'pad', n: i + 1 }));
for (const [id, el] of Object.entries(knobEls)) hoverOn(el, { kind: 'knob', id: isNaN(+id) ? id : +id });
function drawHover() {
  if (!snap) return; const h = hover, key = JSON.stringify([h, snap.rev]); if (key === hoverKey) return; hoverKey = key;
  if (!h) { $('hoverName').textContent = ''; $('hoverText').textContent = T('把滑鼠移到任何按鈕、pad 或旋鈕上，這裡會說明它現在的作用。', 'Point at any button, pad or knob and this explains what it does right now.'); return; }
  if (h.kind === 'btn') { const [a, b] = BUTTON_HELP[h.id] || ['', ''], label = btnEls[h.id].querySelector('span:not(.sh)').textContent.replace(/\s+/g, ' '); $('hoverName').textContent = T(label + ' 按鈕', label + ' button'); $('hoverText').textContent = a + (b ? '\n' + b : ''); }
  else if (h.kind === 'pad') { const r = Math.ceil(h.n / 8), c = (h.n - 1) % 8 + 1; $('hoverName').textContent = T(`Pad ${h.n}（第 ${r} 列第 ${c} 格）`, `Pad ${h.n} (row ${r}, pad ${c})`); $('hoverText').textContent = padHelp(h.n, snap); }
  else { $('hoverName').textContent = typeof h.id === 'number' ? T(`旋鈕 ${h.id}`, `Knob ${h.id}`) : h.id === 'volume' ? 'Master Volume' : 'Master Filter'; $('hoverText').textContent = knobHelp(h.id, snap); }
}
$('hoverText').style.whiteSpace = 'pre-line';
const lesson = { li: 0, si: 0, mark: null, timer: null };
try { const j = JSON.parse(localStorage.getItem('circuit-guide') || '{}'); if (LESSONS[j.li]?.steps[j.si]) { lesson.li = j.li; lesson.si = j.si; } if (j.tab === 'learn') setTimeout(() => showTab('learn'), 0); } catch { /* no saved place */ }
// Static labels of the page in the current language; called again when the language changes.
function drawLabels() {
  document.documentElement.lang = T('zh-Hant', 'en');
  $('tabHelp').textContent = T('說明', 'Guide'); $('tabLearn').textContent = T('教學', 'Lessons');
  $('langBtn').textContent = T('EN', '中文'); $('langBtn').title = T('Switch the guide to English', '把說明與教學切換成中文'); $('langBtn').setAttribute('aria-label', $('langBtn').title);
  $('hoverHead').textContent = T('滑鼠指到的控制', 'Under the pointer'); $('lessonSel').setAttribute('aria-label', T('課程', 'Lesson'));
  $('prevStep').textContent = T('上一步', 'Back');
  $('learnHint').textContent = T('閃爍的外框標出這一步要按的地方。照著做，做到了會自動進到下一步；沒有自動判斷的步驟請按「下一步」。', 'The blinking outline marks what to press. Do the step and the lesson moves on by itself; for steps it cannot check, press Next.');
  for (const b of $('bars').querySelectorAll('button[data-bar]')) b.title = T(`只看、只編輯第 ${b.dataset.tip} 小節（所有軌一起）。播放不受影響。Alt+${b.dataset.tip}`, `Show and edit bar ${b.dataset.tip} on every track. Playback is not affected. Alt+${b.dataset.tip}`);
  $('barLoop').title = T('只循環播放選中的小節（試聽用，不會改專案，匯出也不受影響）。Alt+L', 'Loop only the selected bar, for listening (the project and exports are not changed). Alt+L');
  $('barFollow').title = T('解除鎖定：畫面恢復跟著播放走，並停止 Loop。Alt+0', 'Unlock: the display follows playback again and the bar loop stops. Alt+0');
  const sel = $('lessonSel'); sel.textContent = ''; LESSONS.forEach((l, i) => { const o = document.createElement('option'); o.value = i; o.textContent = l.title; sel.append(o); }); sel.value = lesson.li;
}
drawLabels();
$('langBtn').onclick = () => {
  setLang(getLang() === 'zh' ? 'en' : 'zh'); try { localStorage.setItem('circuit-lang', getLang()); } catch { /* private window */ }
  drawLabels(); guideKey = ''; hoverKey = ''; if (snap) drawGuide(snap); if (lesson.mark !== null) enterStep(false);
};
function remember(tab) { try { localStorage.setItem('circuit-guide', JSON.stringify({ li: lesson.li, si: lesson.si, tab: tab ?? ($('learnPane').hidden ? 'help' : 'learn') })); } catch { /* private window */ } }
function showTab(t) { $('helpPane').hidden = t !== 'help'; $('learnPane').hidden = t !== 'learn'; $('tabHelp').classList.toggle('on', t === 'help'); $('tabLearn').classList.toggle('on', t === 'learn'); remember(t); enterStep(false); }
$('tabHelp').onclick = () => showTab('help'); $('tabLearn').onclick = () => showTab('learn');
const targets = spec => { if (!spec) return []; if (spec[0] === '#') return [$(spec.slice(1))]; const [k, v] = spec.split(':'); return k === 'btn' ? [btnEls[v]] : k === 'knob' ? [knobEls[v].querySelector('.dial')] : v.split(',').map(n => padEls[n - 1]); };
function enterStep(reset = true) {
  document.querySelectorAll('.hl').forEach(e => e.classList.remove('hl')); clearTimeout(lesson.timer); lesson.timer = null;
  if ($('learnPane').hidden || !snap) return;
  const L = LESSONS[lesson.li], st = L.steps[lesson.si];
  if (reset || lesson.mark === null) lesson.mark = st.mark ? st.mark(snap) : {};
  $('lessonSel').value = lesson.li; $('stepNo').textContent = T(`第 ${lesson.si + 1} 步，共 ${L.steps.length} 步`, `Step ${lesson.si + 1} of ${L.steps.length}`); $('stepText').textContent = st.text; $('stepState').textContent = '';
  targets(st.target).forEach(e => e?.classList.add('hl'));
  $('prevStep').disabled = lesson.li === 0 && lesson.si === 0; $('nextStep').textContent = lesson.si === L.steps.length - 1 ? (lesson.li === LESSONS.length - 1 ? T('完成', 'Finish') : T('下一課', 'Next lesson')) : T('下一步', 'Next');
  remember(); checkStep();
}
function move(d) {
  let { li, si } = lesson; si += d;
  if (si < 0) { if (li === 0) return; li--; si = LESSONS[li].steps.length - 1; } else if (si >= LESSONS[li].steps.length) { if (li === LESSONS.length - 1) return; li++; si = 0; }
  lesson.li = li; lesson.si = si; lesson.mark = null; enterStep();
}
function checkStep() {
  if ($('learnPane').hidden || !snap) return; const st = LESSONS[lesson.li].steps[lesson.si];
  if (st.manual || !st.done || lesson.timer) return;
  let ok = false; try { ok = st.done(snap, lesson.mark || {}); } catch { ok = false; }
  if (ok) { $('stepState').textContent = T('✓ 做到了', '✓ Done'); lesson.timer = setTimeout(() => { lesson.timer = null; move(1); }, 1100); }
}
$('prevStep').onclick = () => move(-1); $('nextStep').onclick = () => move(1);
$('lessonSel').onchange = e => { lesson.li = +e.target.value; lesson.si = 0; lesson.mark = null; enterStep(); };
function drawGuide(s) {
  const p = s.panel, t = s.state.tracks[p.track], key = JSON.stringify([p.view, p.track, p.expand, p.mixerMode, p.fxMode, s.state.fx, s.state.tempo, s.state.swing, s.state.root, s.state.scale, t.patterns[t.chain[0]].rate]);
  if (key !== guideKey) { guideKey = key; const [title, lines] = viewHelp(s); $('viewTitle').textContent = T('現在的畫面：', 'This view: ') + title; const ul = $('viewLines'); ul.textContent = ''; for (const l of lines) { const li = document.createElement('li'); li.textContent = l; ul.append(li); } }
  const m = $('modNote'), note = modNote(s); m.hidden = !note; m.textContent = note;
  drawHover(); if (lesson.mark === null) enterStep(); else checkStep();
}
if (snap) drawGuide(snap);
