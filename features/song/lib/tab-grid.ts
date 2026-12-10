// Tab grid ↔ ASCII tab. The grid is six strings × steps; a step is a fixed
// slice of the bar (1/8 or 1/16), so rhythm is the note's place in the bar.
// The ASCII it writes is the plain tab the song text already stores
// (e|--0--3--|…), with a «|» per bar, so TabView and the tab play-along read it.

export const STRING_NAMES = ["e", "B", "G", "D", "A", "E"] as const;

export interface TabGrid {
  /** Beats per bar: 4 (4/4), 3 (3/4) or 6 (6/8, counted in eighths). */
  beats: 3 | 4 | 6;
  /** Steps per quarter: 2 = eighths, 4 = sixteenths. */
  step: 2 | 4;
  bars: number;
  /** "step:string" → cell text: fret ("5", "12"), fret + technique ("5h"), or "x". */
  notes: Record<string, string>;
}

export const cellKey = (step: number, string: number) => `${step}:${string}`;

export function stepsPerBar(g: Pick<TabGrid, "beats" | "step">): number {
  return g.beats === 6 ? 6 * (g.step / 2) : g.beats * g.step;
}

export function gridToAscii(g: TabGrid): string {
  const per = stepsPerBar(g);
  const total = per * g.bars;
  const lines: string[] = STRING_NAMES.map((n) => `${n}|`);
  for (let c = 0; c < total; c++) {
    let w = 1;
    for (let s = 0; s < 6; s++) w = Math.max(w, (g.notes[cellKey(c, s)] ?? "").length);
    for (let s = 0; s < 6; s++) lines[s] += (g.notes[cellKey(c, s)] ?? "").padEnd(w, "-") + "-";
    if ((c + 1) % per === 0) for (let s = 0; s < 6; s++) lines[s] += "|";
  }
  return lines.join("\n");
}

const TAB_LINE_RE = /^\s*[eEBGDAa1-6]\s*[|:]/;
const NOTE_RE = /[0-9]+[hpb/\\~r]?|x/g;

/** ASCII tab (6 string lines) → grid. Each note column becomes a step in its
 *  bar, spread evenly: plain text tab carries no durations. */
export function asciiToGrid(text: string, base?: Partial<TabGrid>): TabGrid | null {
  const rows = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => TAB_LINE_RE.test(l)).slice(0, 6);
  if (rows.length < 6) return null;
  const bars = rows.map((r) =>
    r.replace(/^\s*\S\s*[|:]/, "").split("|").filter((x, i, a) => !(i === a.length - 1 && x === "")),
  );
  const barCount = Math.max(1, Math.min(32, Math.max(...bars.map((b) => b.length))));
  const parsed: [number, string][][][] = [];
  let maxCols = 1;
  for (let m = 0; m < barCount; m++) {
    const starts = new Map<number, [number, string][]>();
    for (let s = 0; s < 6; s++) {
      const seg = bars[s][m] ?? "";
      for (const mt of seg.matchAll(NOTE_RE)) {
        const at = mt.index ?? 0;
        if (!starts.has(at)) starts.set(at, []);
        starts.get(at)!.push([s, mt[0]]);
      }
    }
    const cols = [...starts.keys()].sort((a, b) => a - b).map((k) => starts.get(k)!);
    parsed.push(cols);
    maxCols = Math.max(maxCols, cols.length);
  }
  const beats = base?.beats ?? 4;
  const step: 2 | 4 = maxCols > stepsPerBar({ beats, step: 2 }) ? 4 : (base?.step ?? 2);
  const g: TabGrid = { beats, step, bars: barCount, notes: {} };
  const per = stepsPerBar(g);
  parsed.forEach((cols, m) =>
    cols.slice(0, per).forEach((col, i) => {
      const at = m * per + Math.floor((i * per) / Math.max(cols.length, 1));
      for (const [s, v] of col) g.notes[cellKey(at, s)] = v;
    }),
  );
  return g;
}

/** The tab block (6 consecutive string lines) around a caret, as line offsets. */
export function findTabBlock(text: string, caret: number): { start: number; end: number } | null {
  const lines = text.split("\n");
  let pos = 0;
  let caretLine = 0;
  for (let i = 0; i < lines.length; i++) {
    if (caret <= pos + lines[i].length) { caretLine = i; break; }
    pos += lines[i].length + 1;
    caretLine = i;
  }
  if (!TAB_LINE_RE.test(lines[caretLine] ?? "")) return null;
  let a = caretLine;
  let b = caretLine;
  while (a > 0 && TAB_LINE_RE.test(lines[a - 1])) a--;
  while (b < lines.length - 1 && TAB_LINE_RE.test(lines[b + 1])) b++;
  if (b - a + 1 < 6) return null;
  // Several tab systems stacked without a blank line: take the six lines the caret is in.
  a = Math.min(a + Math.floor((caretLine - a) / 6) * 6, b - 5);
  b = a + 5;
  const start = lines.slice(0, a).reduce((n, l) => n + l.length + 1, 0);
  const end = start + lines.slice(a, b + 1).join("\n").length;
  return { start, end };
}
