// Offline rendering without Node: the same engine the page plays, run as fast as it can into two arrays.
// Used by render.mjs (files) and by the browser-only demo (a WAV download).
import { Engine } from './engine.js';
import { cycleBeats } from '../core/sequencer.js';

export const SR = 44100;
// Render `beats` beats. loop=true: play the cycle twice and keep the second pass, so reverb/delay tails
// and held notes wrap around and the file loops seamlessly.
export function renderPcm(state, { beats, loop = true, sr = SR, tail = 0, xfade = true } = {}) {
  const s = structuredClone(state), eng = new Engine(sr); eng.setState(s);
  const cyc = beats ?? cycleBeats(s), n = Math.round(cyc * 60 / s.tempo * sr);
  eng.play(true);
  if (loop) { const a = new Float32Array(n), b = new Float32Array(n); eng.process(a, b, n); eng.energy.fill(0); }
  // Free-running LFOs, noise and probability mean pass 3 is not sample-identical to pass 2. Rendering a little
  // of pass 3 and cross-fading it into the head of pass 2 makes the wrap point continuous regardless. The fade is
  // only 8 ms: long enough to hide the join, short enough to leave the first hit's level alone.
  // xfade: false keeps the second pass untouched (used to compare against)
  const F = loop && xfade ? Math.min(n >> 2, Math.round(0.008 * sr)) : 0, extra = loop ? F : Math.round(tail * sr);
  const L = new Float32Array(n + extra), R = new Float32Array(n + extra);
  eng.process(L.subarray(0, n), R.subarray(0, n), n);
  if (!loop && extra) eng.stop();
  if (extra) eng.process(L.subarray(n), R.subarray(n), extra);
  let seamMismatchDb = null;
  if (loop && !F) return { L, R, sr, beats: cyc, energy: Array.from(eng.energy), seamMismatchDb: null, seamFadeMs: 0 };
  if (loop) {
    let d = 0, e = 0, xy = 0, yy = 0;
    for (let i = 0; i < F; i++) { d += (L[n + i] - L[i]) ** 2 + (R[n + i] - R[i]) ** 2; e += L[i] ** 2 + R[i] ** 2; xy += L[n + i] * L[i] + R[n + i] * R[i]; yy += L[n + i] ** 2 + R[n + i] ** 2; }
    // The two heads are different takes of the same downbeat (other oscillator phases, other random choices). A plain
    // cross-fade of two partly uncorrelated signals dips in level and softens the first hit, so the weights are
    // normalised by the measured correlation to keep the power constant through the fade.
    const c = Math.max(-0.9, Math.min(1, xy / (Math.sqrt(e * yy) || 1)));
    for (let i = 0; i < F; i++) {
      const w = 0.5 - 0.5 * Math.cos(Math.PI * i / F), a = 1 - w, g = 1 / Math.sqrt(a * a + w * w + 2 * a * w * c);
      L[i] = (L[n + i] * a + L[i] * w) * g; R[i] = (R[n + i] * a + R[i] * w) * g;
    }
    seamMismatchDb = e > 0 ? +(10 * Math.log10(d / e + 1e-12)).toFixed(1) : null;
    return { L: L.slice(0, n), R: R.slice(0, n), sr, beats: cyc, energy: Array.from(eng.energy), seamMismatchDb, seamFadeMs: F / sr * 1000 };
  }
  return { L, R, sr, beats: cyc, energy: Array.from(eng.energy) };
}
// 16- or 24-bit stereo PCM WAV as bytes (Uint8Array), for any JavaScript runtime.
export function wavData(L, R, sr, bits = 24) {
  const n = L.length, bps = bits / 8, out = new Uint8Array(44 + n * 2 * bps), v = new DataView(out.buffer), max = 2 ** (bits - 1) - 1;
  const str = (p, s) => { for (let i = 0; i < s.length; i++) out[p + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * bps, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * bps, true); v.setUint16(32, 2 * bps, true); v.setUint16(34, bits, true); str(36, 'data'); v.setUint32(40, n * 2 * bps, true);
  let p = 44;
  for (let i = 0; i < n; i++) for (const ch of [L, R]) {
    const x = Math.round(Math.max(-1, Math.min(1, ch[i])) * max);
    if (bits === 16) v.setInt16(p, x, true); else { out[p] = x & 255; out[p + 1] = (x >> 8) & 255; out[p + 2] = (x >> 16) & 255; }
    p += bps;
  }
  return out;
}
