"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardPaste, Grid3x3, Play, Square, X } from "lucide-react";
import {
  STRING_NAMES,
  asciiToGrid,
  cellKey,
  findTabBlock,
  gridToAscii,
  parseTabText,
  stepsPerBar,
  type TabGrid,
} from "@/features/song/lib/tab-grid";
import { playGrid } from "@/features/song/lib/tab-audio";
import { detectBar, formatChordLine, parseBarField, parseChordLine, songChord, type BarNote } from "@/features/song/lib/tab-chords";
import { parseLyricsWithChords, TAB_TEMPO_RE } from "@/features/song/lib/parseLyrics";

// Common shapes, high e first; "x" = not played.
const SHAPES: Record<string, (number | "x")[]> = {
  Am: [0, 1, 2, 2, 0, "x"], C: [0, 1, 0, 2, 3, "x"], D: [2, 3, 2, 0, "x", "x"], Dm: [1, 3, 2, 0, "x", "x"],
  E: [0, 0, 1, 2, 2, 0], Em: [0, 0, 0, 2, 2, 0], G: [3, 0, 0, 0, 2, 3], A: [0, 2, 2, 2, 0, "x"],
  F: [1, 1, 2, 3, 3, 1], H7: [2, 0, 2, 1, 2, "x"],
};
const TECHNIQUES = [
  { t: "h", title: "Хамер-он" }, { t: "p", title: "Пул-оф" }, { t: "/", title: "Слайд вгору" },
  { t: "\\", title: "Слайд вниз" }, { t: "b", title: "Підтяжка" }, { t: "~", title: "Вібрато" },
];
const EMPTY: TabGrid = { beats: 4, step: 2, bars: 4, notes: {} };

/**
 * «Конструктор табу» next to the song text: a grid of six strings × steps of
 * the bar. Opens the tab block under the caret (or a blank one), and on
 * «Вставити» writes plain ASCII tab back into the text field.
 */
export function TabBuilder({ lyricsFieldName = "lyrics_with_chords", wholeField = false }: {
  lyricsFieldName?: string;
  /** The field holds one tab and nothing else (a draft under review): open that tab wherever the caret is. */
  wholeField?: boolean;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [g, setG] = useState<TabGrid>(EMPTY);
  const [sel, setSel] = useState({ c: 0, s: 0 });
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [bpm, setBpm] = useState(90);
  const [chord, setChord] = useState("Am");
  const [playCol, setPlayCol] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const [pasteBox, setPasteBox] = useState(false);
  // Chord field of each bar, as typed («Dm», «Dm, Bb»).
  const [barChords, setBarChords] = useState<string[]>([]);
  const [openStart, setOpenStart] = useState<number | null>(null);
  const [pasteNote, setPasteNote] = useState<{ ok: boolean; text: string } | null>(null);
  const typed = useRef({ v: "", at: 0 });
  const stopRef = useRef<(() => void) | null>(null);
  const bpmRef = useRef(90);
  useEffect(() => { bpmRef.current = bpm; }, [bpm]);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  const field = () =>
    (btnRef.current?.form?.elements.namedItem(lyricsFieldName) as HTMLTextAreaElement | null) ?? null;

  const per = stepsPerBar(g);
  const total = per * g.bars;
  const beatEvery = g.beats === 6 ? 3 * (g.step / 2) : g.step;

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setPlayCol(null);
  }, []);
  useEffect(() => stop, [stop]);

  const openBuilder = () => {
    const ta = field();
    const text = ta?.value ?? "";
    const caret = wholeField ? Math.max(0, text.search(/^[eBGDAE]\|/m)) : ta?.selectionStart ?? 0;
    const block = ta ? findTabBlock(text, caret) : null;
    const parsed = block ? asciiToGrid(text.slice(block.start, block.end)) : null;
    setG(parsed ?? EMPTY);
    setOpenStart(null);
    // A «♩=75» line right above the block is this tab's tempo: read it, and
    // take it into the range so «Замінити» rewrites it with the new tempo.
    let r = block && parsed ? block : null;
    if (r) {
      const before = text.slice(0, r.start).replace(/\r?\n$/, "");
      const prevLine = before.slice(before.lastIndexOf("\n") + 1);
      const m = prevLine.match(TAB_TEMPO_RE);
      if (m && before.length < r.start) {
        setBpm(Number(m[1]));
        r = { start: before.length - prevLine.length, end: r.end };
      }
    }
    // Same for the chord line above it («C#m B F#m G#»).
    let names: string[] = [];
    if (r && parsed) {
      const before = text.slice(0, r.start).replace(/\r?\n$/, "");
      const prevLine = before.slice(before.lastIndexOf("\n") + 1);
      const bars = before.length < r.start ? parseChordLine(prevLine) : null;
      if (bars && bars.length <= parsed.bars) {
        names = bars.map((b) => b.join(", "));
        r = { start: before.length - prevLine.length, end: r.end };
      }
    }
    setBarChords(names);
    setRange(r);
    setSel({ c: 0, s: 0 });
    setPasteBox(false);
    setPasteNote(null);
    setOpen(true);
  };

  /** Lay a text tab (copied from any source) onto the grid. */
  const applyText = (text: string) => {
    const r = parseTabText(text, { beats: g.beats });
    if (!r) {
      setPasteNote({ ok: false, text: "Не знайшов табу в тексті. Потрібні рядки на кшталт «e|--0--3--|» або «G|--2--|»." });
      return false;
    }
    stop();
    setG(r.grid);
    // A chord line and a tempo line copied along with the tab.
    const lines = text.split(/\r?\n/);
    const tempo = lines.map((l) => l.match(TAB_TEMPO_RE)).find(Boolean);
    if (tempo) setBpm(Number(tempo[1]));
    const bars = lines.map(parseChordLine).find(Boolean);
    setBarChords(bars ? bars.slice(0, r.grid.bars).map((b) => b.join(", ")) : []);
    setOpenStart(null);
    setSel({ c: 0, s: 0 });
    setPasteBox(false);
    const names = r.strings.map((i) => STRING_NAMES[i]).join(" ");
    setPasteNote({
      ok: true,
      text: `Розкладено: струни ${names} · тактів ${r.grid.bars} · крок 1/${r.grid.step * 4}${r.cut ? " · обрізано до 64 тактів" : ""}. Перевір ритм: у текстовому табі тривалостей немає.`,
    });
    return true;
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) { applyText(text); return; }
    } catch {
      // No clipboard permission (Safari, Firefox): fall back to a paste box.
    }
    setPasteBox(true);
  };

  const close = () => { stop(); setOpen(false); btnRef.current?.focus(); };

  const insert = () => {
    const ta = field();
    if (!ta) return close();
    // Tempo goes on its own line above the tab: the song page's player starts there.
    // The chord line, if any, goes above the tempo: the song page reads both.
    const chords = formatChordLine(Array.from({ length: g.bars }, (_, m) => parseBarField(barChords[m] ?? "") ?? []));
    const ascii = (chords ? chords + "\n" : "") + `♩=${bpm}\n` + gridToAscii(g);
    const v = ta.value;
    let next: string;
    let caret: number;
    if (range) {
      next = v.slice(0, range.start) + ascii + v.slice(range.end);
      caret = range.start + ascii.length;
    } else {
      // New block on its own lines at the caret.
      const at = ta.selectionStart ?? v.length;
      const before = v.slice(0, at);
      const after = v.slice(at);
      const pre = before && !before.endsWith("\n") ? "\n" : "";
      const post = after && !after.startsWith("\n") ? "\n" : "";
      next = before + pre + ascii + post + after;
      caret = (before + pre + ascii).length;
    }
    ta.value = next;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    close();
    ta.focus();
    ta.setSelectionRange(caret, caret);
  };

  const putCell = (v: string, c = sel.c, s = sel.s) =>
    setG((p) => {
      const notes = { ...p.notes };
      if (v) notes[cellKey(c, s)] = v; else delete notes[cellKey(c, s)];
      return { ...p, notes };
    });

  const move = (c: number, s: number) => {
    typed.current.v = "";
    setSel({ c: Math.max(0, Math.min(total - 1, c)), s: Math.max(0, Math.min(5, s)) });
  };

  useEffect(() => {
    if (!open) return;
    const el = gridRef.current?.querySelector<HTMLButtonElement>(`[data-c="${sel.c}"][data-s="${sel.s}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sel, open]);

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    const cur = g.notes[cellKey(sel.c, sel.s)];
    if (k === "ArrowRight") move(sel.c + 1, sel.s);
    else if (k === "ArrowLeft") move(sel.c - 1, sel.s);
    else if (k === "ArrowUp") move(sel.c, sel.s - 1);
    else if (k === "ArrowDown") move(sel.c, sel.s + 1);
    else if (k === "Delete" || k === "Backspace") putCell("");
    else if (k === "Escape") close();
    else if (/^[0-9]$/.test(k)) {
      // Two digits within 0.7 s make one fret (12); otherwise a new number.
      const now = Date.now();
      const t = typed.current;
      t.v = t.v && now - t.at < 700 && Number(t.v + k) <= 24 ? t.v + k : k;
      t.at = now;
      putCell(t.v);
    } else if (/^[hpb/\\~]$/.test(k) && cur && /^\d+$/.test(cur)) {
      putCell(cur + k);
      move(sel.c + 1, sel.s);
    } else if (k === "x" || k === "X") putCell("x");
    else return;
    e.preventDefault();
  };

  const setOpt = (patch: Partial<TabGrid>) => {
    if (patch.bars !== undefined && openStart !== null && openStart >= patch.bars) setOpenStart(null);
    setG((p) => {
      const n = { ...p, ...patch };
      const max = stepsPerBar(n) * n.bars;
      const notes = Object.fromEntries(Object.entries(n.notes).filter(([k]) => Number(k.split(":")[0]) < max));
      const repeats = (n.repeats ?? []).filter((r) => r[1] < n.bars);
      return { ...n, notes, repeats };
    });
  };

  // Repeats. «|:» marks a pending start (openStart), «:|» on the same or a later
  // bar closes the loop and replaces any it overlaps. A lit button is a toggle:
  // pressing it again removes that loop (or cancels the pending start).
  const selBar = Math.floor(sel.c / per);
  const loops = g.repeats ?? [];
  const repStart = (m: number) => openStart === m || loops.some((r) => r[0] === m);
  const repEnd = (m: number) => loops.some((r) => r[1] === m);
  const canEnd = openStart !== null ? selBar >= openStart : repEnd(selBar);
  const removeLoop = (at: 0 | 1, bar: number) =>
    setG((p) => ({ ...p, repeats: (p.repeats ?? []).filter((r) => r[at] !== bar) }));
  const toggleStart = () => {
    if (openStart === selBar) setOpenStart(null);
    else if (loops.some((r) => r[0] === selBar)) removeLoop(0, selBar);
    else setOpenStart(selBar);
  };
  const toggleEnd = () => {
    if (openStart === null) return removeLoop(1, selBar);
    if (selBar < openStart) return;
    const range: [number, number] = [openStart, selBar];
    setG((p) => ({
      ...p,
      repeats: [...(p.repeats ?? []).filter((r) => r[1] < range[0] || r[0] > range[1]), range].sort((x, y) => x[0] - y[0]),
    }));
    setOpenStart(null);
  };

  const badChord = Array.from({ length: g.bars }, (_, m) => m).find((m) => parseBarField(barChords[m] ?? "") === null);
  const setBarChord = (m: number, v: string) =>
    setBarChords((p) => Array.from({ length: Math.max(p.length, m + 1) }, (_, i) => (i === m ? v : p[i] ?? "")));
  /** Fills empty chord fields with names detected from the bar's notes. */
  const suggestChords = () => {
    const notes: BarNote[][] = Array.from({ length: g.bars }, () => []);
    for (const [k, v] of Object.entries(g.notes)) {
      const [c, s] = k.split(":").map(Number);
      const fret = parseInt(v, 10);
      if (!Number.isNaN(fret) && c < total) notes[Math.floor(c / per)].push({ midi: [64, 59, 55, 50, 45, 40][s] + fret, at: (c % per) / per });
    }
    // Names the way this song writes them (Bb rather than A#).
    const used = parseLyricsWithChords(field()?.value ?? "").chords;
    let found = 0;
    const next = notes.map((ns, m) => {
      const typedIn = (barChords[m] ?? "").trim();
      if (typedIn) return typedIn;
      const names = [...new Set(detectBar(ns).map((n) => songChord(n, used) ?? n))];
      if (names.length) found++;
      return names.join(", ");
    });
    setBarChords(next);
    setPasteNote(found
      ? { ok: true, text: `Підказано акорди для тактів: ${found}. Перевір їх на слух.` }
      : { ok: false, text: "Не вдалося визначити акорди за нотами. Впиши їх у поля над тактами." });
  };

  const strum = () =>
    setG((p) => {
      const notes = { ...p.notes };
      SHAPES[chord].forEach((f, s) => {
        if (f === "x") delete notes[cellKey(sel.c, s)]; else notes[cellKey(sel.c, s)] = String(f);
      });
      return { ...p, notes };
    });

  const arpeggio = () =>
    setG((p) => {
      const sh = SHAPES[chord];
      const n = stepsPerBar(p);
      const start = Math.floor(sel.c / n) * n;
      const bass = sh[5] !== "x" ? 5 : 4;
      const order = [bass, 2, 1, 0, 1, 2];
      const notes = { ...p.notes };
      for (let i = 0; i < n; i++) for (let s = 0; s < 6; s++) delete notes[cellKey(start + i, s)];
      for (let i = 0; i < n; i++) {
        const s = order[i % order.length];
        if (sh[s] !== "x") notes[cellKey(start + i, s)] = String(sh[s]);
      }
      return { ...p, notes };
    });

  const togglePlay = () => {
    if (stopRef.current) return stop();
    stopRef.current = playGrid(g, () => bpmRef.current, setPlayCol, { loop: true });
    if (stopRef.current) setPlayCol(0); // «Стоп» right away, also while the recordings load
  };

  const cellSize = 32;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openBuilder}
        className={wholeField ? "te-pill-btn inline-flex items-center gap-1.5 px-4 text-xs font-bold" : "te-pressable inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold"}
        style={wholeField ? { minHeight: 44, color: "var(--orange)" } : { borderRadius: "0.75rem", color: "var(--orange)" }}
        title={wholeField ? undefined : "Таб під курсором відкриється для правки; інакше вставиться новий"}
      >
        <Grid3x3 size={13} /> {wholeField ? "Редагувати в конструкторі" : "Конструктор табу"}
      </button>

      {mounted && open && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={close}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Конструктор табу"
            className="te-surface w-full max-w-5xl p-4 sm:p-6 relative max-h-[95vh] overflow-y-auto"
            style={{ borderRadius: "1.5rem" }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={close}
              aria-label="Закрити"
              className="te-icon-btn"
              style={{ position: "absolute", top: 14, right: 14, width: 32, height: 32, color: "var(--text-muted)" }}
            >
              <X size={16} />
            </button>
            <h3 className="text-base font-bold pr-10" style={{ color: "var(--text)" }}>
              Конструктор табу {range ? "· правка табу з тексту" : "· новий таб"}
            </h3>
            <p className="text-xs mt-1 mb-3" style={{ color: "var(--text-muted)" }}>
              Клітинка — крок такту. Клацни й набери лад цифрами; стрілки, Delete, h p / \ b ~ x. Таб з іншого сайту — «Вставити з буфера» або Cmd/Ctrl+V на сітці.
            </p>

            <div className="flex flex-wrap items-center gap-3 text-xs mb-3" style={{ color: "var(--text-muted)" }}>
              <label className="flex items-center gap-1.5">Розмір
                <select className="field-input py-1" value={g.beats} onChange={(e) => setOpt({ beats: Number(e.target.value) as TabGrid["beats"] })}>
                  <option value={4}>4/4</option><option value={3}>3/4</option><option value={6}>6/8</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">Крок
                <select className="field-input py-1" value={g.step} onChange={(e) => setOpt({ step: Number(e.target.value) as TabGrid["step"] })}>
                  <option value={2}>1/8</option><option value={4}>1/16</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">Тактів
                <input className="field-input py-1 w-16" type="number" min={1} max={64} value={g.bars}
                  onChange={(e) => setOpt({ bars: Math.max(1, Math.min(64, Number(e.target.value) || 1)) })} />
              </label>
              <label className="flex items-center gap-1.5">Темп
                <input className="field-input py-1 w-16" type="number" min={40} max={240} value={bpm}
                  onChange={(e) => setBpm(Math.max(40, Math.min(240, Number(e.target.value) || 90)))} />
              </label>
              <button type="button" onClick={togglePlay} className="te-pressable inline-flex items-center gap-1.5 px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--orange)" }}>
                {playCol !== null ? <><Square size={12} /> Стоп</> : <><Play size={12} /> Відтворити</>}
              </button>
              <button type="button" onClick={() => void pasteFromClipboard()} title="Таб у текстовому вигляді з будь-якого джерела; можна й не всі струни, якщо вони підписані" className="te-pressable inline-flex items-center gap-1.5 px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--text)" }}>
                <ClipboardPaste size={12} /> Вставити з буфера
              </button>
            </div>

            {pasteBox && (
              <textarea
                autoFocus
                rows={6}
                className="field-input w-full font-mono text-xs mb-3"
                placeholder={"Встав сюди таб (Cmd/Ctrl+V), наприклад:\nG|-----0-----0---|\nD|---2-----2-----|\nA|-0-----0-------|"}
                onPaste={(e) => { e.stopPropagation(); const t = e.clipboardData.getData("text"); if (t && applyText(t)) e.preventDefault(); }}
              />
            )}
            {pasteNote && (
              <p className="text-xs mb-3" role="status" style={{ color: pasteNote.ok ? "var(--text-muted)" : "var(--orange)" }}>{pasteNote.text}</p>
            )}

            <div ref={gridRef} className="te-inset overflow-x-auto p-3" style={{ borderRadius: "1rem" }} onKeyDown={onKey}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t) { e.preventDefault(); applyText(t); } }}>
              <div className="flex font-mono text-sm font-bold" style={{ width: "max-content" }}>
                <div className="grid mr-1.5" style={{ gridTemplateRows: `30px 20px repeat(6, ${cellSize}px)`, color: "var(--text-muted)" }}>
                  <div />
                  <div />
                  {STRING_NAMES.map((n) => <div key={n} className="flex items-center justify-end pr-1">{n}</div>)}
                </div>
                {Array.from({ length: g.bars }, (_, m) => (
                  <div key={m} style={{
                    borderLeft: repStart(m) ? "4px double var(--orange)" : "2px solid var(--text-muted)",
                    borderRight: repEnd(m) ? "4px double var(--orange)" : m === g.bars - 1 ? "2px solid var(--text-muted)" : undefined,
                  }}>
                    <input
                      value={barChords[m] ?? ""}
                      onChange={(e) => setBarChord(m, e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      onPaste={(e) => e.stopPropagation()}
                      placeholder="Акорд"
                      aria-label={`Акорд такту ${m + 1}`}
                      aria-invalid={parseBarField(barChords[m] ?? "") === null}
                      title="Один акорд на такт або два через кому: Dm, Bb"
                      className="block bg-transparent px-2 text-sm font-bold outline-none focus-visible:ring-1 focus-visible:ring-[var(--orange)] rounded-md"
                      style={{ height: 30, width: 140, color: parseBarField(barChords[m] ?? "") === null ? "#e5484d" : "var(--orange)" }}
                    />
                    <div className="flex">
                    {Array.from({ length: per }, (_, i) => {
                      const c = m * per + i;
                      const beat = i % beatEvery === 0;
                      return (
                        <div key={c} className="grid" style={{ gridTemplateRows: `20px repeat(6, ${cellSize}px)`, width: cellSize, background: beat ? "color-mix(in srgb, var(--text) 6%, transparent)" : undefined }}>
                          <div className="flex items-center justify-center text-[10px] font-normal" style={{ color: playCol === c ? "var(--orange)" : "var(--text-muted)" }}>
                            {beat ? i / beatEvery + 1 : ""}
                          </div>
                          {STRING_NAMES.map((name, s) => {
                            const v = g.notes[cellKey(c, s)] ?? "";
                            const on = sel.c === c && sel.s === s;
                            return (
                              <button
                                key={s}
                                type="button"
                                data-c={c}
                                data-s={s}
                                tabIndex={on ? 0 : -1}
                                aria-label={`Такт ${m + 1}, крок ${i + 1}, струна ${name}${v ? `, лад ${v}` : ""}`}
                                onClick={() => move(c, s)}
                                className="relative flex items-center justify-center rounded-md"
                                style={{ boxShadow: on ? "inset 0 0 0 2px var(--orange)" : undefined }}
                              >
                                <span aria-hidden className="absolute left-0 right-0 top-1/2 h-px" style={{ background: playCol === c ? "var(--orange)" : "color-mix(in srgb, var(--text) 30%, transparent)" }} />
                                {v && <span className="relative px-0.5 rounded" style={{ background: "var(--surface)", color: "var(--text)" }}>{v}</span>}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 mt-3 text-xs font-mono">
              {Array.from({ length: 16 }, (_, f) => (
                <button key={f} type="button" className="te-pressable px-2.5 py-1.5 font-bold" style={{ borderRadius: "0.6rem", color: "var(--text)", minWidth: 36 }}
                  onClick={() => { putCell(String(f)); move(sel.c + 1, sel.s); }}>{f}</button>
              ))}
              {TECHNIQUES.map(({ t, title }) => (
                <button key={t} type="button" title={title} className="te-pressable px-2.5 py-1.5 font-bold" style={{ borderRadius: "0.6rem", color: "var(--orange)", minWidth: 36 }}
                  onClick={() => { const cur = g.notes[cellKey(sel.c, sel.s)]; if (cur && /^\d+$/.test(cur)) putCell(cur + t); }}>{t}</button>
              ))}
              <button type="button" title="Приглушена струна" className="te-pressable px-2.5 py-1.5 font-bold" style={{ borderRadius: "0.6rem", color: "var(--text)", minWidth: 36 }} onClick={() => putCell("x")}>x</button>
              <button type="button" className="te-pressable px-2.5 py-1.5 font-bold" style={{ borderRadius: "0.6rem", color: "var(--text-muted)" }} onClick={() => putCell("")}>Стерти</button>
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-3 text-xs" style={{ color: "var(--text-muted)" }}>
              Акорд:
              <select className="field-input py-1" value={chord} onChange={(e) => setChord(e.target.value)}>
                {Object.keys(SHAPES).map((n) => <option key={n}>{n}</option>)}
              </select>
              <button type="button" onClick={strum} className="te-pressable px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--text)" }}>Удар у колонку</button>
              <button type="button" onClick={arpeggio} className="te-pressable px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--text)" }}>Перебір на такт</button>
              <button type="button" onClick={suggestChords} title="Визначити акорди тактів за нотами; заповнені поля не змінюються" className="te-pressable px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--text)" }}>Підказати акорди</button>
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-3 text-xs" style={{ color: "var(--text-muted)" }}>
              Повтор ×2, такт {selBar + 1}:
              <button type="button" onClick={toggleStart} aria-pressed={repStart(selBar)} title={repStart(selBar) ? "Прибрати цей повтор" : "Початок повтору перед цим тактом"} className="te-pressable px-3 py-1.5 font-bold font-mono" style={{ borderRadius: "0.75rem", color: repStart(selBar) ? "var(--orange)" : "var(--text)" }}>|: початок</button>
              <button type="button" onClick={toggleEnd} disabled={!canEnd} aria-pressed={repEnd(selBar)} title={openStart === null && repEnd(selBar) ? "Прибрати цей повтор" : "Кінець повтору після цього такту"} className="te-pressable px-3 py-1.5 font-bold font-mono disabled:opacity-40" style={{ borderRadius: "0.75rem", color: repEnd(selBar) ? "var(--orange)" : "var(--text)" }}>кінець :|</button>
              {loops.map(([a, b]) => (
                <button key={a} type="button" onClick={() => removeLoop(0, a)} title="Прибрати цей повтор" aria-label={`Прибрати повтор: такти ${a + 1}–${b + 1}`} className="te-pressable inline-flex items-center gap-1.5 px-3 py-1.5 font-bold" style={{ borderRadius: "0.75rem", color: "var(--orange)" }}>
                  {a === b ? `Такт ${a + 1}` : `Такти ${a + 1}–${b + 1}`} <X size={12} />
                </button>
              ))}
              <span role="status">
                {openStart !== null
                  ? `Початок — такт ${openStart + 1}. Обери останній такт і натисни «кінець :|».`
                  : loops.length === 0 ? "Обери перший такт і натисни «|: початок»." : ""}
              </span>
            </div>

            <pre className="te-inset mt-3 p-3 text-xs overflow-x-auto" style={{ borderRadius: "1rem", color: "var(--text)" }}>{gridToAscii(g)}</pre>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-3">
              {badChord !== undefined && (
                <span role="alert" className="text-xs" style={{ color: "#e5484d" }}>
                  Такт {badChord + 1}: не схоже на акорд. Приклад: Dm або Dm, Bb
                </span>
              )}
              <button type="button" onClick={close} className="px-4 py-2.5 text-sm font-bold" style={{ color: "var(--text-muted)" }}>Скасувати</button>
              <button type="button" onClick={insert} disabled={badChord !== undefined} className="te-pill-btn px-5 py-2.5 text-sm font-bold disabled:opacity-40">
                {wholeField ? "Застосувати правки" : range ? "Замінити таб у тексті" : "Вставити в текст"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
