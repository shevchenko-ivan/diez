// The guitar out of a stereo recording (44.1 kHz), chunk by chunk, as mono.
import { addInverse, spec } from "./dsp";
import type { Ort, Session } from "./runtime";
const SEG = 343980, STRIDE = Math.trunc(0.9 * SEG); // 7.8 s, a tenth overlapping
export async function separate(ort: Ort, session: Session, ch: Float32Array[], progress: (done: number, all: number) => void) {
  const len = ch[0].length;
  let mean = 0, sq = 0;
  for (let i = 0; i < len; i++) mean += (ch[0][i] + ch[1][i]) / 2;
  mean /= len;
  for (let i = 0; i < len; i++) sq += ((ch[0][i] + ch[1][i]) / 2 - mean) ** 2;
  const std = Math.sqrt(sq / (len - 1)) || 1;
  const power = [0, 0], sum = [0, 1].map(() => new Float32Array(len)), weight = new Float32Array(len), starts: number[] = [];
  for (let o = 0; o < len; o += STRIDE) starts.push(o);
  for (const [n, o] of starts.entries()) {
    const size = Math.min(SEG, len - o), from = o - Math.floor((SEG - size) / 2);
    const part = ch.map((c) => { const x = new Float32Array(SEG); for (let i = 0; i < SEG; i++) { const k = from + i; if (k >= 0 && k < len) x[i] = (c[k] - mean) / std; } return x; });
    const mix = new Float32Array(2 * SEG); mix.set(part[0]); mix.set(part[1], SEG);
    const s = spec(part);
    const feeds = { mix: new ort.Tensor("float32", mix, [1, 2, SEG]), spec: new ort.Tensor("float32", s.data, [1, 4, 2048, s.frames]) };
    const r = await session.run(feeds), os = r.outspec.data as Float32Array, ow = r.outwave.data as Float32Array;
    for (let src = 0; src < 2; src++) {
      const w = [ow.slice(2 * src * SEG, (2 * src + 1) * SEG), ow.slice((2 * src + 1) * SEG, (2 * src + 2) * SEG)];
      addInverse(os, src * 4 * 2048 * s.frames, s.frames, w);
      for (let i = 0; i < size; i++) {
        const l = w[0][i + o - from] * std + mean, q = w[1][i + o - from] * std + mean;
        sum[src][o + i] += ((l + q) / 2) * tri(i);
        if (i < STRIDE) power[src] += l * l + q * q;
      }
    }
    for (let i = 0; i < size; i++) weight[o + i] += tri(i);
    for (const t of [...Object.values(feeds), ...Object.values(r)]) t.dispose();
    progress(n + 1, starts.length);
  }
  const rms = power.map((v) => Math.sqrt(v / (2 * len))), pick = rms[0] < 0.005 ? 1 : 0; // no guitar found: take "other"
  const stem = sum[pick];
  for (let i = 0; i < len; i++) stem[i] /= weight[i];
  return { stem, source: pick ? "other" : "guitar", rms: rms[0] };
}
const tri = (i: number) => (i < SEG / 2 ? i + 1 : SEG - i) / (SEG / 2);
