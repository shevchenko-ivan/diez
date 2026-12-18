// Plays a TabGrid: one Karplus–Strong pluck per note, stepping through the
// grid at the tempo. Shared by the admin tab builder and the song page.
import { barOrder, cellKey, stepsPerBar, type TabGrid } from "@/features/song/lib/tab-grid";

/** Open strings, high e first (the grid's string order). */
export const OPEN_HZ = [329.63, 246.94, 196.0, 146.83, 110.0, 82.41];

/** Karplus–Strong pluck: a short noise burst through a decaying delay line. */
export function pluck(ac: AudioContext, hz: number, at: number) {
  const sr = ac.sampleRate;
  const len = Math.floor(sr * 1.5);
  const buf = ac.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const n = Math.max(2, Math.round(sr / hz));
  const ring = new Float32Array(n);
  for (let i = 0; i < n; i++) ring[i] = Math.random() * 2 - 1;
  for (let i = 0, k = 0; i < len; i++, k = (k + 1) % n) {
    d[i] = ring[k];
    ring[k] = 0.996 * 0.5 * (ring[k] + ring[(k + 1) % n]);
  }
  const src = ac.createBufferSource();
  const gain = ac.createGain();
  gain.gain.value = 0.35;
  src.buffer = buf;
  src.connect(gain).connect(ac.destination);
  src.start(at);
}

let shared: AudioContext | null = null;
export function tabAudioContext(): AudioContext | null {
  try {
    shared ??= new AudioContext();
    void shared.resume();
    return shared;
  } catch {
    return null;
  }
}

/** Plays the step's notes. */
export function playStep(ac: AudioContext, g: TabGrid, c: number) {
  for (let s = 0; s < 6; s++) {
    const f = parseInt(g.notes[cellKey(c, s)] ?? "", 10);
    if (!Number.isNaN(f)) pluck(ac, OPEN_HZ[s] * 2 ** (f / 12), ac.currentTime + 0.02);
  }
}

/** Steps through the grid at `bpm` (repeated bars twice), calling
 *  onStep(column) each step; at the end it loops when `loop`, otherwise stops
 *  and calls onStep(null). Returns a stop function. */
export function playGrid(
  g: TabGrid,
  bpm: () => number,
  onStep: (c: number | null) => void,
  { loop = false }: { loop?: boolean } = {},
): (() => void) | null {
  const ac = tabAudioContext();
  if (!ac) return null;
  const per = stepsPerBar(g);
  const cols = barOrder(g).flatMap((m) => Array.from({ length: per }, (_, i) => m * per + i));
  let k = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = () => {
    if (k >= cols.length) {
      if (!loop) { onStep(null); timer = null; return; }
      k = 0;
    }
    onStep(cols[k]);
    playStep(ac, g, cols[k]);
    k++;
    // Read the tempo every step so a change takes effect at once.
    timer = setTimeout(tick, (60 / bpm() / g.step) * 1000);
  };
  tick();
  return () => { if (timer) clearTimeout(timer); timer = null; };
}
