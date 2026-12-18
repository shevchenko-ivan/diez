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

// ── Paste from a text source ────────────────────────────────────────────────
// Tabs copied from sites and forums: any subset of strings, each labelled
// («e|», «B:», «G |», «1|», «d||»), or six unlabelled dash lines; several
// systems one under another (with chord names or lyrics between) continue
// the same tab. Strings that are missing stay empty in the grid.

const LABELLED_RE = /^\s*([eEbBgGdDaA1-6])\s*(?:\|\|?|:|\s(?=\s*[-|]))\s*(.*)$/;
const DASHES_RE = /^\s*\|?\s*[-–—0-9hpbrx/\\~()<>.*|\s]+$/;

export interface PasteResult {
  grid: TabGrid;
  /** Strings found in the text, high e first (indexes into STRING_NAMES). */
  strings: number[];
  /** Bars dropped past the 64-bar cap. */
  cut: boolean;
}

type Line = { label: string | null; body: string };

function tabLine(raw: string): Line | null {
  const l = raw.replace(/\t/g, "    ").trimEnd();
  const m = l.match(LABELLED_RE);
  if (m && /-{2,}|[-|]\d|\d[-|]/.test(m[2]) && (m[2].match(/-/g)?.length ?? 0) >= 2) {
    return { label: m[1], body: m[2] };
  }
  if (DASHES_RE.test(l) && (l.match(/-/g)?.length ?? 0) >= 4 && (l.match(/-/g)!.length / l.trim().length) > 0.4) {
    return { label: null, body: l.trim() };
  }
  return null;
}

/** Labels of one system → string indexes (0 = high e). «E» is the high string
 *  only when it sits above B/G and no lowercase «e» is there. */
function mapStrings(lines: Line[]): number[] | null {
  if (lines.every((l) => l.label === null)) {
    if (lines.length > 6) return null;
    return lines.map((_, i) => i); // unlabelled: from the top string down
  }
  const out: number[] = [];
  const hasLowerE = lines.some((l) => l.label === "e");
  lines.forEach((l, i) => {
    const c = l.label;
    let s = -1;
    if (c === null) s = (out[i - 1] ?? -1) + 1;
    else if (/[1-6]/.test(c)) s = Number(c) - 1;
    else if (c === "e") s = 0;
    else if (c === "E") {
      const after = lines.slice(i + 1).some((x) => x.label && /[bBgG]/.test(x.label));
      s = !hasLowerE && after && !out.includes(0) ? 0 : 5;
    } else s = ({ b: 1, g: 2, d: 3, a: 4 } as Record<string, number>)[c.toLowerCase()];
    out.push(s);
  });
  return out;
}

/** Plain-text tab → grid. Notes keep their order and, roughly, their place in
 *  the bar (text tabs space notes by time); a bar with more notes than steps
 *  switches the grid to sixteenths, then spills into the next bars. */
export function parseTabText(text: string, base?: Partial<TabGrid>): PasteResult | null {
  // 1. Systems: runs of tab lines; a repeated string starts a new system.
  const systems: { lines: Line[]; strings: number[] }[] = [];
  let run: Line[] = [];
  const flush = () => {
    if (!run.length) return;
    const chunk: Line[] = [];
    const push = () => {
      const strings = mapStrings(chunk);
      if (strings && chunk.length) systems.push({ lines: [...chunk], strings });
      chunk.length = 0;
    };
    for (const l of run) {
      const seen = chunk.filter((x) => x.label !== null && l.label !== null && x.label === l.label).length;
      if (seen || chunk.length === 6) push();
      chunk.push(l);
    }
    push();
    run = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const l = tabLine(raw);
    if (l) run.push(l); else flush();
  }
  flush();
  // A lone dash line (a divider, a one-string riff without a label) is noise.
  const useful = systems.filter((s) => s.lines.length >= 2 || s.lines[0].label !== null);
  if (!useful.length) return null;

  // 2. Bars → note columns with their relative place in the bar.
  // slot: place in dash units when the tab keeps an even spacing (gcd of gaps).
  type Col = { pos: number; slot: number | null; notes: [number, string][] };
  const bars: Col[][] = [];
  for (const sys of useful) {
    const sysBars: { cols: { k: number; notes: [number, string][] }[]; len: number }[] = [];
    const split = sys.lines.map((l) =>
      l.body.replace(/^\|+/, "").replace(/\|+\s*$/, "").split(/\|+/),
    );
    const n = Math.max(...split.map((b) => b.length));
    for (let m = 0; m < n; m++) {
      const segs = split.map((b) => b[m] ?? "");
      const len = Math.max(1, ...segs.map((s) => s.length));
      const at = new Map<number, [number, string][]>();
      segs.forEach((seg, i) => {
        const s = sys.strings[i];
        if (s < 0 || s > 5) return;
        for (const mt of seg.matchAll(/\(?(\d{1,2})\)?([hpb/\\~r]?)|(?<![a-z])x/gi)) {
          const v = mt[1] ? (Number(mt[1]) <= 24 ? mt[1] + (mt[2] ?? "").toLowerCase() : "") : "x";
          if (!v) continue;
          const k = mt.index ?? 0;
          if (!at.has(k)) at.set(k, []);
          at.get(k)!.push([s, v]);
        }
      });
      const keys = [...at.keys()].sort((a, b) => a - b);
      // Notes one character apart on different strings are the same beat.
      const cols: { k: number; notes: [number, string][] }[] = [];
      for (const k of keys) {
        const prev = cols[cols.length - 1];
        const clash = prev && at.get(k)!.some(([s]) => prev.notes.some(([p]) => p === s));
        if (prev && k - prev.k <= 1 && !clash) prev.notes.push(...at.get(k)!);
        else cols.push({ k, notes: [...at.get(k)!] });
      }
      if (cols.length || segs.some((s) => s.trim().length > 2)) sysBars.push({ cols, len });
    }
    // Bars usually open with a dash or two before the first beat.
    const lead = Math.min(2, ...sysBars.filter((b) => b.cols.length).map((b) => b.cols[0].k));
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    let unit = 0;
    for (const b of sysBars) for (let i = 1; i < b.cols.length; i++) unit = gcd(unit, b.cols[i].k - b.cols[i - 1].k);
    for (const b of sysBars) {
      const len = Math.max(1, b.len - lead);
      bars.push(b.cols.map((c) => ({
        pos: Math.max(0, c.k - lead) / len,
        slot: unit >= 2 ? Math.round(Math.max(0, c.k - lead) / unit) : null,
        notes: c.notes,
      })));
    }
  }
  while (bars.length > 1 && !bars[bars.length - 1].length) bars.pop();

  // 3. Grid.
  const beats = base?.beats ?? 4;
  const need = (b: Col[]) => Math.max(b.length, ...b.map((c) => (c.slot ?? -1) + 1));
  const step: 2 | 4 = bars.some((b) => need(b) > stepsPerBar({ beats, step: 2 })) ? 4 : 2;
  const per = stepsPerBar({ beats, step });
  const out: Col[][] = [];
  for (const b of bars) {
    if (b.length <= per) { out.push(b); continue; }
    // Too dense for one bar: even chunks of `per` notes.
    for (let i = 0; i < b.length; i += per) {
      const part = b.slice(i, i + per);
      out.push(part.map((c, j) => ({ ...c, pos: j / per, slot: j })));
    }
  }
  const cut = out.length > 64;
  const g: TabGrid = { beats, step, bars: Math.max(1, Math.min(64, out.length)), notes: {} };
  out.slice(0, 64).forEach((cols, m) => {
    let prev = -1;
    const even = cols.every((c) => c.slot !== null && c.slot < per);
    cols.forEach((c, i) => {
      let at = Math.max(prev + 1, even ? c.slot! : Math.round(c.pos * per));
      at = Math.min(at, per - (cols.length - i));
      prev = at;
      for (const [s, v] of c.notes) g.notes[cellKey(m * per + at, s)] = v;
    });
  });
  const strings = [...new Set(useful.flatMap((s) => s.strings))].filter((s) => s >= 0 && s <= 5).sort();
  return { grid: g, strings, cut };
}
