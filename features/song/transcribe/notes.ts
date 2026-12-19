// Guitar stem -> candidate notes: the transcription model and its decoding
// (port of basic-pitch's inference and note creation, Apache-2.0).
import type { Candidate, Frames } from "./notes-to-tab";
import type { Ort, Session } from "./runtime";
const WIN = 43844, LAP = 30 * 256, STEP = WIN - LAP, FR = 172, KEYS = 88;

/** 22.05 kHz mono -> how surely each key sounds and starts, frame by frame. */
export async function listen(ort: Ort, session: Session, x: Float32Array, progress: (done: number, all: number) => void): Promise<{ note: Frames; onset: Frames }> {
  const all = Math.ceil((x.length + LAP / 2) / STEP), frames = Math.min(all * (FR - 30), Math.floor((x.length * 86) / 22050));
  const note = new Float32Array(frames * KEYS), onset = new Float32Array(frames * KEYS);
  for (let w = 0; w < all; w++) {
    const b = new Float32Array(WIN), from = w * STEP - LAP / 2;
    for (let i = Math.max(0, -from); i < WIN && from + i < x.length; i++) b[i] = x[from + i];
    const r = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", b, [1, WIN, 1]) });
    for (const [out, name] of [[note, "StatefulPartitionedCall:1"], [onset, "StatefulPartitionedCall:2"]] as const) {
      const part = r[name].data.subarray(15 * KEYS, (FR - 15) * KEYS) as Float32Array, at = w * (FR - 30) * KEYS;
      if (at < out.length) out.set(part.subarray(0, out.length - at), at);
    }
    if (w % 8 === 0) progress(w, all);
  }
  return { note: { data: note, frames }, onset: { data: onset, frames } };
}

const HOP = 256 / 22050;
const time = (i: number) => i * HOP - (HOP * (FR - WIN / 256) + 0.0018) * Math.floor(i / FR);
const LOW = 18, HIGH = 62, ON = 0.3, FRAME = 0.2, MIN = 5, GAP = 11;

export function candidates(noteIn: Frames, onsetIn: Frames): Candidate[] {
  const n = noteIn.frames, N = new Float32Array(n * KEYS), O = new Float32Array(n * KEYS);
  for (let t = 0; t < n; t++) for (let k = LOW; k < HIGH; k++) { N[t * KEYS + k] = noteIn.data[t * KEYS + k]; O[t * KEYS + k] = onsetIn.data[t * KEYS + k]; }
  // A sudden rise of a key's level counts as a start too.
  const D = new Float64Array(n * KEYS);
  let top = 0, most = 0;
  for (let i = 2 * KEYS; i < D.length; i++) { D[i] = Math.max(0, Math.min(N[i] - N[i - KEYS], N[i] - N[i - 2 * KEYS])); if (D[i] > top) top = D[i]; }
  for (const v of O) if (v > most) most = v;
  for (let i = 0; i < D.length; i++) D[i] = Math.max(O[i], top ? (most * D[i]) / top : 0);
  const left = N.slice(), out: Candidate[] = [];
  const clear = (t: number, k: number) => { const i = t * KEYS + k; left[i] = 0; if (k < KEYS - 1) left[i + 1] = 0; if (k > 0) left[i - 1] = 0; };
  const add = (a: number, b: number, k: number) => {
    let s = 0;
    for (let t = a; t < b; t++) s += N[t * KEYS + k];
    if (s / (b - a) > 0.15) out.push([time(a), k + 21, s / (b - a), time(b)]);
  };
  for (let t = n - 2; t > 0; t--) for (let k = KEYS - 1; k >= 0; k--) {
    const v = D[t * KEYS + k];
    if (v < ON || v <= D[(t - 1) * KEYS + k] || v <= D[(t + 1) * KEYS + k]) continue;
    let i = t + 1, q = 0;
    while (i < n - 1 && q < GAP) { q = left[i * KEYS + k] < FRAME ? q + 1 : 0; i++; }
    i -= q;
    if (i - t <= MIN) continue;
    for (let j = t; j < i; j++) clear(j, k);
    add(t, i, k);
  }
  // What still rings without a clear start, loudest first.
  const rest: number[] = [];
  for (let i = 0; i < left.length; i++) if (left[i] > FRAME) rest.push(i);
  const was = left.slice();
  rest.sort((a, b) => was[b] - was[a] || a - b);
  for (const i of rest) {
    if (!left[i]) continue;
    const t = Math.floor(i / KEYS), k = i % KEYS;
    left[i] = 0;
    let b = t + 1, q = 0;
    while (b < n - 1 && q < GAP) { q = left[b * KEYS + k] < FRAME ? q + 1 : 0; clear(b, k); b++; }
    const end = b - 1 - q;
    let a = t - 1; q = 0;
    while (a > 0 && q < GAP) { q = left[a * KEYS + k] < FRAME ? q + 1 : 0; clear(a, k); a--; }
    const start = a + 1 + q;
    if (end - start > MIN) add(start, end, k);
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]);
}
