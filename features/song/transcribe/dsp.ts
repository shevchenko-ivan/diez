// FFT, resampling by two and the separation model's spectrogram.
export class FFT {
  private cos: Float64Array; private sin: Float64Array; private rev: Uint32Array;
  readonly n: number;
  constructor(n: number) {
    this.n = n;
    this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); this.rev[i] = r >>> 0; }
  }
  /** In place, unscaled; dir -1 forward, 1 inverse. */
  run(re: Float64Array, im: Float64Array, dir: -1 | 1) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const h = size / 2, st = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < h; j++, k += st) {
        const a = i + j, b = a + h, c = cos[k], s = dir * sin[k];
        const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
  }
}
export const hann = (n: number) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
/** Index mirrored into 0..n-1, the edge sample not repeated. */
export function mirror(i: number, n: number): number { const p = 2 * (n - 1); i = ((i % p) + p) % p; return i < n ? i : p - i; }

/** Half the sample rate: a windowed-sinc low-pass, every second sample. */
export function halve(x: Float32Array, taps = 128): Float32Array {
  const h = new Float64Array(2 * taps + 1), fc = 0.456; // of the new rate's range, like soxr's passband
  let s = 0;
  for (let i = -taps; i <= taps; i++) {
    const t = i * fc, w = 0.42 + 0.5 * Math.cos((Math.PI * i) / taps) + 0.08 * Math.cos((2 * Math.PI * i) / taps);
    s += h[i + taps] = (i ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * w;
  }
  for (let i = 0; i < h.length; i++) h[i] /= s;
  const out = new Float32Array(Math.ceil(x.length / 2));
  for (let k = 0; k < out.length; k++) {
    let v = 0;
    const c = 2 * k, a = Math.max(0, c - taps), b = Math.min(x.length - 1, c + taps);
    for (let i = a; i <= b; i++) v += x[i] * h[i - c + taps];
    out[k] = v;
  }
  return out;
}

const N = 4096, HOP = 1024, BINS = 2048, PAD = 1536;
const fft = new FFT(N), win = hann(N);
/** Stereo chunk -> [L re, L im, R re, R im] x 2048 bins x frames, as the model expects. */
export function spec(ch: Float32Array[]): { data: Float32Array; frames: number } {
  const len = ch[0].length, T = Math.ceil(len / HOP), out = new Float32Array(4 * BINS * T), re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    // Frame t + 2 of a centred STFT over the signal padded by PAD.
    const from = (t + 2) * HOP - N / 2 - PAD;
    for (let i = 0; i < N; i++) { const k = mirror(from + i, len); re[i] = ch[0][k] * win[i]; im[i] = ch[1][k] * win[i]; }
    fft.run(re, im, -1);
    for (let b = 0; b < BINS; b++) { // two real signals from one transform
      const m = (N - b) % N, g = 0.5 / 64;
      out[b * T + t] = (re[b] + re[m]) * g;
      out[(BINS + b) * T + t] = (im[b] - im[m]) * g;
      out[(2 * BINS + b) * T + t] = (im[b] + im[m]) * g;
      out[(3 * BINS + b) * T + t] = (re[m] - re[b]) * g;
    }
  }
  return { data: out, frames: T };
}
/** The way back, added onto the wave the model's other half made. */
export function addInverse(data: Float32Array, at: number, T: number, wave: Float32Array[]) {
  const len = wave[0].length, re = new Float64Array(N), im = new Float64Array(N), norm = new Float64Array(len), acc = [new Float64Array(len), new Float64Array(len)];
  for (let t = -2; t < T + 3; t++) {
    const from = (t + 2) * HOP - N / 2 - PAD, live = t >= 0 && t < T;
    if (live) {
      // X = L + iR; both are real, so the upper half follows from symmetry.
      for (let b = 0; b < BINS; b++) {
        const a = at + b * T + t, lr = data[a], li = data[a + BINS * T], rr = data[a + 2 * BINS * T], ri = data[a + 3 * BINS * T];
        if (!b) { re[0] = lr; im[0] = rr; continue; }
        re[b] = lr - ri; im[b] = li + rr; re[N - b] = lr + ri; im[N - b] = rr - li;
      }
      re[BINS] = im[BINS] = 0;
      fft.run(re, im, 1);
    }
    for (let i = Math.max(0, -from); i < N && from + i < len; i++) {
      const w = win[i], k = from + i;
      norm[k] += w * w;
      if (live) { acc[0][k] += re[i] * w; acc[1][k] += im[i] * w; }
    }
  }
  for (let k = 0; k < len; k++) { const g = 64 / N / norm[k]; wave[0][k] += acc[0][k] * g; wave[1][k] += acc[1][k] * g; }
}
