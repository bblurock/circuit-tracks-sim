// 64 synthesized drum sounds (NOT the Novation factory samples). Rendered once into buffers and then
// played back like samples, which is how the hardware's drum tracks work.
// Layout per page of 16 follows UG p60: 1-2 kicks, 3-4 snares, 5-6 closed hats, 7-8 open hats,
// 9-12 percussion, 13-16 melodic. Four pages = four kits.
import { TAU, Biquad, rng, clamp, midiHz } from './util.js';

const KITS = ['Clean', 'Punch', 'Soft', 'Electro'];
const SLOTS = ['Kick 1', 'Kick 2', 'Snare 1', 'Snare 2', 'Closed Hat 1', 'Closed Hat 2', 'Open Hat 1', 'Open Hat 2', 'Perc 1', 'Perc 2', 'Perc 3', 'Perc 4', 'Melodic 1', 'Melodic 2', 'Melodic 3', 'Melodic 4'];
const PERC = [['Clap', 'Rim', 'Tom', 'Shaker'], ['Clap', 'Cowbell', 'Tom', 'Conga'], ['Snap', 'Wood', 'Soft Tom', 'Shaker'], ['Zap', 'Clave', 'Blip', 'Noise Hit']];
const MEL = [['Pluck', 'Bell', 'Stab', 'Sub Note'], ['Pluck', 'Chime', 'Stab', 'Bass Hit'], ['Kalimba', 'Glass', 'Soft Chord', 'Sub Note'], ['FM Blip', 'Bell', 'Laser', 'Bass Hit']];
export const SAMPLE_NAMES = Array.from({ length: 64 }, (_, i) => {
  const k = i >> 4, s = i & 15;
  return `${KITS[k]} ${s < 8 ? SLOTS[s] : s < 12 ? PERC[k][s - 8] : MEL[k][s - 12]}`;
});

const buf = (sec, sr) => new Float32Array(Math.round(sec * sr));
const expo = (t, tau) => Math.exp(-t / tau);
function finish(x, sr, peak = 0.9) {
  let m = 0; for (const v of x) m = Math.max(m, Math.abs(v));
  const g = m ? peak / m : 1, fade = Math.min(x.length, Math.round(0.004 * sr));
  for (let i = 0; i < x.length; i++) x[i] *= g;
  for (let i = 0; i < fade; i++) x[x.length - 1 - i] *= i / fade;
  return x;
}
// Sine with a pitch sweep f(t) = f0 + (f1 - f0)·e^(-t/sweep) + a2·e^(-t/sweep2), a short click and saturation.
// hold > 0 gives a flat-topped body (amplitude held for `hold` seconds, then released with time constant `rel`).
function kick(sr, { f0 = 48, f1 = 180, sweep = 0.03, a2 = 0, sweep2 = 0.03, dec = 0.18, hold = 0, rel = 0.009, att = 0.002, click = 0.3, drive = 1, len = 0.5, tone = 0 }, r) {
  const x = buf(len, sr); let ph = 0; const lp = new Biquad('lp', 6000, 0.7, sr);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, f = f0 + (f1 - f0) * expo(t, sweep) + a2 * expo(t, sweep2); ph += f / sr;
    const env = Math.min(1, t / att) * (hold ? (t < hold ? 1 : expo(t - hold, rel)) : expo(t, dec));
    let v = Math.sin(TAU * ph) * env + tone * Math.sin(TAU * ph * 2) * expo(t, dec * 0.5);
    v += click * lp.tick(r() * 2 - 1) * expo(t, 0.004);
    x[i] = Math.tanh(v * drive);
  }
  return finish(x, sr);
}
function snare(sr, { f = 185, toneDec = 0.06, noiseDec = 0.09, hp = 1200, mix = 0.6, len = 0.4, snap = 0.5 }, r) {
  const x = buf(len, sr), h = new Biquad('hp', hp, 0.8, sr), b = new Biquad('peak', 4500, 1, sr, 5); let p1 = 0, p2 = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, sw = 1 + 0.6 * expo(t, 0.012); p1 += f * sw / sr; p2 += f * 1.52 * sw / sr;
    const tone = (Math.sin(TAU * p1) + 0.5 * Math.sin(TAU * p2)) * expo(t, toneDec);
    const nz = b.tick(h.tick(r() * 2 - 1)) * (expo(t, noiseDec) + snap * expo(t, 0.008));
    x[i] = tone * (1 - mix) + nz * mix;
  }
  return finish(x, sr);
}
// six detuned square oscillators through band/high-pass: the classic metallic hat
function hat(sr, { dec = 0.03, hp = 7000, scale = 1, len = 0.15, noise = 0.3 }, r) {
  const x = buf(len, sr), fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map(f => f * scale * 4.1), ph = fr.map(() => r());
  const h1 = new Biquad('hp', hp, 0.9, sr), h2 = new Biquad('hp', hp, 0.9, sr), bp = new Biquad('peak', 9500, 1.2, sr, 4);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr; let v = 0;
    for (let k = 0; k < 6; k++) { ph[k] += fr[k] / sr; if (ph[k] >= 1) ph[k] -= 1; v += ph[k] < 0.5 ? 1 : -1; }
    v = v / 6 * (1 - noise) + (r() * 2 - 1) * noise;
    x[i] = bp.tick(h2.tick(h1.tick(v))) * (expo(t, dec) * 0.85 + 0.15 * expo(t, dec * 3));
  }
  return finish(x, sr, 0.8);
}
function clap(sr, { dec = 0.12, f = 1300, len = 0.4 }, r) {
  const x = buf(len, sr), bp = new Biquad('bp', f, 1.4, sr), hp = new Biquad('hp', 600, 0.7, sr);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr; let e = 0;
    for (const o of [0, 0.011, 0.023]) if (t >= o) e += expo(t - o, 0.006) * 0.7;
    if (t >= 0.032) e += expo(t - 0.032, dec);
    x[i] = hp.tick(bp.tick(r() * 2 - 1)) * e;
  }
  return finish(x, sr, 0.85);
}
function tonal(sr, { f = 200, f1 = 0, sweep = 0.02, dec = 0.15, harm = [[1, 1]], noise = 0, noiseDec = 0.01, len = 0.4, hp = 0 }, r) {
  const x = buf(len, sr), ph = harm.map(() => 0), h = hp ? new Biquad('hp', hp, 0.7, sr) : null;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, fb = f + (f1 ? (f1 - f) * expo(t, sweep) : 0); let v = 0;
    harm.forEach(([ratio, amp, d = 1], k) => { ph[k] += fb * ratio / sr; v += amp * Math.sin(TAU * ph[k]) * expo(t, dec * d); });
    v += noise * (r() * 2 - 1) * expo(t, noiseDec);
    x[i] = h ? h.tick(v) : v;
  }
  return finish(x, sr, 0.85);
}
function shaker(sr, { dec = 0.05, f = 6500, len = 0.2, att = 0.012 }, r) {
  const x = buf(len, sr), bp = new Biquad('bp', f, 1.1, sr), hp = new Biquad('hp', 3000, 0.7, sr);
  for (let i = 0; i < x.length; i++) { const t = i / sr; x[i] = hp.tick(bp.tick(r() * 2 - 1)) * Math.min(1, t / att) * expo(Math.max(0, t - att), dec); }
  return finish(x, sr, 0.7);
}
// Karplus-Strong pluck
function pluck(sr, { midi = 57, dec = 0.996, bright = 0.5, len = 0.9 }, r) {
  const x = buf(len, sr), N = Math.round(sr / midiHz(midi)), d = new Float32Array(N); let lp = 0;
  for (let i = 0; i < N; i++) { lp += (r() * 2 - 1 - lp) * (0.3 + bright * 0.7); d[i] = lp; }
  let prev = 0;
  for (let i = 0; i < x.length; i++) { const k = i % N, v = d[k]; x[i] = v; d[k] = (v * (0.5 + bright * 0.3) + prev * (0.5 - bright * 0.3)) * dec; prev = v; }
  return finish(x, sr, 0.85);
}
function fm(sr, { midi = 69, ratio = 3.5, index = 3, idxDec = 0.08, dec = 0.5, len = 1.2 }) {
  const x = buf(len, sr), f = midiHz(midi);
  for (let i = 0; i < x.length; i++) { const t = i / sr; x[i] = Math.sin(TAU * f * t + index * expo(t, idxDec) * Math.sin(TAU * f * ratio * t)) * expo(t, dec); }
  return finish(x, sr, 0.8);
}
function stab(sr, { root = 57, chord = [0, 3, 7, 10], dec = 0.18, cutoff = 2500, len = 0.6 }, r) {
  const x = buf(len, sr), lp = new Biquad('lp', cutoff, 1.2, sr), ph = chord.flatMap(() => [r(), r()]);
  const fr = chord.flatMap(c => [midiHz(root + c) * 0.996, midiHz(root + c) * 1.004]);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr; let v = 0;
    for (let k = 0; k < fr.length; k++) { ph[k] += fr[k] / sr; if (ph[k] >= 1) ph[k] -= 1; v += 2 * ph[k] - 1; }
    lp.set('lp', 300 + cutoff * expo(t, dec * 0.8), 1.2, sr);
    x[i] = lp.tick(v / fr.length) * Math.min(1, t / 0.003) * expo(t, dec);
  }
  return finish(x, sr, 0.85);
}

function build(i, sr) {
  const k = i >> 4, s = i & 15, r = rng(1000 + i * 7919);
  const pick = (...a) => a[k];
  switch (s) {
    case 0: return kick(sr, pick(
      // CALIBRATED to recording 2 (house kick): body 60.9 Hz, sweep time constant 6.5 ms from ~1.18 kHz, amplitude time constant 54 ms
      { f0: 60.9, f1: 1178, sweep: 0.0065, dec: 0.054, att: 0.006, click: 0.12, len: 0.4 },
      // CALIBRATED to recording 1 (psytrance kick): 48.2 + 5007·e^(-t/4.72 ms) + 259·e^(-t/33.5 ms) Hz, flat body ~185 ms, ~20 ms release
      { f0: 48.2, f1: 48.2 + 5007, sweep: 0.00472, a2: 259, sweep2: 0.0335, hold: 0.185, rel: 0.009, att: 0.003, click: 0.2, drive: 2.2, len: 0.32 }, { f0: 44, f1: 110, sweep: 0.05, dec: 0.22, click: 0.05, len: 0.6 }, { f0: 40, f1: 420, sweep: 0.016, dec: 0.3, click: 0.4, drive: 2.5, len: 0.7 }), r);
    case 1: return kick(sr, pick({ f0: 55, f1: 140, sweep: 0.045, dec: 0.38, click: 0.1, len: 0.8 }, { f0: 60, f1: 210, sweep: 0.02, dec: 0.1, click: 0.8, drive: 1.5, len: 0.3 }, 
      // CALIBRATED (sample 33) to a recorded long tuned kick: pitch about 40 + 208·e^(-t/33 ms) Hz (102 Hz at 40 ms, 58 at 81,
      // 44 at 141, ending near F1), level peaking at ~43 ms, -6 dB at 126 ms, -20 dB at 191 ms, gone by ~210 ms
      { f0: 40, f1: 248, sweep: 0.033, hold: 0.105, rel: 0.03, att: 0.035, click: 0.12, drive: 1.1, len: 0.3 }, { f0: 36, f1: 300, sweep: 0.05, dec: 0.5, click: 0.2, drive: 3, len: 1 }), r);
    case 2: return snare(sr, pick({ f: 185, noiseDec: 0.09 }, { f: 210, noiseDec: 0.12, mix: 0.7, snap: 0.9, hp: 900 }, { f: 170, noiseDec: 0.06, mix: 0.45, hp: 1800, snap: 0.2 }, { f: 240, noiseDec: 0.05, mix: 0.75, hp: 2500, toneDec: 0.03 }), r);
    case 3: return snare(sr, pick({ f: 160, noiseDec: 0.16, mix: 0.7, len: 0.5 }, { f: 230, noiseDec: 0.07, mix: 0.5, toneDec: 0.1 }, { f: 200, noiseDec: 0.03, mix: 0.35, hp: 2500, snap: 0.1, len: 0.25 }, { f: 300, noiseDec: 0.2, mix: 0.85, hp: 1500, len: 0.6 }), r);
    case 4: return hat(sr, pick({ dec: 0.025 }, { dec: 0.035, hp: 6000, noise: 0.5 }, { dec: 0.018, hp: 9000, noise: 0.7 }, { dec: 0.012, scale: 1.3, noise: 0.1 }), r);
    case 5: return hat(sr, pick({ dec: 0.05, scale: 0.9 }, { dec: 0.02, hp: 8000 }, { dec: 0.04, hp: 8000, noise: 0.85 }, { dec: 0.03, scale: 0.7, noise: 0.2 }), r);
    case 6: return hat(sr, pick({ dec: 0.11, len: 0.5 }, { dec: 0.16, len: 0.6, hp: 6000, noise: 0.5 }, { dec: 0.09, len: 0.4, hp: 9000, noise: 0.7 }, { dec: 0.12, len: 0.5, scale: 1.3, noise: 0.1 }), r);
    case 7: return hat(sr, pick({ dec: 0.25, len: 0.9, scale: 0.9 }, { dec: 0.3, len: 1, hp: 5500, noise: 0.6 }, { dec: 0.2, len: 0.7, hp: 8000, noise: 0.85 }, { dec: 0.22, len: 0.8, scale: 0.7, noise: 0.2 }), r);
    case 8: return k === 3 ? tonal(sr, { f: 90, f1: 2400, sweep: 0.03, dec: 0.12, len: 0.3 }, r) : clap(sr, pick({ dec: 0.12 }, { dec: 0.18, f: 1100 }, { dec: 0.05, f: 2200, len: 0.2 }), r);
    case 9: return k === 1 ? tonal(sr, { f: 540, dec: 0.25, harm: [[1, 1], [1.48, 0.8]], len: 0.5, hp: 300 }, r)
      : tonal(sr, pick({ f: 420, dec: 0.03, harm: [[1, 1], [2.3, 0.5], [4.1, 0.3]], noise: 0.5, noiseDec: 0.004, len: 0.12, hp: 300 }, null, { f: 720, dec: 0.04, harm: [[1, 1], [2.7, 0.3]], noise: 0.2, noiseDec: 0.003, len: 0.15 }, { f: 2500, dec: 0.03, harm: [[1, 1]], len: 0.1 }), r);
    case 10: return tonal(sr, pick({ f: 110, f1: 190, sweep: 0.04, dec: 0.22, noise: 0.15, len: 0.5 }, { f: 150, f1: 260, sweep: 0.03, dec: 0.18, noise: 0.2, len: 0.45 }, { f: 90, f1: 130, sweep: 0.06, dec: 0.28, len: 0.6 }, { f: 880, f1: 1760, sweep: 0.01, dec: 0.05, len: 0.15 }), r);
    case 11: return k === 1 ? tonal(sr, { f: 230, f1: 290, sweep: 0.015, dec: 0.12, harm: [[1, 1], [2.02, 0.25]], noise: 0.3, noiseDec: 0.005, len: 0.35 }, r)
      : k === 3 ? snare(sr, { f: 100, mix: 1, noiseDec: 0.25, hp: 400, len: 0.7, snap: 0 }, r) : shaker(sr, pick({ dec: 0.05 }, null, { dec: 0.08, f: 5000, att: 0.02 }), r);
    case 12: return k === 3 ? fm(sr, { midi: 81, ratio: 2, index: 6, idxDec: 0.03, dec: 0.12, len: 0.4 }) : k === 2 ? fm(sr, { midi: 69, ratio: 4, index: 1.2, idxDec: 0.05, dec: 0.35, len: 0.9 }) : pluck(sr, pick({ midi: 57, bright: 0.5 }, { midi: 60, bright: 0.8, dec: 0.994 }), r);
    case 13: return fm(sr, pick({ midi: 81, ratio: 3.5, index: 3 }, { midi: 88, ratio: 5.3, index: 2, dec: 0.8, len: 1.6 }, { midi: 76, ratio: 7, index: 1, dec: 0.9, len: 1.6 }, { midi: 72, ratio: 1.41, index: 5, dec: 0.4 }));
    case 14: return k === 3 ? tonal(sr, { f: 200, f1: 3000, sweep: 0.06, dec: 0.2, len: 0.5 }, r) : stab(sr, pick({}, { root: 60, chord: [0, 4, 7, 11], cutoff: 3500 }, { root: 57, chord: [0, 3, 7, 14], dec: 0.35, cutoff: 1400, len: 0.9 }), r);
    default: return tonal(sr, pick({ f: 55, dec: 0.5, harm: [[1, 1], [2, 0.3, 0.5]], len: 1 }, { f: 55, f1: 110, sweep: 0.02, dec: 0.3, harm: [[1, 1], [2, 0.5, 0.4], [3, 0.3, 0.3]], len: 0.7 }, { f: 55, dec: 0.7, len: 1.2 }, { f: 65.4, f1: 130, sweep: 0.03, dec: 0.25, harm: [[1, 1], [3, 0.4, 0.5]], len: 0.6 }), r);
  }
}
const cache = new Map();
let imported = null; // samples of an imported pack: {bufs: Float32Array[], sr: number[], names}
// Use the samples of an imported pack instead of the built-in synthesized kit (null = back to the built-in kit).
export function setSamples(o) {
  imported = o; cache.clear(); SAMPLE_NAMES.length = 64;
  if (o) for (let i = 0; i < 64; i++) SAMPLE_NAMES.push(o.names?.[i] || `Sample ${i + 1}`); // pack samples are numbers 64-127
}
function resample(x, from, to) {
  if (from === to) return x; const n = Math.max(1, Math.round(x.length * to / from)), y = new Float32Array(n), r = from / to;
  for (let i = 0; i < n; i++) { const p = i * r, k = p | 0, f = p - k; y[i] = x[k] + ((x[k + 1] ?? 0) - x[k]) * f; } return y;
}
export const hasSample = i => i >= 64 && !!imported?.bufs?.[i - 64];
export const sampleRoot = i => imported?.roots?.[i - 64] ?? null; // the note an imported sample sounds at (detected on import), or null
export function sample(i, sr) {
  const key = i + ':' + sr; let b = cache.get(key);
  if (!b) { const src = i >= 64 ? imported?.bufs?.[i - 64] : null; b = src ? resample(src, imported.sr[i - 64] || 48000, sr) : build(i & 63, sr); cache.set(key, b); }
  return b;
}

// One drum track: a monophonic sample voice with the four drum macros.
export class DrumVoice {
  constructor(sr) { this.sr = sr; this.buf = null; this.pos = 0; this.gain = 0; this.env = 1; this.lp = 0; this.hpS = 0; this.fadeFrom = 0; this.fade = 0; this.set(0.5, 1, 0, 0.5); }
  // pitch 0..1 (0.5 = original, +-12 semitones), decay 0..1 (1 = full length), dist 0..1, eq 0..1 (0.5 = flat)
  set(pitch, decay, dist, eq) {
    this.rate = Math.pow(2, (pitch - 0.5) * 2);
    // DESIGN DECISION: decay shortens the sample with an exponential fade, 1 = untouched, 0 = ~15 ms
    this.decK = decay >= 0.995 ? 1 : Math.exp(-1 / (this.sr * 0.015 * Math.pow(60, decay)));
    // distortion and EQ are targets; the audio loop glides to them over a few ms so automation does not click
    this.tDrive = 1 + dist * 14; this.tNorm = 1 / Math.tanh(this.tDrive) * (1 - dist * 0.45);
    // DESIGN DECISION: EQ is a tilt: below centre a low-pass closing down, above centre a high-pass opening up
    this.tLp = eq < 0.5 ? 1 - Math.exp(-TAU * (200 * Math.pow(100, eq * 2)) / this.sr) : 1;
    // the high-pass never switches off: at and below centre it sits at 5 Hz, where it is inaudible. Turning a
    // filter stage on and off while a sound rings is what made EQ automation click.
    this.tHp = 1 - Math.exp(-TAU * (eq > 0.5 ? 20 * Math.pow(250, (eq - 0.5) * 2) : 5) / this.sr);
    if (this.drive === undefined) { this.drive = this.tDrive; this.dnorm = this.tNorm; this.lpC = this.tLp; this.hpC = this.tHp; }
  }
  hit(buffer, vel) {
    // 2 ms fade-out of the choked sound avoids a click. The EQ filters are cleared so the old level is carried by
    // the fade alone; leaving it in the filter state as well counted it twice and made every re-trigger click.
    this.fadeFrom = this.last || 0; this.fade = 1; this.lp = 0; this.hpS = 0;
    this.buf = buffer; this.pos = 0; this.env = 1; this.gain = Math.pow(vel / 127, 1.5);
  }
  render(out, o, n) {
    const b = this.buf; if (!b && this.fade <= 0) return false;
    const fadeStep = 1 / (0.002 * this.sr), k = 1 - Math.exp(-1 / (0.004 * this.sr));
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (b) {
        const ip = this.pos | 0;
        if (ip >= b.length - 1) this.buf = null;
        else { const f = this.pos - ip; v = (b[ip] + (b[ip + 1] - b[ip]) * f) * this.env * this.gain; this.pos += this.rate; this.env *= this.decK; }
      }
      this.drive += (this.tDrive - this.drive) * k; this.dnorm += (this.tNorm - this.dnorm) * k; this.lpC += (this.tLp - this.lpC) * k; this.hpC += (this.tHp - this.hpC) * k;
      if (this.drive > 1.01) v = Math.tanh(v * this.drive) * this.dnorm;
      this.lp += (v - this.lp) * this.lpC; v = this.lp; // with the coefficient at 1 this passes the signal unchanged
      this.hpS += (v - this.hpS) * this.hpC; v -= this.hpS;
      if (this.fade > 0) { v += this.fadeFrom * this.fade; this.fade -= fadeStep; }
      this.last = v; out[o + i] = v;
    }
    return true;
  }
}
