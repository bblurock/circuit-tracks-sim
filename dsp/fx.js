// Shared effects: tempo-synced stereo delay, FDN reverb, side-chain ducker, master filter, master compressor.
// Preset names are the hardware's (UG p90-92); their parameter values are DESIGN DECISIONS (unpublished).
import { TAU, clamp, SVF, dB } from './util.js';

// [beats for L, beats for R (0 = same), feedback, ping-pong]. A negative time means milliseconds.
// CALIBRATED: on a hardware recording of the 16th ping-pong each left/right pair of echoes drops 4.7 dB,
// i.e. about -2.35 dB per echo. The damping filter in the loop removes a little more, hence 0.78.
const PP = 0.78;
export const DELAY_PRESETS = [
  [-0.045, 0, 0.25, 0], [-0.095, 0, 0.3, 0], [1 / 12, 0, 0.4, 0], [1 / 8, 0, 0.4, 0], [1 / 6, 0, 0.45, 0], [1 / 4, 0, 0.45, 0],
  [1 / 4, 0, PP, 1], [1 / 4 * 4 / 3, 1 / 4 * 2 / 3, PP, 1], [1 / 3, 0, 0.45, 0], [3 / 8, 0, PP, 1], [1 / 2, 0, 0.45, 0], [1 / 2, 0, PP, 1],
  [1 / 2 * 4 / 3, 1 / 2 * 2 / 3, PP, 1], [2 / 3, 0, 0.5, 0], [3 / 2 * 4 / 3, 3 / 2 * 2 / 3, PP, 1], [2 / 3, 1 / 3, PP, 1],
];
export class Delay {
  constructor(sr) { this.sr = sr; this.N = 1 << Math.ceil(Math.log2(sr * 3)); this.L = new Float32Array(this.N); this.R = new Float32Array(this.N); this.i = 0; this.dl = this.dr = sr * 0.25; this.tl = this.tr = this.dl; this.fb = 0.45; this.pp = 0; this.lpL = 0; this.lpR = 0; }
  set(preset, tempo) {
    const [a, b, fb, pp] = DELAY_PRESETS[preset], sec = x => x < 0 ? -x : x * 60 / tempo;
    this.tl = clamp(sec(a) * this.sr, 16, this.N - 8); this.tr = clamp(sec(b || a) * this.sr, 16, this.N - 8); this.fb = fb; this.pp = pp;
  }
  read(buf, d) { const p = this.i - d + this.N, i0 = p | 0, f = p - i0, m = this.N - 1; return buf[i0 & m] * (1 - f) + buf[(i0 + 1) & m] * f; }
  // in: stereo send; returns wet in this.oL / this.oR
  tick(inL, inR) {
    this.dl += (this.tl - this.dl) * 0.0005; this.dr += (this.tr - this.dr) * 0.0005; // glide on tempo/preset change
    const l = this.read(this.L, this.dl), r = this.read(this.R, this.dr);
    this.lpL += (l - this.lpL) * 0.6; this.lpR += (r - this.lpR) * 0.6; // slightly darker repeats
    if (this.pp) { const m = (inL + inR) * 0.5; this.R[this.i] = m + this.lpL * this.fb; this.L[this.i] = this.lpR * this.fb; } // first echo on the right, as measured
    else { this.L[this.i] = inL + this.lpL * this.fb; this.R[this.i] = inR + this.lpR * this.fb; }
    this.i = (this.i + 1) & (this.N - 1); this.oL = l; this.oR = r;
  }
}

// [RT60 seconds, size, pre-delay ms, damping 0..1]
export const REVERB_PRESETS = [[0.35, 0.45, 0, 0.5], [0.55, 0.6, 4, 0.45], [0.8, 0.7, 6, 0.4], [1.2, 0.9, 10, 0.4], [1.8, 1.1, 16, 0.35], [2.6, 1.3, 22, 0.3], [3.4, 1.4, 60, 0.3], [4.8, 1.6, 85, 0.25]];
const PRIMES = [1117, 1361, 1613, 1931, 2203, 2539, 2903, 3323];
export class Reverb {
  constructor(sr) {
    this.sr = sr; const k = sr / 44100; this.max = Math.ceil(3323 * 1.7 * k) + 8;
    this.lines = PRIMES.map(() => new Float32Array(this.max)); this.len = new Int32Array(8); this.pos = new Int32Array(8); this.g = new Float32Array(8); this.lp = new Float32Array(8);
    this.pre = new Float32Array(Math.ceil(sr * 0.12)); this.pi = 0; this.preN = 1;
    this.ap = [142, 107, 379, 277].map(n => ({ b: new Float32Array(Math.round(n * k)), i: 0 }));
    this.set(3);
  }
  set(preset) {
    const [rt, size, pre, damp] = REVERB_PRESETS[preset], k = this.sr / 44100;
    for (let i = 0; i < 8; i++) { this.len[i] = Math.min(this.max - 1, Math.round(PRIMES[i] * size * k)); this.g[i] = Math.pow(10, -3 * this.len[i] / (rt * this.sr)); }
    this.damp = damp; this.preN = Math.max(1, Math.round(pre / 1000 * this.sr));
  }
  allpass(a, x) { const b = a.b, y = b[a.i] - 0.5 * x; b[a.i] = x + 0.5 * y; a.i = (a.i + 1) % b.length; return y; }
  tick(inL, inR) {
    const P = this.pre; P[this.pi] = (inL + inR) * 0.5; let x = P[(this.pi - this.preN + P.length) % P.length]; this.pi = (this.pi + 1) % P.length;
    for (const a of this.ap) x = this.allpass(a, x);
    let sum = 0; const o = this._o || (this._o = new Float32Array(8));
    for (let i = 0; i < 8; i++) { const v = this.lines[i][this.pos[i]]; this.lp[i] += (v - this.lp[i]) * (1 - this.damp); o[i] = this.lp[i] * this.g[i]; sum += o[i]; }
    sum *= 0.25; // Householder feedback: o - 2/N * sum
    for (let i = 0; i < 8; i++) { this.lines[i][this.pos[i]] = x + o[i] - sum; this.pos[i] = (this.pos[i] + 1) % this.len[i]; }
    this.oL = (o[0] - o[2] + o[4] - o[6]) * 0.35; this.oR = (o[1] - o[3] + o[5] - o[7]) * 0.35;
  }
}

// Side chain presets 1-7: [depth dB, hold ms, release ms]. Preset 0 = off.
export const SIDECHAIN_PRESETS = [null, [-5, 10, 120], [-8, 15, 160], [-11, 20, 200], [-14, 25, 240], [-17, 30, 300], [-21, 40, 380], [-26, 50, 480]];
export class Ducker {
  constructor(sr) { this.sr = sr; this.g = 1; this.hold = 0; this.depth = 1; this.rel = 0.999; this.target = 1; }
  set(preset) { const p = SIDECHAIN_PRESETS[preset]; this.on = !!p; if (p) { this.depth = dB(p[0]); this.holdN = p[1] / 1000 * this.sr; this.rel = Math.exp(-1 / (p[2] / 1000 * this.sr / 3)); } else this.target = 1; }
  trigger() { if (this.on) { this.target = this.depth; this.hold = this.holdN; } }
  tick() { // per sample; fast attack, hold, exponential recovery
    if (this.hold > 0) { this.hold--; this.g += (this.target - this.g) * 0.01; } else this.g = 1 + (this.g - 1) * this.rel;
    return this.g;
  }
}

// Master filter (UG p94): knob -1..0 = low-pass closing, 0 = off, 0..1 = high-pass opening.
// CALIBRATED: a hardware recording shows about 24 dB/octave with little resonance, sweeping from ~9.5 kHz to ~100 Hz.
export class MasterFilter {
  constructor(sr) { this.sr = sr; this.f = [new SVF(), new SVF(), new SVF(), new SVF()]; this.x = 0; this.cur = 0; }
  set(x) { this.x = clamp(x, -1, 1); }
  process(L, R, o, n) {
    this.cur += (this.x - this.cur) * 0.2; const x = this.cur;
    if (Math.abs(x) < 0.01) return;
    const lpMode = x < 0, a = Math.abs(x), hz = lpMode ? 20000 * Math.pow(0.004, a) : 20 * Math.pow(300, a), [l1, l2, r1, r2] = this.f;
    l1.set(hz, 1.2, this.sr); r1.set(hz, 1.2, this.sr); l2.set(hz, 1.6, this.sr); r2.set(hz, 1.6, this.sr);
    for (let i = o; i < o + n; i++) {
      if (lpMode) { L[i] = l2.tick(l1.tick(L[i])); R[i] = r2.tick(r1.tick(R[i])); }
      else { l1.tick(L[i]); l2.tick(l1.hp); L[i] = l2.hp; r1.tick(R[i]); r2.tick(r1.hp); R[i] = r2.hp; }
    }
  }
}
// Master compressor (on by default, UG p90) followed by a soft safety limiter.
export class Compressor {
  constructor(sr) { this.env = 0; this.att = Math.exp(-1 / (0.008 * sr)); this.rel = Math.exp(-1 / (0.18 * sr)); this.thr = -14; this.ratio = 3; this.makeup = dB(3.5); this.on = true; this.gr = 0; }
  process(L, R, o, n, vol) {
    for (let i = o; i < o + n; i++) {
      let l = L[i], r = R[i];
      if (this.on) {
        const pk = Math.max(Math.abs(l), Math.abs(r)); this.env = pk > this.env ? pk + (this.env - pk) * this.att : pk + (this.env - pk) * this.rel;
        const lv = 20 * Math.log10(this.env + 1e-9), over = lv - this.thr, knee = 6;
        const red = over <= -knee / 2 ? 0 : over >= knee / 2 ? over * (1 - 1 / this.ratio) : (1 - 1 / this.ratio) * (over + knee / 2) ** 2 / (2 * knee);
        const g = Math.pow(10, -red / 20) * this.makeup; this.gr = red; if (red > (this.maxGr || 0)) this.maxGr = red; if (red > 6) this.over6 = (this.over6 || 0) + 1; l *= g; r *= g;
      }
      l *= vol; r *= vol;
      // soft limiter: transparent below 0.8, saturating to +-1
      L[i] = Math.abs(l) < 0.8 ? l : Math.sign(l) * (0.8 + 0.2 * Math.tanh((Math.abs(l) - 0.8) / 0.2));
      R[i] = Math.abs(r) < 0.8 ? r : Math.sign(r) * (0.8 + 0.2 * Math.tanh((Math.abs(r) - 0.8) / 0.2));
    }
  }
}
