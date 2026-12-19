// A steel-string guitar for the tab player, from recorded notes
// (public/audio/guitar-steel). Fetched on the first play, kept for the page.
const DIR = "/audio/guitar-steel";
/** Recorded notes, MIDI numbers; a note between them is the nearest one sped up or slowed down. */
const NOTES = [40, 43, 46, 49, 52, 55, 58, 61, 64, 67, 70, 73, 76, 79, 82, 84];
/** Open strings, high e first (the grid's string order). */
const OPEN = [64, 59, 55, 50, 45, 40];
const LEVEL = 0.11; // loudness of every recording's first half second

interface Sample { buf: AudioBuffer; from: number }
const samples = new Map<number, Promise<Sample>>();
const ready = new Map<number, Sample>();

const nearest = (midi: number) => NOTES.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));

function load(note: number): Promise<Sample> {
  let p = samples.get(note);
  if (!p) {
    p = (async () => {
      const r = await fetch(`${DIR}/${note}.mp3`, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`${note}.mp3: ${r.status}`);
      const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await r.arrayBuffer());
      const d = buf.getChannelData(0);
      // Some browsers keep the silence MP3 puts before the sound: skip it.
      let peak = 0;
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      let on = 0;
      while (on < d.length && Math.abs(d[on]) < peak * 0.05) on++;
      on = Math.max(0, on - Math.round(buf.sampleRate * 0.003));
      let q = 0;
      const n = Math.min(d.length - on, Math.round(buf.sampleRate / 2));
      for (let i = on; i < on + n; i++) q += d[i] * d[i];
      const k = LEVEL / Math.sqrt(q / n);
      for (let i = 0; i < d.length; i++) d[i] *= k;
      const s = { buf, from: on / buf.sampleRate };
      ready.set(note, s);
      return s;
    })();
    samples.set(note, p);
    p.catch(() => samples.delete(note)); // the next play tries again
  }
  return p;
}

export interface GuitarVoice {
  /** string: 0 = high e; cell: the tab cell as written («5h», «7»). */
  play(ac: AudioContext, string: number, fret: number, cell: string, at: number): void;
  stop(ac: AudioContext): void;
}

/** The guitar if its recordings for these notes are here already, else null. */
export function guitarNow(notes: { string: number; fret: number }[]): GuitarVoice | null {
  return notes.every((n) => ready.has(nearest(OPEN[n.string] + n.fret))) ? guitar : null;
}

/** Fetches the recordings these notes need; null if that fails or takes longer than `wait` ms. */
export async function loadGuitar(notes: { string: number; fret: number }[], wait: number): Promise<GuitarVoice | null> {
  const need = [...new Set(notes.map((n) => nearest(OPEN[n.string] + n.fret)))];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), wait); });
  try {
    return await Promise.race([Promise.all(need.map(load)).then(() => guitar), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// One voice per string: a new note on a string stops the one still ringing.
const strings: ({ src: AudioBufferSourceNode; gain: GainNode } | null)[] = Array(6).fill(null);
let out: { ac: AudioContext; input: AudioNode } | null = null;

/** A little room and a limiter in front of the speakers. */
function bus(ac: AudioContext): AudioNode {
  if (out?.ac === ac) return out.input;
  const input = ac.createGain();
  const room = ac.createConvolver();
  const n = Math.floor(0.9 * ac.sampleRate);
  const ir = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) { lp += 0.35 * (Math.random() - 0.5 - lp); d[i] = lp * Math.exp((-6 * i) / n); }
  }
  room.buffer = ir;
  const wet = ac.createGain();
  wet.gain.value = 0.12;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -12; comp.ratio.value = 4;
  input.connect(comp);
  input.connect(room).connect(wet).connect(comp);
  comp.connect(ac.destination);
  out = { ac, input };
  return input;
}

function release(string: number, at: number, time: number) {
  const v = strings[string];
  if (!v) return;
  v.gain.gain.setTargetAtTime(0, at, time);
  v.src.stop(at + time * 8);
  strings[string] = null;
}

const guitar: GuitarVoice = {
  play(ac, string, fret, cell, at) {
    const midi = OPEN[string] + fret;
    const note = nearest(midi);
    const s = ready.get(note);
    if (!s) return;
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    const soft = /[hp]/.test(cell);
    const level = (soft ? 0.6 : 0.85) * (0.94 + Math.random() * 0.12);
    src.buffer = s.buf;
    src.playbackRate.value = 2 ** ((midi - note) / 12);
    release(string, at, 0.012);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + (soft ? 0.018 : 0.002));
    gain.gain.setTargetAtTime(0, at + 2.2, 0.25);
    src.connect(gain).connect(bus(ac));
    src.start(at, s.from);
    src.stop(at + 4);
    strings[string] = { src, gain };
  },
  stop(ac) {
    for (let s = 0; s < 6; s++) release(s, ac.currentTime + 0.03, 0.05);
  },
};
