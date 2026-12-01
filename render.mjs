// Offline render: project state -> WAV/FLAC, plus measurements so a result can be judged without listening.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { TRACKS } from './core/model.js';
import { Biquad } from './dsp/util.js';

export { renderPcm, wavData } from './dsp/offline.js';
import { renderPcm, wavData } from './dsp/offline.js';
export const wavBytes = (L, R, sr, bits = 24) => Buffer.from(wavData(L, R, sr, bits).buffer);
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
