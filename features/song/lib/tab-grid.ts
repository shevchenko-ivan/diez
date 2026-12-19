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
  /** Repeated bar ranges [first, last], played twice: «|:» … «:|» in ASCII. */
  repeats?: [number, number][];
}

/** Bar order for playback: each repeat range played twice. */
export function barOrder(g: Pick<TabGrid, "bars" | "repeats">): number[] {
  const out: number[] = [];
  const reps = [...(g.repeats ?? [])].sort((a, b) => a[0] - b[0]);
  let m = 0;
  while (m < g.bars) {
    const r = reps.find((x) => x[0] === m && x[1] >= m && x[1] < g.bars);
    if (r) {
      for (let k = 0; k < 2; k++) for (let i = r[0]; i <= r[1]; i++) out.push(i);
      m = r[1] + 1;
    } else out.push(m++);
  }
  return out;
}

/** Repeat flags per bar from «|:» / «:|» marks. */
function pairRepeats(starts: boolean[], ends: boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let open = 0;
  for (let m = 0; m < ends.length; m++) {
    if (starts[m]) open = m;
    if (ends[m]) { out.push([open, m]); open = m + 1; }
  }
  return out;
}

export const cellKey = (step: number, string: number) => `${step}:${string}`;

export function stepsPerBar(g: Pick<TabGrid, "beats" | "step">): number {
  return g.beats === 6 ? 6 * (g.step / 2) : g.beats * g.step;
}

export function gridToAscii(g: TabGrid): string {
  const per = stepsPerBar(g);
  const total = per * g.bars;
  const lines: string[] = STRING_NAMES.map((n) => `${n}|`);
  const reps = g.repeats ?? [];
  for (let c = 0; c < total; c++) {
    if (c % per === 0 && reps.some((r) => r[0] === c / per)) for (let s = 0; s < 6; s++) lines[s] += ":";
    let w = 1;
    for (let s = 0; s < 6; s++) w = Math.max(w, (g.notes[cellKey(c, s)] ?? "").length);
    for (let s = 0; s < 6; s++) lines[s] += (g.notes[cellKey(c, s)] ?? "").padEnd(w, "-") + "-";
    if ((c + 1) % per === 0) {
      const end = reps.some((r) => r[1] === (c + 1) / per - 1);
      for (let s = 0; s < 6; s++) lines[s] += end ? ":|" : "|";
    }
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
  const exact = decodeOwnAscii(bars, base);
  if (exact) return exact;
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

/** gridToAscii's own layout read back step for step: an empty step is «--»,
 *  a step with notes is the widest note + «-». Null if the text isn't that. */
function decodeOwnAscii(bars: string[][], base?: Partial<TabGrid>): TabGrid | null {
  const n = bars[0].length;
  if (!n || n > 64 || bars.some((b) => b.length !== n)) return null;
  const notes: Record<string, string> = {};
  let per = 0;
  const rs: boolean[] = [];
  const re: boolean[] = [];
  for (let m = 0; m < n; m++) {
    let segs = bars.map((b) => b[m]);
    rs[m] = segs.every((x) => x.startsWith(":"));
    re[m] = segs.every((x) => x.endsWith(":"));
    segs = segs.map((x) => x.slice(rs[m] ? 1 : 0, re[m] ? x.length - 1 : x.length));
    const len = segs[0].length;
    if (segs.some((x) => x.length !== len)) return null;
    let pos = 0;
    let step = 0;
    const found: [number, number, string][] = [];
    while (pos < len) {
      let w = 0;
      segs.forEach((seg, s) => {
        const mt = /^(?:[0-9]+[hpb/\\~r]?|x)/.exec(seg.slice(pos));
        if (mt) { found.push([step, s, mt[0]]); w = Math.max(w, mt[0].length); }
      });
      const width = Math.max(w, 1) + 1;
      // Everything in the step besides its notes must be dashes.
      for (const seg of segs) {
        const cell = seg.slice(pos, pos + width);
        if (cell.length !== width || !/^[0-9hpb/\\~rx]*-+$/.test(cell)) return null;
      }
      pos += width;
      step++;
    }
    if (m === 0) per = step; else if (step !== per) return null;
    for (const [c, s, v] of found) notes[cellKey(m * per + c, s)] = v;
  }
  const opts: Pick<TabGrid, "beats" | "step">[] = [
    ...(base?.beats ? [{ beats: base.beats, step: 2 as const }, { beats: base.beats, step: 4 as const }] : []),
    { beats: 4, step: 2 }, { beats: 4, step: 4 }, { beats: 3, step: 2 }, { beats: 3, step: 4 },
  ];
  const fit = opts.find((o) => stepsPerBar(o) === per);
  const repeats = pairRepeats(rs, re);
  return fit ? { ...fit, bars: n, notes, ...(repeats.length ? { repeats } : {}) } : null;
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

type Line = { label: string | null; body: string; times?: number };

function tabLine(raw: string): Line | null {
  // «… x2» after the last bar: the whole line is played twice.
  let l = raw.replace(/\t/g, "    ").trimEnd();
  const rm = l.match(/^(.*[-|])\s+[x×хX]\s?(\d{1,2})$/);
  if (rm) l = rm[1];
  const line = tabLineBody(l);
  return line && rm ? { ...line, times: Number(rm[2]) } : line;
}

function tabLineBody(l: string): Line | null {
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
  // The builder's own output (copied from a song) comes back step for step.
  const own = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => TAB_LINE_RE.test(l));
  if (own.length === 6) {
    const bars = own.map((r) => r.replace(/^\s*\S\s*[|:]/, "").split("|").filter((x, i, a) => !(i === a.length - 1 && x === "")));
    const g = decodeOwnAscii(bars, base);
    if (g) return { grid: g, strings: [0, 1, 2, 3, 4, 5], cut: false };
  }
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
  // sys: which system the bar came from; its unit may stand for an eighth
  // while another system's unit is a sixteenth.
  // units: how many dash units the bar spans — a sparse bar («-0---0-») has
  // few, and its notes spread over the whole bar, not its first steps.
  type Col = { pos: number; slot: number | null; sys: number; units: number; notes: [number, string][] };
  const bars: Col[][] = [];
  const rs: boolean[] = [];
  const re: boolean[] = [];
  for (const [sysIdx, sys] of useful.entries()) {
    const first = bars.length;
    const sysBars: { cols: { k: number; notes: [number, string][] }[]; len: number }[] = [];
    const split = sys.lines.map((l) =>
      l.body.replace(/^\|+/, "").replace(/\|+\s*$/, "").split(/\|+/),
    );
    const n = Math.max(...split.map((b) => b.length));
    const sysRs: boolean[] = [];
    const sysRe: boolean[] = [];
    for (let m = 0; m < n; m++) {
      let segs = split.map((b) => b[m] ?? "");
      // «|:» opens and «:|» closes repeated bars; the colon becomes a dash so
      // note columns keep their place.
      const open = segs.some((x) => x.startsWith(":"));
      const close = segs.some((x) => /:\s*$/.test(x));
      segs = segs.map((x) => x.replace(/^:/, "-").replace(/:(\s*)$/, "-$1"));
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
      if (cols.length || segs.some((s) => s.trim().length > 2)) {
        sysBars.push({ cols, len });
        sysRs.push(open);
        sysRe.push(close);
      }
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
        sys: sysIdx,
        units: unit >= 2 ? Math.round(len / unit) : 0,
        notes: c.notes,
      })));
    }
    rs.push(...sysRs);
    re.push(...sysRe);
    if (sys.lines.some((l) => (l.times ?? 0) >= 2) && bars.length > first) {
      rs[first] = true;
      re[bars.length - 1] = true;
    }
  }
  while (bars.length > 1 && !bars[bars.length - 1].length && !re[bars.length - 1]) { bars.pop(); rs.pop(); re.pop(); }

  // 3. Grid.
  const beats = base?.beats ?? 4;
  const need = (b: Col[]) => Math.max(b.length, ...b.map((c) => (c.slot ?? -1) + 1));
  const eighthsPer = stepsPerBar({ beats, step: 2 });
  const step: 2 | 4 = bars.some((b) => need(b) > eighthsPer) ? 4 : 2;
  const per = stepsPerBar({ beats, step });
  const out: Col[][] = [];
  const outRs: boolean[] = [];
  const outRe: boolean[] = [];
  bars.forEach((b, bi) => {
    if (b.length <= per) { out.push(b); outRs.push(rs[bi]); outRe.push(re[bi]); return; }
    // Too dense for one bar: even chunks of `per` notes.
    for (let i = 0; i < b.length; i += per) {
      const part = b.slice(i, i + per);
      out.push(part.map((c, j) => ({ ...c, pos: j / per, slot: j, units: per })));
      outRs.push(i === 0 && rs[bi]);
      outRe.push(i + per >= b.length && re[bi]);
    }
  });
  const cut = out.length > 64;
  const g: TabGrid = { beats, step, bars: Math.max(1, Math.min(64, out.length)), notes: {} };
  out.slice(0, 64).forEach((cols, m) => {
    let prev = -1;
    const even = cols.every((c) => c.slot !== null && c.slot < per);
    const u = cols[0]?.units ?? 0;
    const scale = even && u > 0 && u <= per / 2 && per % u === 0 ? per / u : 1;
    cols.forEach((c, i) => {
      let at = Math.max(prev + 1, even ? c.slot! * scale : Math.round(c.pos * per));
      at = Math.min(at, per - (cols.length - i));
      prev = at;
      for (const [s, v] of c.notes) g.notes[cellKey(m * per + at, s)] = v;
    });
  });
  const repeats = pairRepeats(outRs.slice(0, g.bars), outRe.slice(0, g.bars));
  if (repeats.length) g.repeats = repeats;
  const strings = [...new Set(useful.flatMap((s) => s.strings))].filter((s) => s >= 0 && s <= 5).sort();
  return { grid: g, strings, cut };
}

/** Tempo the song text set for this tab block («♩=75» above it), if any. */
export function tabTempo(tab: string): number | null {
  const m = tab.match(/\u0002\s*(\d{2,3})/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 30 && n <= 300 ? n : null;
}

// ── Even bars for the screen ───────────────────────────────────────────────
// The stored text widens a step for «12» or «2h», so bars differ by a column
// or two and their lines don't meet down the page. For display every step of
// the bar gets one width across all bars: the second character takes the dash
// after the note, unless the next note on that string would touch it.

export interface EvenTab {
  /** Six string lines, high e first, without names. */
  lines: string[];
  /** Column of every step, counted through all bars. */
  cols: number[];
}

/** Lays out the builder's own tab with equal bars; null for any other layout. */
export function evenBars(contents: string[]): EvenTab | null {
  if (contents.length !== 6) return null;
  const g = decodeOwnAscii(contents.map((c) => c.replace(/\|\s*$/, "").split("|")));
  if (!g) return null;
  const per = stepsPerBar(g);
  const cell = (m: number, i: number, s: number) => (i < per ? g.notes[cellKey(m * per + i, s)] ?? "" : "");
  const widths = Array.from({ length: per }, (_, i) => {
    let w = 2;
    for (let m = 0; m < g.bars; m++) for (let s = 0; s < 6; s++) {
      const v = cell(m, i, s);
      const touches = /\d$/.test(v) && /^[\dx]/.test(cell(m, i + 1, s));
      w = Math.max(w, v.length + (touches ? 1 : 0));
    }
    return w;
  });
  const starts = (m: number) => !!g.repeats?.some((r) => r[0] === m);
  const ends = (m: number) => !!g.repeats?.some((r) => r[1] === m);
  const all = Array.from({ length: g.bars }, (_, m) => m);
  // Room for «:». The closing one takes the bar's last dash when it's free.
  const lead = all.some(starts) ? 1 : 0;
  const tail = all.some((m) => ends(m) && [0, 1, 2, 3, 4, 5].some((s) => cell(m, per - 1, s).length >= widths[per - 1])) ? 1 : 0;
  const barWidth = lead + widths.reduce((a, b) => a + b, 0) + tail;

  const lines = [0, 1, 2, 3, 4, 5].map((s) => all.map((m) => {
    const body = widths.map((w, i) => cell(m, i, s).padEnd(w, "-")).join("");
    const bar = (lead ? (starts(m) ? ":" : "-") : "") + body + "-".repeat(tail);
    return ends(m) ? bar.slice(0, -1) + ":" : bar;
  }).join("|") + "|");
  const cols = all.flatMap((m) => {
    let at = m * (barWidth + 1) + lead;
    return widths.map((w) => { const c = at; at += w; return c; });
  });
  return { lines, cols };
}
