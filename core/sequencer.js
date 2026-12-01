// Turns project state into timed events. Time unit: beats (quarter notes). Deterministic for a given seed.
import { RATES, TICKS, TRACKS, toMidi, stepHasData } from './model.js';

export function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const stepBeats = p => RATES[p.rate].units / 24;
const patLen = p => p.end - p.start + 1;
// Steps one pass of a pattern takes. Ping-pong plays start..end then end..start, repeating both end steps
// (observed on a hardware recording of an 11-step ping-pong pattern).
const passSteps = (p, dir = p.dir) => dir === 2 && patLen(p) > 1 ? 2 * patLen(p) : patLen(p);
const gcd = (a, b) => b ? gcd(b, a % b) : a;

function chainUnits(t, chain) { // length of one pass of a chain in 1/24 beats
  let u = 0;
  for (let i = chain[0]; i <= chain[1]; i++) u += passSteps(t.patterns[i]) * RATES[t.patterns[i].rate].units;
  return u;
}
const trackActive = (t, chain) => { for (let i = chain[0]; i <= chain[1]; i++) if (t.patterns[i].steps.some(stepHasData)) return true; return false; };
function sceneUnits(s, chains) { // a scene plays its chains once: as long as the longest chain
  let u = 0;
  s.tracks.forEach((t, i) => { if (trackActive(t, chains[i])) u = Math.max(u, chainUnits(t, chains[i])); });
  return u || 96;
}
const chainsOfScene = (s, i) => s.scenes[i] || s.tracks.map(() => [0, 0]);

// Length in beats of the whole repeating cycle: the scene chain if one is set, otherwise the point
// where every track with data is back at its start (least common multiple, capped at 256 bars).
export function cycleBeats(s) {
  if (s.sceneChain) { let u = 0; for (let i = s.sceneChain[0]; i <= s.sceneChain[1]; i++) u += sceneUnits(s, chainsOfScene(s, i)); return u / 24; }
  let l = 0;
  s.tracks.forEach(t => { if (!trackActive(t, t.chain)) return; const u = chainUnits(t, t.chain); l = l ? l / gcd(l, u) * u : u; });
  l = l || 96;
  return Math.min(l, 96 * 256) / 24;
}

export class Sequencer {
  constructor() { this.reset({ seed: 1, tracks: [] }); }
  // Play always restarts from the start point of the first pattern in each chain (UG p74).
  reset(s) {
    this.now = 0; this.pending = []; this.rng = mulberry32(s.seed || 1);
    this.sceneIdx = s.sceneChain ? s.sceneChain[0] : -1; this.sceneEnd = Infinity; this.selScene = s.scene; this.sceneQueued = false;
    this.cur = s.tracks.map(t => this.startCursor(t.chain, 0));
    if (s.sceneChain) this.enterScene(s, this.sceneIdx, 0, true);
  }
  startCursor(chain, beat) { return { chain: chain.slice(), pat: chain[0], k: 0, next: beat, step: -1, rate: null, dir: null }; }
  // Every track starts its chain from the top when a scene begins (UG p84: "begin playing from the start"; on a
  // hardware recording a 14-step loop restarted whenever a scene took effect). This also makes a scene chain exactly
  // periodic, which a seamless loop export needs.
  enterScene(s, i, beat, fresh = false) {
    const chains = chainsOfScene(s, i), prev = this.cur;
    this.sceneIdx = i; this.sceneEnd = beat + sceneUnits(s, chains) / 24;
    this.cur = chains.map(c => this.startCursor(c, beat));
  }
  // Which step index plays at position k of a pass.
  stepAt(p, k, dir = p.dir) {
    const L = patLen(p);
    if (dir === 1) return p.end - k;
    if (dir === 2) return k < L ? p.start + k : p.end - (k - L);
    if (dir === 3) return p.start + Math.floor(this.rng() * L);
    return p.start + k;
  }
  // Shift + pattern pad: the track changes pattern at once and carries on from the corresponding step (UG p74).
  switchNow(s, ti) {
    const c = this.cur[ti], t = s.tracks[ti]; if (!c) return;
    c.chain = t.chain.slice(); c.pat = c.chain[0]; const p = t.patterns[c.pat]; c.rate = p.rate; c.dir = p.dir; c.k %= passSteps(p);
  }
  // Beat at which Drum 1 finishes the pattern it is playing: a newly selected Scene starts there (UG p84).
  drum1End(s) {
    const c = this.cur[4], p = s.tracks[4].patterns[c.pat], dir = c.dir ?? p.dir, sb = RATES[c.rate ?? p.rate].units / 24;
    if (c.k === 0 && c.step >= 0) return c.next; // the cursor has already wrapped: the pattern ends right here
    return c.next + Math.max(0, passSteps(p, dir) - c.k) * sb;
  }
  // Advance by dBeats; emit(ev) gets events with ev.t = beats from the start of this call.
  advance(s, dBeats, emit) {
    let left = dBeats, base = 0;
    // A Scene selected by hand while playing is queued: every track keeps going until Drum 1's pattern ends,
    // then all tracks start their new chains from the top (UG p84).
    if (this.sceneIdx < 0 && s.scene !== this.selScene && this.cur.length === s.tracks.length) this.sceneQueued = true;
    while (left > 1e-12) {
      const cut = this.sceneQueued ? this.drum1End(s) : Infinity, d = Math.max(0, Math.min(left, this.sceneEnd - this.now, cut - this.now));
      if (d > 0) this.window(s, d, emit, base);
      this.now += d; base += d; left -= d;
      if (this.sceneQueued && this.now >= cut - 1e-9) { this.cur = s.tracks.map(t => this.startCursor(t.chain, cut)); this.selScene = s.scene; this.sceneQueued = false; }
      else if (this.now >= this.sceneEnd - 1e-9) {
        const [a, b] = s.sceneChain || [this.sceneIdx, this.sceneIdx];
        this.enterScene(s, this.sceneIdx >= b || this.sceneIdx < a ? a : this.sceneIdx + 1, this.sceneEnd);
      } else if (d === 0) break;
    }
  }
  window(s, d, emit, base) {
    const end = this.now + d;
    s.tracks.forEach((t, ti) => {
      const c = this.cur[ti];
      for (;;) {
        let p = t.patterns[c.pat];
        if (c.k >= passSteps(p, c.dir ?? p.dir)) { // pattern finished: next in chain; pick up a newly selected chain at this point (queued change)
          c.k = 0;
          if (this.sceneIdx < 0 && !this.sceneQueued && (c.chain[0] !== t.chain[0] || c.chain[1] !== t.chain[1])) { c.chain = t.chain.slice(); c.pat = c.chain[0]; }
          else c.pat = c.pat >= c.chain[1] ? c.chain[0] : c.pat + 1;
          p = t.patterns[c.pat];
        }
        // Sync rate and play order are read at the start of a pass: a change made while playing takes effect
        // once the pattern has completed its current cycle (UG p55-56).
        if (c.k === 0 || c.rate == null) { c.rate = p.rate; c.dir = p.dir; }
        const sb = RATES[c.rate].units / 24;
        // Swing (UG p86) moves every second 16th note: it sits at swing% of the two-16th span. It follows the 16th-note
        // grid of the whole project, not each track's own step count, so a step that falls on a beat or an 8th is
        // never moved whatever the track's sync rate, and tracks of odd length stay in the same groove.
        // DESIGN DECISION: the manual only shows swing for 1/16 patterns; steps off the 16th grid (triplets, 32nds) are not swung.
        const g16 = c.next * 4, odd16 = Math.abs(g16 - Math.round(g16)) < 1e-6 && (Math.round(g16) & 1);
        const at = c.next + (odd16 ? (s.swing / 50 - 1) * 0.25 : 0);
        if (Math.min(at, c.next) >= end - 1e-12) break;
        const i = this.stepAt(p, c.k, c.dir);
        c.step = i;
        const st = p.steps[i];
        if (st && !t.mute) this.fire(s, ti, st, at, sb);
        c.k++; c.next += sb;
      }
    });
    // release everything due in this window, in time order
    this.pending.sort((a, b) => a.abs - b.abs);
    let n = 0;
    while (n < this.pending.length && this.pending[n].abs < end - 1e-12) { const ev = this.pending[n++]; ev.t = Math.max(0, ev.abs - this.now) + base; emit(ev); }
    this.pending.splice(0, n);
  }
  fire(s, ti, st, at, sb) {
    if (st.auto) for (const k in st.auto) this.pending.push({ abs: at, type: 'macro', track: ti, macro: +k, value: st.auto[k] });
    if (!stepHasData(st)) return;
    if (st.prob < 8 && this.rng() >= st.prob / 8) return; // all-or-nothing per step (UG p47)
    if (TRACKS[ti].kind === 'drum') {
      const sample = st.sample ?? s.tracks[ti].sample;
      for (let m = 0; m < TICKS; m++) if (st.hits >> m & 1) this.pending.push({ abs: at + m / TICKS * sb, type: 'drum', track: ti, sample, vel: st.v });
    } else for (const nt of st.notes) this.pending.push({ abs: at + nt.m / TICKS * sb, type: 'note', track: ti, midi: toMidi(s, nt.n), vel: nt.v, dur: nt.g / TICKS * sb, tie: st.tie });
  }
  positions() { return this.cur.map(c => ({ pattern: c.pat, step: c.step })); }
}

// All events of `beats` beats from a fresh start, with absolute beat times. For tests and inspection.
export function schedule(s, beats) {
  const q = new Sequencer(), out = []; q.reset(s);
  for (let b = 0; b < beats; b += 0.25) q.advance(s, Math.min(0.25, beats - b), ev => out.push({ ...ev, t: b + ev.t }));
  return out;
}
