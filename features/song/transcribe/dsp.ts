// FFT and resampling by two.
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
