// Notes heard in a recording -> a draft guitar tab. No dependencies, runs in a
// worker. The note filter (note-filter.json) learned from GuitarSet, CC BY 4.0,
// https://guitarset.weebly.com — /admin/tabs names the source.
//
// 1. filterNotes: a learned keep/drop decision for every candidate note.
// 2. notesToTab: tempo, the part that repeats, its downbeat, chords, strings.
// 3. checkTab: can a hand play it, and an easier version when it can't.

// ---------- small numeric helpers (the rounding follows Python's) ----------
/** Rounds halves to even. */
export function roundEven(x: number): number {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
}
/** Correct decimal rounding, exact halves to even. */
function round(x: number, n: number): number {
  return Number.isInteger(x * 2 ** (n + 1)) ? roundEven(x * 10 ** n) / 10 ** n : Number(x.toFixed(n));
}
const roundNp = (x: number, n: number) => roundEven(x * 10 ** n) / 10 ** n;
const mod = (a: number, n: number) => ((a % n) + n) % n;
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const mean = (a: ArrayLike<number>) => sum(a) / a.length;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function argmax(a: ArrayLike<number>): number { let m = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[m]) m = i; return m; }
function argmin(a: ArrayLike<number>): number { let m = 0; for (let i = 1; i < a.length; i++) if (a[i] < a[m]) m = i; return m; }
function linspace(a: number, b: number, n: number): Float64Array {
  const r = new Float64Array(n), st = (b - a) / (n - 1);
  for (let i = 0; i < n; i++) r[i] = a + i * st;
  r[n - 1] = b;
  return r;
}
function arange(a: number, b: number, st: number): number[] {
  return Array.from({ length: Math.max(0, Math.ceil((b - a) / st)) }, (_, i) => a + i * st);
}
/** Every choice of one item per list, the last list changing fastest. */
function* product<T>(lists: T[][]): Generator<T[]> {
  if (lists.some((l) => !l.length)) return;
  const at = lists.map(() => 0);
  for (;;) {
    yield at.map((k, i) => lists[i][k]);
    let i = lists.length - 1;
    while (i >= 0 && ++at[i] === lists[i].length) at[i--] = 0;
    if (i < 0) return;
  }
}
function* combinations<T>(a: T[], k: number, from = 0): Generator<T[]> {
  if (!k) { yield []; return; }
  for (let i = from; i <= a.length - k; i++) for (const r of combinations(a, k - 1, i + 1)) yield [a[i], ...r];
}

// ---------- 1. which candidate notes are real ----------
/** [start s, MIDI pitch, loudness, end s], sorted. */
export type Candidate = [number, number, number, number];
/** [start s, end s, MIDI pitch, confidence] */
export type Note = [number, number, number, number];
/** Frames x 88 keys from A0, row by row: the transcription model's output. */
export interface Frames { data: ArrayLike<number>; frames: number }
/** Gradient-boosted trees; a node is [feature, threshold, left, right] or [value]. */
export interface TreeModel { base: number; threshold: number; trees: number[][][] }

const HOP = 256 / 22050, WINDOW = 172;
/** Keys the candidates come from, 80-1000 Hz; the filter learned with the rest silenced. */
const LOW = 18, HIGH = 62;
const frameTime = (i: number) => i * HOP - (HOP * (WINDOW - 43844 / 256) + 0.0018) * Math.floor(i / WINDOW);

export function noteFeatures(c: Candidate[], note: Frames, onset: Frames): number[][] {
  const sorted = c.map((x) => x[2]).sort((a, b) => a - b), h = sorted.length >> 1;
  const med = sorted.length % 2 ? sorted[h] : (sorted[h - 1] + sorted[h]) / 2;
  const peak = (m: Frames, k: number, a: number, b: number) => {
    if (k < LOW || k >= HIGH || a >= Math.min(b, m.frames)) return 0;
    let v = -Infinity;
    for (let i = a; i < Math.min(b, m.frames); i++) v = Math.max(v, m.data[i * 88 + k]);
    return v;
  };
  return c.map(([s, p, a, e]) => {
    let lo = 0, hi = note.frames;
    while (lo < hi) { const q = (lo + hi) >> 1; if (frameTime(q) < s) lo = q + 1; else hi = q; }
    const i = lo, k = p - 21;
    const at = (m: Frames, kk: number) => peak(m, kk, Math.max(0, i - 2), i + 4);
    const after = (kk: number) => peak(note, kk, i, i + 12);
    const same = c.filter((x) => Math.abs(x[0] - s) < 0.05);
    const loud = (l: Candidate[]) => l.reduce((m, x) => Math.max(m, x[2]), 0);
    let any = 0;
    for (let q = 0; q < 88; q++) any = Math.max(any, at(onset, q));
    return [
      a, a / med, Math.min(e - s, 2), p, at(onset, k), after(k), peak(note, k, Math.max(0, i - 10), Math.max(1, i - 2)),
      at(onset, k - 12), after(k - 12), at(onset, k - 19), at(onset, k + 12), after(k - 1), after(k + 1), any,
      ...[-24, -19, -12, -7, 12, 19].map((d) => loud(same.filter((x) => x[1] === p + d))),
      same.length, same.filter((x) => x[2] > a).length,
      loud(c.filter((x) => x[1] === p && Math.abs(x[0] - s) < 0.35 && Math.abs(x[0] - s) > 0.02)),
      same.filter((x) => x[1] < p).length,
    ];
  });
}

export function filterNotes(c: Candidate[], note: Frames, onset: Frames, model: TreeModel): Note[] {
  if (!c.length) return [];
  const out: Note[] = [];
  noteFeatures(c, note, onset).forEach((x, n) => {
    let v = model.base;
    for (const t of model.trees) {
      let k = t[0];
      while (k.length > 1) k = t[x[k[0]] <= k[1] ? k[2] : k[3]];
      v += k[0];
    }
    const q = 1 / (1 + Math.exp(-v));
    if (q >= model.threshold) out.push([c[n][0], c[n][3], c[n][1], q]);
  });
  return out;
}

// ---------- 3. can a hand play it ----------
// Left hand: four fingers, distances in mm on a 648 mm scale, barre rules,
// time to move. Right hand: plucking or a strum. A load over 1 is not playable.
const OPEN = [64, 59, 55, 50, 45, 40];
const DY = 8.5;
const X = (f: number) => (f > 0 ? 648 * (1 - 2 ** (-(f - 0.35) / 12)) : 0);
const REACH: Record<string, number> = { "1,2": 72, "1,3": 100, "1,4": 128, "2,3": 58, "2,4": 92, "3,4": 56 };
type StringFret = [number, number];
type Finger = [finger: number, fret: number, strings: number[]];
interface Fingering { load: number; barre: number; fingers: Finger[] }
interface TabEvent { bar: number; step: number; notes: StringFret[] }
interface Played { bar: number; step: number; shape: StringFret[]; fingers: Finger[]; stretch: number; move: number; right: number; dropped: number }

const byString = (a: StringFret, b: StringFret) => a[0] - b[0] || a[1] - b[1];
const known = new Map<string, Fingering[]>();
/** All ways to finger a shape, easiest first. */
function fingerings(shape: StringFret[]): Fingering[] {
  const key = shape.join(";");
  const had = known.get(key);
  if (had) return had;
  const fretted = shape.filter(([, f]) => f > 0), open = shape.filter(([, f]) => f === 0).map(([s]) => s);
  const out: Fingering[] = [];
  if (!fretted.length) out.push({ load: 0, barre: 0, fingers: [] });
  else for (const c of product(fretted.map(() => [1, 2, 3, 4]))) {
    const g = new Map<number, StringFret[]>();
    fretted.forEach((x, i) => { const l = g.get(c[i]); if (l) l.push(x); else g.set(c[i], [x]); });
    let ok = true, barre = 0, load = 0;
    for (const [k, v] of g) {
      const f = v[0][1];
      if (v.some((x) => x[1] !== f)) { ok = false; break; }
      if (v.length > 1) {
        const ss = v.map(([s]) => s).sort((a, b) => a - b), a = ss[0], b = ss[ss.length - 1];
        // Strings under the barre must sound at that fret or higher.
        if (k === 2 || (k > 2 && b - a > 2) || open.some((s) => a < s && s < b) || fretted.some(([s, f2]) => a < s && s < b && f2 < f)) { ok = false; break; }
        barre = Math.max(barre, b - a + 1);
      }
    }
    if (!ok) continue;
    const ks = [...g.keys()].sort((a, b) => a - b);
    pairs: for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i], b = ks[j], ga = g.get(a)!, gb = g.get(b)!, fa = ga[0][1], fb = gb[0][1];
      if (fa > fb || (fa === fb && a === 1 && ga.length > 1)) { ok = false; break pairs; }
      const dx = X(fb) - X(fa), dy = Math.min(...ga.flatMap(([s]) => gb.map(([t]) => Math.abs(s - t)))) * DY;
      load = Math.max(load, Math.sqrt(dx * dx + (dy * 0.6) ** 2) / REACH[`${a},${b}`]);
    }
    if (!ok || load > 1.35) continue;
    if (barre >= 5) load = Math.max(load, 0.6);
    else if (barre >= 2) load = Math.max(load, 0.35);
    out.push({ load, barre, fingers: ks.map((k) => [k, g.get(k)![0][1], g.get(k)!.map(([s]) => s).sort((a, b) => a - b)]) });
  }
  out.sort((a, b) => a.load - b.load || a.barre - b.barre);
  const r = out.slice(0, 14);
  known.set(key, r);
  return r;
}

const anchor = (f: Finger[]) => Math.min(...f.map(([k, fr]) => X(fr) - (k - 1) * 24));
const sameStrings = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Load of going from one fingering to the next in dt seconds. */
function moveLoad(A: Finger[], B: Finger[], dt: number): number {
  if (!A.length || !B.length) return 0;
  const was = (k: number) => A.find((x) => x[0] === k);
  let need = 0;
  const held = B.some(([k, f, s]) => { const a = was(k); return !!a && a[1] === f && sameStrings(a[2], s); });
  const d = Math.abs(anchor(A) - anchor(B));
  if (!held && d > 30) need = 0.09 + d / 1100;
  for (const [k, f, s] of B) {
    const a = was(k);
    if (!a) need = Math.max(need, 0.05);
    else if (a[1] !== f || !sameStrings(a[2], s)) {
      if (a[1] === f && s.every((x) => a[2].includes(x))) continue; // already under the finger
      const dy = Math.min(...s.flatMap((p) => a[2].map((q) => Math.abs(p - q)))) * DY;
      need = Math.max(need, 0.07 + Math.sqrt((X(f) - X(a[1])) ** 2 + dy ** 2) / 1100);
    }
  }
  return need / dt;
}
function rightLoad(strings: number[], dt: number, gap: Map<number, number>): number {
  const n = strings.length;
  if (n >= 5 || (n === 4 && Math.max(...strings) - Math.min(...strings) === 3)) return dt ? 0.09 / dt : 0;
  if (!n) return 0;
  return Math.max(dt ? 0.075 / dt : 0, ...strings.map((s) => (gap.get(s) ? 0.11 / gap.get(s)! : 0)));
}
function stringsFor(ps: number[], top: number): StringFret[][] {
  const o = ps.map((p) => OPEN.map((x, s): StringFret => [s, p - x]).filter(([, f]) => f >= 0 && f <= top));
  return [...product(o)].filter((c) => new Set(c.map(([s]) => s)).size === c.length).map((c) => c.sort(byString));
}
function keepStrings(notes: StringFret[], ps: number[]): StringFret[][] {
  const q = [...ps], o: StringFret[] = [];
  for (const [s, f] of [...notes].sort(byString)) {
    const i = q.indexOf(OPEN[s] + f);
    if (i >= 0) { o.push([s, f]); q.splice(i, 1); }
  }
  return q.length ? [] : [o];
}

interface SolveOptions { free?: boolean; drop?: boolean; maxFret?: number; missCost?: number; fretCost?: number }
/** The easiest way through the tab: one shape and fingering per event. */
function solve(events: TabEvent[], bpm: number, { free = false, drop = false, maxFret = 14, missCost = 7, fretCost = 0.05 }: SolveOptions = {}): Played[] {
  interface Choice { cost: number; shape: StringFret[]; fingers: Finger[]; load: number; miss: number }
  const st = 15 / bpm;
  const on = events.map((e, t) => ({ ...e, t })).filter((e) => e.notes.length);
  const layers = on.map(({ notes }) => {
    const ps = notes.map(([s, f]) => OPEN[s] + f).sort((a, b) => a - b), subs = [ps], cand: Choice[] = [];
    if (drop && ps.length > 1) for (const r of ps.length > 3 ? [1, 2] : [1]) subs.push(...combinations(ps, ps.length - r));
    for (const q of subs) {
      const miss = ps.length - q.length;
      for (const shape of free ? stringsFor(q, maxFret) : keepStrings(notes, q)) {
        const top = Math.max(0, ...shape.map(([, f]) => f));
        for (const { load, barre, fingers } of fingerings(shape).slice(0, free ? 5 : 14)) {
          const cost = load ** 2 * 2 + (load > 1 ? 6 * (load - 1) : 0) + (load > 1 ? 20 : 0) + miss * missCost + (barre >= 5 ? 0.25 : barre ? 0.1 : 0) + (free ? fretCost * top : 0) + (top > 9 && free ? 1.5 : 0);
          cand.push({ cost, shape, fingers, load, miss });
        }
      }
    }
    cand.sort((a, b) => a.cost - b.cost);
    return cand.length ? cand.slice(0, 60) : [{ cost: 60, shape: [...notes].sort(byString), fingers: [], load: 9, miss: 0 }];
  });
  // The last fretted hand is carried through open-string events.
  interface State { v: number; from: number; hand: Finger[]; since: number }
  const H: State[][] = [layers[0].map((c) => ({ v: c.cost, from: -1, hand: c.fingers, since: on[0].t }))];
  for (let n = 1; n < layers.length; n++) {
    H.push(layers[n].map((c) => {
      let m: State | null = null;
      H[n - 1].forEach((h, j) => {
        const mv = c.fingers.length && h.hand.length ? moveLoad(h.hand, c.fingers, (on[n].t - h.since) * st) : 0;
        let ring = 0; // let the previous notes ring
        if (free) for (const [s, f] of c.shape) for (const [s2, f2] of layers[n - 1][j].shape) if (s === s2 && f !== f2) ring += 0.25;
        const z = h.v + c.cost + mv ** 2 * 2 + (mv > 1 ? 20 + 10 * (mv - 1) : 0) + ring;
        if (!m || z < m.v) m = { v: z, from: j, hand: c.fingers.length ? c.fingers : h.hand, since: c.fingers.length ? on[n].t : h.since };
      });
      return m!;
    }));
  }
  const path: number[] = [];
  let j = argmin(H[H.length - 1].map((h) => h.v));
  for (let n = H.length - 1; n >= 0; n--) { path.unshift(j); j = H[n][j].from; }
  let hand: Finger[] = [], since = 0, last: number | null = null;
  const plucked = new Map<number, number>();
  return on.map(({ bar, step, t }, n) => {
    const k = layers[n][path[n]];
    const move = hand.length && k.fingers.length ? moveLoad(hand, k.fingers, (t - since) * st) : 0;
    const right = rightLoad(k.shape.map(([s]) => s), last === null ? 9 : (t - last) * st, new Map([...plucked].map(([s, u]) => [s, (t - u) * st])));
    if (k.fingers.length) { hand = k.fingers; since = t; }
    for (const [s] of k.shape) plucked.set(s, t);
    last = t;
    return { bar, step, shape: k.shape, fingers: k.fingers, stretch: k.load, move, right, dropped: k.miss };
  });
}
const worst = (x: Played) => Math.max(x.stretch, x.move, x.right);
const loadOf = (r: Played[]) => round(Math.max(...r.map(worst)), 2);
type Verdict = "ok" | "hard" | "no";
const verdict = (load: number): Verdict => (load > 1 ? "no" : load > 0.8 ? "hard" : "ok");

function parseTab(text: string): { header: string; bpm: number; events: TabEvent[]; bars: number[] } {
  const ls = text.split("\n"), events: TabEvent[] = [], bars: number[] = [];
  const rows = ls.slice(2, 8).map((l) => l.slice(2).replace(/^\|+|\|+$/g, "").split("|"));
  for (let b = 0; b < rows[0].length; b++) {
    const seg = rows.map((r) => r[b].replace(/^:+|:+$/g, ""));
    let i = 0;
    for (let p = 0; p < seg[0].length; i++) {
      let w = 1;
      const notes: StringFret[] = [];
      seg.forEach((x, s) => {
        const m = /^(\d+)([hpb/\\~r]?)/.exec(x.slice(p));
        if (m) { notes.push([s, Number(m[1])]); w = Math.max(w, m[0].length); }
      });
      events.push({ bar: b, step: i, notes });
      p += w + 1;
    }
    bars.push(i);
  }
  return { header: ls[0], bpm: Number(/\d+/.exec(ls[1])![0]), events, bars };
}
function writeTab(header: string, bpm: number, bars: number[], at: (bar: number, step: number) => StringFret[]): string {
  const rows = [..."eBGDAE"].map((name, s) => `${name}|${bars.map((k, b) => {
    let r = "";
    for (let i = 0; i < k; i++) {
      const c = at(b, i), w = Math.max(1, ...c.map(([, f]) => String(f).length));
      r += String(c.find(([x]) => x === s)?.[1] ?? "").padEnd(w, "-") + "-";
    }
    return r;
  }).join("|")}|`);
  return [header, `♩=${bpm}`, ...rows].join("\n");
}
/** Half bars whose notes can't be held down together, as [bar from 1, half]. */
function notRinging(events: TabEvent[], bars: number[]): [number, number][] {
  const d = new Map<number, Map<number, Set<number>>>();
  for (const { bar, step, notes } of events) for (const [s, f] of notes) {
    const k = bar * 2 + (step >= bars[bar] / 2 ? 1 : 0), m = d.get(k) ?? new Map<number, Set<number>>();
    d.set(k, m);
    m.set(s, (m.get(s) ?? new Set()).add(f));
  }
  return [...d].sort((a, b) => a[0] - b[0]).filter(([, m]) => {
    if (m.size < 3 || [...m.values()].some((f) => f.size > 1)) return false;
    const F = fingerings([...m].map(([s, f]): StringFret => [s, [...f][0]]).sort(byString));
    return !F.length || F[0].load > 1;
  }).map(([k]) => [(k >> 1) + 1, k % 2]);
}

export interface TabCheck {
  verdict: Verdict; load: number;
  /** [bar from 1, step, what is hard] */
  spots: [number, number, string][];
  hard: [number, number][]; ring: [number, number][];
  capo?: { fret: number; ring: [number, number][]; load: number };
  alt?: { text: string; verdict: Verdict; load: number; dropped: number; total: number };
}
/** How playable a tab is, with an easier version when it needs one. */
export function checkTab(text: string): TabCheck {
  const { header, bpm, events, bars } = parseTab(text), a = solve(events, bpm), load = loadOf(a), ring = notRinging(events, bars);
  const r: TabCheck = {
    verdict: verdict(load), load, ring,
    spots: a.filter((x) => worst(x) > 1).map((x) => [x.bar + 1, x.step, x.stretch > 1 ? "розтяжка" : x.move > 1 ? "переміщення руки" : "швидкість правої руки"]),
    hard: a.filter((x) => worst(x) > 0.8 && worst(x) <= 1).map((x) => [x.bar + 1, x.step]),
  };
  const low = Math.min(...events.flatMap((e) => e.notes.map(([, f]) => f)));
  for (let fret = 1; fret <= low; fret++) {
    const e2 = events.map((e) => ({ ...e, notes: e.notes.map(([s, f]): StringFret => [s, f - fret]) }));
    const l2 = loadOf(solve(e2, bpm)), r2 = notRinging(e2, bars);
    if (r2.length < ring.length && l2 <= 1) r.capo = { fret, ring: r2, load: l2 };
  }
  if (r.verdict !== "ok") {
    const given = new Map(events.map((e) => [`${e.bar},${e.step}`, new Map(e.notes)]));
    let best: { rank: number; cost: number; f: Played[]; load: number; miss: number } | null = null;
    const tries: SolveOptions[] = [{ drop: true, missCost: 2 }, { free: true }, { free: true, maxFret: 9 }, { free: true, drop: true, maxFret: 5, missCost: 2 }, { free: true, drop: true, maxFret: 9, missCost: 3 }];
    for (const o of tries) {
      const f = solve(events, bpm, o), l = loadOf(f), miss = sum(f.map((x) => x.dropped));
      const changed = sum(f.map((x) => x.shape.filter(([s, fr]) => given.get(`${x.bar},${x.step}`)!.get(s) !== fr).length));
      const jump = f.reduce((s, x) => s + Math.max(0, x.move - 0.45), 0);
      const rank = { ok: 0, hard: 1, no: 2 }[verdict(l)], cost = miss * 3 + changed + jump * 25;
      if (!best || rank < best.rank || (rank === best.rank && cost < best.cost)) best = { rank, cost, f, load: l, miss };
    }
    if (best && best.load < load) {
      const n = new Map(best.f.map((x) => [`${x.bar},${x.step}`, x.shape]));
      r.alt = { text: writeTab(header, bpm, bars, (b, i) => n.get(`${b},${i}`) ?? []), verdict: verdict(best.load), load: best.load, dropped: best.miss, total: sum(events.map((e) => e.notes.length)) };
    }
  }
  return r;
}

// ---------- 2. the part that repeats, as a tab ----------
/** 12 pitch classes x frames, one class after another. */
export interface Chroma { data: ArrayLike<number>; frames: number }
export interface SongInput {
  notes: Note[];
  /** Chroma of the whole mix and of its bass, 11025 Hz with a hop of 512. */
  chroma: Chroma; bass: Chroma;
  /** The song's chords on Diez, and the same by section. */
  chords: string[]; sections: string[][];
}
export interface TabDraft {
  bpm: number; beats: number; start: number; end: number; copies: number; notes: number;
  self: number[]; other: [number, number, number][]; grid: number; chordfit: number; tr: number; tr_gain: number; rep: number; ctl: number;
  text: string; load: number;
}
const FPS = 11025 / 512;
const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 };
const SHARP = "C C# D D# E F F# G G# A A# B".split(" ");
interface Chord { root: number; iv: number[]; suffix: string }

function parseChord(name: string): Chord | null {
  const c = name.split("/")[0];
  let r = LETTER[c[0]], q = c.slice(1);
  if (r === undefined) return null;
  if (q[0] === "#") { r++; q = q.slice(1); } else if (q[0] === "b") { r--; q = q.slice(1); }
  return { root: mod(r, 12), iv: q === "5" ? [0, 7] : q.startsWith("m") && !q.startsWith("maj") ? [0, 3, 7] : [0, 4, 7], suffix: q };
}
function template(root: number, iv: number[]): number[] {
  const v = Array<number>(12).fill(0);
  for (const i of iv) v[(root + i) % 12] = 1;
  v[root % 12] = 1.25;
  const n = Math.sqrt(dot(v, v));
  return v.map((x) => x / n);
}
/** Average of the frames between two times. */
function slice(c: Chroma, a: number, b: number): number[] {
  const from = Math.max(0, Math.trunc(a * FPS)), to = Math.min(c.frames, Math.max(1, Math.trunc(b * FPS)) + 1);
  return Array.from({ length: 12 }, (_, k) => {
    let s = 0;
    for (let i = from; i < to; i++) s += c.data[k * c.frames + i];
    return to > from ? s / (to - from) : 0;
  });
}
function pickPeaks(x: Float64Array): number[] {
  const out: number[] = [], part = (a: number, b: number) => x.subarray(Math.max(0, a), b);
  const peak = (n: number) => {
    const near = part(n - 25, n + 25);
    for (let i = 0; i < near.length; i++) if (near[i] > x[n]) return false;
    return x[n] >= mean(part(n - 80, n + 80)) + 0.03;
  };
  for (let n = 0; n < x.length; n++) if (peak(n)) { out.push(n); n += 25; }
  return out;
}

// A note on the grid is one number: step * 128 + pitch.
const cell = (i: number, p: number) => i * 128 + p;
const stepOf = (k: number) => Math.floor(k / 128), pitchOf = (k: number) => k - stepOf(k) * 128;
type Grid = Map<number, number>;
interface Keys { size: number; has(k: number): boolean; keys(): Iterable<number> }
function common(a: Keys, b: Keys): number { let n = 0; for (const k of a.keys()) if (b.has(k)) n++; return n; }
const f1 = (a: Keys, b: Keys) => (2 * common(a, b)) / Math.max(1, a.size + b.size);

/** Null when no part of the recording repeats clearly enough. */
export function notesToTab(song: SongInput): TabDraft | null {
  const notes = song.notes.filter((n) => n[2] >= 40 && n[2] <= 80 && n[3] >= 0.35);
  if (!notes.length) return null;
  const T = notes.map((n) => n[0]), P = notes.map((n) => n[2]), V = notes.map((n) => n[3]);
  const dur = T.reduce((a, b) => Math.max(a, b)) + 2;
  const chroma = (a: number, b: number) => { const v = slice(song.chroma, a, b), n = Math.sqrt(dot(v, v)) + 1e-9; return v.map((x) => x / n); };
  const bassChroma = (a: number, b: number) => { const v = slice(song.bass, a, b), m = Math.max(...v) + 1e-9; return v.map((x) => x / m); };

  const CH = new Map<string, Chord>();
  for (const c of song.chords) { const p = parseChord(c); if (p) CH.set(c, p); }
  if (!CH.size) SHARP.forEach((n, root) => { CH.set(n, { root, iv: [0, 4, 7], suffix: "" }); CH.set(n + "m", { root, iv: [0, 3, 7], suffix: "m" }); });

  // Is the recording in another key than the song's chords?
  const W = arange(5, dur - 5, 1.5).map((t) => chroma(t, t + 1.5));
  const trScore = Array.from({ length: 12 }, (_, k) => {
    const ts = [...CH.values()].map((c) => template(c.root + k, c.iv));
    return W.length ? mean(W.map((w) => Math.max(...ts.map((t) => dot(t, w))))) : 0;
  });
  let tr = argmax(trScore);
  if (trScore[tr] - trScore[0] < 0.012) tr = 0;
  const shown = (c: string) => { const { root, suffix } = CH.get(c)!; return tr ? SHARP[(root + tr) % 12] + suffix : c; };

  // How long is one sixteenth: the grids most notes fall on.
  const lg = linspace(Math.log10(0.1), Math.log10(0.5), 4000).map((x) => 10 ** x);
  lg[0] = 0.1; lg[3999] = 0.5;
  const R = new Float64Array(lg.length), windows = arange(0, dur - 12, 6);
  for (const a of windows) {
    const m = T.flatMap((t, i) => (t >= a && t < a + 12 ? [i] : []));
    if (m.length <= 15) continue;
    const w = sum(m.map((i) => V[i])) + 1e-9;
    for (let g = 0; g < lg.length; g++) {
      let re = 0, im = 0;
      for (const i of m) { const x = 2 * Math.PI * (1 / lg[g]) * T[i]; re += Math.cos(x) * V[i]; im += Math.sin(x) * V[i]; }
      R[g] += Math.sqrt(re * re + im * im) / w;
    }
  }
  for (let g = 0; g < R.length; g++) R[g] /= Math.max(windows.length, 1);
  const peaks = pickPeaks(R).sort((a, b) => R[b] - R[a]).slice(0, 6), steps = new Set<number>();
  for (const i of peaks.length ? peaks : [argmax(R)]) for (const f of [1, 0.5, 2]) {
    const b = 15 / (lg[i] * f);
    if (b >= 60 && b <= 132) steps.add(roundNp(lg[i] * f, 4));
  }

  /** Notes from a on, over K steps of s, with the grid's phase ph. */
  const roll = (a: number, s: number, ph: number, K: number): Grid => {
    const x: Grid = new Map();
    for (let n = 0; n < T.length; n++) {
      const t = T[n];
      if (t < a - s || t >= a + K * s + s) continue;
      const i = roundEven((t - ph) / s);
      if (i >= 0 && i < K && Math.abs(t - ph - i * s) < 0.45 * s) x.set(cell(i, P[n]), Math.max(x.get(cell(i, P[n])) ?? 0, V[n]));
    }
    return x;
  };
  /** The step near s0 and the phase that fit the notes of a window best. */
  const fit = (a: number, b: number, s0: number): [number, number, number] => {
    const ss = linspace(s0 * (1 - 0.008), s0 * (1 + 0.008), 61), m: number[] = [];
    for (let i = 0; i < T.length; i++) if (T[i] >= a && T[i] < b) m.push(i);
    let best = -1, at = 0, ang = 0;
    ss.forEach((s, k) => {
      let re = 0, im = 0;
      for (const i of m) { const x = 2 * Math.PI * (1 / s) * (T[i] - a); re += Math.cos(x) * V[i]; im += Math.sin(x) * V[i]; }
      const v = Math.sqrt(re * re + im * im);
      if (v > best) { best = v; at = k; ang = Math.atan2(im, re); }
    });
    return [ss[at], a + (ang / (2 * Math.PI)) * ss[at], best / (sum(m.map((i) => V[i])) + 1e-9)];
  };

  // The window that repeats best: two copies of C steps side by side.
  let top: { score: number; sc: number; ctl: number; s: number; ph: number; C: number; r: number } | null = null;
  for (const s0 of [...steps].sort((a, b) => a - b)) for (const C of [64, 48, 128, 96]) {
    const len = 2 * C * s0, waltz = C === 48 || C === 96, bars = (2 * C) / (waltz ? 12 : 16);
    if (len > dur * 0.6 || len > 70) continue;
    for (const a of arange(0, dur - len, 2.5)) {
      let m = 0;
      for (const t of T) if (t >= a && t < a + len) m++;
      if (m < bars * 4) continue;
      const [s, ph, r] = fit(a, a + len, s0), A = new Set<number>(), B = new Set<number>();
      for (const k of roll(a, s, ph, 2 * C).keys()) if (stepOf(k) < C) A.add(k); else B.add(k - C * 128);
      const sc = f1(A, B);
      const ctl = Math.max(...[3, 5, 11].map((d) => f1(A, new Set([...B].map((k) => cell((stepOf(k) + d) % C, pitchOf(k)))))));
      const dens = A.size / (bars / 2);
      const score = sc - 0.35 * ctl - (dens >= 5 && dens <= 22 ? 0 : 0.1) + (a < 40 ? 0.13 : a < 75 ? 0.05 : 0) - (C > 64 ? 0.03 : 0) - (waltz ? 0.03 : 0);
      if (!top || score > top.score) top = { score, sc, ctl, s, ph, C, r };
    }
  }
  if (!top) return null;
  const { sc, ctl, s, ph, C, r } = top, B = C === 64 || C === 128 ? 16 : 12;

  // How many copies around it keep matching.
  const copy = (k: number) => roll(ph + k * C * s, s, ph + k * C * s, C);
  const pair = [copy(0), copy(1)], ks = [0, 1];
  for (const dir of [1, -1]) {
    let k = dir === 1 ? 2 : -1;
    while (ph + k * C * s > -0.2 && ph + (k + 1) * C * s < dur + 1 && ks.length < 8) {
      const c = copy(k);
      if (Math.max(f1(c, pair[0]), f1(c, pair[1])) < Math.max(0.4, sc * 0.7)) break;
      ks.push(k);
      k += dir;
    }
  }
  const first = Math.min(...ks), count = ks.length;

  // The downbeat: where chords change and bass notes fall.
  let t0 = ph + first * C * s;
  const den = Array.from({ length: B }, (_, sh) => {
    let nov = 0, bs = 0, n = 0;
    for (let b = 0; b < count * C - B; b += B) {
      const x = t0 + (b + sh) * s, h = (B / 2) * s;
      nov += 1 - dot(chroma(x - h, x), chroma(x + 0.02, x + h));
      let low = 0;
      T.forEach((t, i) => { if (Math.abs(t - x) < s * 0.45) low = Math.max(low, Math.max(0, 57 - P[i]) * V[i]); });
      bs += low / 17;
      n++;
    }
    return (nov / n) * 3 + (bs / n) * 0.6;
  });
  const sh = argmax(den);
  t0 += sh * s;
  if (t0 - B * s > -0.1 && sh > B / 2) t0 -= B * s;

  // Fold the copies: keep what most of them have.
  const rolls = () => ks.map((_, k) => roll(t0 + k * C * s, s, t0 + k * C * s, C));
  let copies = rolls();
  const most = Math.max(...copies.map((c) => c.size));
  copies = copies.filter((c) => c.size >= 0.4 * most);
  let n = copies.length;
  const cn: Grid = new Map(), vel: Grid = new Map();
  for (const c of copies) for (const [k, v] of c) { cn.set(k, (cn.get(k) ?? 0) + 1); vel.set(k, (vel.get(k) ?? 0) + v); }
  const need = n <= 3 ? 2 : Math.ceil(n * 0.5), folded: Grid = new Map();
  for (const [k, c] of cn) if (c >= need) folded.set(k, vel.get(k)! / c);
  // Only confident notes, loosened when the bars would become too empty.
  let keep: Grid = folded;
  for (const min of [0.6, 0.5, 0.42, 0]) {
    keep = new Map([...folded].filter(([, v]) => v >= min));
    if (keep.size >= 7 * (C / B)) break;
  }
  const ordered = () => [...keep.keys()].sort((a, b) => a - b);
  for (const a of ordered()) { // the same note on two neighbouring steps
    const b = a + 128;
    if (!keep.has(a) || !keep.has(b)) continue;
    const ca = cn.get(a)!, cb = cn.get(b)!, even = stepOf(a) % 2 === 0;
    keep.delete(ca > cb || (ca === cb && even) ? b : a);
  }
  for (const k of ordered()) for (const o of [12, 19, 24]) { // overtones of a lower note
    const low = keep.get(k - o);
    if (pitchOf(k) >= o && low !== undefined && (keep.get(k)! < low * 0.95 || pitchOf(k) - o <= 50)) { keep.delete(k); break; }
  }

  // A chord for every half bar.
  const nb = C / B, half = B / 2, names = [...CH.keys()], big = new Set<string>(), seqs: string[][] = [];
  for (const sec of song.sections) {
    const q = sec.filter((c) => CH.has(c));
    if (!q.length) continue;
    seqs.push(q);
    q.forEach((c, i) => big.add(`${c} ${q[(i + 1) % q.length]}`));
  }
  const M = Array.from({ length: 2 * nb }, (_, h) => {
    const v = Array<number>(12).fill(0), bb = Array<number>(12).fill(0);
    for (let j = 0; j < n; j++) {
      const a = t0 + (j * C + h * half) * s + 0.03, b = t0 + (j * C + h * half + half) * s;
      chroma(a, b).forEach((x, i) => { v[i] += x / n; });
      bassChroma(a, a + (b - a) * 0.6).forEach((x, i) => { bb[i] += x / n; });
    }
    const low = Math.min(...[...keep.keys()].filter((k) => stepOf(k) >= h * half && stepOf(k) < h * half + 3).map(pitchOf));
    return names.map((c) => {
      const { root, iv, suffix } = CH.get(c)!, x = (root + tr) % 12;
      return (low % 12 === x ? 0.1 : 0) + 0.75 * dot(template(root + tr, iv), v) + 0.25 * bb[x] - (suffix === "" || suffix === "m" ? 0 : 0.02);
    });
  });
  const TRN = names.map((a) => names.map((b) => (a === b ? 0 : big.has(`${a} ${b}`) ? 0.05 : 0.16)));
  let chosen: { v: number; path: number[] } | null = null;
  for (let c0 = 0; c0 < names.length; c0++) { // the end leads back to the start chord
    let D = names.map((_, i) => (i === c0 ? M[0][c0] : -9));
    const back: number[][] = [];
    for (let h = 1; h < 2 * nb; h++) {
      const f = h % 2 === 0 ? 1 : 1.5, bk: number[] = [], nw: number[] = [];
      for (let j = 0; j < names.length; j++) {
        let m = 0, mv = -Infinity;
        for (let i = 0; i < names.length; i++) { const z = D[i] - TRN[i][j] * f; if (z > mv) { mv = z; m = i; } }
        bk.push(m); nw.push(mv + M[h][j]);
      }
      D = nw; back.push(bk);
    }
    D = D.map((x, i) => x - TRN[i][c0]);
    const e = argmax(D);
    if (!chosen || D[e] > chosen.v) {
      const path = [e];
      for (const bk of back.reverse()) path.unshift(bk[path[0]]);
      chosen = { v: D[e], path };
    }
  }
  let hv = chosen!.path.map((i) => names[i]);
  const conf = chosen!.path.map((i, h) => M[h][i]);
  // Start the cycle where a section of the song starts.
  const starts = Array.from({ length: 2 * nb }, (_, k) => {
    const u = [...hv.slice(k), ...hv.slice(0, k)].filter((c, i, q) => !i || c !== q[i - 1]);
    const hit = seqs.map((z, j) => { let m = 0; while (m < u.length && u[m] === z[m % z.length]) m++; return ((j < 2 ? 1 : 0.8) * m) / u.length; });
    return Math.max(...(hit.length ? hit : [0])) - 0.005 * k - (k % 2 ? 0.12 : 0);
  });
  const rot = argmax(starts);
  if (rot) {
    hv = [...hv.slice(rot), ...hv.slice(0, rot)];
    const m = (rot / 2) * B;
    keep = new Map([...keep].map(([k, v]) => [cell(mod(stepOf(k) - m, C), pitchOf(k)), v]));
    t0 += t0 - (C - m) * s >= -0.15 ? -(C - m) * s : m * s;
    copies = rolls().filter((c) => c.size > 5);
    n = copies.length;
  }
  const header = Array.from({ length: nb }, (_, k) => (hv[2 * k] === hv[2 * k + 1] ? [hv[2 * k]] : [hv[2 * k], hv[2 * k + 1]]).map(shown).join(",")).join(" ");

  // Strings and frets: the easiest hand for these pitches.
  const at = Array.from({ length: C }, (): number[] => []);
  for (const k of [...keep.keys()].sort((a, b) => keep.get(b)! - keep.get(a)!)) at[stepOf(k)].push(pitchOf(k));
  const events = at.map((all, i): TabEvent => {
    const ps = all.slice(0, 6);
    for (let k = ps.length; k > 0; k--) {
      const o = stringsFor(ps.slice(0, k).sort((a, b) => a - b), 14);
      if (o.length) return { bar: Math.floor(i / B), step: i % B, notes: o[0] };
    }
    return { bar: Math.floor(i / B), step: i % B, notes: [] };
  });
  if (events.every((e) => !e.notes.length)) return null;
  const played = solve(events, 15 / s, { free: true, drop: true, maxFret: 12, missCost: 3, fretCost: 0.02 });
  const tab = new Map(played.map((x) => [x.bar * B + x.step, x.shape]));

  // How true it is: against its own copies, and against the rest of the song
  // next to the same rhythm with shuffled pitches.
  const TS = new Set([...tab].flatMap(([i, v]) => v.map(([x, f]) => cell(i, OPEN[x] + f))));
  const self = copies.map((c) => common(TS, c) / Math.max(1, TS.size));
  const start = t0 + Math.max(0, self.findIndex((x) => x >= 0.5)) * C * s, end = t0 + n * C * s;
  const pcs = [...new Set([...TS].map(pitchOf))].sort((a, b) => a - b);
  const swap = new Map(pcs.map((p, i) => [p, pcs[(i + (pcs.length >> 1)) % pcs.length]]));
  const TC = new Set([...TS].map((k) => cell(stepOf(k), swap.get(pitchOf(k))!)));
  const hit = (x: number, S: Set<number>) => Math.max(...[-1, 0, 1].map((o) => common(S, roll(x + o * s * 0.5, s, x + o * s * 0.5, C)) / Math.max(1, S.size)));
  const other: [number, number, number][] = [], places: number[] = [];
  for (let k = -Math.floor(t0 / (B * s)); k < 0; k++) places.push(k);
  for (let k = n * nb; k < Math.trunc((dur - t0) / (B * s)) - nb + 1; k++) places.push(k);
  for (const k of places) {
    const x = t0 + k * B * s;
    if (x < -0.1 || (x + C * s > t0 + 0.1 && x < end - 0.1) || roll(x, s, x, C).size < TS.size * 0.4) continue;
    let p2 = fit(x, x + C * s, s)[1]; // long gaps drift
    p2 += roundEven((x - p2) / s) * s;
    other.push([Math.max(...[-1, 0, 1].map((o) => hit(p2 + o * s, TS))), Math.max(...[-1, 0, 1].map((o) => hit(p2 + o * s, TC))), roundNp(x, 1)]);
  }
  other.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  const best: [number, number, number][] = [];
  for (const o of other) {
    if (best.every((t) => Math.abs(o[2] - t[2]) >= C * s * 0.95)) best.push(o);
    if (best.length === 3) break;
  }
  const bpm = roundEven(15 / s);
  return {
    bpm, beats: B === 16 ? 4 : 3, start: roundNp(Math.max(0, start), 1), end: roundNp(end, 1), copies: n, notes: TS.size,
    self: self.map((x) => round(x, 2)), other: best.map((o) => [round(o[0], 2), round(o[1], 2), o[2]]),
    grid: round(r, 2), chordfit: round(mean(conf), 2), tr, tr_gain: round(trScore[tr] - trScore[0], 3), rep: round(sc, 2), ctl: round(ctl, 2),
    text: writeTab(header, bpm, Array(nb).fill(B), (b, i) => tab.get(b * B + i) ?? []), load: loadOf(played),
  };
}
