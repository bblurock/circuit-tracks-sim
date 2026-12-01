// The whole instrument: sequencer + 4 synths (Synth 1, 2 and, as a simulator addition, MIDI 1, 2) + 4 drum voices + shared FX + master section.
// Runs identically in an AudioWorklet (live) and in Node (offline export).
import { Sequencer } from '../core/sequencer.js';
import { TRACKS } from '../core/model.js';
import { Synth, CTRL } from './synth.js';
import { PATCHES, SAMPLER } from './patches.js';
import { DrumVoice, sample, hasSample, sampleRoot } from './drums.js';
import { Delay, Reverb, Ducker, MasterFilter, Compressor } from './fx.js';

export class Engine {
  constructor(sr) {
    this.sr = sr; this.seq = new Sequencer(); this.playing = false; this.state = null;
    this.synths = [new Synth(sr, 1), new Synth(sr, 2), new Synth(sr, 3), new Synth(sr, 4)]; this.drums = [0, 1, 2, 3].map(() => new DrumVoice(sr));
    this.delay = new Delay(sr); this.reverb = new Reverb(sr); this.duck = [new Ducker(sr), new Ducker(sr)];
    this.mfilter = new MasterFilter(sr); this.comp = new Compressor(sr);
    this.tL = new Float32Array(CTRL); this.tR = new Float32Array(CTRL); this.tM = new Float32Array(CTRL);
    this.sL = new Float32Array(CTRL); this.sR = new Float32Array(CTRL); this.dL = new Float32Array(CTRL); this.dR = new Float32Array(CTRL);
    this.offs = []; this.clock = 0; this.auto = TRACKS.map(() => Array(8).fill(null));
    this.ties = [0, 1, 2, 3].map(() => new Map()); this.click = false; this.clickN = 0; this.clickPh = 0;
    this.sounding = [0, 1, 2, 3].map(() => new Map()); this.fired = [null, null, null, null]; // for the panel LEDs: sequenced notes now sounding, last sequenced drum hit
    this.gains = TRACKS.map(() => [0, 0]); this.energy = new Float64Array(8); this.patchObj = [null, null, null, null]; this.beat = 0;
  }
  setState(s) {
    this.state = s;
    for (let i = 0; i < 4; i++) {
      // a project made with a pack that is not imported plays its fallback patch (or the built-in patch in the same slot)
      // a sample instrument (simulator addition) uses the neutral SAMPLER patch; if its sample is not imported, the track's patch plays
      const t = s.tracks[i], sm = t.sampler && hasSample(t.sampler.sample) ? t.sampler : null, p = sm ? SAMPLER : PATCHES[t.patch] ?? PATCHES[t.fallbackPatch ?? (t.patch & 127)];
      const key = sm ? `s${sm.sample}:${sm.root ?? ''}` : p;
      if (this.patchObj[i] !== key) { this.patchObj[i] = key; this.synths[i].setPatch(p); this.synths[i].setSampler(sm ? sample(sm.sample, this.sr) : null, sm ? sm.root ?? sampleRoot(sm.sample) ?? 60 : 0); }
    }
    this.delay.set(s.fx.delay, s.tempo); this.reverb.set(s.fx.reverb);
    this.duck[0].set(s.sidechain.synth1.preset); this.duck[1].set(s.sidechain.synth2.preset);
    this.mfilter.set(s.master.filter); this.comp.on = s.master.compressor;
    this.applyMacros();
  }
  applyMacros() {
    const s = this.state;
    for (let ti = 0; ti < 8; ti++) {
      const kind = TRACKS[ti].kind;
      const tm = s.tracks[ti].macros, val = k => this.auto[ti][k] ?? tm?.[k];
      if (kind === 'synth') { const sy = this.synths[ti]; for (let k = 0; k < 8; k++) { const v = val(k); sy.setMacro(k, v == null ? sy.patch.macroInit[k] : v); } }
      else this.drums[ti - 4].set(val(1) ?? 0.5, val(3) ?? 1, val(5) ?? 0, val(7) ?? 0.5);
    }
  }
  // "Continue" (Shift + Play) on an engine that has never played has nothing to continue from, so it starts from the top.
  play(restart = true) { if (restart || !this.started) { this.started = true; this.seq.reset(this.state); this.beat = 0; this.auto.forEach(a => a.fill(null)); this.applyMacros(); } this.playing = true; }
  stop() { this.ties.forEach(m => m.clear()); this.sounding.forEach(m => m.clear()); this.fired.fill(null); this.playing = false; for (const o of this.offs) this.synths[o.track].releaseVoice(o.v, o.serial); this.offs = []; }
  panic() { this.stop(); this.synths.forEach(s => s.allOff()); }
  // live input (pads)
  noteOn(track, midi, vel = 96) { if (track < 4) return this.synths[track].noteOn(midi, vel, false); }
  noteOff(track, midi) { if (track < 4) this.synths[track].noteOff(midi); }
  drumHit(track, smp, vel = 96) { this.drums[track - 4].hit(sample(smp, this.sr), vel); this.sidechainHit(track - 4); }
  sidechainHit(d) { const sc = this.state.sidechain; if (sc.synth1.source === d) this.duck[0].trigger(); if (sc.synth2.source === d) this.duck[1].trigger(); }
  handle(ev) {
    if (ev.type === 'note') {
      if (ev.track >= 4) return;
      const sr = this.sr, tempo = this.state.tempo, at = this.clock + Math.max(CTRL, (ev.t + ev.dur) * 60 / tempo * sr - CTRL), tick = 60 / tempo / 24 * sr;
      // Tie-forward (UG p51-52): a note on a tied step is not cut at its end; if the same pitch arrives while it is
      // still sounding, or just as it ends, it carries on without a new attack. Its release is held back one micro
      // step so that a note ending exactly where the next begins still joins up (a gate-16 tied note is a drone).
      const ties = this.ties[ev.track], prev = ties.get(ev.midi);
      // (only if that voice is still playing that note: on a mono patch another note may have taken it since)
      if (prev && prev.at > this.clock && prev.v.serial === prev.serial && prev.v.gate) { prev.at = at + (ev.tie ? tick : 0); if (!ev.tie) ties.delete(ev.midi); this.sounding[ev.track].set(ev.midi, prev.at); return; }
      const sy = this.synths[ev.track], m = sy.noteOn(ev.midi, ev.vel, false), off = { at: at + (ev.tie ? tick : 0), track: ev.track, midi: m, v: sy.lastVoice, serial: sy.lastVoice.serial };
      this.offs.push(off); this.sounding[ev.track].set(m, off.at); if (ev.tie) ties.set(m, off); else ties.delete(m);
    }
    else if (ev.type === 'drum') { this.drumHit(ev.track, ev.sample, ev.vel); this.fired[ev.track - 4] = { sample: ev.sample, until: this.clock + 0.11 * this.sr }; }
    else if (ev.type === 'macro') { this.auto[ev.track][ev.macro] = ev.value; this.dirty = true; }
  }
  // Fill L/R (Float32Array) with n samples.
  process(L, R, n = L.length) {
    const s = this.state, sr = this.sr;
    for (let o = 0; o < n; o += CTRL) {
      const c = Math.min(CTRL, n - o);
      // Note-offs that are due come first, so a note ending where the next one starts has let go of its voice
      // before the new note asks for one.
      if (this.offs.length) this.offs = this.offs.filter(f => { if (f.at <= this.clock) { this.synths[f.track].releaseVoice(f.v, f.serial); return false; } return true; });
      if (this.playing) {
        const db = c / sr * s.tempo / 60;
        if (this.click && Math.floor(this.beat + db) > Math.floor(this.beat - 1e-9) || (this.click && this.beat === 0)) this.clickN = Math.round(0.03 * sr); // a tick on every quarter note (UG p87)
        this.seq.advance(s, db, ev => this.handle(ev)); this.beat += db;
        if (this.dirty) { this.dirty = false; this.applyMacros(); }
      }
      const sL = this.sL, sR = this.sR, dL = this.dL, dR = this.dR;
      for (let i = 0; i < c; i++) { L[o + i] = 0; R[o + i] = 0; sL[i] = sR[i] = dL[i] = dR[i] = 0; }
      for (let ti = 0; ti < 8; ti++) {
        const kind = TRACKS[ti].kind;
        const t = s.tracks[ti], tL = this.tL, tR = this.tR;
        let live;
        if (kind === 'synth') live = this.synths[ti].render(tL, tR, 0, c);
        else { live = this.drums[ti - 4].render(this.tM, 0, c); if (live) for (let i = 0; i < c; i++) tL[i] = tR[i] = this.tM[i] * 0.75; }
        if (!live) { if (ti < 2) for (let i = 0; i < c; i++) this.duck[ti].tick(); continue; } // the ducker recovers even while its synth is silent
        // level (0-127, 100 = unity), equal-power pan
        const lv = (t.level / 100) ** 2, a = (t.pan + 1) * Math.PI / 4, gl = lv * Math.cos(a) * 1.4142, gr = lv * Math.sin(a) * 1.4142, g = this.gains[ti];
        const rv = (t.reverb / 127) ** 2, dv = (t.delay / 127) ** 2, duck = ti < 2 ? this.duck[ti] : null; // side chain exists for Synth 1 and 2 only, as on the device
        let e = 0;
        for (let i = 0; i < c; i++) {
          g[0] += (gl - g[0]) * 0.02; g[1] += (gr - g[1]) * 0.02;
          const d = duck ? duck.tick() : 1, l = tL[i] * g[0] * d, r = tR[i] * g[1] * d;
          L[o + i] += l; R[o + i] += r; sL[i] += l * rv; sR[i] += r * rv; dL[i] += l * dv; dR[i] += r * dv; e += l * l + r * r;
        }
        this.energy[ti] += e;
      }
      const wet = s.fx.bypass ? 0 : 1; // the FX on/off pad (Programmer's Reference: FX Bypass)
      for (let i = 0; i < c; i++) {
        this.delay.tick(dL[i] * wet, dR[i] * wet);
        this.reverb.tick((sL[i] + this.delay.oL * 0.3) * wet, (sR[i] + this.delay.oR * 0.3) * wet);
        L[o + i] += (this.delay.oL + this.reverb.oL) * wet; R[o + i] += (this.delay.oR + this.reverb.oR) * wet;
        if (this.clickN > 0) { this.clickN--; this.clickPh += 1500 / sr; const v = Math.sin(2 * Math.PI * this.clickPh) * 0.25 * Math.min(1, this.clickN / (0.02 * sr)); L[o + i] += v; R[o + i] += v; }
      }
      this.mfilter.process(L, R, o, c);
      this.comp.process(L, R, o, c, s.master.volume ** 2 * 1.4);
      this.clock += c;
    }
  }
  positions() { return this.seq.positions(); }
  // What the panel needs to draw moving LEDs: cursor positions, sequenced notes still sounding, drum samples just triggered.
  live() {
    for (const m of this.sounding) for (const [k, at] of m) if (at <= this.clock) m.delete(k);
    return { playing: this.playing, positions: this.positions(), beat: this.beat, notes: this.sounding.map(m => [...m.keys()]), fired: this.fired.map(f => f && f.until > this.clock ? f.sample : null) };
  }
}
