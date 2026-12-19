// How strongly each of the 12 pitch classes sounds over time, for the chords:
// librosa's chroma_cqt over the harmonic part of the mix, and over its bass.
import { FFT, halve, hann } from "./dsp";
import type { Chroma } from "./notes-to-tab";
const SR = 11025, HOP = 512, N = 2048, B = 1025;

/** Spectrum of a mono signal, two frames per transform; zeros past the ends. */
function stft(x: Float32Array): { re: Float32Array; im: Float32Array; frames: number } {
  const frames = 1 + Math.floor(x.length / HOP), re = new Float32Array(B * frames), im = new Float32Array(B * frames), fft = new FFT(N), w = hann(N), a = new Float64Array(N), b = new Float64Array(N);
  for (let t = 0; t < frames; t += 2) {
    for (let i = 0; i < N; i++) { const k = t * HOP - N / 2 + i; a[i] = (x[k] ?? 0) * w[i]; b[i] = t + 1 < frames ? (x[k + HOP] ?? 0) * w[i] : 0; }
    fft.run(a, b, -1);
    for (let f = 0; f < B; f++) {
      const m = (N - f) % N;
      re[f * frames + t] = (a[f] + a[m]) / 2; im[f * frames + t] = (b[f] - b[m]) / 2;
      if (t + 1 < frames) { re[f * frames + t + 1] = (b[f] + b[m]) / 2; im[f * frames + t + 1] = (a[m] - a[f]) / 2; }
    }
  }
  return { re, im, frames };
}
/** Running median of 31 along one line, the ends reflected. */
function median31(src: Float32Array, at: number, step: number, n: number, dst: Float32Array) {
  const get = (i: number) => { while (i < 0 || i >= n) i = i < 0 ? -1 - i : 2 * n - 1 - i; return src[at + i * step]; };
  const s = Float32Array.from({ length: 31 }, (_, i) => get(i - 15)).sort();
  for (let i = 0; ; i++) {
    dst[at + i * step] = s[15];
    if (i === n - 1) return;
    const old = get(i - 15), nw = get(i + 16);
    let j = 0, h = 30;
    while (j < h) { const q = (j + h) >> 1; if (s[q] < old) j = q + 1; else h = q; }
    while (j < 30 && s[j + 1] < nw) { s[j] = s[j + 1]; j++; }
    while (j > 0 && s[j - 1] > nw) { s[j] = s[j - 1]; j--; }
    s[j] = nw;
  }
}
/** The sustained part of a signal, without drums (librosa.effects.harmonic, margin 2). */
export function harmonic(x: Float32Array): Float32Array {
  const { re, im, frames } = stft(x), mag = new Float32Array(re.length), H = new Float32Array(re.length), P = new Float32Array(re.length);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(re[i], im[i]);
  for (let f = 0; f < B; f++) median31(mag, f * frames, 1, frames, H);
  for (let t = 0; t < frames; t++) median31(mag, t, frames, B, P);
  for (let i = 0; i < mag.length; i++) { const h = H[i] ** 2, p = (2 * P[i]) ** 2, m = h + p > 1e-30 ? h / (h + p) : 0; re[i] *= m; im[i] *= m; }
  const out = new Float32Array(x.length), norm = new Float32Array(x.length), fft = new FFT(N), w = hann(N), a = new Float64Array(N), b = new Float64Array(N);
  for (let t = 0; t < frames; t++) {
    for (let f = 0; f < B; f++) { a[f] = re[f * frames + t]; b[f] = im[f * frames + t]; if (f && f < N / 2) { a[N - f] = a[f]; b[N - f] = -b[f]; } }
    fft.run(a, b, 1);
    for (let i = 0; i < N; i++) { const k = t * HOP - N / 2 + i; if (k >= 0 && k < out.length) { out[k] += (a[i] / N) * w[i]; norm[k] += w[i] * w[i]; } }
  }
  for (let k = 0; k < out.length; k++) if (norm[k] > 1e-8) out[k] /= norm[k];
  return out;
}
/** How far the recording is off A440, in thirds of a semitone. */
export function tuning(x: Float32Array): number {
  const { re, im, frames } = stft(x), hz: number[] = [], mg: number[] = [], S = new Float32Array(B);
  for (let t = 0; t < frames; t++) {
    let top = 0;
    for (let f = 0; f < B; f++) { S[f] = Math.hypot(re[f * frames + t], im[f * frames + t]); if (S[f] > top) top = S[f]; }
    const keep = (f: number) => (S[f] > 0.1 * top ? S[f] : 0);
    for (let f = Math.ceil((150 * N) / SR); f < (4000 * N) / SR && f < B - 1; f++) {
      if (!(keep(f) > keep(f - 1) && keep(f) >= keep(f + 1))) continue;
      const avg = (S[f + 1] - S[f - 1]) / 2, bend = 2 * S[f] - S[f + 1] - S[f - 1], sh = Math.abs(bend) > 1e-12 ? avg / bend : 0;
      hz.push(((f + sh) * SR) / N); mg.push(S[f] + 0.5 * avg * sh);
    }
  }
  if (!hz.length) return 0;
  const s = Float64Array.from(mg).sort(), med = s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2, hist = new Uint32Array(100);
  hz.forEach((h, i) => {
    if (mg[i] < med) return;
    let r = 36 * Math.log2(h / 27.5); r -= Math.floor(r); if (r >= 0.5) r -= 1;
    hist[Math.min(99, Math.floor((r + 0.5) * 100 + 1e-9))]++;
  });
  return hist.indexOf(Math.max(...hist)) / 100 - 0.5;
}
/** Constant-Q levels folded into 12 classes; every octave at its own sample rate. */
export function chromaOf(x: Float32Array, lowest: number, octaves: number, tune: number, skip = 0): Chroma {
  const frames = 1 + Math.floor(x.length / HOP), out = new Float32Array(12 * frames), r2 = 2 ** (2 / 36), Q = (r2 + 1) / (r2 - 1);
  let y = x, rate = SR, hop = HOP;
  for (let i = 0; i < skip; i++) { y = halve(y); rate /= 2; hop /= 2; }
  for (let o = octaves - 1; o >= 0; o--) {
    for (let b = 0; b < 36; b++) {
      const f = lowest * 2 ** (o + (b + tune) / 36), len = (Q * rate) / f, h = Math.floor(len / 2), c = new Float32Array(2 * h + 1), s = new Float32Array(2 * h + 1);
      let sum = 0;
      for (let i = -h; i <= h; i++) { const w = 0.5 + 0.5 * Math.cos((2 * Math.PI * i) / len); sum += w; c[i + h] = w * Math.cos((2 * Math.PI * f * i) / rate); s[i + h] = w * Math.sin((2 * Math.PI * f * i) / rate); }
      const g = Math.sqrt((Q * SR) / f) / sum, row = (Math.floor((b + 1) / 3) % 12) * frames; // lowest is a C
      for (let t = 0; t < frames; t++) {
        const at = t * hop - h, from = Math.max(0, -at), to = Math.min(c.length, y.length - at);
        let re = 0, im = 0;
        for (let i = from; i < to; i++) { const v = y[at + i]; re += v * c[i]; im += v * s[i]; }
        out[row + t] += Math.sqrt(re * re + im * im) * g;
      }
    }
    if (o) { y = halve(y); rate /= 2; hop /= 2; }
  }
  for (let t = 0; t < frames; t++) {
    let top = 0;
    for (let k = 0; k < 12; k++) top = Math.max(top, out[k * frames + t]);
    if (top > 1e-30) for (let k = 0; k < 12; k++) out[k * frames + t] /= top;
  }
  return { data: out, frames };
}
const C2 = 65.40639132514966;
/** Both inputs the tab needs, from the mono mix at 11025 Hz. */
export function chords(x: Float32Array): { chroma: Chroma; bass: Chroma } {
  const h = harmonic(x);
  return { chroma: chromaOf(h, C2, 5, tuning(h)), bass: chromaOf(x, C2 / 2, 2, tuning(x), 4) };
}
