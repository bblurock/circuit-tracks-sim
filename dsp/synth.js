// One synth track: 6 voices, 2 oscillators + sub + noise + ring mod, multimode filter with drive,
// 3 envelopes, 2 LFOs, a small mod matrix, distortion, chorus and 2-band EQ, 8 macros.
// The block structure follows the Circuit Tracks Programmer's Reference v3. Value curves are our own
// (the hardware's are unpublished), so patches here are not the factory patches.
import { TAU, clamp, lerp, midiHz, cutoffHz, SVF, Env, Biquad, rng } from './util.js';

export const CTRL = 16; // control-rate block in samples
const VOICES = 6, MAXU = 7;

// ---- band-limited wavetables (additive, one mip per octave) ----
const TSIZE = 1024, HARM = 128, MIPS = 8;
const RECIPES = {
  organ: h => [1, 0.8, 0.5, 0.35, 0, 0.25, 0, 0.2][h - 1] || 0,
  hollow: h => h % 2 ? 1 / h * (h % 4 === 1 ? 1 : 0.35) : 0,
  vocal: h => Math.exp(-0.5 * ((h * 110 - 700) / 220) ** 2) + 0.6 * Math.exp(-0.5 * ((h * 110 - 1200) / 260) ** 2) + 0.25 / h,
  nasal: h => Math.exp(-0.5 * ((h - 9) / 3) ** 2) + 0.3 / h,
  bell: h => ({ 1: 1, 3: 0.5, 4: 0.35, 7: 0.3, 11: 0.2, 15: 0.12 })[h] || 0,
  glass: h => (h === 1 ? 1 : (h % 3 === 0 ? 0.5 / Math.sqrt(h) : 0.04 / h)),
};
const tables = {};
function table(name) {
  if (tables[name]) return tables[name];
  const f = RECIPES[name], mips = [];
  for (let m = 0; m < MIPS; m++) {
    const t = new Float32Array(TSIZE + 1), H = HARM >> m; let peak = 0;
    for (let i = 0; i < TSIZE; i++) { let v = 0; for (let h = 1; h <= H; h++) { const a = f(h); if (a) v += a * Math.sin(TAU * h * i / TSIZE); } t[i] = v; peak = Math.max(peak, Math.abs(v)); }
    if (m === 0) mips.peak = peak;
    for (let i = 0; i < TSIZE; i++) t[i] /= mips.peak; t[TSIZE] = t[0]; mips.push(t);
  }
  return tables[name] = mips;
}
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

export const DEFAULT_PATCH = {
  name: 'Init', mono: 0, porta: 0, octave: 0, gain: 1,
  o1wave: 'saw', o1semi: 0, o1cents: 0, o1pw: 0.5, o1dens: 0, o1det: 0.25, o1lvl: 1,
  o2wave: 'saw', o2semi: 0, o2cents: 0, o2pw: 0.5, o2dens: 0, o2det: 0.25, o2lvl: 0,
  sub: 0, noise: 0, ring: 0,
  ftype: 'lp24', cutoff: 0.7, res: 0.1, drive: 0, ktrack: 0.5, fenv: 0.3,
  aA: 0.003, aD: 0.4, aS: 0.8, aR: 0.15, aVel: 0.6,
  fA: 0.003, fD: 0.3, fS: 0.2, fR: 0.2, fVel: 0.3,
  eA: 0.01, eD: 0.5, eS: 0, eR: 0.3,
  l1wave: 'sine', l1rate: 5, l1delay: 0, l2wave: 'tri', l2rate: 0.4, l2delay: 0,
  // mod matrix rows [source, destination, amount]. sources: lfo1 lfo2 fenv env3 vel key.
  // destinations: pitch (semitones), o2pitch (semitones), pw, cutoff (0..1 units), amp, o2lvl
  mods: [['lfo1', 'pitch', 0], ['lfo2', 'cutoff', 0], ['lfo2', 'pw', 0]],
  dist: 0, chorus: 0, chRate: 0.6, eqLo: 0, eqHi: 0,
  // richness: fm = FM index (osc 2 -> osc 1, shaped by envelope 3), click = attack noise, drift = per-note detune
  // and wander in cents, spread = stereo placement of successive notes (0..1)
  fm: 0, click: 0, drift: 0, spread: 0, o2phase: null,
  // macros: per knob a list of [param, valueAtMin, valueAtMax]; "mod0".."mod2" address a mod amount
  macros: [
    [['o1dens', 0, 1], ['o2dens', 0, 1]], [['mod0', 0, 0.6]], [['aR', 0.03, 2.5]], [['fenv', 0, 0.7]],
    [['cutoff', 0.15, 1]], [['res', 0, 0.92]], [['mod1', 0, 0.3]], [['chorus', 0, 1]],
  ],
  macroInit: [0, 0, 0.25, 0.4, 0.6, 0.15, 0, 0.2],
};
export function makePatch(o) {
  const p = { ...DEFAULT_PATCH, ...o };
  p.mods = (o.mods || DEFAULT_PATCH.mods).map(m => m.slice());
  p.macros = DEFAULT_PATCH.macros.map((m, i) => (o.macros?.[i] || m).map(x => x.slice()));
  p.macroInit = (o.macroInit || DEFAULT_PATCH.macroInit).slice();
  return p;
}

class Osc {
  constructor() { this.ph = new Float64Array(MAXU); this.inc = new Float64Array(MAXU); this.n = 1; this.norm = 1; }
  start(r) { for (let u = 0; u < MAXU; u++) this.ph[u] = r(); }
  // hz = base frequency; dens 0..1 -> 1..7 stacked copies; det = spread in semitones at full width
  setFreq(hz, dens, det, sr) {
    const n = this.n = 1 + Math.round(clamp(dens, 0, 1) * (MAXU - 1));
    this.norm = 1 / Math.sqrt(n);
    for (let u = 0; u < n; u++) { const off = n === 1 ? 0 : (u / (n - 1) - 0.5) * det; this.inc[u] = Math.min(0.45, hz * Math.pow(2, off / 12) / sr); }
  }
  // pm = phase modulation in cycles (FM), applied to the sine and wavetable shapes
  tick(wave, pw, tb, pm = 0) {
    let s = 0; const ph = this.ph, inc = this.inc;
    for (let u = 0; u < this.n; u++) {
      let t = ph[u] + inc[u]; if (t >= 1) t -= 1; ph[u] = t; const dt = inc[u];
      if (wave === 0) s += 2 * t - 1 - blep(t, dt);
      else if (wave === 1) { let t2 = t + 1 - pw; if (t2 >= 1) t2 -= 1; s += (t < pw ? 1 : -1) + blep(t, dt) - blep(t2, dt); }
      else if (wave === 2) s += 4 * Math.abs(t - 0.5) - 1;
      else if (wave === 3) s += Math.sin(TAU * (t + pm));
      else { let q = t + pm; q -= Math.floor(q); const x = q * TSIZE, i = x | 0; s += tb[i] + (tb[i + 1] - tb[i]) * (x - i); }
    }
    return s * this.norm;
  }
}
const WAVE_ID = { saw: 0, pulse: 1, square: 1, tri: 2, sine: 3 };
function lfoShape(w, ph, hold) {
  if (w === 'sine') return Math.sin(TAU * ph);
  if (w === 'tri') return 4 * Math.abs(ph - 0.5) - 1;
  if (w === 'saw') return 1 - 2 * ph;
  if (w === 'square') return ph < 0.5 ? 1 : -1;
  return hold; // 'sh'
}

class Voice {
  constructor(sr, seed) {
    this.sr = sr; this.o1 = new Osc(); this.o2 = new Osc(); this.f1 = new SVF(); this.f2 = new SVF();
    this.amp = new Env(); this.fenv = new Env(); this.env3 = new Env();
    this.rand = rng(seed); this.midi = -1; this.gate = false; this.age = 0; this.off = 0;
    this.subPh = 0; this.gain = 0; this.pitch = 60; this.l1 = 0; this.l2 = 0; this.l1h = 0; this.l2h = 0; this.t = 0; this.vel = 1; this.cut = 1000;
    this.src = {}; this.lr1 = 1; this.lr2 = 1; this.pan = 0; this.drift = 0; this.wander = 0; this.wanderRate = 0.3; this.clickEnv = 0; this.sPos = 0;
  }
  get active() { return this.amp.stage !== 0; }
  on(midi, vel, legato, glideFrom) {
    this.midi = midi; this.vel = vel / 127; this.gate = true; this.serial = (this.serial || 0) + 1; // serial: which note this voice is playing now
    if (!legato) {
      if (!this.active) { this.o1.start(this.rand); this.o2.start(this.rand); this.f1.reset(); this.f2.reset(); this.gain = 0; this.pitch = glideFrom ?? midi; this.l1 = this.rand(); this.l2 = this.rand(); }
      this.amp.on(); this.fenv.on(); this.env3.on(); this.t = 0; this.sPos = 0; // a sample instrument starts its sample again on every note
      // every note is a little different: its own detune, a slow pitch wander, and a fresh attack click
      this.drift = this.rand() * 2 - 1; this.wander = this.rand(); this.wanderRate = 0.1 + 0.4 * this.rand(); this.clickEnv = 1;
    }
  }
  release() { this.gate = false; this.amp.off(); this.fenv.off(); this.env3.off(); }
  // Render n (<= CTRL) samples, adding into out.
  // smp ({buf, root}): SIMULATOR ADDITION, a sample played at the speed that gives the note's pitch (root = the note at which
  // it plays at its own speed) takes the place of the two oscillators; filter, envelopes and effects stay as the patch has them.
  render(p, out, o, n, w1, w2, tb1, tb2, smp) {
    const sr = this.sr, dt = n / sr;
    const a = this.amp.tick(p.aA, p.aD, p.aS, p.aR, dt), fe = this.fenv.tick(p.fA, p.fD, p.fS, p.fR, dt), e3 = this.env3.tick(p.eA, p.eD, p.eS, p.eR, dt);
    this.t += dt;
    // LFOs (per voice, free phase), with a linear fade-in over the delay time
    const step = (ph, rate) => { ph += rate * dt; return ph - Math.floor(ph); };
    const p1 = step(this.l1, p.l1rate * this.lr1), p2 = step(this.l2, p.l2rate * this.lr2);
    if (p1 < this.l1) this.l1h = this.rand() * 2 - 1; if (p2 < this.l2) this.l2h = this.rand() * 2 - 1;
    this.l1 = p1; this.l2 = p2;
    const lf1 = lfoShape(p.l1wave, p1, this.l1h) * (p.l1delay > 0 ? Math.min(1, this.t / p.l1delay) : 1), lf2 = lfoShape(p.l2wave, p2, this.l2h) * (p.l2delay > 0 ? Math.min(1, this.t / p.l2delay) : 1);
    // modulation sources; the "u" ones are the unipolar (0..1) form of an LFO
    const src = this.src; src.one = 1; src.lfo1 = lf1; src.lfo1u = (lf1 + 1) / 2; src.lfo2 = lf2; src.lfo2u = (lf2 + 1) / 2; src.aenv = a; src.fenv = fe; src.env3 = e3; src.vel = this.vel; src.key = (this.midi - 60) / 48;
    let mPitch = 0, mO1 = 0, mO2 = 0, mPw1 = 0, mPw2 = 0, mCut = 0, mAmp = 0, mO1l = 0, mO2l = 0, mNz = 0, mRing = 0, mDrv = 0, mRes = 0, mL1 = 0, mL2 = 0;
    for (const m of p.mods) { // [source, destination, amount] or [source 1, source 2, amount, destination] (the two sources multiply)
      const four = m.length === 4, amt = m[2]; if (!amt) continue;
      const v = four ? src[m[0]] * src[m[1]] * amt : src[m[0]] * amt, d = four ? m[3] : m[1];
      switch (d) {
        case 'pitch': mPitch += v; break; case 'o1pitch': mO1 += v; break; case 'o2pitch': mO2 += v; break;
        case 'pw': mPw1 += v; mPw2 += v; break; case 'pw1': mPw1 += v; break; case 'pw2': mPw2 += v; break;
        case 'cutoff': mCut += v; break; case 'res': mRes += v; break; case 'drive': mDrv += v; break; case 'amp': mAmp += v; break;
        case 'o1lvl': mO1l += v; break; case 'o2lvl': mO2l += v; break; case 'noise': mNz += v; break; case 'ring': mRing += v; break;
        case 'l1rate': mL1 += v; break; case 'l2rate': mL2 += v; break;
      }
    }
    this.lr1 = Math.pow(2, mL1 * 4); this.lr2 = Math.pow(2, mL2 * 4); // LFO-rate modulation takes effect on the next control tick
    // glide
    if (p.porta > 0) this.pitch += (this.midi - this.pitch) * (1 - Math.exp(-dt / p.porta * 4)); else this.pitch = this.midi;
    this.wander += this.wanderRate * dt; if (this.wander >= 1) this.wander -= 1;
    const note = this.pitch + mPitch + (p.drift ? p.drift * (this.drift + 0.5 * Math.sin(TAU * this.wander)) / 100 : 0), hz1 = midiHz(note + p.o1semi + p.o1cents / 100 + mO1), hz2 = midiHz(note + p.o2semi + p.o2cents / 100 + mO2);
    this.o1.setFreq(hz1, p.o1dens, p.o1det, sr); this.o2.setFreq(hz2, p.o2dens, p.o2det, sr);
    const pw1 = clamp(p.o1pw + mPw1, 0.04, 0.96), pw2 = clamp(p.o2pw + mPw2, 0.04, 0.96);
    const mip = hz => { const m = Math.ceil(Math.log2(Math.max(1, HARM * hz / (sr * 0.45)))); return clamp(m, 0, MIPS - 1); };
    const t1 = tb1 && tb1[mip(hz1)], t2 = tb2 && tb2[mip(hz2)];
    // filter: cutoff in 0..1 units; key tracking pivots at C4; envelope amount scaled by velocity
    const fvel = 1 - p.fVel + p.fVel * this.vel;
    const cut = cutoffHz(p.cutoff + p.fenv * fe * fvel + mCut + p.ktrack * (note - 60) / 120);
    this.cut += (cut - this.cut) * 0.5;
    const k = 2 - 1.96 * clamp(p.res + mRes, 0, 1), type = p.ftype;
    this.f1.set(this.cut, k, sr); const two = type === 'lp24' || type === 'hp24'; if (two) this.f2.set(this.cut, 1.414, sr);
    const target = a * (1 - p.aVel + p.aVel * this.vel * this.vel) * clamp(1 + mAmp, 0, 2), g0 = this.gain, dg = (target - g0) / n;
    this.gain = target;
    const l1 = clamp(p.o1lvl + mO1l, 0, 1), l2 = clamp(p.o2lvl + mO2l, 0, 1), sub = p.sub, nz = clamp(p.noise + mNz, 0, 1), ring = clamp(p.ring + mRing, 0, 1), drive = clamp(p.drive + mDrv, 0, 1), drv = 1 + drive * 6, dn = 1 / Math.tanh(drv), subInc = hz1 * 0.5 / sr;
    const useDrive = drive > 0.001, f1 = this.f1, f2 = this.f2, o1 = this.o1, o2 = this.o2;
    // FM: oscillator 2 phase-modulates oscillator 1, with envelope 3 and velocity setting the depth, so the attack is
    // bright and bell-like and then mellows (the classic electric-piano tine). fm is the peak index in radians.
    const fm = p.fm ? p.fm * e3 * (0.4 + 0.6 * this.vel) / TAU : 0, click = p.click || 0, ck = Math.exp(-1 / (0.004 * sr));
    const sb = smp ? smp.buf : null, sInc = smp ? Math.pow(2, (note + p.o1semi + p.o1cents / 100 + mO1 - smp.root) / 12) : 0, sEnd = sb ? sb.length - 1 : 0;
    for (let i = 0; i < n; i++) {
      let a1 = 0, a2 = 0, x;
      if (sb) { const q = this.sPos, k = q | 0; x = k < sEnd ? sb[k] + (sb[k + 1] - sb[k]) * (q - k) : 0; this.sPos = q + sInc; } // one shot: silent after the end
      else { a2 = (l2 || ring || fm) ? o2.tick(w2, pw2, t2) : 0; a1 = (l1 || ring) ? o1.tick(w1, pw1, t1, fm * a2) : 0; x = a1 * l1 + a2 * l2; } // ring mod needs both, even at level 0
      if (sub) { this.subPh += subInc; if (this.subPh >= 1) this.subPh -= 1; x += Math.sin(TAU * this.subPh) * sub; }
      if (nz) x += (this.rand() * 2 - 1) * nz;
      if (click && this.clickEnv > 1e-4) { x += (this.rand() * 2 - 1) * click * this.clickEnv; this.clickEnv *= ck; } // hammer / pick noise
      if (ring) x += a1 * a2 * ring;
      if (useDrive) x = Math.tanh(x * drv) * dn;
      let y = f1.tick(x);
      if (type === 'lp24') y = f2.tick(y);
      else if (type === 'bp') y = f1.bp * 1.4;
      else if (type === 'hp12') y = f1.hp;
      else if (type === 'hp24') { f2.tick(f1.hp); y = f2.hp; }
      out[o + i] += y * (g0 + dg * (i + 1));
    }
    this.age += n;
  }
}

export class Synth {
  constructor(sr, seed = 1) {
    this.sr = sr; this.voices = Array.from({ length: VOICES }, (_, i) => new Voice(sr, seed * 97 + i));
    this.mono = new Float32Array(CTRL); this.mL = new Float32Array(CTRL); this.mR = new Float32Array(CTRL); this.side = 1; this.clock = 0; this.last = 60;
    this.chL = new Float32Array(2048); this.chR = new Float32Array(2048); this.chI = 0; this.chPh = 0;
    this.lo = [new Biquad('loshelf', 200, 0.7, sr), new Biquad('loshelf', 200, 0.7, sr)];
    this.hi = [new Biquad('hishelf', 4000, 0.7, sr), new Biquad('hishelf', 4000, 0.7, sr)];
    this.dc = [0, 0, 0, 0]; this.smp = null;
    this.setPatch(makePatch({}));
  }
  setPatch(patch) {
    this.patch = patch; this.macro = patch.macroInit.slice();
    if (patch.apply) this.p = patch.apply(this.macro); // a decoded Novation patch: every macro can move several raw parameters
    else { this.p = { ...patch, mods: patch.mods.map(m => m.slice()) }; for (let i = 0; i < 8; i++) this.applyMacro(i); }
    this.derive();
  }
  setSampler(buf, root) { this.smp = buf ? { buf, root } : null; }
  setMacro(i, v) { if (this.macro[i] === v) return; this.macro[i] = v; if (this.patch.apply) this.p = this.patch.apply(this.macro); else this.applyMacro(i); this.derive(); }
  applyMacro(i) {
    for (const [key, a, b] of this.patch.macros[i]) {
      const v = lerp(a, b, this.macro[i]);
      if (key.startsWith('mod')) { const m = this.p.mods[+key.slice(3)]; if (m) m[2] = v; } else this.p[key] = v;
    }
  }
  derive() {
    const p = this.p, id = w => WAVE_ID[w] ?? 4;
    this.w1 = id(p.o1wave); this.w2 = id(p.o2wave);
    this.tb1 = this.w1 === 4 ? table(p.o1wave) : null; this.tb2 = this.w2 === 4 ? table(p.o2wave) : null;
    this.lo.forEach(f => f.set('loshelf', 200, 0.7, this.sr, p.eqLo)); this.hi.forEach(f => f.set('hishelf', 4000, 0.7, this.sr, p.eqHi));
  }
  noteOn(midi, vel, tie) {
    const p = this.p;
    if (tie) { const held = this.voices.find(v => v.gate && v.midi === midi); if (held) return midi; } // tied: keep sounding, no retrigger
    let v;
    if (p.mono) { v = this.voices[0]; const legato = v.gate; v.legatoHeld = legato && p.porta > 0; v.on(midi, vel, v.legatoHeld, this.last); }
    else {
      // a free voice, else the quietest release tail, else (all six held) the oldest held note
      v = this.voices.find(x => !x.active) || this.voices.filter(x => !x.gate).sort((a, b) => a.amp.v - b.amp.v)[0] || this.voices.slice().sort((a, b) => b.age - a.age)[0];
      // counted so a check can report cut-off notes. The stolen voice is not zeroed: its envelope restarts from the
      // level it is at, so taking it over does not click.
      if (v.active) { if (v.gate) this.stolenHeld = (this.stolenHeld || 0) + 1; else this.stolenTail = (this.stolenTail || 0) + 1; }
      v.age = 0; v.on(midi, vel, false);
      // spread: successive notes are placed alternately left and right of centre
      this.side = -this.side; v.pan = p.spread ? this.side * p.spread * (0.4 + 0.6 * v.rand()) : 0;
    }
    // o2phase: oscillator 2 starts a fixed fraction of a cycle after oscillator 1 instead of at a random phase. With both
    // at the same pitch the offset stays, which shapes the spectrum: two squares 1/6 of a cycle apart cancel every
    // harmonic that is a multiple of 3.
    if (p.o2phase != null && !v.legatoHeld) for (let u = 0; u < v.o1.ph.length; u++) { let x = v.o1.ph[u] + p.o2phase; v.o2.ph[u] = x - Math.floor(x); }
    this.last = midi; this.lastVoice = v; return midi;
  }
  // Release the note a voice was given at `serial`, and only that one: if the voice has since been given another
  // note (stolen, or re-struck at the same pitch), this note-off is stale and must not touch it.
  releaseVoice(v, serial) { if (v.serial === serial && v.gate) v.release(); }
  noteOff(midi) { for (const v of this.voices) if (v.gate && v.midi === midi) v.release(); }
  allOff() { for (const v of this.voices) { v.gate = false; v.amp.kill(); } }
  // Render n (<= CTRL) samples of stereo into L/R at offset o (overwrites).
  render(L, R, o, n) {
    const p = this.p, m = this.mono, mL = this.mL, mR = this.mR; mL.fill(0, 0, n); mR.fill(0, 0, n);
    let any = false;
    for (const v of this.voices) if (v.active) {
      m.fill(0, 0, n); v.render(p, m, 0, n, this.w1, this.w2, this.tb1, this.tb2, this.smp); any = true;
      const a = (v.pan + 1) * Math.PI / 4, gl = Math.cos(a) * 1.41421356, gr = Math.sin(a) * 1.41421356;
      for (let i = 0; i < n; i++) { mL[i] += m[i] * gl; mR[i] += m[i] * gr; }
    }
    const g = 0.32 * p.gain, sr = this.sr, dist = p.dist, dk = 1 + dist * 10, dn = dist > 0.001 ? 1 / Math.tanh(dk) * (1 - dist * 0.35) : 1;
    // the chorus amount glides sample by sample (about 10 ms), so automating it does not click
    if (this.chAmt === undefined) this.chAmt = p.chorus; const chK = 1 - Math.exp(-1 / (0.01 * this.sr)), chOn = p.chorus > 0.001 || this.chAmt > 0.001;
    const eq = p.eqLo !== 0 || p.eqHi !== 0, mask = 2047;
    for (let i = 0; i < n; i++) {
      let l = mL[i] * g, r = mR[i] * g;
      if (dist > 0.001) { l = Math.tanh(l * dk) * dn; r = Math.tanh(r * dk) * dn; }
      this.chAmt += (p.chorus - this.chAmt) * chK; const ch = this.chAmt;
      if (chOn || this.chTail > 0) {
        // stereo chorus: two delay taps modulated in quadrature
        this.chL[this.chI] = (l + r) * 0.5; this.chPh += p.chRate / sr; if (this.chPh >= 1) this.chPh -= 1;
        const base = 0.012 * sr, dep = 0.004 * sr;
        const tap = ph => { const d = base + dep * Math.sin(TAU * ph), pos = this.chI - d + 4096, i0 = pos | 0, f = pos - i0; return this.chL[i0 & mask] * (1 - f) + this.chL[(i0 + 1) & mask] * f; };
        const n1 = 1 / (1 + ch * 0.4); l = (l + tap(this.chPh) * ch * 0.8) * n1; r = (r + tap(this.chPh + 0.25) * ch * 0.8) * n1;
        this.chI = (this.chI + 1) & mask;
      }
      if (eq) { l = this.hi[0].tick(this.lo[0].tick(l)); r = this.hi[1].tick(this.lo[1].tick(r)); }
      L[o + i] = l; R[o + i] = r;
    }
    this.chTail = any ? 4096 : Math.max(0, (this.chTail || 0) - n);
    return any || this.chTail > 0;
  }
}
