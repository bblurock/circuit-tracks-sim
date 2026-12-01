// Project checker: finds things in a project that will sound wrong or not as written, without anyone listening.
//
//   node check.mjs library/<name>.json [--render]
//
// It exists because a timing bug (swing delaying a quarter-note track by 150 ms) was found by ear instead of by a
// check. Two kinds of findings:
//   error   what plays differs from what is stored (a sequencer or engine fault, or data the engine cannot honour)
//   warn    it plays as stored, but probably not as intended (cut-off chords, silent tracks, changed pitches ...)
//   info    worth knowing
// The timing check does not ask the sequencer where events are: it works the expected time of every stored step out
// from first principles (step number x step length, plus the documented swing and micro-step rules) and compares
// that with what the sequencer emits.
import fs from 'node:fs';
import * as M from './core/model.js';
import { TRACKS, RATES, TICKS, stepHasData } from './core/model.js';
import { schedule, cycleBeats } from './core/sequencer.js';
import { noteName, inScale } from './core/scales.js';
import { PATCHES } from './dsp/patches.js';
import { SAMPLE_NAMES, hasSample } from './dsp/drums.js';
import { Engine } from './dsp/engine.js';
import { bankName } from './dsp/bank.js';

const EPS = 1e-6, sb = p => RATES[p.rate].units / 24, len = p => p.end - p.start + 1;
const order = p => { // step indices of one pass, by direction (random is not predictable: null)
  const f = Array.from({ length: len(p) }, (_, k) => p.start + k);
  return p.dir === 0 ? f : p.dir === 1 ? f.slice().reverse() : p.dir === 2 ? (len(p) > 1 ? [...f, ...f.slice().reverse()] : f) : null;
};
const active = (t, c) => { for (let i = c[0]; i <= c[1]; i++) if (t.patterns[i].steps.some(stepHasData)) return true; return false; };
const chainBeats = (t, c) => { let b = 0; for (let i = c[0]; i <= c[1]; i++) { const p = t.patterns[i]; b += (p.dir === 2 && len(p) > 1 ? 2 * len(p) : len(p)) * sb(p); } return b; };

// Expected events over `beats`, from the stored data alone.
export function expectedEvents(s, beats) {
  const out = [], swing = (s.swing / 50 - 1) * 0.25, unpredictable = new Set();
  const emit = (ti, st, t, stepBeats) => {
    const g = t * 4, at = t + (Math.abs(g - Math.round(g)) < EPS && (Math.round(g) & 1) ? swing : 0); // swing: every second 16th of the project grid
    if (!st || !stepHasData(st) || s.tracks[ti].mute) return;
    const opt = st.prob < 8;
    if (TRACKS[ti].kind === 'drum') { for (let m = 0; m < TICKS; m++) if (st.hits >> m & 1) out.push({ t: at + m / TICKS * stepBeats, track: ti, type: 'drum', key: st.sample ?? s.tracks[ti].sample, opt }); }
    else for (const nt of st.notes) out.push({ t: at + nt.m / TICKS * stepBeats, track: ti, type: 'note', key: M.toMidi(s, nt.n), dur: nt.g / TICKS * stepBeats, opt });
  };
  const play = (ti, chain, from, to, cursor) => { // walk a track's chain from beat `from` to `to`; cursor = {pat, k, t} carried between scenes
    const t = s.tracks[ti]; let c = cursor || { pat: chain[0], k: 0, t: from };
    for (let guard = 0; c.t < to - EPS && guard < 100000; guard++) {
      const p = t.patterns[c.pat], o = order(p); if (!o) { unpredictable.add(ti); return null; }
      if (c.k >= o.length) { c.k = 0; c.pat = c.pat >= chain[1] ? chain[0] : c.pat + 1; continue; }
      emit(ti, p.steps[o[c.k]], c.t, sb(p)); c.k++; c.t += sb(p);
    }
    return c;
  };
  if (!s.sceneChain) s.tracks.forEach((t, ti) => play(ti, t.chain, 0, beats));
  else {
    const chainsOf = i => s.scenes[i] || s.tracks.map(() => [0, 0]); let at = 0, cur = [], prev = null;
    for (let i = s.sceneChain[0]; at < beats - EPS; i = i >= s.sceneChain[1] ? s.sceneChain[0] : i + 1) {
      const ch = chainsOf(i); let d = 0; s.tracks.forEach((t, k) => { if (active(t, ch[k])) d = Math.max(d, chainBeats(t, ch[k])); }); d = d || 4;
      s.tracks.forEach((t, k) => { cur[k] = play(k, ch[k], at, Math.min(beats, at + d), null); }); // every scene starts all tracks from the top
      prev = ch; at += d;
    }
  }
  return { events: out.filter(e => e.t < beats - EPS), unpredictable };
}

export function checkProject(s, { render = false } = {}) {
  const F = [], add = (level, track, text) => F.push({ level, track: track == null ? '' : TRACKS[track].id, text });
  const beats = cycleBeats(s), hasPack = PATCHES.length > 128;
  if (s.pack && hasPack && bankName !== s.pack) add('warn', null, `was made with the pack "${s.pack}" but "${bankName}" is imported: its pack sounds will be different ones`);
  // ---- 1. timing: what the sequencer emits vs what the stored steps imply ----
  const got = schedule(s, beats).filter(e => e.type !== 'macro'), { events: want, unpredictable } = expectedEvents(s, beats);
  for (const ti of unpredictable) add('info', ti, 'plays in random order: its timing cannot be checked step by step');
  const key = e => `${e.track}|${e.type}|${e.type === 'drum' ? e.sample : e.midi}`, wk = e => `${e.track}|${e.type}|${e.key}`;
  const pool = new Map(); for (const e of want) { if (unpredictable.has(e.track)) continue; (pool.get(wk(e)) || pool.set(wk(e), []).get(wk(e))).push(e); }
  const late = new Map(); let unmatched = 0;
  for (const e of got) {
    if (unpredictable.has(e.track)) continue;
    const list = pool.get(key(e)) || []; let best = -1, bd = Infinity; list.forEach((w, i) => { const d = Math.abs(w.t - e.t); if (!w.used && d < bd) { bd = d; best = i; } });
    if (best < 0 || bd > 0.5) { unmatched++; add('error', e.track, `plays ${e.type === 'drum' ? 'sample ' + e.sample : noteName(e.midi)} at beat ${+e.t.toFixed(3)}, which no stored step accounts for`); continue; }
    const w = list[best]; w.used = true;
    if (bd > 1e-4) { const k = e.track; (late.get(k) || late.set(k, []).get(k)).push([w.t, e.t]); }
    if (e.type === 'note' && Math.abs(e.dur - w.dur) > 1e-4) add('error', e.track, `${noteName(e.midi)} at beat ${+e.t.toFixed(3)} lasts ${+e.dur.toFixed(3)} beats, stored gate is ${+w.dur.toFixed(3)}`);
  }
  for (const [k, list] of late) { const ms = d => Math.round(d * 60 / s.tempo * 1000); add('error', k, `${list.length} event(s) are not where their steps put them, e.g. expected beat ${+list[0][0].toFixed(3)}, plays at ${+list[0][1].toFixed(3)} (${ms(list[0][1] - list[0][0])} ms off)`); }
  for (const [k, list] of pool) { const miss = list.filter(w => !w.used && !w.opt); if (miss.length) add('error', +k.split('|')[0], `${miss.length} stored event(s) never play, first at beat ${+miss[0].t.toFixed(3)}`); }
  // ---- 2. per track: data that will not sound as written ----
  s.tracks.forEach((t, ti) => {
    const kind = TRACKS[ti].kind, used = new Set(); if (s.sceneChain) for (let i = s.sceneChain[0]; i <= s.sceneChain[1]; i++) { const c = (s.scenes[i] || [])[ti] || [0, 0]; for (let p = c[0]; p <= c[1]; p++) used.add(p); } else for (let p = t.chain[0]; p <= t.chain[1]; p++) used.add(p);
    const hasData = [...used].some(pi => t.patterns[pi].steps.some(stepHasData));
    t.patterns.forEach((p, pi) => { if (!used.has(pi) && p.steps.some(stepHasData)) add('info', ti, `pattern ${pi + 1} has data but is not in any chain that plays`); });
    if (!hasData) return;
    if (t.mute) add('warn', ti, 'has data but is muted');
    if (t.level === 0) add('warn', ti, 'has data but its level is 0');
    const patch = kind === 'synth' ? PATCHES[t.patch] : null;
    const fb = kind === 'synth' ? PATCHES[t.fallbackPatch ?? (t.patch & 127)] : null;
    if (kind === 'synth' && t.sampler && !hasSample(t.sampler.sample)) add('warn', ti, `is a sample instrument on sample ${t.sampler.sample}, which is not imported; its patch plays instead`);
    if (kind === 'synth' && !patch) add('warn', ti, `uses patch ${t.patch}, which needs an imported pack${s.pack ? ` ("${s.pack}")` : ''}; the built-in patch "${fb.name}" plays instead`);
    for (const pi of used) {
      const p = t.patterns[pi], where = i => `pattern ${pi + 1} step ${i + 1}`;
      if (s.swing !== 50 && p.rate !== 4 && p.steps.some(stepHasData)) add('info', ti, `pattern ${pi + 1} runs at ${RATES[p.rate].name}: swing only moves notes that land on off-16ths, so this pattern may not swing`);
      p.steps.forEach((st, i) => {
        if (!stepHasData(st)) return;
        if (i < p.start || i > p.end) { add('info', ti, `${where(i)} holds data outside the pattern range ${p.start + 1}-${p.end + 1}; it never plays`); return; }
        if (st.prob < 8) add('info', ti, `${where(i)} plays only ${st.prob * 12.5}% of the time`);
        if (kind === 'drum') { const smp = st.sample ?? t.sample; if (smp >= 64 && !hasPack) add('warn', ti, `${where(i)} uses pack sample ${smp}; without the pack a built-in sound plays`); return; }
        if ((patch || fb).mono && st.notes.length > 1) add('warn', ti, `${where(i)} has ${st.notes.length} notes but patch "${(patch || fb).name}" is monophonic: only one sounds`);
        for (const nt of st.notes) {
          const midi = M.toMidi(s, nt.n);
          if (!inScale(nt.n, s.scale)) add('warn', ti, `${where(i)}: stored ${noteName(nt.n + s.root)} is not in the scale and sounds as ${noteName(midi)}`);
          if (midi < 21 || midi > 108) add('warn', ti, `${where(i)}: ${noteName(midi)} is outside the piano range`);
        }
      });
    }
  });
  // ---- 3. polyphony: more than six notes at once on a synth cut each other off ----
  for (const ti of [0, 1]) {
    const patch = PATCHES[s.tracks[ti].patch] || PATCHES[s.tracks[ti].fallbackPatch ?? (s.tracks[ti].patch & 127)]; if (!patch) continue;
    const p = patch.apply ? patch.apply(patch.macroInit) : patch, rel = Math.min(p.aR ?? 0.2, 4) * s.tempo / 60 * 0.5; // beats until a released note is ~-20 dB
    const notes = got.filter(e => e.track === ti && e.type === 'note'); if (!notes.length || p.mono) continue;
    let maxHeld = 0, maxAll = 0, at = 0;
    for (const e of notes) { const held = notes.filter(o => o.t <= e.t + EPS && o.t + o.dur > e.t + EPS).length, all = notes.filter(o => o.t <= e.t + EPS && o.t + o.dur + rel > e.t + EPS).length; if (held > maxHeld) { maxHeld = held; at = e.t; } maxAll = Math.max(maxAll, all); }
    if (maxHeld > 6) add('warn', ti, `${maxHeld} notes are held at once at beat ${+at.toFixed(2)}; the synth has 6 voices, so held notes get cut off`);
    else if (maxAll > 6) add('info', ti, `up to ${maxAll} notes overlap once release tails are counted; some tails are cut short by the 6-voice limit`);
  }
  // ---- 4. routing ----
  for (const [k, sc] of Object.entries(s.sidechain)) { if (!sc.preset) continue; const d = 4 + sc.source; if (!got.some(e => e.track === d)) add('warn', TRACKS.findIndex(t => t.id === k), `side chain is triggered by ${TRACKS[d].id}, which never plays`); }
  if (Math.abs(s.master.filter) > 0.5) add('info', null, `the master filter is far from centre (${s.master.filter.toFixed(2)}): much of the ${s.master.filter < 0 ? 'top' : 'bottom'} end is removed`);
  // ---- 5. optional: render one cycle and look at the audio ----
  if (render) {
    const eng = new Engine(44100), n = Math.round(beats * 60 / s.tempo * 44100), L = new Float32Array(n), R = new Float32Array(n);
    eng.setState(structuredClone(s)); eng.play(true); eng.process(L, R, n);
    let pk = 0, hot = 0, nan = 0, dc = 0; for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (!(a === a)) nan++; if (a > pk) pk = a; if (a > 0.8) hot++; dc += L[i]; }
    const tot = eng.energy.reduce((a, b) => a + b, 0) || 1;
    if (nan) add('error', null, `${nan} samples are not numbers`);
    eng.energy.forEach((e, ti) => { const has = got.some(x => x.track === ti); if (has && e / tot < 1e-4) add('warn', ti, `is ${e > 0 ? (-10 * Math.log10(e / tot)).toFixed(0) + ' dB below the mix' : 'silent'} although it has events`); });
    if (eng.comp.maxGr > 9 || eng.comp.over6 / n > 0.25) add('warn', null, `the master compressor is working very hard (up to ${eng.comp.maxGr.toFixed(1)} dB of gain reduction, more than 6 dB for ${(100 * eng.comp.over6 / n).toFixed(0)}% of the time): it will pump. Lower the track levels and raise the master volume instead`);
    else if (eng.comp.over6 / n > 0.1) add('info', null, `the master compressor reduces by more than 6 dB for ${(100 * eng.comp.over6 / n).toFixed(0)}% of the time`);
    if (hot / n > 0.01) add('warn', null, `${(100 * hot / n).toFixed(1)}% of samples are in the limiter's range (peak ${(20 * Math.log10(pk)).toFixed(1)} dBFS): lower some levels`);
    if (Math.abs(dc / n) > 0.005) add('warn', null, `DC offset ${(dc / n).toFixed(4)}`);
    const st = eng.synths.map(sy => sy.stolenHeld || 0);
    st.forEach((c, ti) => { if (c) add('warn', ti, `${c} time(s) a note that was still held was cut off to make room for a new one`); });
    const tails = eng.synths.map(sy => sy.stolenTail || 0); tails.forEach((c, ti) => { if (c > 8) add('info', ti, `${c} release tails were cut short by new notes`); });
  }
  const rank = { error: 0, warn: 1, info: 2 }; F.sort((a, b) => rank[a.level] - rank[b.level]);
  // identical lines collapse into one with a count
  const merged = []; for (const f of F) { const m = merged.find(x => x.level === f.level && x.track === f.track && x.text.replace(/\d+/g, '#') === f.text.replace(/\d+/g, '#')); if (m) m.count++; else merged.push({ ...f, count: 1 }); }
  return merged;
}
export function report(findings) {
  if (!findings.length) return 'No findings.';
  const n = l => findings.filter(f => f.level === l).length;
  return `${n('error')} error(s), ${n('warn')} warning(s), ${n('info')} note(s)\n` + findings.map(f => `${f.level.toUpperCase().padEnd(5)} ${f.track.padEnd(7)} ${f.text}${f.count > 1 ? `  (and ${f.count - 1} more like it)` : ''}`).join('\n');
}

if (process.argv[1]?.endsWith('check.mjs')) {
  const files = process.argv.slice(2).filter(a => !a.startsWith('--')), render = process.argv.includes('--render');
  // use the imported pack, as the daemon does (CIRCUIT_SIM_PACK points at another unpacked pack folder)
  const packDir = process.env.CIRCUIT_SIM_PACK ? new URL(process.env.CIRCUIT_SIM_PACK.replace(/\/?$/, '/'), 'file://') : new URL('./pack/', import.meta.url);
  if (fs.existsSync(new URL('index.json', packDir))) {
    const { useBank, parseWav } = await import('./dsp/bank.js'), dir = packDir, idx = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8')), samples = [], sampleSr = [];
    idx.samples.forEach((x, i) => { try { const w = parseWav(fs.readFileSync(new URL(x.url, dir))); samples[i] = w.data; sampleSr[i] = w.sr; } catch { /* skip */ } });
    useBank({ userOnly: !!idx.userOnly, sampleRoots: idx.samples.map(x => x?.root ?? null), name: idx.name, patches: idx.patches.map(p => Array.from(fs.readFileSync(new URL(p.url, dir)))), samples, sampleSr, sampleNames: idx.samples.map(x => x?.name) });
  }
  let bad = 0;
  for (const f of files) { const s = JSON.parse(fs.readFileSync(f, 'utf8')), r = checkProject(s, { render }); console.log(`\n== ${s.name} (${cycleBeats(s)} beats) ==\n${report(r)}`); if (r.some(x => x.level === 'error')) bad++; }
  process.exit(bad ? 1 : 0);
}
