// AudioWorklet: runs the same Engine as the offline renderer.
import { Engine } from '../dsp/engine.js';
import { CTRL } from '../dsp/synth.js';
import { useBank } from '../dsp/bank.js';

class CircuitProcessor extends AudioWorkletProcessor {
  constructor() {
    super(); this.engine = new Engine(sampleRate); this.ready = false; this.frames = 0; this.auds = [];
    this.port.onmessage = e => {
      const m = e.data, eng = this.engine;
      if (m.state) { eng.setState(m.state); this.ready = true; }
      if (m.click != null) eng.click = m.click;
      if (m.pack !== undefined) { useBank(m.pack); eng.patchObj = [null, null, null, null]; if (eng.state) eng.setState(eng.state); } // an imported pack, or null for the built-in sounds
      for (const f of m.fx || []) {
        if (!this.ready) continue;
        if (f.fx === 'play') eng.play(f.restart !== false); else if (f.fx === 'stop') eng.stop();
        else if (f.fx === 'noteOn') eng.noteOn(f.track, f.midi, f.vel); else if (f.fx === 'noteOff') eng.noteOff(f.track, f.midi);
        else if (f.fx === 'drum') eng.drumHit(f.track, f.sample, f.vel);
        else if (f.fx === 'switchNow') eng.seq.switchNow(eng.state, f.track);
        else if (f.fx === 'audition') { for (const n of f.notes) eng.noteOn(f.track, n, f.vel); this.auds.push({ at: eng.clock + f.beats * 60 / eng.state.tempo * sampleRate, track: f.track, notes: f.notes }); }
      }
    };
  }
  process(_, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0];
    if (!this.ready) return true;
    const eng = this.engine;
    if (this.auds.length) this.auds = this.auds.filter(a => { if (a.at <= eng.clock) { for (const n of a.notes) eng.noteOff(a.track, n); return false; } return true; });
    eng.process(L, R, L.length);
    // only when something changed: a stopped engine sends nothing, so an idle page does no work
    if ((this.frames += L.length) >= 512) { this.frames = 0; const m = eng.live(), k = JSON.stringify(m); if (k !== this.sent) { this.sent = k; this.port.postMessage(m); } }
    return true;
  }
}
registerProcessor('circuit', CircuitProcessor);
