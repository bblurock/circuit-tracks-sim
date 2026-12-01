// Project state and every edit command. No DOM, no audio: shared by the browser, the daemon and tests.
// Behaviour follows the Circuit Tracks User Guide v3; anything the manual leaves open is marked
// DESIGN DECISION and listed in README.md.
import { SCALES, parseNote, parseRoot, scaleIndex, noteName, snap, inScale } from './scales.js';
import { PATCHES } from '../dsp/patches.js';

// A patch's octave is the keyboard's default octave for that patch (UG p26: pressing both arrows returns to
// "the Patch's default octave"). It moves the pads, never the stored notes.
export const patchOctave = i => PATCHES[i]?.octave || 0;
// With a pack imported, Preset View and the drum sample pads show the pack's sounds (patches 128+, samples 64+).
// A bank that only holds the user's own samples (no patches) does not become the default: the built-in sounds stay on the pads.
export const patchBase = () => PATCHES.length > 128 && !PATCHES.userOnly ? 128 : 0;
export const sampleBase = () => PATCHES.length > 128 && !PATCHES.userOnly ? 64 : 0;
// Point a fresh project at the pack's default sounds (patch 1 / 33, samples 1, 3, 5, 9 of the pack).
export function usePackDefaults(s) { const pb = patchBase(), sb = sampleBase(); if (!pb) return s; s.tracks.forEach((t, i) => { if (TRACKS[i].kind === 'synth') { t.patch += pb; t.octave = patchOctave(t.patch); } else if (TRACKS[i].kind === 'drum') t.sample += sb; }); return s; }

export const TRACKS = [
  { id: 'synth1', kind: 'synth', name: 'Synth 1' }, { id: 'synth2', kind: 'synth', name: 'Synth 2' },
  // SIMULATOR ADDITION: on the device the two MIDI tracks only send notes to external gear and make no sound.
  // Here they are two more synth tracks (own patch, macros, level, sends), so six pitched/drum voices become eight.
  { id: 'midi1', kind: 'synth', name: 'MIDI 1', midi: true }, { id: 'midi2', kind: 'synth', name: 'MIDI 2', midi: true },
  { id: 'drum1', kind: 'drum', name: 'Drum 1' }, { id: 'drum2', kind: 'drum', name: 'Drum 2' },
  { id: 'drum3', kind: 'drum', name: 'Drum 3' }, { id: 'drum4', kind: 'drum', name: 'Drum 4' },
];
// Sync rates (UG p53-56). units = step length in 1/24 beat.
export const RATES = [['1/4', 24], ['1/4T', 16], ['1/8', 12], ['1/8T', 8], ['1/16', 6], ['1/16T', 4], ['1/32', 3], ['1/32T', 2]]
  .map(([name, units]) => ({ name, units }));
export const DIRS = ['forwards', 'reverse', 'ping-pong', 'random'];
export const TICKS = 6;            // micro steps per step
export const MAX_NOTES = 6;        // notes per synth step
export const FIXED_VEL = 96;
export const VEL_TABLE = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127];
export const REVERBS = ['Small Chamber', 'Small Room 1', 'Small Room 2', 'Large Room', 'Hall', 'Large Hall', 'Hall - long reflection', 'Large Hall - long reflection'];
export const DELAYS = ['Slapback Fast', 'Slapback Slow', '32nd Triplets', '32nd', '16th Triplets', '16th', '16th Ping Pong', '16th Ping Pong Swung', '8th Triplets', '8th dotted Ping Pong', '8th', '8th Ping Pong', '8th Ping Pong Swung', '4th Triplets', '4th dotted Ping Pong Swung', '4th Triplets Ping Pong Wide'];
// Drum macro defaults. Only macros 2/4/6/8 are active on drums: pitch, decay, distortion, EQ.
// DESIGN DECISION: decay 1 = the sample's full natural length (the PRG prints default 0 but does not define its sense).
const DRUM_MACROS = [0, 0.5, 0, 1, 0, 0, 0, 0.5];
const DEFAULT_SAMPLE = { drum1: 0, drum2: 2, drum3: 4, drum4: 8 }; // UG p60

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const need = (c, msg) => { if (!c) throw new Error(msg); };

export function newPattern() {
  return { start: 0, end: 15, rate: 4, dir: 0, steps: Array(32).fill(null) };
}
export function newStep() {
  // notes: synth/MIDI [{n, v, g, m}] (n root-relative semitone, v velocity, g gate in ticks, m micro step 0-5)
  // hits: drum micro-step bitmask (bit 0 = on the step); v drum velocity; sample: per-step sample flip
  return { notes: [], hits: 0, v: FIXED_VEL, sample: null, prob: 8, tie: false, auto: null };
}
const DEFAULT_PATCH = [0, 32, 36, 8];
export function newProject(name = 'untitled') {
  return {
    version: 1, name, tempo: 120, swing: 50,
    scale: 0, // DESIGN DECISION: Natural Minor (first scale pad); the manual does not name the default
    root: 0, seed: 1,
    tracks: TRACKS.map((t, i) => ({
      patch: t.kind === 'synth' ? DEFAULT_PATCH[i] : 0, // UG p33: Synth 1 = patch 1, Synth 2 = patch 33; MIDI 1 / 2 (simulator): String Pad, Saw Lead
      sample: DEFAULT_SAMPLE[t.id] ?? 0, octave: t.kind === 'synth' ? patchOctave(DEFAULT_PATCH[i]) : 0,
      macros: t.kind === 'drum' ? DRUM_MACROS.slice() : null, // null = use the patch's own macro positions
      level: 100, pan: 0, mute: false, reverb: 0, delay: 0,
      patterns: Array.from({ length: 8 }, newPattern), chain: [0, 0],
    })),
    fx: { reverb: 3, delay: 5, bypass: false }, // DESIGN DECISION: Large Room / 16th (defaults undocumented)
    sidechain: { synth1: { source: 0, preset: 0 }, synth2: { source: 0, preset: 0 } },
    scenes: Array(16).fill(null), scene: 0, sceneChain: null,
    master: { filter: 0, volume: 0.8, compressor: true },
  };
}

// ---------- lookups ----------
export function trackIndex(x) {
  if (typeof x === 'number') { need(x >= 0 && x < 8, 'Track index 0-7'); return x; }
  const k = String(x).toLowerCase().replace(/[\s_-]/g, '');
  const i = TRACKS.findIndex(t => t.id === k);
  need(i >= 0, `Unknown track "${x}". One of: ${TRACKS.map(t => t.id).join(', ')}`);
  return i;
}
const patIdx = (x, def) => { if (x == null) return def; need(x >= 1 && x <= 8, 'Pattern 1-8'); return (x | 0) - 1; };
const stepIdx = x => { need(Number.isInteger(x) && x >= 1 && x <= 32, `Step must be 1-32, got ${x}`); return x - 1; };
export const kindOf = ti => TRACKS[ti].kind;
export const stepHasData = st => !!st && (st.notes.length > 0 || st.hits > 0);
export function patternOf(s, ti, pi) { return s.tracks[ti].patterns[pi ?? s.tracks[ti].chain[0]]; }
function ensureStep(p, i) { return p.steps[i] || (p.steps[i] = newStep()); }
function tidy(p, i) { const st = p.steps[i]; if (st && !stepHasData(st) && !st.auto) p.steps[i] = null; }

// ---------- project ----------
export function setProject(s, a) {
  if (a.name != null) s.name = String(a.name);
  if (a.tempo != null) { need(a.tempo >= 40 && a.tempo <= 240, 'Tempo 40-240 BPM'); s.tempo = Math.round(a.tempo); }
  if (a.swing != null) { need(a.swing >= 20 && a.swing <= 80, 'Swing 20-80 (50 = none)'); s.swing = Math.round(a.swing); }
  if (a.scale != null) s.scale = scaleIndex(a.scale);
  if (a.root != null) s.root = parseRoot(a.root);
  if (a.seed != null) s.seed = a.seed >>> 0;
  return s;
}

// ---------- steps ----------
// Absolute MIDI <-> stored root-relative note.
export const toRel = (s, midi) => midi - s.root;
export const toMidi = (s, n) => snap(n, s.scale) + s.root;

function gateTicks(g) { return clamp(Math.round((g ?? 1) * TICKS), 1, 16 * TICKS); }
function velOf(v) { return clamp(Math.round(v ?? FIXED_VEL), 1, 127); }
function probOf(p) { // a percentage (above 8), a number of lit pads 1-8, or a fraction below 1
  if (p == null) return 8;
  const e = p < 1 ? p * 8 : p > 8 ? p / 12.5 : p;
  return clamp(Math.round(e), 1, 8);
}

// Write one step. Synth/MIDI: {notes:[...], vel, gate (steps), micro (0-5), prob, tie}.
// Drum: {hit:true, vel, micro:[1..6 positions], sample, prob}. notes:[] or hit:false clears the step's sound.
export function setStep(s, a) {
  const ti = trackIndex(a.track), p = patternOf(s, ti, patIdx(a.pattern)), i = stepIdx(a.step);
  const warnings = [];
  if (a.clear) { p.steps[i] = null; return warnings; }
  const st = ensureStep(p, i);
  if (kindOf(ti) === 'drum') {
    if (a.hit === false) st.hits = 0;
    else if (a.hit || a.micro || a.vel != null || a.sample != null) {
      st.hits = a.micro ? [].concat(a.micro).reduce((m, k) => { need(k >= 1 && k <= 6, 'Drum micro step positions are 1-6'); return m | (1 << (k - 1)); }, 0) : (st.hits || 1);
      if (a.vel != null) st.v = velOf(a.vel);
      if (a.sample !== undefined) { need(a.sample === null || (a.sample >= 0 && a.sample < 128), 'Sample 0-127'); st.sample = a.sample; }
    }
  } else if (a.notes) {
    const list = [].concat(a.notes);
    need(list.length <= MAX_NOTES, `At most ${MAX_NOTES} notes per step`);
    st.notes = list.map(x => {
      const o = (x && typeof x === 'object') ? x : { note: x };
      const midi = parseNote(o.note), n = toRel(s, midi);
      if (!inScale(n, s.scale)) warnings.push(`${noteName(midi)} is not in ${NOTE(s)}; it will sound as ${noteName(toMidi(s, n))}`);
      return { n, v: velOf(o.vel ?? a.vel), g: gateTicks(o.gate ?? a.gate), m: clamp((o.micro ?? a.micro ?? 0) | 0, 0, 5) };
    });
  } else {
    for (const nt of st.notes) {
      if (a.vel != null) nt.v = velOf(a.vel);
      if (a.gate != null) nt.g = gateTicks(a.gate);
      if (a.micro != null) nt.m = clamp(a.micro | 0, 0, 5);
    }
  }
  if (a.prob != null) st.prob = probOf(a.prob);
  if (a.tie != null) st.tie = !!a.tie;
  tidy(p, i);
  return warnings;
}
const NOTE = s => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][s.root]} ${SCALES[s.scale].name}`;

// Replace a whole pattern in one call.
//  drums: "x---x---x---x---"  (x = hit vel 96, X = accent 127, o = ghost 48, - or . = rest; 16 or 32 chars; spaces ignored)
//  any track: steps:[{step, ...setStep fields}]
export function setPattern(s, a) {
  const ti = trackIndex(a.track), pi = patIdx(a.pattern, s.tracks[ti].chain[0]), p = s.tracks[ti].patterns[pi];
  const warnings = [];
  if (a.clear || a.drum != null || (a.steps && a.replace !== false)) for (let i = 0; i < 32; i++) { if (p.steps[i]) { p.steps[i].notes = []; p.steps[i].hits = 0; tidy(p, i); } }
  if (a.clear) { Object.assign(p, newPattern()); }
  if (a.drum != null) {
    need(kindOf(ti) === 'drum', 'The "drum" string notation only applies to drum tracks');
    const str = String(a.drum).replace(/[\s|]/g, '');
    need(str.length >= 1 && str.length <= 32, 'Drum string must be 1-32 characters');
    [...str].forEach((c, i) => {
      const v = { x: 96, X: 127, o: 48 }[c];
      need(v || c === '-' || c === '.', `Bad drum character "${c}" (use x X o -)`);
      if (v) { const st = ensureStep(p, i); st.hits = 1; st.v = v; }
    });
    if (a.length == null) a = { ...a, length: str.length <= 16 ? 16 : 32 };
  }
  for (const st of a.steps || []) warnings.push(...setStep(s, { ...st, track: ti, pattern: pi + 1 }));
  if (a.length != null) { need(a.length >= 1 && a.length <= 32, 'Length 1-32'); p.start = 0; p.end = a.length - 1; }
  if (a.start != null) p.start = stepIdx(a.start);
  if (a.end != null) p.end = stepIdx(a.end);
  need(p.start <= p.end, 'Pattern start must not be after its end');
  if (a.rate != null) { const r = RATES.findIndex(x => x.name === a.rate); need(r >= 0, `Rate one of ${RATES.map(x => x.name).join(', ')}`); p.rate = r; }
  if (a.dir != null) { const d = DIRS.indexOf(a.dir); need(d >= 0, `Direction one of ${DIRS.join(', ')}`); p.dir = d; }
  return warnings;
}
// Per-step macro automation for one pattern: values = array (index = step-1) of 0..1 or null.
export function setAutomation(s, a) {
  const ti = trackIndex(a.track), p = patternOf(s, ti, patIdx(a.pattern));
  need(a.macro >= 1 && a.macro <= 8, 'Macro 1-8');
  const k = a.macro - 1;
  for (let i = 0; i < 32; i++) {
    const v = a.clear ? null : a.values?.[i];
    if (v == null) { if (a.clear || (a.values && i < a.values.length)) { const st = p.steps[i]; if (st?.auto) { delete st.auto[k]; if (!Object.keys(st.auto).length) st.auto = null; tidy(p, i); } } }
    else { const st = ensureStep(p, i); (st.auto ||= {})[k] = clamp(v, 0, 1); }
  }
}
export function copyStep(s, ti, pi, from, to) { const p = s.tracks[ti].patterns[pi]; p.steps[to] = p.steps[from] ? structuredClone(p.steps[from]) : null; }
export function copyPattern(s, a) {
  const st = trackIndex(a.track), dt = trackIndex(a.toTrack ?? a.track);
  need((kindOf(st) === 'drum') === (kindOf(dt) === 'drum'), 'Patterns cannot be copied between drum and synth/MIDI tracks');
  s.tracks[dt].patterns[patIdx(a.to)] = structuredClone(s.tracks[st].patterns[patIdx(a.from)]);
}
// Duplicate + Step Page: extend to 32 and copy steps 1-16 onto 17-32 (UG p76).
export function extendPattern(s, ti, pi, copy) {
  const p = s.tracks[ti].patterns[pi];
  if (copy) for (let i = 0; i < 16; i++) p.steps[16 + i] = p.steps[i] ? structuredClone(p.steps[i]) : null;
  p.end = 31;
}
// Mutate (UG p56): shuffle which steps the existing notes/hits sit on, within start..end. Parameters travel with them.
export function mutate(s, ti, pi, rng = Math.random) {
  const p = s.tracks[ti].patterns[pi], idx = [];
  for (let i = p.start; i <= p.end; i++) idx.push(i);
  const vals = idx.map(i => p.steps[i]);
  for (let i = vals.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [vals[i], vals[j]] = [vals[j], vals[i]]; }
  idx.forEach((i, k) => { p.steps[i] = vals[k]; });
}
// Pattern Octave (UG p79). Returns false if any note would leave the range (those stay put).
export function patternOctave(s, ti, pi, dir) {
  let ok = true;
  for (const st of s.tracks[ti].patterns[pi].steps) for (const nt of st?.notes || []) {
    const n = nt.n + 12 * dir;
    if (n + s.root < 0 || n + s.root > 127) ok = false; else nt.n = n;
  }
  return ok;
}

// ---------- tracks, mix, fx ----------
export function setTrack(s, a) {
  const ti = trackIndex(a.track), t = s.tracks[ti], kind = kindOf(ti);
  if (a.patch != null) { need(kind === 'synth', 'Only synth tracks have patches'); need(a.patch >= 0 && a.patch < PATCHES.length, `Patch 0-${PATCHES.length - 1}`); t.patch = a.patch | 0; t.macros = null; t.octave = patchOctave(t.patch); delete t.sampler; }
  // SIMULATOR ADDITION: sampler {sample: 64-127, root?: note} makes an imported sample the sound source of a synth track; null removes it.
  if (a.sampler !== undefined) {
    need(kind === 'synth', 'Only synth and MIDI tracks can be sample instruments');
    if (a.sampler === null) delete t.sampler;
    else { const n = Number(a.sampler.sample); need(Number.isInteger(n) && n >= 64 && n < 128, 'sampler.sample must be an imported sample (64-127)'); const was = t.sampler?.sample; t.sampler = { sample: n };
      if (a.sampler.root != null && a.sampler.root !== '') { const r = typeof a.sampler.root === 'string' && Number.isNaN(Number(a.sampler.root)) ? parseNote(a.sampler.root) : Number(a.sampler.root); need(r >= 0 && r <= 127, 'sampler.root must be a note (for example F1) or a MIDI number 0-127'); t.sampler.root = r; }
      if (was !== n) t.macros = null; }
  }
  if (a.sample != null) { need(kind === 'drum', 'Only drum tracks have samples'); need(a.sample >= 0 && a.sample < 128, 'Sample 0-127 (64 and up are the imported pack)'); t.sample = a.sample | 0; }
  if (a.octave != null) { need(a.octave >= -6 && a.octave <= 5, 'Octave -6..5'); t.octave = a.octave | 0; }
  if (a.level != null) t.level = clamp(Math.round(a.level), 0, 127);
  if (a.pan != null) t.pan = clamp(a.pan, -1, 1);
  if (a.mute != null) t.mute = !!a.mute;
  if (a.reverb != null) t.reverb = clamp(Math.round(a.reverb), 0, 127);
  if (a.delay != null) t.delay = clamp(Math.round(a.delay), 0, 127);
  if (a.macros) for (const [k, v] of Object.entries(a.macros)) {
    need(k >= 1 && k <= 8, 'Macro 1-8');
    (t.macros ||= Array(8).fill(null))[k - 1] = v == null ? null : clamp(v, 0, 1);
  }
}
export function setFx(s, a) {
  if (a.reverb != null) { need(a.reverb >= 1 && a.reverb <= 8, 'Reverb preset 1-8'); s.fx.reverb = a.reverb - 1; }
  if (a.delay != null) { need(a.delay >= 1 && a.delay <= 16, 'Delay preset 1-16'); s.fx.delay = a.delay - 1; }
}
export function setSidechain(s, a) {
  const key = TRACKS[trackIndex(a.target)].id;
  need(key in s.sidechain, 'Side chain targets are synth1 and synth2');
  if (a.source != null) { const d = trackIndex(a.source); need(kindOf(d) === 'drum', 'Side chain source must be a drum track'); s.sidechain[key].source = d - 4; }
  if (a.preset != null) { need(a.preset >= 0 && a.preset <= 7, 'Side chain preset 0 (off) to 7'); s.sidechain[key].preset = a.preset | 0; }
}
export function setMaster(s, a) {
  if (a.filter != null) s.master.filter = clamp(a.filter, -1, 1); // -1 = full low-pass, 0 = off, +1 = full high-pass
  if (a.volume != null) s.master.volume = clamp(a.volume, 0, 1);
  if (a.compressor != null) s.master.compressor = !!a.compressor;
}

// ---------- patterns, chains, scenes ----------
export function setChain(s, a) {
  const t = s.tracks[trackIndex(a.track)], from = patIdx(a.from), to = patIdx(a.to ?? a.from);
  need(from <= to, 'Chain "from" must not be after "to" (chains are contiguous, UG p77)');
  t.chain = [from, to];
}
export function storeScene(s, i) { need(i >= 1 && i <= 16, 'Scene 1-16'); s.scenes[i - 1] = s.tracks.map(t => t.chain.slice()); }
export function clearScene(s, i) { need(i >= 1 && i <= 16, 'Scene 1-16'); s.scenes[i - 1] = null; }
export function selectScene(s, a) {
  const from = a.from ?? a.scene, to = a.to ?? from;
  need(from >= 1 && to <= 16 && from <= to, 'Scene range 1-16, from <= to');
  s.scene = from - 1; s.sceneChain = to > from ? [from - 1, to - 1] : null;
  applyScene(s, from - 1);
}
export function applyScene(s, i) { const sc = s.scenes[i]; s.tracks.forEach((t, k) => { t.chain = sc ? sc[k].slice() : [0, 0]; }); }

// ---------- text summary (for MCP) ----------
export function describe(s, patches, sampleNames) {
  const out = [`Project "${s.name}": ${s.tempo} BPM, swing ${s.swing}, ${NOTE(s)}`,
    `FX: reverb ${s.fx.reverb + 1} ${REVERBS[s.fx.reverb]}, delay ${s.fx.delay + 1} ${DELAYS[s.fx.delay]}; master filter ${s.master.filter}, volume ${s.master.volume}`];
  s.tracks.forEach((t, ti) => {
    const T = TRACKS[ti], used = t.patterns.map((p, i) => p.steps.some(stepHasData) ? i + 1 : 0).filter(Boolean);
    const sound = T.kind === 'synth' && t.sampler ? `sample instrument ${t.sampler.sample} ${sampleNames?.[t.sampler.sample] ?? ''}${t.sampler.root != null ? ` (root ${noteName(Math.round(t.sampler.root))})` : ''}` : T.kind === 'synth' ? `patch ${t.patch} ${patches?.[t.patch]?.name ?? ''}` : T.kind === 'drum' ? `sample ${t.sample} ${sampleNames?.[t.sample] ?? ''}` : 'no sound (external MIDI)';
    out.push(`${T.id}: ${sound}; level ${t.level}, pan ${t.pan}${t.mute ? ', MUTED' : ''}, reverb ${t.reverb}, delay ${t.delay}${T.kind === 'synth' ? `, octave ${t.octave}` : ''}; chain ${t.chain[0] + 1}-${t.chain[1] + 1}; patterns with data: ${used.join(',') || 'none'}`);
    for (const n of used) out.push('  ' + describePattern(s, ti, n - 1));
  });
  for (const [k, v] of Object.entries(s.sidechain)) if (v.preset) out.push(`side chain ${k}: source drum${v.source + 1}, preset ${v.preset}`);
  const sc = s.scenes.map((x, i) => x ? i + 1 : 0).filter(Boolean);
  if (sc.length) out.push(`scenes stored: ${sc.join(',')}; ${s.sceneChain ? `scene chain ${s.sceneChain[0] + 1}-${s.sceneChain[1] + 1}` : `scene ${s.scene + 1} selected`}`);
  return out.join('\n');
}
export function describePattern(s, ti, pi) {
  const p = s.tracks[ti].patterns[pi], drum = kindOf(ti) === 'drum';
  const head = `p${pi + 1} [${p.start + 1}-${p.end + 1} ${RATES[p.rate].name} ${DIRS[p.dir]}]`;
  if (drum) {
    let str = '';
    for (let i = 0; i <= Math.max(p.end, 15); i++) { const st = p.steps[i]; str += st?.hits ? (st.v >= 120 ? 'X' : st.v <= 56 ? 'o' : 'x') : '-'; if (i % 4 === 3) str += ' '; }
    const extra = [];
    p.steps.forEach((st, i) => { if (!st?.hits) return; const e = []; if (st.hits !== 1) e.push('micro ' + [0, 1, 2, 3, 4, 5].filter(k => st.hits >> k & 1).map(k => k + 1).join('+')); if (st.sample != null) e.push('sample ' + st.sample); if (st.prob < 8) e.push(`prob ${st.prob * 12.5}%`); if (e.length) extra.push(`${i + 1}:${e.join(' ')}`); });
    return `${head} ${str.trim()}${extra.length ? '  {' + extra.join('; ') + '}' : ''}`;
  }
  const parts = [];
  p.steps.forEach((st, i) => {
    if (!st?.notes.length) return;
    const g = st.notes[0].g / TICKS, v = st.notes[0].v;
    let x = `${i + 1}:${st.notes.map(nt => noteName(toMidi(s, nt.n))).join('+')}`;
    if (g !== 1) x += ` g${+g.toFixed(2)}`; if (v !== FIXED_VEL) x += ` v${v}`;
    if (st.notes.some(nt => nt.m)) x += ` m${st.notes.map(nt => nt.m).join('/')}`;
    if (st.prob < 8) x += ` p${st.prob * 12.5}%`; if (st.tie) x += ' tie';
    parts.push(x);
  });
  const auto = new Set(); p.steps.forEach(st => st?.auto && Object.keys(st.auto).forEach(k => auto.add(+k + 1)));
  return `${head} ${parts.join(', ')}${auto.size ? `  {automation on macro ${[...auto].join(',')}}` : ''}`;
}
