// Plays a TabGrid on a recorded guitar (a Karplus–Strong pluck if the
// recordings can't be had), stepping through the grid at the tempo. Shared by the admin tab builder and the song page.
import { guitarNow, loadGuitar, type GuitarVoice } from "@/features/song/lib/guitar-voice";
import { playMetronomeClick } from "@/features/song/lib/strumming-audio";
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
/** Call from the tap itself: phones only let sound start inside one. */
export function tabAudioContext(): AudioContext | null {
  try {
    // On an iPhone (Safari and Chrome alike) Web Audio follows the ring/silent
    // switch, so in silent mode the tab played without a sound. As «playback»
    // it plays like a video does. Safari 16.4+; elsewhere the property is absent.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== "playback") session.type = "playback";
    if (shared?.state === "closed") shared = null;
    shared ??= new AudioContext();
    if (shared.state !== "running") {
      void shared.resume().catch(() => {});
      // A silent sample started inside the tap is what unlocks some phones.
      const src = shared.createBufferSource();
      src.buffer = shared.createBuffer(1, 1, shared.sampleRate);
      src.connect(shared.destination);
      src.start();
    }
    return shared;
  } catch {
    return null;
  }
}

/** Plays the step's notes. */
export function playStep(ac: AudioContext, g: TabGrid, c: number, at = ac.currentTime + 0.02, guitar: GuitarVoice | null = null) {
  let k = 0; // low strings first, a hair apart, as a hand plays them
  for (let s = 5; s >= 0; s--) {
    const cell = g.notes[cellKey(c, s)] ?? "";
    const f = parseInt(cell, 10);
    if (Number.isNaN(f)) continue;
    if (guitar) guitar.play(ac, s, f, cell, at + 0.012 * k++);
    else pluck(ac, OPEN_HZ[s] * 2 ** (f / 12), at);
  }
}

const AHEAD = 0.1; // seconds of sound scheduled in advance
const LOAD_WAIT = 4000; // ms for the guitar recordings before the synth steps in
const CLICK_LEVEL = 0.6; // metronome sits a little under the guitar

export interface PlayOptions {
  /** Start over at the end instead of stopping. */
  loop?: boolean;
  /** Bars [first, last] to play round and round as written (repeat signs
   *  ignored), or null for the whole tab. Read every step. */
  range?: () => [number, number] | null;
  /** One bar of clicks before the first note. */
  countIn?: boolean;
  /** Click on every beat. Read every step. */
  metronome?: () => boolean;
  /** Count-in beat (1, 2, …) being heard, null once the tab starts. */
  onCount?: (beat: number | null) => void;
  /** True while the recordings load (first play only), then false. */
  onLoading?: (loading: boolean) => void;
}

/** Steps through the grid at `bpm` (repeated bars twice), calling
 *  onStep(column) each step; at the end it loops when `loop`, otherwise stops
 *  and calls onStep(null). Notes and clicks are scheduled on the audio clock,
 *  so they can't drift apart. Returns a stop function. */
export function playGrid(
  g: TabGrid,
  bpm: () => number,
  onStep: (c: number | null) => void,
  { loop = false, range, countIn = false, metronome, onCount, onLoading }: PlayOptions = {},
): (() => void) | null {
  const ac = tabAudioContext();
  if (!ac) return null;
  const per = stepsPerBar(g);
  const perBeat = per / g.beats;
  const written = barOrder(g);
  const colsOf = (bars: number[]) => bars.flatMap((m) => Array.from({ length: per }, (_, i) => m * per + i));

  let rangeKey = "";
  let cols = colsOf(written);
  let k = 0;
  // Picks up a range set or cleared while playing: stay where we are if that
  // column is still in, else go to the start of the new range.
  const syncRange = () => {
    const r = range?.() ?? null;
    const key = r ? r.join("-") : "";
    if (key === rangeKey) return;
    rangeKey = key;
    const here = cols[k] ?? cols[0];
    const bars = r ? written.filter((m, i) => m >= r[0] && m <= r[1] && written.indexOf(m) === i) : written;
    cols = colsOf(bars.length ? bars : written);
    k = Math.max(0, cols.indexOf(here));
  };

  let guitar: GuitarVoice | null = null;
  let next = 0;
  let count = countIn ? 0 : g.beats;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const shown = new Set<ReturnType<typeof setTimeout>>();
  // Screen updates wait for the moment the sound is heard.
  const show = (at: number, fn: () => void) => {
    const t = setTimeout(() => { shown.delete(t); fn(); }, Math.max(0, (at - ac.currentTime) * 1000));
    shown.add(t);
  };

  const pump = () => {
    // A sleeping tab falls behind: carry on from now, don't rush to catch up.
    if (next < ac.currentTime) next = ac.currentTime + 0.02;
    while (next < ac.currentTime + AHEAD) {
      const at = next;
      const stepSec = 60 / bpm() / g.step;
      syncRange();
      if (count < g.beats) {
        const beat = ++count;
        playMetronomeClick(ac, beat === 1, at, CLICK_LEVEL);
        show(at, () => { if (beat === 1) onStep(cols[0]); onCount?.(beat); });
        next += stepSec * perBeat;
        continue;
      }
      if (k >= cols.length) {
        if (!loop && !rangeKey) {
          show(at, () => onStep(null));
          timer = null;
          return;
        }
        k = 0;
      }
      const c = cols[k++];
      playStep(ac, g, c, at, guitar);
      if (metronome?.() && c % perBeat === 0) playMetronomeClick(ac, c % per === 0, at, CLICK_LEVEL);
      show(at, () => { onCount?.(null); onStep(c); });
      next += stepSec;
    }
    timer = setTimeout(pump, 25);
  };
  const begin = (v: GuitarVoice | null) => {
    guitar = v;
    next = ac.currentTime + 0.05;
    pump();
  };
  let stopped = false;
  const notes = Object.entries(g.notes).flatMap(([key, cell]) => {
    const fret = parseInt(cell, 10);
    return Number.isNaN(fret) ? [] : [{ string: Number(key.split(":")[1]), fret }];
  });
  const here = guitarNow(notes);
  if (here) begin(here);
  else {
    onLoading?.(true);
    void loadGuitar(notes, LOAD_WAIT).then((v) => {
      if (stopped) return;
      onLoading?.(false);
      begin(v);
    });
  }
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    shown.forEach(clearTimeout);
    shown.clear();
    guitar?.stop(ac);
  };
}
