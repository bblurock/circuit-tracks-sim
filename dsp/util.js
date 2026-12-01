// Small DSP building blocks. Everything is sample-rate independent (times in seconds, frequencies in Hz).
export const TAU = Math.PI * 2;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
export const dB = x => Math.pow(10, x / 20);
// 0..1 -> 20 Hz..20 kHz, exponential (DESIGN DECISION: the hardware's cutoff curve is unpublished)
export const cutoffHz = x => 20 * Math.pow(1000, clamp(x, 0, 1));

export function rng(seed) { let a = seed | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Zero-delay-feedback state variable filter (Simper). k = 2 (no resonance) .. ~0.05 (self-oscillation edge).
export class SVF {
  constructor() { this.a = 0; this.b = 0; this.g = 0.1; this.k = 1.4; this.set(1000, 1.4, 44100); }
  set(hz, k, sr) { this.g = Math.tan(Math.PI * clamp(hz, 10, sr * 0.45) / sr); this.k = k; const g = this.g; this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
  reset() { this.a = 0; this.b = 0; }
  // returns low; band and high are left in this.bp / this.hp
  tick(x) {
    const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b;
    this.bp = v1; this.hp = x - this.k * v1 - v2;
    return v2;
  }
}
// RBJ biquad for offline drum generation and shelves.
export class Biquad {
  constructor(type, hz, q, sr, gain = 0) { this.x1 = this.x2 = this.y1 = this.y2 = 0; this.set(type, hz, q, sr, gain); }
  set(type, hz, q, sr, gain = 0) {
    const w = TAU * clamp(hz, 10, sr * 0.45) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = Math.pow(10, gain / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    else { // shelves
      const r = 2 * Math.sqrt(A) * al, lo = type === 'loshelf' ? 1 : -1;
      b0 = A * ((A + 1) - lo * (A - 1) * c + r); b1 = lo * 2 * A * ((A - 1) - lo * (A + 1) * c); b2 = A * ((A + 1) - lo * (A - 1) * c - r);
      a0 = (A + 1) + lo * (A - 1) * c + r; a1 = -lo * 2 * ((A - 1) + lo * (A + 1) * c); a2 = (A + 1) + lo * (A - 1) * c - r;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  tick(x) { const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y; }
}
// ADSR evaluated at control rate: linear attack, exponential decay and release.
export class Env {
  constructor() { this.v = 0; this.stage = 0; }
  on() { this.stage = 1; }
  off() { if (this.stage) this.stage = 4; }
  kill() { this.v = 0; this.stage = 0; }
  // dt = seconds per control tick
  tick(a, d, s, r, dt) {
    switch (this.stage) {
      case 1: this.v += dt / Math.max(a, 0.0005); if (this.v >= 1) { this.v = 1; this.stage = 2; } break;
      case 2: this.v = s + (this.v - s) * Math.exp(-dt / Math.max(d, 0.001) * 4.6); if (this.v - s < 0.0005) { this.v = s; this.stage = 3; } break;
      case 3: this.v = s; break;
      case 4: this.v *= Math.exp(-dt / Math.max(r, 0.001) * 4.6); if (this.v < 0.0002) { this.v = 0; this.stage = 0; } break;
    }
    return this.v;
  }
}
