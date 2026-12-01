// Fit a synth patch to reference recordings by analysis-by-synthesis.
// The loss is a level-normalised distance between log-frequency spectrograms (what is heard over time) plus the
// stereo width per band. Continuous parameters are tuned by coordinate pattern search; discrete ones (waveforms,
// intervals, filter type) by trying each option. Some targets are held out to check that the fit generalises.
//
//   node fit.mjs <spec.json>      spec: {base:{...patch fields}, fx:{reverb,delay}, targets:[{file, notes:[midi], vel, gateBeats, bpm, test?}], out,
//                                        fit:[names]}   fit = the only parameters allowed to move. Use it when the structure of
//                                        the sound is already known from measurement: with short or impure clips an
//                                        unconstrained fit explains the impurities instead of the sound.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as M from './core/model.js';
import { Engine } from './dsp/engine.js';
import { makePatch, DEFAULT_PATCH } from './dsp/synth.js';
import { spectrum } from './render.mjs';

const SR = 44100, N = 2048, HOP = 512, NB = 40, F0 = 45, F1 = 12000;
const edges = Array.from({ length: NB + 1 }, (_, i) => F0 * (F1 / F0) ** (i / NB));
export function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 }), x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), n = x.length / 2, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; } return { L, R };
}
// log-band spectrogram of mid, and time-averaged side/mid ratio per band
export function features({ L, R }) {
  const n = L.length, mid = new Float32Array(n), side = new Float32Array(n); for (let i = 0; i < n; i++) { mid[i] = (L[i] + R[i]) / 2; side[i] = (L[i] - R[i]) / 2; }
  const band = (sp) => edges.slice(0, NB).map((a, b) => { let e = 0; for (let i = Math.ceil(a * N / SR); i < edges[b + 1] * N / SR; i++) e += sp[i] * sp[i]; return e; });
  const frames = [], mE = new Float64Array(NB), sE = new Float64Array(NB);
  for (let st = 0; st + N <= n; st += HOP) { const bm = band(spectrum(mid, st, N)), bs = band(spectrum(side, st, N)); frames.push(bm.map(e => 10 * Math.log10(e + 1e-12))); bm.forEach((e, k) => { mE[k] += e; sE[k] += bs[k]; }); }
  let peak = -Infinity; for (const f of frames) for (const v of f) if (v > peak) peak = v;
  return { frames: frames.map(f => f.map(v => Math.max(v - peak, -70))), width: Array.from(mE, (m, k) => m > 1e-9 ? Math.max(-40, Math.min(0, 10 * Math.log10((sE[k] + 1e-15) / m))) : null), loud: Array.from(mE, m => m) };
}
export function distance(a, b) {
  const T = Math.min(a.frames.length, b.frames.length); let d = 0, c = 0;
  for (let t = 0; t < T; t++) for (let k = 0; k < NB; k++) { const x = a.frames[t][k], y = b.frames[t][k]; if (x <= -69 && y <= -69) continue; d += Math.min(40, Math.abs(x - y)); c++; }
  let w = 0, wc = 0; const tot = a.loud.reduce((p, q) => p + q, 0);
  if (a.width.every(v => v == null || v < -30)) return { spec: d / Math.max(1, c), width: 0, total: d / Math.max(1, c) }; // a mono reference says nothing about width
  for (let k = 0; k < NB; k++) if (a.width[k] != null && b.width[k] != null) { const wt = a.loud[k] / tot; w += wt * Math.abs(a.width[k] - b.width[k]); wc += wt; }
  return { spec: d / Math.max(1, c), width: wc ? w / wc : 0, total: d / Math.max(1, c) + 0.25 * (wc ? w / wc : 0) };
}
// the fitted parameters keep their value at the knobs' starting positions; the macros move around them
export function withMacros(q) {
  const c = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return { ...q, macros: [[['o2lvl', c(q.o2lvl - 0.4, 0, 1), c(q.o2lvl + 0.4, 0, 1)]], [['mod0', 0, 0.6]], [['aR', q.aR * 0.15, Math.min(12, q.aR * 2.5)]], [['fenv', c(q.fenv - 0.3, 0, 0.9), c(q.fenv + 0.3, 0, 0.9)]],
    [['cutoff', c(q.cutoff - 0.3, 0.05, 1), c(q.cutoff + 0.3, 0.05, 1)]], [['res', 0, 0.9]], [['mod1', 0, 0.3]], [['chorus', c(q.chorus - 0.5, 0, 1), c(q.chorus + 0.5, 0, 1)]]],
    macroInit: [0.5, 0, 0.4, 0.5, 0.5, q.res / 0.9, 0, 0.5] };
}
export function renderNote(q, fx, tg) {
  const s = M.newProject(); M.setProject(s, { tempo: tg.bpm || 120, scale: 'Chromatic' }); if (fx.reverb) M.setFx(s, { reverb: fx.reverb }); if (fx.delay) M.setFx(s, { delay: fx.delay });
  M.setTrack(s, { track: 'synth1', reverb: Math.round(q.revSend ?? 0), delay: Math.round(q.dlySend ?? 0), level: 100 });
  M.setPattern(s, { track: 'synth1', rate: '1/4', steps: [{ step: 1, notes: tg.notes, gate: tg.gateBeats || 1, vel: tg.vel || 100 }] }); s.tracks[0].macros = null;
  const eng = new Engine(SR); eng.setState(s); eng.synths[0].setPatch(makePatch(withMacros(q)));
  const n = tg.frames, L = new Float32Array(n), R = new Float32Array(n); eng.play(true); eng.process(L, R, n); return { L, R };
}
const CONT = { o2lvl: [0, 1], cutoff: [0.15, 0.95], fenv: [0, 0.7], fD: [0.03, 4], fS: [0, 1], res: [0, 0.6], ktrack: [0, 1], aA: [0.001, 0.08], aD: [0.1, 9], aS: [0, 1], aR: [0.05, 10],
  drive: [0, 1], dist: [0, 0.8], o1dens: [0, 1], o1det: [0.02, 0.6], fA: [0.001, 1.5], fR: [0.02, 3],
  fm: [0, 8], eD: [0.02, 3], eS: [0, 0.6], click: [0, 0.6], drift: [0, 18], spread: [0, 1], chorus: [0, 1], chRate: [0.1, 3], sub: [0, 0.7], noise: [0, 0.08], o2cents: [-20, 20], eqLo: [-9, 9], eqHi: [-12, 6], revSend: [0, 127], dlySend: [0, 127] };
const DISC = { o1wave: ['sine', 'tri', 'organ', 'hollow', 'glass', 'bell', 'vocal', 'saw', 'pulse'], o2wave: ['sine', 'tri', 'saw', 'bell'], o2semi: [-12, 0, 7, 12, 19, 24], ftype: ['lp12', 'lp24', 'bp', 'hp12'] };

if (process.argv[1]?.endsWith('fit.mjs')) {
  const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), fx = spec.fx || {};
  const targets = spec.targets.map(t => { const a = decode(t.file); return { ...t, frames: a.L.length, feat: features(a) }; });
  const loss = (q, test) => { const ts = targets.filter(t => !!t.test === test); let tot = 0, sp = 0, wd = 0; for (const t of ts) { const d = distance(t.feat, features(renderNote(q, fx, t))); tot += d.total; sp += d.spec; wd += d.width; } return { total: tot / ts.length, spec: sp / ts.length, width: wd / ts.length }; };
  let q = { ...DEFAULT_PATCH, aVel: 0.4, revSend: 30, dlySend: 15, ...spec.base }; delete q.macros; delete q.macroInit; delete q.mods;
  const hasTest = targets.some(t => t.test);
  const show = (tag, q) => { const a = loss(q, false), b = hasTest ? loss(q, true) : { total: NaN, spec: NaN, width: NaN }; console.log(`${tag.padEnd(10)} train ${a.total.toFixed(2)} (spectrum ${a.spec.toFixed(2)} dB, width ${a.width.toFixed(1)} dB)   held-out ${b.total.toFixed(2)} (spectrum ${b.spec.toFixed(2)} dB, width ${b.width.toFixed(1)} dB)`); return a; };
  let cur = show('start', q).total; const first = cur;
  for (let round = 1, step = 0.2; round <= 14 && step >= 0.02; round++) {
    let improved = false;
    for (const [k, opts] of Object.entries(DISC)) for (const o of opts) { if (o === q[k] || (spec.fit && !spec.fit.includes(k))) continue; const t = { ...q, [k]: o }, l = loss(t, false).total; if (l < cur - 1e-3) { q = t; cur = l; improved = true; } }
    for (const [k, [lo, hi]] of Object.entries(CONT)) for (const dir of [1, -1]) { if (spec.fit && !spec.fit.includes(k)) break; const v = Math.min(hi, Math.max(lo, q[k] + dir * step * (hi - lo))); if (v === q[k]) continue; const t = { ...q, [k]: v }, l = loss(t, false).total; if (l < cur - 1e-3) { q = t; cur = l; improved = true; break; } }
    console.log(`round ${String(round).padStart(2)} loss ${cur.toFixed(3)} step ${step.toFixed(3)}`); if (!improved) step /= 2;
  }
  show('fitted', q);
  const keep = Object.fromEntries(Object.entries(q).filter(([k, v]) => DEFAULT_PATCH[k] !== v || k in CONT || k in DISC).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(4) : v]));
  keep._loss = { start: +first.toFixed(2), fitted: +cur.toFixed(2) };
  fs.writeFileSync(spec.out, JSON.stringify(keep, null, 1)); console.log(`train loss ${first.toFixed(2)} -> ${cur.toFixed(2)}; wrote ${spec.out}`);
}
