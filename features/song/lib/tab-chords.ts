// Chord names over a tab's bars. Written on one line above the tab, one token
// per bar: «C#m B F#m G#»; «-» skips a bar, «Dm,Bb» puts two chords in one.
// Tabs without that line get names detected from the notes.
import { NOTES } from "@/features/song/data/chord-templates";

/** Chords of each bar (0–2 names). */
export type BarChords = string[][];

const CHORD_RE = /^[A-H][#b]?(?:m|maj|min|dim|aug|sus|add|\d)*(?:\/[A-H][#b]?)?$/;
const MAX_BARS = 64;

/** A chord line above a tab, or null when the line is anything else. */
export function parseChordLine(line: string): BarChords | null {
  const t = line.trim();
  if (!t || t.includes("|")) return null;
  const tokens = t.replace(/[[\]]/g, " ").split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > MAX_BARS) return null;
  const bars = tokens.map((tk) => (tk === "-" ? [] : tk.split(",")));
  const names = bars.flat();
  return names.length > 0 && names.every((c) => CHORD_RE.test(c)) ? bars : null;
}

export function formatChordLine(bars: BarChords): string {
  const out = bars.map((b) => b.join(",") || "-");
  while (out[out.length - 1] === "-") out.pop();
  return out.join(" ");
}

/** What's typed in a bar's field («dm bb», «Dm, Bb») → names, null when a name
 *  isn't a chord or there are more than two. */
export function parseBarField(text: string): string[] | null {
  const names = text.split(/[\s,]+/).filter(Boolean).map((c) => c[0].toUpperCase() + c.slice(1));
  return names.length <= 2 && names.every((c) => CHORD_RE.test(c)) ? names : null;
}

// ── Detection ───────────────────────────────────────────────────────────────

/** A note of the bar: MIDI pitch and place in the bar, 0..1. */
export interface BarNote { midi: number; at: number }

const QUALITIES: [string, number[]][] = [
  ["", [0, 4, 7]], ["m", [0, 3, 7]], ["7", [0, 4, 7, 10]], ["m7", [0, 3, 7, 10]],
  ["maj7", [0, 4, 7, 11]], ["sus4", [0, 5, 7]], ["sus2", [0, 2, 7]], ["dim", [0, 3, 6]],
];

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 };
/** Root pitch class and quality, the same under any spelling (Bb7 = A#7). */
function chordId(name: string): { root: number; quality: string } | null {
  const m = name.match(/^([A-H])([#b]?)([^/]*)$/);
  return m && { root: (LETTER[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? 11 : 0)) % 12, quality: m[3] };
}

/** The chord these notes spell, or null. All its tones must sound, at most a
 *  fifth of the notes may be foreign, so riffs and runs get no name. */
export function detectChord(notes: BarNote[]): string | null {
  const weight = new Map<number, number>();
  for (const n of notes) weight.set(n.midi % 12, (weight.get(n.midi % 12) ?? 0) + 1);
  if (weight.size < 3) return null;
  const bass = Math.min(...notes.map((n) => n.midi)) % 12;
  let best: { name: string; score: number } | null = null;
  for (let root = 0; root < 12; root++) {
    for (const [suffix, pcs] of QUALITIES) {
      const tones = pcs.map((p) => (root + p) % 12);
      if (!tones.every((p) => weight.has(p))) continue;
      const fit = tones.reduce((s, p) => s + weight.get(p)!, 0) / notes.length;
      if (fit < 0.8) continue;
      const score = fit + (bass === root ? 0.3 : 0) - pcs.length * 0.02 - (suffix.startsWith("sus") ? 0.1 : 0);
      if (!best || score > best.score) best = { name: NOTES[root] + suffix, score };
    }
  }
  return best?.name ?? null;
}

/** Chords of one bar: one for the whole bar, or one per half. Two triads can
 *  add up to a seventh chord (Dm + Bb = Bbmaj7), so clear halves win over it. */
export function detectBar(notes: BarNote[]): string[] {
  const whole = detectChord(notes);
  if (whole && /^[A-G]#?m?$/.test(whole)) return [whole];
  const a = detectChord(notes.filter((n) => n.at < 0.5));
  const b = detectChord(notes.filter((n) => n.at >= 0.5));
  if (a && b && a !== b) return [a, b];
  return whole ? [whole] : [];
}

/** A detected chord as the song writes it: the same chord in its spelling, or
 *  the song's triad for a seventh (C#m7 → C#m). Null when the song has neither. */
export function songChord(name: string, songChords: string[]): string | null {
  const id = chordId(name);
  if (!id) return null;
  const same = (quality: string) =>
    songChords.find((c) => { const x = chordId(c); return x?.root === id.root && x.quality === quality; });
  const triad = id.quality === "m7" ? "m" : /^(7|maj7)$/.test(id.quality) ? "" : id.quality;
  return same(id.quality) ?? same(triad) ?? null;
}

/** Detected chords in the song's spelling; none unless the song uses them all. */
export function matchSongChords(names: string[], songChords: string[]): string[] {
  const hits = names.map((n) => songChord(n, songChords));
  return hits.every((h): h is string => h !== null) ? [...new Set(hits)] : [];
}
