"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { detectBar, matchSongChords, parseChordLine, type BarChords, type BarNote } from "@/features/song/lib/tab-chords";
import { evenBars } from "@/features/song/lib/tab-grid";

/**
 * Guitar tablature renderer — classic monospace ASCII look.
 * Input: raw ASCII tab string (section.tab), e.g.
 *   e|--0--3--5------|
 *   B|--1--3--5------|
 *   ...
 *
 * Renders the actual dash characters (not solid staff lines) so it reads like
 * the tab you'd paste from a text file, with fret numbers, bar lines and
 * techniques colour-coded. Kept strictly monospace so columns stay aligned.
 */

// Special technique chars rendered in accent color
const TECHNIQUE_RE = /[hHpPbrs~\\/^]/;

type Token =
  | { t: "note"; v: string }   // fret number (1-2 digits)
  | { t: "bar" }               // |
  | { t: "dash"; n: number }   // run of -
  | { t: "tech"; ch: string }  // h p b r ~ / \ ^
  | { t: "repeat" }            // : of «|:» / «:|»
  | { t: "other"; ch: string };

function tokenize(content: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (/\d/.test(ch)) {
      let v = ch;
      while (i + 1 < content.length && /\d/.test(content[i + 1])) v += content[++i];
      tokens.push({ t: "note", v });
    } else if (ch === "|") {
      tokens.push({ t: "bar" });
    } else if (ch === ":" && (content[i - 1] === "|" || content[i + 1] === "|")) {
      tokens.push({ t: "repeat" });
    } else if (ch === "-") {
      let n = 1;
      while (i + 1 < content.length && content[i + 1] === "-") { n++; i++; }
      tokens.push({ t: "dash", n });
    } else if (TECHNIQUE_RE.test(ch)) {
      tokens.push({ t: "tech", ch });
    } else {
      tokens.push({ t: "other", ch });
    }
    i++;
  }
  return tokens;
}

// Colours for the ASCII grid. Weight is kept uniform (400) across every token
// so each glyph occupies exactly one monospace cell — columns (and therefore
// the rhythm) stay perfectly aligned. Tokens differ by colour only.
const DASH = "color-mix(in srgb, var(--text) 30%, transparent)";
const BAR = "color-mix(in srgb, var(--text) 55%, transparent)";

function StringRow({
  name,
  content,
  rowH,
  gapTop = 0,
}: {
  name: string;
  content: string;
  rowH: number;
  /** Extra space above — used to separate stacked tab systems (E → e). */
  gapTop?: number;
}) {
  const tokens = tokenize(content);

  // Single monospace line — label, nut and content all sit on the SAME grid
  // (like a real "e|----" tab line). No flex box widths to knock cells off.
  // Label-less lines (bare fingerpicking blocks) skip both label and nut.
  return (
    <div style={{ whiteSpace: "pre", lineHeight: `${rowH}px`, marginTop: gapTop }}>
      {name && <span style={{ color: "var(--text-muted)" }}>{name}</span>}
      {name && <span style={{ color: BAR }}>|</span>}
      {tokens.map((tok, idx) => {
        if (tok.t === "dash") {
          return <span key={idx} style={{ color: DASH }}>{"-".repeat(tok.n)}</span>;
        }
        if (tok.t === "bar") {
          return <span key={idx} style={{ color: BAR }}>|</span>;
        }
        if (tok.t === "repeat") {
          return <span key={idx} style={{ color: "var(--orange)", fontWeight: 400 }}>:</span>;
        }
        if (tok.t === "note") {
          return <span key={idx} style={{ color: "var(--text)" }}>{tok.v}</span>;
        }
        if (tok.t === "tech") {
          return <span key={idx} style={{ color: "var(--orange)" }}>{tok.ch}</span>;
        }
        // other (x, parentheses, etc.)
        return <span key={idx} style={{ color: "var(--text-muted)" }}>{tok.ch}</span>;
      })}
    </div>
  );
}

/** A string of a tab laid out in even steps: every step is one cell of the same
 *  width, drawn as a single dash or as its note in the middle. */
function StepRow({ line, start, end, rowH }: { line: ParsedLine; start: number; end: number; rowH: number }) {
  const size = line.cell!;
  const steps = new Set(line.cols);
  const out: ReactNode[] = [];
  for (let i = start; i < end;) {
    if (steps.has(i)) {
      const text = line.content.slice(i, i + size);
      const note = text.replace(/-+$/, "");
      out.push(
        <span
          key={i}
          style={{
            // In `ch`, so it's right in the server's HTML too, before measuring.
            display: "inline-block", width: `${size}ch`, height: rowH, verticalAlign: "top", textAlign: "center",
            ...(note ? { color: "var(--text)" } : {
              color: "transparent",
              background: `linear-gradient(${DASH}, ${DASH}) center / calc(100% - 4px) 1px no-repeat`,
            }),
          }}
        >
          {note ? tokenize(note).map((t, k) => (t.t === "tech" ? <span key={k} style={{ color: "var(--orange)" }}>{t.ch}</span> : t.t === "note" ? t.v : "ch" in t ? t.ch : "")) : text}
        </span>,
      );
      i += size;
      continue;
    }
    const ch = line.content[i];
    // The column beside a bar line kept for «:» is blank where there's none.
    out.push(ch === "|" ? <span key={i} style={{ color: BAR }}>|</span>
      : ch === ":" ? <span key={i} style={{ color: "var(--orange)" }}>:</span>
      : <span key={i}> </span>);
    i++;
  }
  return (
    <div style={{ whiteSpace: "pre", lineHeight: `${rowH}px`, height: rowH }}>
      {line.name && <span style={{ color: "var(--text-muted)" }}>{line.name}</span>}
      {line.name && <span style={{ color: BAR }}>|</span>}
      {out}
    </div>
  );
}

interface ParsedLine {
  name: string;
  content: string;
  /** Repeat count parsed from a trailing "x2" / "х2" / "×2" on the line. */
  repeat?: number;
  /** Column of every step, when the system was laid out with even bars. */
  cols?: number[];
  /** Columns in one step, with `cols`. */
  cell?: number;
}

// Split a trailing repeat marker (" x2", " х2" cyrillic, " ×2") off the tab
// content. Sources write it after the last measure of every string line; kept
// inline it visually binds to the LAST wrapped slice on narrow screens, as if
// only that part repeats — so it's stripped here and re-rendered once above
// the whole system instead.
function stripRepeat(content: string): { content: string; repeat?: number } {
  const m = content.match(/^(.*?)[ \t]+[x×хХX](\d{1,2})[ \t]*$/);
  if (!m) return { content };
  return { content: m[1], repeat: Number(m[2]) };
}
// Equal bars down the page, for six-string tabs in the builder's layout.
function evenSystems(lines: ParsedLine[]): ParsedLine[] {
  if (!lines.length) return lines;
  return splitSystems(lines).flatMap((sys) => {
    const even = evenBars(sys.map((l) => l.content));
    return even ? sys.map((l, i) => ({ ...l, content: even.lines[i], cols: even.cols, cell: even.cell })) : sys;
  });
}

function parseTabBlock(block: string): { label: string | null; chords: BarChords | null; lines: ParsedLine[] } {
  const rows = block.split("\n");
  let label: string | null = null;
  let chords: BarChords | null = null;
  const lines: ParsedLine[] = [];

  for (const row of rows) {
    if (row.charCodeAt(0) === 2) continue; // tempo for the tab player
    if (row.charCodeAt(0) === 1) {
      // -prefixed chord header from the parser — chords for this block.
      chords = parseChordLine(row.slice(1));
      continue;
    }
    const m = row.match(/^([A-Ha-h][#b]?|[1-6])\|(.*)/);
    if (m) {
      lines.push({ name: m[1], ...stripRepeat(m[2]) });
    } else if (/^(?=.*-{5})(?=.*\d)[-0-9hpbrsx()~^.\\/ |]{10,}$/.test(row.trim())) {
      // Label-less fingerpicking line — the whole row is content, no string
      // name and no nut bar.
      lines.push({ name: "", ...stripRepeat(row.trim()) });
    } else if (lines.length === 0 && row.trim()) {
      label = row.trim();
    }
  }
  return { label, chords, lines: evenSystems(lines) };
}

/** A chord name at a content column of one system. `bar` counts in the block. */
interface PlacedChord { name: string; col: number; bar: number }

const STANDARD = [64, 59, 55, 50, 45, 40]; // open strings, high e first

// Notes of one bar for chord detection. Only six-string standard tuning: in
// any other layout the frets don't tell the pitch.
function barNotes(sysLines: ParsedLine[], [a, b]: [number, number]): BarNote[] {
  if (sysLines.map((l) => l.name.toUpperCase().replace("H", "B")).join("") !== "EBGDAE") return [];
  // In even steps «12» may touch the next step's «7»: read cell by cell.
  const { cols, cell } = sysLines[0];
  if (cols && cell) return cols.filter((c) => c >= a && c < b).flatMap((c) => sysLines.flatMap((l, s) => {
    const fret = /^\d+/.exec(l.content.slice(c, c + cell));
    return fret ? [{ midi: STANDARD[s] + Number(fret[0]), at: (c - a) / (b - a) }] : [];
  }));
  return sysLines.flatMap((l, s) =>
    [...l.content.slice(a, b).matchAll(/\d+/g)].map((m) => ({ midi: STANDARD[s] + Number(m[0]), at: m.index / (b - a) })),
  );
}

// Chords of every bar of a block: the line written above the tab when there
// is one, else names detected from the notes (only chords the song uses).
function blockChords(header: BarChords | null, systems: ParsedLine[][], songChords: string[]): BarChords {
  if (header) return header;
  return systems.flatMap((sys) => systemBars(sys).map((bar) => matchSongChords(detectBar(barNotes(sys, bar)), songChords)));
}

// Columns for a block's chords, per system. A bar's first chord sits over its
// first note, the second over the first note of the bar's second half.
function placeChords(bars: BarChords, systems: ParsedLine[][]): PlacedChord[][] {
  const measures = systems.map(systemBars);
  const spread = (names: string[], sys: ParsedLine[], [a, b]: [number, number]) =>
    names.map((name, i) => {
      const from = a + Math.round((i * (b - a)) / names.length);
      const to = a + Math.round(((i + 1) * (b - a)) / names.length);
      let col = from;
      while (col < to && !sys.some((l) => /[\dx]/.test(l.content[col] || ""))) col++;
      return { name, col: col < to ? col : from };
    });
  // More chords than bars (old tabs: a riff with no bar lines, «Am C G» over
  // one long bar) — they don't map to bars, so spread them over the first line.
  if (bars.length > measures.flat().length) {
    const first = measures[0] ?? [];
    const all: [number, number] = [first[0]?.[0] ?? 0, first[first.length - 1]?.[1] ?? 0];
    const placed = spread(bars.flat(), systems[0], all).map((p) => ({
      ...p, bar: Math.max(0, first.findIndex(([a, b]) => p.col >= a && p.col < b)),
    }));
    return systems.map((_, i) => (i === 0 ? placed : []));
  }
  let n = 0;
  return systems.map((sys, si) =>
    measures[si].flatMap((m) => {
      const bar = n++;
      return spread(bars[bar] ?? [], sys, m).map((p) => ({ ...p, bar }));
    }),
  );
}

function splitSystems(lines: ParsedLine[]): ParsedLine[][] {
  const sz = systemSize(lines.map((l) => l.name));
  const systems: ParsedLine[][] = [];
  for (let i = 0; i < lines.length; i += sz) systems.push(lines.slice(i, i + sz));
  return systems;
}

/** Whether any bar of the tab has a chord name to show. */
export function tabHasChords(tab: string, songChords: string[]): boolean {
  return tab.split(/\n{2,}/).some((b) => {
    const { chords, lines } = parseTabBlock(b);
    return lines.length > 0 && blockChords(chords, splitSystems(lines), songChords).some((x) => x.length > 0);
  });
}

// Break a system's columns into wrapped slices so each fits `maxCols` display
// columns, splitting only at bar lines so whole measures stay together. When
// maxCols is generous (desktop) the whole system fits in one slice → no wrap.
function wrapRanges(lines: ParsedLine[], maxCols: number): [number, number][] {
  const L = Math.max(...lines.map((l) => l.content.length));
  // Union of every bar-line column across the strings (they share columns, but
  // a shorter trailing string may omit some — union keeps boundaries complete).
  const barSet = new Set<number>();
  for (const l of lines) for (let i = 0; i < l.content.length; i++) if (l.content[i] === "|") barSet.add(i);
  const starts = [0, ...[...barSet].map((b) => b + 1)]
    .filter((s) => s < L)
    .sort((a, b) => a - b);
  const uniqStarts = [...new Set(starts)];
  const measures: [number, number][] = uniqStarts.map((s, i) => [s, uniqStarts[i + 1] ?? L]);

  const ranges: [number, number][] = [];
  let curStart: number | null = null;
  let curEnd = 0;
  const flush = () => {
    if (curStart !== null) { ranges.push([curStart, curEnd]); curStart = null; }
  };
  for (const [ms, me] of measures) {
    // One column over is just the closing bar line: the spare cell holds it.
    if (me - ms > maxCols + 1) {
      // A single measure wider than the screen (or a bar-less riff) — flush what
      // we have, then hard-split it into screen-width chunks so nothing ever
      // needs sideways scrolling. The break isn't at a bar, but it fits.
      flush();
      // In even steps it breaks between steps, into equal parts.
      const steps = lines[0].cols?.filter((c) => c >= ms && c < me) ?? [];
      const parts = Math.ceil((me - ms) / maxCols);
      const per = Math.ceil(steps.length / parts);
      if (per * (lines[0].cell ?? 0) + 2 <= maxCols + 1 && steps.length) {
        for (let k = 0; k < steps.length; k += per) ranges.push([k === 0 ? ms : steps[k], steps[k + per] ?? me]);
        continue;
      }
      for (let s = ms; s < me; s += maxCols) ranges.push([s, Math.min(s + maxCols, me)]);
      continue;
    }
    if (curStart === null) { curStart = ms; curEnd = me; }
    else if (me - curStart <= maxCols) { curEnd = me; }
    else { flush(); curStart = ms; curEnd = me; }
  }
  flush();
  return ranges.length > 0 ? ranges : [[0, L]];
}

/** The body's `font-size-adjust` enlarges a monospace font by about this much.
 *  Safari applies it to some tabs and not to others, so tabs turn it off and
 *  scale the size themselves: the measured size is then the drawn one. */
const TAB_SCALE = 1.105;
const TAB_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "Courier New", monospace';

/** Largest font size from `min` to `max` at which every bar of the tab stays on
 *  one line of `width` px; when none does, at which a half (a third…) of it does. */
export function sizeForWholeBars(tabs: string[], width: number, min: number, max: number): number {
  const cols = Math.max(1, ...tabs.flatMap((t) => t.split(/\n{2,}/)).flatMap((b) => {
    const { lines } = parseTabBlock(b);
    const pad = lines[0]?.name ? lines[0].name.length + 1 : 0;
    // + its closing bar line, as in wrapRanges.
    return splitSystems(lines).flatMap((sys) => systemBars(sys).map(([s, e]) => e - s + 1 + pad));
  }));
  // Measured at every size: SF Mono is wider, relative to its size, when small.
  const span = document.createElement("span");
  span.style.cssText = `position:absolute;visibility:hidden;white-space:pre;letter-spacing:0;font-size-adjust:none;font-family:${TAB_FONT}`;
  span.textContent = "0".repeat(40);
  document.body.appendChild(span);
  const fits: [size: number, cells: number][] = [];
  for (let size = max; size >= min; size--) {
    span.style.fontSize = `${size * TAB_SCALE}px`;
    fits.push([size, Math.floor(width / (span.getBoundingClientRect().width / 40))]);
  }
  span.remove();
  for (let parts = 1; parts <= 4; parts++) {
    const hit = fits.find(([, cells]) => cells >= Math.ceil(cols / parts) + (parts > 1 ? 3 : 0));
    if (hit) return hit[0];
  }
  return min;
}

// How many string rows make one tab "system", so stacked measures get a gap
// between them. Detects the repeating period of the string-name sequence (e.g.
// [E,H,G,D,A,E] repeated → 6). Robust when the top and bottom strings share a
// letter (…E over E…), where a naive "name === first" check would misfire.
function systemSize(names: string[]): number {
  const n = names.length;
  // Label-less blocks carry no string names — period detection would see
  // identical "" everywhere and split at the smallest divisor. One system.
  if (names.every((x) => !x)) return n;
  for (let p = 2; p <= n / 2; p++) {
    if (n % p !== 0) continue;
    let ok = true;
    for (let i = p; i < n; i++) {
      if (names[i] !== names[i - p]) { ok = false; break; }
    }
    if (ok) return p;
  }
  return n; // single system — no internal boundaries
}

/** Bars of one system: content column ranges between bar lines. */
function systemBars(sysLines: ParsedLine[]): [number, number][] {
  const sample = sysLines.reduce((a, l) => (l.content.length > a.length ? l.content : a), "");
  const out: [number, number][] = [];
  let s = 0;
  for (let i = 0; i <= sample.length; i++) {
    if (i === sample.length || sample[i] === "|") {
      if (i > s) out.push([s, i]);
      s = i + 1;
    }
  }
  return out;
}

/** Column of step `step` (of `per`) inside bar [a, b): exact for the tab
 *  builder's own layout (empty step «--», note step = note + «-»), else by
 *  proportion. */
function stepColumn(sysLines: ParsedLine[], [a0, b0]: [number, number], step: number, per: number): number {
  // Repeat colons sit inside the bar's columns but aren't steps.
  const raw = sysLines.map((l) => l.content.slice(a0, b0));
  const a = a0 + (raw.every((x) => x.startsWith(":")) ? 1 : 0);
  const b = b0 - (raw.every((x) => x.endsWith(":")) ? 1 : 0);
  const segs = sysLines.map((l) => l.content.slice(a, b));
  const starts: number[] = [];
  let pos = 0;
  while (pos < b - a) {
    starts.push(pos);
    let w = 0;
    for (const seg of segs) {
      const m = /^(?:[0-9]+[hpb/\\~r]?|x)/.exec(seg.slice(pos));
      if (m) w = Math.max(w, m[0].length);
    }
    pos += Math.max(w, 1) + 1;
  }
  if (starts.length === per) return a + starts[step];
  // Other tabs: by proportion, snapped onto a note column a cell away.
  const c = Math.min(b - a - 1, Math.round((step / per) * (b - a)));
  for (const d of [0, 1, -1]) {
    if (segs.some((seg) => /[0-9x]/.test(seg[c + d] ?? "") && !/[0-9]/.test(seg[c + d - 1] ?? ""))) return a + c + d;
  }
  return a + c;
}

function barsIn(lines: ParsedLine[]): number {
  if (!lines.length) return 0;
  const sz = systemSize(lines.map((l) => l.name));
  let n = 0;
  for (let i = 0; i < lines.length; i += sz) n += systemBars(lines.slice(i, i + sz)).length;
  return n;
}

export interface TabCursor { bar: number; step: number; per: number }

/** Bars chosen for the loop, and choosing them: onPick is set only while the
 *  visitor is picking, so bars don't catch taps otherwise. */
export interface TabLoopView { range: [number, number] | null; onPick?: (bar: number) => void }

// One tab block (label + optional chord row + string rows). Measures its own
// available width and, on a narrow screen, wraps each system onto new lines at
// bar boundaries so a wide tab fits without sideways scrolling. On a wide
// screen the whole system fits in one slice, so nothing wraps.
function TabBlock({
  label,
  chords,
  lines,
  fontSize,
  rowH,
  barOffset = 0,
  cursor = null,
  loop,
  wrapChord,
}: {
  label: string | null;
  /** Chords per bar, or null to show none. */
  chords: BarChords | null;
  lines: ParsedLine[];
  fontSize: number;
  rowH: number;
  /** Bars in the blocks above — the cursor's bar counts across blocks. */
  barOffset?: number;
  cursor?: TabCursor | null;
  loop?: TabLoopView;
  wrapChord?: (name: string, node: ReactNode) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const [maxCols, setMaxCols] = useState<number | null>(null);
  const [charW, setCharW] = useState(0);
  const nameLen = lines[0]?.name.length ?? 1;
  // Bare (label-less) lines render no label and no nut — zero left padding.
  const padCols = lines[0]?.name ? nameLen + 1 : 0;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // Width of one monospace cell, measured in this exact font/size context.
      const span = document.createElement("span");
      span.style.cssText = "position:absolute;visibility:hidden;white-space:pre;pointer-events:none;";
      span.textContent = "0".repeat(40);
      el.appendChild(span);
      const charW = span.getBoundingClientRect().width / 40;
      el.removeChild(span);
      const w = el.clientWidth;
      if (charW > 0 && w > 0) {
        // Subtract the label + nut columns; leave 1 cell of slack.
        setMaxCols(Math.max(8, Math.floor(w / charW) - padCols - 1));
        setCharW(charW);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fontSize, padCols]);

  const systems = splitSystems(lines);
  const placed = chords ? placeChords(chords, systems) : null;

  // Flatten systems × wrap-ranges into vertically stacked sub-systems.
  // Ranges are computed PER SYSTEM: the parser can pack systems of different
  // widths into one block, and ranges derived from the widest system would
  // slice past the end of a narrower one — rendering rows of bare string
  // labels with no content (empty "ghost" systems on narrow screens).
  const renderSystems: {
    sysIndex: number;
    sysLines: ParsedLine[];
    ranges: [number, number][];
    repeat?: number;
  }[] = systems.map((sysLines, si) => {
    const sysL = Math.max(...sysLines.map((l) => l.content.length));
    const ranges = (maxCols === null ? [[0, sysL] as [number, number]] : wrapRanges(sysLines, maxCols))
      // Defensive: drop slices with no glyphs on any string (empty system).
      .filter(([s, e]) => !sysLines.every((l) => l.content.slice(s, e).trim() === ""));
    // A repeat marker applies to the SYSTEM: sources write it on every string
    // line (or just one) — surfaced once above the system so a wrapped system
    // on mobile reads as "the whole excerpt × N".
    const reps = sysLines.map((l) => l.repeat).filter((n): n is number => n !== undefined);
    const repeat = reps.length > 0 && reps.every((v) => v === reps[0]) ? reps[0] : undefined;
    return { sysIndex: si, sysLines, ranges, repeat };
  }).filter((s) => s.ranges.length > 0);

  // Playback cursor: which system / content column the current step is at.
  let cur: { sys: number; col: number; barInBlock: number } | null = null;
  if (cursor) {
    let n = barOffset;
    systems.forEach((sysLines, si) => {
      const bars = systemBars(sysLines);
      const k = cursor.bar - n;
      if (!cur && k >= 0 && k < bars.length) {
        cur = { sys: si, col: sysLines[0].cols?.[k * cursor.per + cursor.step] ?? stepColumn(sysLines, bars[k], cursor.step, cursor.per), barInBlock: cursor.bar - barOffset };
      }
      n += bars.length;
    });
  }
  // Bars per system with their number in the whole tab, for the loop.
  const numbered: { bar: number; a: number; b: number }[][] = [];
  if (loop?.range || loop?.onPick) {
    let n = barOffset;
    for (const sysLines of systems) numbered.push(systemBars(sysLines).map(([a, b]) => ({ bar: n++, a, b })));
  }
  const curNow = cur as { sys: number; col: number; barInBlock: number } | null;
  // The wrapped line under the cursor: a whole tab may be one long system.
  const activeSlice = curNow
    ? renderSystems.find((r) => r.sysIndex === curNow.sys && r.ranges.some(([a, b]) => curNow.col >= a && curNow.col < b))?.ranges.findIndex(([a, b]) => curNow.col >= a && curNow.col < b)
    : undefined;
  const activeKey = curNow ? `${curNow.sys}:${activeSlice}` : "";
  useEffect(() => {
    // Follow the cursor down the page, one wrapped line at a time.
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeKey]);

  return (
    <div>
      {label && (
        <div style={{ fontSize: fontSize - 1, color: "var(--text-muted)", marginBottom: 4, fontFamily: "inherit" }}>
          {label}
        </div>
      )}
      <div ref={ref}>
        {renderSystems.map(({ sysIndex, sysLines, ranges, repeat }, si) => (
          <div
            key={si}
            style={{
              marginTop: si === 0 ? 0 : Math.round(rowH * 0.8),
              // A repeating system gets a bracket along its LEFT edge spanning
              // every wrapped slice, so on mobile the "×N" clearly covers the
              // whole excerpt, not just the last (or first) wrapped line. The
              // negative margin compensates border+padding, keeping the tab
              // grid aligned with non-repeated systems.
              ...(repeat !== undefined
                ? {
                    borderLeft: "2px solid color-mix(in srgb, var(--orange) 55%, transparent)",
                    paddingLeft: 8,
                    marginLeft: -10,
                  }
                : {}),
            }}
          >
            {repeat !== undefined && (
              <div style={{ lineHeight: `${rowH}px`, whiteSpace: "pre" }}>
                <span style={{ color: "var(--orange)", fontWeight: 700 }}>
                  ×{repeat} {repeat < 5 ? "рази" : "разів"}
                </span>
              </div>
            )}
            {ranges.map(([start, end], ri) => {
              const here = curNow && curNow.sys === sysIndex && curNow.col >= start && curNow.col < end;
              const inSlice = (placed?.[sysIndex] ?? []).filter((p) => p.col >= start && p.col < end);
              // Chord being played: the last one at or before the cursor in its bar.
              const lit = here ? inSlice.filter((p) => p.bar === curNow!.barInBlock && p.col <= curNow!.col).pop() : undefined;
              return (
                <div key={ri} ref={here ? activeRef : undefined} style={{ marginTop: ri === 0 ? 0 : Math.round(rowH * 0.8), position: "relative" }}>
                  {charW > 0 && (numbered[sysIndex] ?? []).filter((m) => m.a < end && m.b > start).map(({ bar, a, b }) => {
                    const on = !!loop?.range && bar >= loop.range[0] && bar <= loop.range[1];
                    if (!on && !loop?.onPick) return null;
                    const from = Math.max(a, start);
                    // Up to and over the bar line, so neighbours join up.
                    const to = Math.min(b + 1, end);
                    const box: CSSProperties = {
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: (padCols + from - start) * charW,
                      width: (to - from) * charW,
                      background: on ? "color-mix(in srgb, var(--orange) 14%, transparent)" : "transparent",
                    };
                    return loop?.onPick ? (
                      <button key={bar} type="button" data-tab-bar={bar + 1} aria-label={`Такт ${bar + 1}`} aria-pressed={on}
                        onClick={() => loop.onPick!(bar)}
                        className="hover:outline hover:outline-1 hover:outline-[var(--orange)]"
                        style={{ ...box, zIndex: 1, borderRadius: 4, cursor: "pointer" }} />
                    ) : (
                      <div key={bar} aria-hidden data-tab-loop={bar + 1} style={{ ...box, pointerEvents: "none" }} />
                    );
                  })}
                  {here && charW > 0 && (
                    <div
                      aria-hidden
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: (padCols + curNow!.col - start) * charW - (sysLines[0].cell ? 0 : 1),
                        width: sysLines[0].cell ? sysLines[0].cell * charW : charW + 2,
                        borderRadius: 3,
                        background: "color-mix(in srgb, var(--orange) 22%, transparent)",
                        boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--orange) 70%, transparent)",
                        pointerEvents: "none",
                      }}
                    />
                  )}
                  {inSlice.length > 0 && (
                    // Row stays at the tab's 400 weight so the padding spaces
                    // are exactly one tab cell wide; only chord names are bold.
                    <div style={{ whiteSpace: "pre", lineHeight: `${rowH}px`, color: "var(--orange)", position: "relative" }}>
                      {inSlice.map((p, pi) => {
                        const prev = inSlice[pi - 1];
                        const from = prev ? prev.col - start + prev.name.length : -padCols;
                        const name = (
                          <span style={{ fontWeight: 700, ...(p === lit ? { background: "var(--orange)", color: "var(--surface)", borderRadius: 3 } : {}) }}>
                            {p.name}
                          </span>
                        );
                        return (
                          <span key={pi}>
                            {" ".repeat(Math.max(prev ? 1 : 0, p.col - start - from))}
                            {wrapChord ? wrapChord(p.name, name) : name}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {sysLines.map((line, li) => line.cell ? (
                    <StepRow key={li} line={line} start={start} end={end} rowH={rowH} />
                  ) : (
                    <StringRow key={li} name={line.name} content={line.content.slice(start, end)} rowH={rowH} />
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TabView({
  tab,
  fontSize = 12,
  cursor = null,
  loop,
  showChords = true,
  songChords = [],
  wrapChord,
}: {
  tab: string;
  fontSize?: number;
  /** Step being played (bar counted across the whole tab), or null. */
  cursor?: TabCursor | null;
  /** Loop highlight and bar picking. */
  loop?: TabLoopView;
  /** Chord names over the bars. */
  showChords?: boolean;
  /** The song's chords: names detected from notes must be among them. */
  songChords?: string[];
  /** Wraps a chord name, e.g. with its diagram on hover. */
  wrapChord?: (name: string, node: ReactNode) => ReactNode;
  /** @deprecated kept for call-site compatibility; no longer used. */
  bg?: string;
}) {
  // A single section.tab may contain multiple blocks separated by blank lines
  const blocks = tab.split(/\n{2,}/);
  // Bars before each block, so the cursor's bar counts across the whole tab.
  const parsedBlocks = blocks.map((b) => parseTabBlock(b)).reduce<(ReturnType<typeof parseTabBlock> & { at: number })[]>((acc, p) => {
    const prev = acc[acc.length - 1];
    const at = prev ? prev.at + barsIn(prev.lines) : 0;
    acc.push({ ...p, at });
    return acc;
  }, []);
  const rowH = Math.round(fontSize * 1.5);

  return (
    <div
      style={{
        fontFamily: TAB_FONT,
        fontSizeAdjust: "none",
        fontSize: fontSize * TAB_SCALE,
        lineHeight: 1,
        fontWeight: 400,
        fontVariantNumeric: "tabular-nums",
        letterSpacing: 0,
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      {parsedBlocks.map(({ label, chords, lines, at }, bi) =>
        lines.length === 0 ? null : (
          <TabBlock key={bi} label={label} chords={showChords ? blockChords(chords, splitSystems(lines), songChords) : null} lines={lines} fontSize={fontSize} rowH={rowH}
            barOffset={at} cursor={cursor} loop={loop} wrapChord={wrapChord} />
        ),
      )}
    </div>
  );
}
