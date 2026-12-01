// Offline render: project state -> WAV/FLAC, plus measurements so a result can be judged without listening.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Engine } from './dsp/engine.js';
import { cycleBeats } from './core/sequencer.js';
import { TRACKS } from './core/model.js';
import { Biquad } from './dsp/util.js';

const SR = 44100;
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
export function wavBytes(L, R, sr, bits = 24) {
  const n = L.length, bps = bits / 8, buf = Buffer.alloc(44 + n * 2 * bps), max = 2 ** (bits - 1) - 1;
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2 * bps, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2 * bps, 28); buf.writeUInt16LE(2 * bps, 32); buf.writeUInt16LE(bits, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2 * bps, 40);
  let p = 44;
  for (let i = 0; i < n; i++) for (const ch of [L, R]) { const v = Math.round(Math.max(-1, Math.min(1, ch[i])) * max); if (bits === 16) buf.writeInt16LE(v, p); else buf.writeIntLE(v, p, 3); p += bps; }
  return buf;
}
const db = x => x > 0 ? +(20 * Math.log10(x)).toFixed(2) : -Infinity;
// Radix-2 FFT magnitude spectrum of a Hann-windowed block.
export function spectrum(x, start, N) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = (x[start + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= N; len <<= 1) { const a = -2 * Math.PI / len; for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) { const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2, tr = re[q] * c - im[q] * s, ti = re[q] * s + im[q] * c; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; } }
  const mag = new Float64Array(N / 2); for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]); return mag;
}
export function analyze({ L, R, sr, energy, seamMismatchDb }) {
  const n = L.length; let peak = 0, sum = 0, mid = 0, side = 0, nan = 0, clip = 0;
  for (let i = 0; i < n; i++) { const l = L[i], r = R[i]; if (!(l === l) || !(r === r)) nan++; const a = Math.max(Math.abs(l), Math.abs(r)); if (a > peak) peak = a; if (a >= 0.999) clip++; sum += l * l + r * r; mid += (l + r) ** 2 / 4; side += (l - r) ** 2 / 4; }
  // loudness: K-weighted mean square over both channels (BS.1770 filters, ungated) -> approximate LUFS
  const kw = ch => { const hs = new Biquad('hishelf', 1681, 0.7071, sr, 4), hp = new Biquad('hp', 38, 0.5, sr); let s = 0; for (let i = 0; i < n; i++) { const v = hp.tick(hs.tick(ch[i])); s += v * v; } return s / n; };
  const lufs = -0.691 + 10 * Math.log10(kw(L) + kw(R) + 1e-12);
  // long-term spectrum
  const N = 4096, bands = { sub: [20, 60], bass: [60, 250], lowmid: [250, 1000], mid: [1000, 4000], high: [4000, 20000] }, acc = new Float64Array(N / 2); let frames = 0;
  const m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = (L[i] + R[i]) / 2;
  for (let st = 0; st + N <= n; st += N) { const sp = spectrum(m, st, N); for (let i = 0; i < N / 2; i++) acc[i] += sp[i] * sp[i]; frames++; }
  let tot = 0, cen = 0; const be = {};
  for (let i = 1; i < N / 2; i++) { const f = i * sr / N; tot += acc[i]; cen += acc[i] * f; for (const [k, [a, b]] of Object.entries(bands)) if (f >= a && f < b) be[k] = (be[k] || 0) + acc[i]; }
  // loop seam: the jump across the wrap point compared with the signal's own movement just before and after it
  let local = 1e-9; for (let i = 1; i < Math.min(n, 256); i++) local = Math.max(local, Math.abs(L[i] - L[i - 1]), Math.abs(L[n - i] - L[n - i - 1]));
  const seam = Math.max(Math.abs(L[0] - L[n - 1]), Math.abs(R[0] - R[n - 1]));
  const eTot = energy?.reduce((a, b) => a + b, 0) || 0;
  return {
    seconds: +(n / sr).toFixed(3), peakDb: db(peak), rmsDb: db(Math.sqrt(sum / (2 * n))), lufsApprox: +lufs.toFixed(1), crestDb: +(db(peak) - db(Math.sqrt(sum / (2 * n)))).toFixed(1),
    clippedSamples: clip, nanSamples: nan, stereoSideDb: +(10 * Math.log10((side + 1e-12) / (mid + 1e-12))).toFixed(1), centroidHz: Math.round(cen / (tot || 1)),
    bandsPct: Object.fromEntries(Object.keys(bands).map(k => [k, +(100 * (be[k] || 0) / (tot || 1)).toFixed(1)])),
    trackSharePct: energy ? Object.fromEntries(TRACKS.map((t, i) => [t.id, +(100 * energy[i] / (eTot || 1)).toFixed(1)]).filter(([, v]) => v > 0)) : undefined,
    seamMismatchBeforeFadeDb: seamMismatchDb ?? undefined,
    seam: { jump: +seam.toFixed(5), localMaxStep: +local.toFixed(5), ok: seam <= local * 1.5 + 1e-4 },
  };
}
// Integrated loudness (EBU R128, gated) measured by ffmpeg.
function ffLufs(wavFile) {
  const r = spawnSync('ffmpeg', ['-nostats', '-i', wavFile, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(r.stderr || ''); return m ? +m[1] : null;
}
// lufs: optional target integrated loudness. Applied as one constant gain (no limiting), e.g. -20.
export function renderToFile(state, { file, format = 'flac', bits = 24, lufs, ...opt } = {}) {
  const pcm = renderPcm(state, opt), tmp = file + '.tmp.wav';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let measured = null, gainDb = 0;
  try {
    fs.writeFileSync(tmp, wavBytes(pcm.L, pcm.R, pcm.sr, 24)); measured = ffLufs(tmp);
    if (lufs != null && measured != null) {
      gainDb = lufs - measured; const g = Math.pow(10, gainDb / 20);
      for (let i = 0; i < pcm.L.length; i++) { pcm.L[i] *= g; pcm.R[i] *= g; }
    }
    const wav = wavBytes(pcm.L, pcm.R, pcm.sr, bits);
    if (format === 'wav') fs.writeFileSync(file, wav);
    else { fs.writeFileSync(tmp, wav); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-c:a', 'flac', '-compression_level', '8', file]); }
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  const a = analyze(pcm);
  return { file, format, bits, sampleRate: pcm.sr, beats: pcm.beats, loop: opt.loop !== false, bytes: fs.statSync(file).size,
    lufsIntegrated: measured == null ? null : +(measured + gainDb).toFixed(1), gainAppliedDb: +gainDb.toFixed(2), ...a,
    warning: a.peakDb > -1 ? `Peak ${a.peakDb} dBFS is above -1 dBFS; lower track levels or the loudness target.` : undefined };
}
