// Gradient-descent tuning of a project's continuous mix/timbre parameters against a measurable objective.
// It cannot judge whether music is good. It minimises a stated loss made of mix-engineering proxies;
// the notes and the choice of targets are human/creative decisions, and ears have the final say.
//
//   node tune.mjs projects/<name>.json [--validate] [--iters 30]
//
// Method: forward finite differences give the gradient of the loss with respect to each parameter
// (one extra render per parameter), then a normalised step with backtracking line search. When that stalls,
// a coordinate pattern search polishes the result.
import fs from 'node:fs';
import { renderPcm, spectrum } from './render.mjs';
import * as M from './core/model.js';

// ---- objective: pre-registered targets for a soft, steady, small-combo jazz mix ----
export const TARGETS = {
  share: { synth2: 0.46, synth1: 0.30, drum1: 0.15, drum3: 0.05, drum2: 0.03, drum4: 0.01 }, // share of pre-master energy per track
  tilt: -4.5,      // dB per octave of the long-term spectrum, 63 Hz - 8 kHz (pink noise is -3; softer = steeper)
  reson: 6,        // dB: largest allowed third-octave prominence above 800 Hz (a whistling resonance scores worse)
  ripple: 0,       // dB rms deviation of the octave bands from that straight line (no boomy or honky band)
  dynStd: 1.5,     // dB standard deviation of 400 ms loudness: steady, but not flat
  crest: [12, 14.5], // dB peak-to-rms: soft transients without being squashed
  side: -12,       // dB side/mid: some width, mono-safe
  peak: -1.5,      // dBFS ceiling after normalising to -16 LUFS-equivalent rms
};
const W = { share: 1, tilt: 0.5, ripple: 0.5, reson: 1, dyn: 0.5, crest: 1, side: 0.3, peak: 2 };

export function measure(state, beats = 32) {
  const { L, R, sr, energy } = renderPcm(state, { loop: false, beats, tail: 0 }), n = L.length;
  let sum = 0, mid = 0, side = 0, peak = 0;
  for (let i = 0; i < n; i++) { const l = L[i], r = R[i]; sum += l * l + r * r; mid += (l + r) ** 2; side += (l - r) ** 2; peak = Math.max(peak, Math.abs(l), Math.abs(r)); }
  const rms = Math.sqrt(sum / (2 * n)), mono = new Float32Array(n); for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) / 2;
  // octave-band levels
  const N = 8192, acc = new Float64Array(N / 2); for (let st = 0; st + N <= n; st += N) { const sp = spectrum(mono, st, N); for (let i = 0; i < N / 2; i++) acc[i] += sp[i] * sp[i]; }
  const centres = [63, 125, 250, 500, 1000, 2000, 4000, 8000], lv = centres.map(c => { let e = 0; for (let i = Math.ceil(c / Math.SQRT2 * N / sr); i < c * Math.SQRT2 * N / sr; i++) e += acc[i]; return 10 * Math.log10(e + 1e-30); });
  const xs = centres.map((_, i) => i), mx = 3.5, my = lv.reduce((a, b) => a + b) / 8, slope = xs.reduce((a, x, i) => a + (x - mx) * (lv[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const ripple = Math.sqrt(xs.reduce((a, x, i) => a + (lv[i] - (my + slope * (x - mx))) ** 2, 0) / 8);
  // resonance: how far any third-octave band above 800 Hz sticks out over its neighbours two bands away (a whistling filter)
  const third = []; for (let c = 800; c < 9000; c *= 2 ** (1 / 3)) { let e = 0; for (let i = Math.ceil(c / 2 ** (1 / 6) * N / sr); i < c * 2 ** (1 / 6) * N / sr; i++) e += acc[i]; third.push(10 * Math.log10(e + 1e-30)); }
  let reson = 0; for (let i = 2; i < third.length - 2; i++) reson = Math.max(reson, third[i] - (third[i - 2] + third[i + 2]) / 2);
  // short-term level stability
  const win = Math.round(0.4 * sr), hop = win >> 1, st = []; for (let a = 0; a + win <= n; a += hop) { let e = 0; for (let i = a; i < a + win; i++) e += mono[i] * mono[i]; st.push(10 * Math.log10(e / win + 1e-12)); }
  const sm = st.reduce((a, b) => a + b) / st.length, dynStd = Math.sqrt(st.reduce((a, b) => a + (b - sm) ** 2, 0) / st.length);
  const tot = energy.reduce((a, b) => a + b), share = Object.fromEntries(M.TRACKS.map((t, i) => [t.id, energy[i] / tot]));
  const rmsDb = 20 * Math.log10(rms), norm = -19 - rmsDb; // gain that would bring rms to -19 dBFS (about -16 LUFS for this material)
  return { share, tilt: slope, ripple, reson, dynStd, crest: 20 * Math.log10(peak / rms), side: 10 * Math.log10(side / mid + 1e-12), peak: 20 * Math.log10(peak) + norm, rmsDb };
}
export function loss(m) {
  const T = TARGETS, t = {};
  t.share = W.share * Object.entries(T.share).reduce((a, [k, v]) => a + Math.log2((m.share[k] + 1e-4) / v) ** 2, 0) / 6;
  t.tilt = W.tilt * ((m.tilt - T.tilt) / 1.5) ** 2;
  t.ripple = W.ripple * (m.ripple / 3) ** 2;
  t.reson = W.reson * (Math.max(0, m.reson - 6) / 3) ** 2; // up to 6 dB of prominence is ordinary tone colour
  t.dyn = W.dyn * ((m.dynStd - T.dynStd) / 1) ** 2;
  t.crest = W.crest * (Math.max(0, T.crest[0] - m.crest, m.crest - T.crest[1]) / 1.5) ** 2;
  t.side = W.side * ((m.side - T.side) / 3) ** 2;
  t.peak = W.peak * Math.max(0, m.peak - T.peak) ** 2;
  return { total: Object.values(t).reduce((a, b) => a + b), terms: t };
}

// ---- the tunable parameters (all mapped to 0..1) ----
const tr = id => M.trackIndex(id);
const level = id => ({ name: `${id}.level`, get: s => s.tracks[tr(id)].level / 127, set: (s, v) => { s.tracks[tr(id)].level = Math.round(v * 127); }, lo: 0.3, hi: 1 });
const send = (id, k) => ({ name: `${id}.${k}`, get: s => s.tracks[tr(id)][k] / 127, set: (s, v) => { s.tracks[tr(id)][k] = Math.round(v * 127); }, lo: 0, hi: 1 });
const macro = (id, k, lo = 0, hi = 1) => ({ name: `${id}.macro${k}`, get: s => s.tracks[tr(id)].macros?.[k - 1] ?? 0.5, set: (s, v) => { (s.tracks[tr(id)].macros ||= Array(8).fill(null))[k - 1] = v; }, lo, hi });
export const PARAMS = [
  level('synth2'), level('synth1'), level('drum1'), level('drum2'), level('drum3'), level('drum4'),
  macro('synth2', 5, 0.2, 0.9), macro('synth2', 4, 0, 0.8), macro('synth2', 8), macro('synth2', 1), macro('synth1', 5, 0.1, 0.8), macro('synth1', 1),
  macro('drum1', 8, 0.2, 0.7), macro('drum2', 8, 0.2, 0.8), macro('drum3', 8, 0.2, 0.8), macro('drum3', 4, 0.3, 1),
  send('synth2', 'reverb'), send('synth2', 'delay'), send('drum2', 'reverb'), send('drum3', 'reverb'),
  { name: 'master.filter', get: s => (s.master.filter + 1) / 2, set: (s, v) => { s.master.filter = v * 2 - 1; }, lo: 0.3, hi: 0.5 },
];
const clamp = (v, p) => Math.min(p.hi, Math.max(p.lo, v));
const fmt = l => `${l.total.toFixed(3)}  [` + Object.entries(l.terms).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ') + ']';

export function optimise(state, { iters = 30, delta = 0.03, lr = 0.08, polish = 10, log = console.log } = {}) {
  const s = structuredClone(state), f = st => loss(measure(st));
  let x = PARAMS.map(p => clamp(p.get(s), p)); PARAMS.forEach((p, i) => p.set(s, x[i]));
  let cur = f(s); const first = cur; log(`start   ${fmt(cur)}`);
  for (let it = 1; it <= iters && lr > 0.004; it++) {
    const g = PARAMS.map((p, i) => { const d = x[i] + delta <= p.hi ? delta : -delta; p.set(s, x[i] + d); const v = (f(s).total - cur.total) / d; p.set(s, x[i]); return v; });
    const norm = Math.hypot(...g) || 1;
    for (;;) { // backtracking line search along the negative gradient
      const nx = x.map((v, i) => clamp(v - lr * g[i] / norm, PARAMS[i])); PARAMS.forEach((p, i) => p.set(s, nx[i])); const c = f(s);
      if (c.total < cur.total) { x = nx; cur = c; lr *= 1.15; break; }
      PARAMS.forEach((p, i) => p.set(s, x[i])); lr *= 0.5; if (lr <= 0.004) break;
    }
    log(`iter ${String(it).padStart(2)} ${fmt(cur)}  step ${lr.toFixed(3)}`);
  }
  // Polish: the normalised gradient step stalls where the loss is kinked (hinge terms, clamped parameters).
  // Coordinate pattern search moves one parameter at a time and needs no gradient.
  for (let step = 0.06, round = 1; step >= 0.01 && round <= polish; round++) {
    let improved = false;
    PARAMS.forEach((p, i) => { for (const d of [step, -step]) { const v = clamp(x[i] + d, p); if (v === x[i]) continue; p.set(s, v); const c = f(s); if (c.total < cur.total - 1e-6) { x[i] = v; cur = c; improved = true; break; } p.set(s, x[i]); } });
    log(`polish ${round} ${fmt(cur)}  step ${step.toFixed(3)}`); if (!improved) step /= 2;
  }
  return { state: s, first, last: cur, params: Object.fromEntries(PARAMS.map((p, i) => [p.name, +x[i].toFixed(3)])) };
}

if (process.argv[1] && process.argv[1].endsWith('tune.mjs')) {
  const file = process.argv[2], state = JSON.parse(fs.readFileSync(file, 'utf8')), arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  if (process.argv.includes('--validate')) {
    // Does the loss separate mixes of known character? Each deliberately broken mix must score worse than the starting point.
    const base = loss(measure(state)), bad = { 'bass +9 dB': s => { s.tracks[0].level = 127; s.tracks[1].level = 45; }, 'keys swapped for a saw stab with max resonance': s => { s.tracks[1].patch = 40; s.tracks[1].macros = [0.35, 0, 0.3, 0.1, 0.55, 1, 0, 0.3]; }, 'ride far too loud': s => { s.tracks[6].level = 127; s.tracks[1].level = 50; s.tracks[0].level = 40; }, 'no keys': s => { s.tracks[1].level = 0; }, 'master low-pass shut': s => { s.master.filter = -0.6; } };
    console.log(`baseline              ${fmt(base)}`); let ok = true;
    for (const [k, fn] of Object.entries(bad)) { const s = structuredClone(state); fn(s); const l = loss(measure(s)); const worse = l.total > base.total * 1.2; ok &&= worse; console.log(`${worse ? 'worse ' : 'NOT WORSE'} ${k.padEnd(38)} ${l.total.toFixed(3)}`); }
    process.exit(ok ? 0 : 1);
  }
  const before = measure(state), r = optimise(state, { iters: +(arg('--iters') || 30) }), after = measure(r.state);
  const row = m => ({ shares: Object.fromEntries(Object.entries(m.share).filter(([, v]) => v > 0).map(([k, v]) => [k, +(v * 100).toFixed(1)])), tilt: +m.tilt.toFixed(2), ripple: +m.ripple.toFixed(2), reson: +m.reson.toFixed(1), dynStd: +m.dynStd.toFixed(2), crest: +m.crest.toFixed(1), side: +m.side.toFixed(1), peak: +m.peak.toFixed(1) });
  console.log('before', JSON.stringify(row(before))); console.log('after ', JSON.stringify(row(after))); console.log('params', JSON.stringify(r.params));
  const out = file.replace(/\.json$/, '') + '-tuned.json'; r.state.name = state.name + '-tuned'; fs.writeFileSync(out, JSON.stringify(r.state)); console.log(`loss ${r.first.total.toFixed(3)} -> ${r.last.total.toFixed(3)}; wrote ${out}`);
}
