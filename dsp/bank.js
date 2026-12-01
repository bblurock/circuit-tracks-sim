// The sound bank in use: the built-in patches and synthesized kit, plus an imported Circuit Tracks pack if there is one
// (its 128 patches decoded into engine parameters, its 64 samples played as they are).
// Each context (daemon, page, audio worklet) calls useBank() with the same pack so they agree.
import { PATCHES } from './patches.js';
import { novationPatch } from './novation.js';
import { setSamples } from './drums.js';

// Numbering: patches 0-127 and samples 0-63 are always the built-in sounds, so existing projects keep their sound.
// An imported pack adds patches 128-255 and samples 64-127.
export const PACK_PATCH = 128, PACK_SAMPLE = 64;
export let bankName = null;
export function useBank(pack) {
  PATCHES.length = 128; PATCHES.userOnly = !!pack?.userOnly;
  if (!pack) { setSamples(null); bankName = null; return; }
  for (let i = 0; i < 128; i++) { let p = PATCHES[i]; try { if (pack.patches[i]) p = novationPatch(pack.patches[i]); } catch { /* keep the built-in patch in that slot */ } PATCHES.push(p); }
  setSamples({ bufs: pack.samples || [], sr: pack.sampleSr || [], names: pack.sampleNames || [], roots: pack.sampleRoots || [] }); bankName = pack.name || 'pack';
}
export const hasPack = () => PATCHES.length > 128;
// The note a recording sounds at, as a (fractional) MIDI number, or null when it has no clear pitch. Autocorrelation of
// up to 0.4 s taken from a fifth of the way in; the shortest period that is nearly as good as the best one is used, so
// a tone is not reported an octave low.
export function detectPitch(x, sr) {
  const n = Math.min(x.length, Math.round(sr * 0.4)); if (n < sr * 0.03) return null;
  const st = Math.max(0, Math.min(x.length - n, Math.round(x.length * 0.2))), s = x.subarray(st, st + n), lo = Math.floor(sr / 1200), hi = Math.min(Math.floor(sr / 28), n >> 1);
  const c = new Float64Array(hi + 2); let best = 0;
  for (let lag = lo; lag <= hi + 1; lag++) { let ab = 0, aa = 0, bb = 0; for (let i = 0; i + lag < n; i++) { const a = s[i], b = s[i + lag]; ab += a * b; aa += a * a; bb += b * b; } c[lag] = aa > 1e-9 && bb > 1e-9 ? ab / Math.sqrt(aa * bb) : 0; if (lag <= hi && c[lag] > best) best = c[lag]; }
  if (best < 0.5) return null;
  for (let lag = lo + 1; lag <= hi; lag++) if (c[lag] >= 0.96 * best && c[lag] >= c[lag - 1] && c[lag] >= c[lag + 1]) {
    const d = c[lag - 1] - 2 * c[lag] + c[lag + 1], off = d ? 0.5 * (c[lag - 1] - c[lag + 1]) / d : 0;
    return +(69 + 12 * Math.log2(sr / (lag + off) / 440)).toFixed(2);
  }
  return null;
}
// 16-bit PCM WAV (mono or stereo) -> mono Float32Array. Other encodings are refused.
export function parseWav(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), dv = new DataView(u.buffer, u.byteOffset, u.byteLength), tag = o => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let fmt = null, data = null;
  for (let o = 12; o + 8 <= u.length;) { const id = tag(o), n = dv.getUint32(o + 4, true); if (id === 'fmt ') fmt = o + 8; else if (id === 'data') { data = [o + 8, Math.min(n, u.length - o - 8)]; break; } o += 8 + n + (n & 1); }
  if (fmt == null || !data) throw new Error('WAV without fmt or data chunk');
  const ch = dv.getUint16(fmt + 2, true), sr = dv.getUint32(fmt + 4, true), bits = dv.getUint16(fmt + 14, true);
  if (dv.getUint16(fmt, true) !== 1 || bits !== 16 || ch < 1 || ch > 2) throw new Error(`Unsupported WAV (format ${dv.getUint16(fmt, true)}, ${bits} bit, ${ch} ch)`);
  const n = Math.floor(data[1] / (2 * ch)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let c = 0; c < ch; c++) v += dv.getInt16(data[0] + (i * ch + c) * 2, true); out[i] = v / ch / 32768; }
  return { sr, data: out };
}
