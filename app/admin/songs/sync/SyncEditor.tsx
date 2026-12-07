"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Trash2, Check, Youtube, BetweenVerticalStart } from "lucide-react";
import { TeButton } from "@/shared/components/TeButton";
import type { SongSection } from "@/features/song/types";
import type { LineSync } from "@/features/song/lib/lineSync";
import { extractYoutubeId } from "@/features/song/lib/youtube";
import { saveLineSync } from "@/features/song/actions/admin";

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Props {
  variantId: string;
  songSlug: string;
  sections: SongSection[];
  initial: LineSync | null;
  defaultVideoId: string;
  verified: boolean;
  canSave: boolean;
}

const BEATS_PER_BAR = 4;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Beat times: 4 per bar, interpolated between bar starts. */
function beatsFromBars(bars: number[], barLength: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const len = i + 1 < bars.length ? bars[i + 1] - bars[i] : barLength;
    for (let b = 0; b < BEATS_PER_BAR; b++) out.push(bars[i] + (len * b) / BEATS_PER_BAR);
  }
  return out;
}

function nearest(beats: number[], t: number): number {
  let best = 0;
  for (let i = 1; i < beats.length; i++) {
    if (Math.abs(beats[i] - t) < Math.abs(beats[best] - t)) best = i;
  }
  return best;
}

/** "Bbmaj7/D" → { root: "Bb", type: "maj7", bass: "D" }. */
function splitChord(chord: string): { root: string; type: string; bass: string } {
  const m = chord.match(/^([A-H][#b]?)([^/]*)(?:\/(.+))?$/);
  return m ? { root: m[1], type: m[2], bass: m[3] ?? "" } : { root: chord, type: "", bass: "" };
}

function uniformBars(bpm: number, offset: number, duration: number): number[] {
  const bar = (60 / bpm) * BEATS_PER_BAR;
  const bars: number[] = [];
  for (let t = offset; t < duration; t += bar) bars.push(r2(t));
  return bars;
}

function Btn({ children, onClick, disabled, primary, title }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; primary?: boolean; title?: string;
}) {
  return (
    <TeButton
      shape="pill"
      size="sm"
      tone={primary ? "orange" : "default"}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="px-3 text-xs font-bold whitespace-nowrap"
      style={primary ? { background: "var(--orange)", color: "#fff" } : undefined}
    >
      {children}
    </TeButton>
  );
}

/** Labelled input in the app's inset field style, so it reads as editable. */
function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="text-[11px] font-bold" style={{ color: "var(--text-muted)" }}>{label}</span>
      <div className="te-inset px-3 py-2 mt-1 flex items-center gap-2" style={{ borderRadius: "0.75rem" }}>{children}</div>
      {hint && <span className="block text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{hint}</span>}
    </label>
  );
}

export function SyncEditor({ variantId, songSlug, sections, initial, defaultVideoId, canSave }: Props) {
  // ── State ────────────────────────────────────────────────────────────────
  const [videoInput, setVideoInput] = useState(initial?.videoId ?? defaultVideoId);
  const videoId = extractYoutubeId(videoInput) ?? "";
  const initBpm = initial?.edit?.bpm ?? (initial?.grid ? r2((60 * BEATS_PER_BAR) / initial.grid.barLength) : 120);
  const [bpm, setBpm] = useState(initBpm);
  const [offset, setOffset] = useState(initial?.edit?.offset ?? initial?.grid?.bars[0] ?? 0);
  const [bars, setBars] = useState<number[]>(initial?.grid?.bars ?? []);
  const barLength = (60 / bpm) * BEATS_PER_BAR;
  const beats = useMemo(() => beatsFromBars(bars, barLength), [bars, barLength]);
  const [cells, setCells] = useState<Record<number, string>>(() => {
    const out: Record<number, string> = {};
    if (initial?.grid) {
      const b = beatsFromBars(initial.grid.bars, initial.grid.barLength);
      for (const [t, chord] of initial.grid.chords) out[nearest(b, t)] = chord;
    }
    return out;
  });
  const [lines, setLines] = useState<Record<string, number>>(initial?.lines ?? {});
  const [selected, setSelected] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [lrc, setLrc] = useState("");
  // Cell popup (Chordify-style): actions, or the Root / Type / Bass editor.
  const [popup, setPopup] = useState<{ i: number; edit: boolean } | null>(null);
  const [draft, setDraft] = useState({ root: "", type: "", bass: "" });
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  // ── Song text helpers ────────────────────────────────────────────────────
  const allLines = useMemo(
    () =>
      sections.flatMap((sec, si) =>
        sec.lines.map((l, li) => ({
          key: `${si}.${li}`,
          line: l,
          sung: l.lyrics.trim().length > 0 && !l.inlineChords && l.chords.length + l.lyrics.length > 0,
        })),
      ),
    [sections],
  );
  const sungLines = useMemo(() => allLines.filter((l) => l.sung), [allLines]);
  const songChords = useMemo(() => {
    const seen = new Set<string>();
    for (const l of allLines) for (const c of l.line.chords) seen.add(c.chord);
    return [...seen];
  }, [allLines]);

  // ── Player ───────────────────────────────────────────────────────────────
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  useEffect(() => {
    if (!videoId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const holder = mountRef.current;
    const init = () => {
      if (cancelled || !holder) return;
      const el = document.createElement("div");
      holder.replaceChildren(el);
      playerRef.current = new (window as any).YT.Player(el, {
        videoId,
        host: "https://www.youtube-nocookie.com",
        width: "100%",
        height: "100%",
        playerVars: { rel: 0, playsinline: 1, origin: window.location.origin },
      });
      poll = setInterval(() => {
        const t = playerRef.current?.getCurrentTime?.();
        if (typeof t === "number") setTime(t);
      }, 100);
    };
    const tryInit = () => {
      if (cancelled) return;
      if ((window as any).YT?.Player) return init();
      if (!document.getElementById("yt-api-script")) {
        const s = document.createElement("script");
        s.id = "yt-api-script";
        s.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(s);
      }
      timer = setTimeout(tryInit, 100);
    };
    tryInit();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      try { playerRef.current?.destroy?.(); } catch {}
      playerRef.current = null;
    };
  }, [videoId]);

  const now = () => (playerRef.current?.getCurrentTime?.() as number | undefined) ?? 0;
  const seek = (t: number) => playerRef.current?.seekTo?.(Math.max(0, t), true);

  // ── Grid operations ──────────────────────────────────────────────────────
  /** Replace bars, keeping every chord at (about) the same time. */
  const rebuild = useCallback(
    (nextBars: number[], nextBarLength: number) => {
      const nextBeats = beatsFromBars(nextBars, nextBarLength);
      const moved: Record<number, string> = {};
      for (const [i, chord] of Object.entries(cells)) {
        const t = beats[Number(i)];
        if (t !== undefined && nextBeats.length) moved[nearest(nextBeats, t)] = chord;
      }
      setBars(nextBars);
      setCells(moved);
      setSelected(null);
    },
    [beats, cells],
  );

  const buildGrid = () => {
    const duration = (playerRef.current?.getDuration?.() as number | undefined) || 300;
    rebuild(uniformBars(bpm, offset, duration), (60 / bpm) * BEATS_PER_BAR);
    setMsg("Сітку побудовано з темпу й першої долі.");
  };

  /** Move every chord one cell left (−1, earlier) or right (+1, later);
   *  the beat grid itself stays on the recording. */
  const shiftChords = (dir: 1 | -1) =>
    setCells((prev) => {
      const next: Record<number, string> = {};
      for (const [i, chord] of Object.entries(prev)) {
        const j = Number(i) + dir;
        if (j >= 0 && j < beats.length) next[j] = chord;
      }
      return next;
    });

  /** Move one chord a cell left/right (overwrites the neighbour). */
  const moveChord = (i: number, dir: 1 | -1) => {
    const j = i + dir;
    if (j < 0 || j >= beats.length || !cells[i]) return;
    setCells((prev) => {
      const next = { ...prev };
      next[j] = prev[i];
      delete next[i];
      return next;
    });
    setSelected(j);
    setPopup((p) => (p ? { ...p, i: j } : p));
  };

  /** Insert an empty beat at `i`: this chord and everything after it move right. */
  const insertBeat = (i: number) =>
    setCells((prev) => {
      const next: Record<number, string> = {};
      for (const [k, chord] of Object.entries(prev)) {
        const n = Number(k);
        const j = n >= i ? n + 1 : n;
        if (j < beats.length) next[j] = chord;
      }
      return next;
    });

  const openPopup = (i: number) => {
    setSelected(i);
    seek(beats[i]);
    setPopup({ i, edit: false });
  };
  const startEdit = (i: number) => {
    setDraft(splitChord(cells[i] ?? ""));
    setPopup({ i, edit: true });
  };
  const commitEdit = () => {
    if (!popup) return;
    const root = draft.root.trim();
    setCell(popup.i, root ? `${root}${draft.type.trim()}${draft.bass.trim() ? `/${draft.bass.trim()}` : ""}` : null);
    setPopup({ i: popup.i, edit: false });
  };

  const taps = useRef<number[]>([]);
  const tapTempo = () => {
    const t = performance.now();
    const list = taps.current;
    if (list.length && t - list[list.length - 1] > 2500) list.length = 0;
    list.push(t);
    if (list.length >= 4) {
      const span = (list[list.length - 1] - list[0]) / (list.length - 1);
      setBpm(Math.round((60000 / span) * 10) / 10);
    }
  };

  const firstBeatNow = () => {
    const bar = (60 / bpm) * BEATS_PER_BAR;
    setOffset(r2(now() % bar));
  };

  const setCell = (i: number, chord: string | null) =>
    setCells((prev) => {
      const next = { ...prev };
      if (chord) next[i] = chord;
      else delete next[i];
      return next;
    });

  // ── Line times ───────────────────────────────────────────────────────────
  const applyLrc = () => {
    const stamps: number[] = [];
    for (const row of lrc.split("\n")) {
      const m = row.match(/^\s*\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
      if (m && m[3].trim()) stamps.push(r2(Number(m[1]) * 60 + Number(m[2])));
    }
    if (!stamps.length) return setMsg("У вставленому тексті немає рядків із часом [мм:сс.xx].");
    const next: Record<string, number> = {};
    sungLines.slice(0, stamps.length).forEach((l, i) => { next[l.key] = stamps[i]; });
    setLines(next);
    setMsg(
      stamps.length === sungLines.length
        ? `Час прив'язано до всіх ${stamps.length} рядків.`
        : `Увага: у LRC ${stamps.length} рядків, у тексті ${sungLines.length}. Прив'язано перші ${Math.min(stamps.length, sungLines.length)} по порядку — перевірте.`,
    );
  };

  const nextUntimed = sungLines.find((l) => lines[l.key] === undefined);
  const tapLine = useCallback(() => {
    if (!nextUntimed) return;
    const t = r2(now());
    setLines((prev) => ({ ...prev, [nextUntimed.key]: t }));
  }, [nextUntimed]);

  const nudgeLines = (d: number) =>
    setLines((prev) => Object.fromEntries(Object.entries(prev).map(([k, t]) => [k, r2(Math.max(0, t + d))])));

  // ── Chords from the verified text → grid ─────────────────────────────────
  const autoFill = () => {
    if (!beats.length) return setMsg("Спершу побудуйте сітку.");
    const timed = sungLines.filter((l) => lines[l.key] !== undefined);
    if (!timed.length) return setMsg("Спершу задайте час рядків (LRC або тап).");
    const next: Record<number, string> = {};
    let last = -1;
    const place = (t: number, chord: string) => {
      // Chords change on the bar or half-bar: snap to an even beat.
      let i = nearest(beats, t);
      if (i % 2 === 1) i = Math.abs(beats[i - 1] - t) <= Math.abs((beats[i + 1] ?? Infinity) - t) ? i - 1 : i + 1;
      if (i <= last) i = last + 2;
      if (i < beats.length) { next[i] = chord; last = i; }
    };
    let ti = 0;
    for (const l of allLines) {
      if (!l.line.chords.length) continue;
      if (l.sung && lines[l.key] !== undefined) {
        const t0 = lines[l.key];
        while (ti < timed.length && timed[ti].key !== l.key) ti++;
        const t1 = timed[ti + 1] ? lines[timed[ti + 1].key] : t0 + 2 * barLength;
        const span = Math.min(t1 - t0, 4 * barLength);
        const len = Math.max(l.line.lyrics.length, ...l.line.chords.map((c) => c.col + 1));
        for (const c of [...l.line.chords].sort((a, b) => a.col - b.col)) {
          place(t0 + (Math.max(0, c.col - l.line.lyricsCol) / len) * span, c.chord);
        }
      } else if (!l.sung) {
        // Instrumental row: one chord per bar right after what's placed.
        for (const c of [...l.line.chords].sort((a, b) => a.col - b.col)) {
          const start = last < 0 ? 0 : (Math.floor(last / BEATS_PER_BAR) + 1) * BEATS_PER_BAR;
          if (start < beats.length) { next[start] = c.chord; last = start; }
        }
      }
    }
    setCells(next);
    setMsg(`Розкладено ${Object.keys(next).length} акордів з тексту. Програші й повтори перевірте вручну.`);
  };

  // ── Keyboard ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "Escape") { setPopup(null); return; }
      if (e.code === "Enter") { e.preventDefault(); tapLine(); return; }
      if (selected === null) return;
      if (e.code === "Backspace" || e.code === "Delete") { e.preventDefault(); setCell(selected, null); }
      if (e.code === "ArrowRight") { e.preventDefault(); setSelected(Math.min(beats.length - 1, selected + 1)); setPopup(null); }
      if (e.code === "ArrowLeft") { e.preventDefault(); setSelected(Math.max(0, selected - 1)); setPopup(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, beats.length, tapLine]);

  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!popup) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[data-cell-popup], [data-cell]")) setPopup(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [popup]);

  // ── Save ─────────────────────────────────────────────────────────────────
  const build = (): LineSync => ({
    videoId,
    source: "admin",
    edit: { bpm, offset },
    lines,
    grid: {
      bars,
      barLength: r2(barLength),
      chords: Object.entries(cells)
        .map(([i, chord]) => [r2(beats[Number(i)]), chord] as [number, string])
        .filter(([t]) => Number.isFinite(t))
        .sort((a, b) => a[0] - b[0]),
    },
  });

  const save = async (clear = false) => {
    if (!clear && !videoId) return setMsg("Вкажіть відео.");
    setSaving(true);
    const res = await saveLineSync(variantId, clear ? "" : JSON.stringify(build()));
    setSaving(false);
    setMsg(res.ok ? (clear ? "Синхронізацію прибрано." : "Збережено.") : `Помилка: ${res.error}`);
  };

  // ── Render ───────────────────────────────────────────────────────────────
  let cur = -1;
  for (let i = 0; i < beats.length; i++) {
    if (beats[i] <= time + 0.05) cur = i;
    else break;
  }
  const lineStarts = useMemo(() => {
    const map: Record<number, string> = {};
    if (!beats.length) return map;
    for (const l of sungLines) {
      const t = lines[l.key];
      if (t !== undefined) map[nearest(beats, t)] = l.line.lyrics;
    }
    return map;
  }, [beats, lines, sungLines]);

  const rows: number[][] = [];
  for (let i = 0; i < beats.length; i += 16) rows.push(Array.from({ length: Math.min(16, beats.length - i) }, (_, k) => i + k));

  const card = "te-surface rounded-2xl p-4 space-y-3";
  const label = "text-[10px] font-bold tracking-widest uppercase";
  const timedCount = sungLines.filter((l) => lines[l.key] !== undefined).length;
  const iconBtn = "w-7 h-7 flex items-center justify-center rounded-md disabled:opacity-30";

  const popupChord = popup ? cells[popup.i] : undefined;

  return (
    <div className="space-y-4" style={{ color: "var(--text)" }}>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <div className={label} style={{ color: "var(--text-muted)" }}>1. Офіційний запис</div>
          <Field
            label="Посилання на відео YouTube"
            hint="Лише офіційний канал артиста або YouTube Music. Не кавер і не розбір."
          >
            <Youtube size={16} style={{ color: videoId ? "#e33" : "var(--text-muted)", flexShrink: 0 }} />
            <input
              value={videoInput}
              onChange={(e) => setVideoInput(e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder="Вставте посилання: https://youtu.be/…"
              className="field-input"
            />
          </Field>
          {videoInput && !videoId && (
            <p className="text-xs" style={{ color: "var(--orange)" }}>Не бачу тут відео YouTube. Перевірте посилання.</p>
          )}
          <div className="relative w-full overflow-hidden rounded-xl" style={{ aspectRatio: "16 / 9", background: "#000" }}>
            <div ref={mountRef} className="absolute inset-0 [&_iframe]:w-full [&_iframe]:h-full" />
          </div>
        </section>

        <div className="space-y-4">
          <section className={card}>
            <div className={label} style={{ color: "var(--text-muted)" }}>2. Темп і перша доля</div>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Темп, BPM" className="w-28">
                <input type="number" step="0.1" min={30} max={300} value={bpm}
                  onChange={(e) => setBpm(Number(e.target.value) || 120)} className="field-input font-mono" />
              </Field>
              <Btn onClick={tapTempo} title="Тисніть у такт 4+ рази">Настукати темп</Btn>
              <Field label="Перша доля, с" className="w-28">
                <input type="number" step="0.01" min={0} value={offset}
                  onChange={(e) => setOffset(Number(e.target.value) || 0)} className="field-input font-mono" />
              </Field>
              <Btn onClick={firstBeatNow} title="Час відео зараз стає першою долею">Перша доля = зараз</Btn>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Btn primary onClick={buildGrid}>Побудувати сітку</Btn>
            </div>
          </section>

          <section className={card}>
            <div className={label} style={{ color: "var(--text-muted)" }}>
              3. Час рядків · {timedCount}/{sungLines.length}
            </div>
            <div className="te-inset px-3 py-2" style={{ borderRadius: "0.75rem" }}>
              <textarea
                value={lrc}
                onChange={(e) => setLrc(e.target.value)}
                placeholder={"Вставте синхронний текст (LRC):\n[00:10.18] перший рядок\n[00:13.98] другий рядок"}
                className="field-input w-full h-20 font-mono text-xs resize-y"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn onClick={applyLrc}>Прив&apos;язати з LRC</Btn>
              <Btn onClick={tapLine} disabled={!nextUntimed}>Тап рядка (Enter)</Btn>
              <Btn onClick={() => nudgeLines(-0.1)}>−0,1 с</Btn>
              <Btn onClick={() => nudgeLines(0.1)}>+0,1 с</Btn>
              <Btn onClick={() => setLines({})}>Очистити</Btn>
            </div>
            {nextUntimed && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Наступний рядок для тапу: <b style={{ color: "var(--text)" }}>{nextUntimed.line.lyrics}</b>
              </p>
            )}
          </section>
        </div>
      </div>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <div className={label} style={{ color: "var(--text-muted)" }}>4. Акорди в сітці</div>
          <Btn primary onClick={autoFill}>Розкласти акорди з тексту</Btn>
          <Btn onClick={() => shiftChords(-1)} disabled={!beats.length} title="Усі акорди на одну клітинку раніше">◀ Усі акорди на долю</Btn>
          <Btn onClick={() => shiftChords(1)} disabled={!beats.length} title="Усі акорди на одну клітинку пізніше">Усі акорди на долю ▶</Btn>
        </div>
        <p className="text-xs" style={{ color: "var(--text-muted)" }}>
          Клітинка = доля. Клік відкриває меню акорду й перемотує запис. ←/→ рух, Delete прибирає акорд, Esc закриває меню.
        </p>
        {beats.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>Сітки ще немає. Задайте темп і першу долю, потім «Побудувати сітку».</p>
        ) : (
          <div ref={gridRef} className="space-y-1 overflow-x-auto pb-24">
            {rows.map((row) => (
              <div key={row[0]} className="flex" style={{ minWidth: 640 }}>
                {row.map((i) => (
                  <div key={i} className="relative flex-1" style={{ marginRight: 2 }}>
                    <button
                      type="button"
                      data-cell
                      title={lineStarts[i] ? `${beats[i].toFixed(2)} с · ${lineStarts[i]}` : `${beats[i].toFixed(2)} с`}
                      onClick={() => openPopup(i)}
                      className="relative w-full font-mono font-bold text-sm text-left"
                      style={{
                        height: 38,
                        paddingLeft: 4,
                        borderRadius: 4,
                        borderLeft: i % BEATS_PER_BAR === 0 ? "3px solid var(--text-muted)" : "3px solid transparent",
                        background: i === cur ? "var(--text)" : "color-mix(in srgb, var(--orange) 12%, transparent)",
                        color: i === cur ? "var(--surface, #fff)" : "var(--text)",
                        outline: i === selected ? "2px solid var(--orange)" : "none",
                      }}
                    >
                      {cells[i] ?? ""}
                      {lineStarts[i] !== undefined && (
                        <span aria-hidden className="absolute right-1 top-1 rounded-full" style={{ width: 5, height: 5, background: "var(--orange)" }} />
                      )}
                    </button>
                    {popup?.i === i && (
                      <div
                        data-cell-popup
                        className="te-surface absolute z-20 left-0 top-full mt-1 p-1.5 rounded-xl flex items-center gap-1"
                        style={{ boxShadow: "0 6px 20px rgba(0,0,0,0.18)", whiteSpace: "nowrap" }}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (popup.edit) commitEdit(); } }}
                      >
                        {popup.edit ? (
                          <>
                            {(["root", "type", "bass"] as const).map((k, n) => (
                              <span key={k} className="flex items-center gap-1">
                                {n === 2 && <span style={{ color: "var(--text-muted)" }}>/</span>}
                                <label className="flex flex-col">
                                  <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                                    {k === "root" ? "Основа" : k === "type" ? "Тип" : "Бас"}
                                  </span>
                                  <input
                                    autoFocus={k === "root"}
                                    list={k === "root" ? "sync-roots" : k === "type" ? "sync-types" : "sync-roots"}
                                    value={draft[k]}
                                    onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                                    onFocus={(e) => e.target.select()}
                                    placeholder={k === "root" ? "Bb" : k === "type" ? "m7" : ""}
                                    className="te-inset px-2 py-1 font-mono text-sm outline-none"
                                    style={{ width: k === "type" ? 64 : 44, borderRadius: 6 }}
                                  />
                                </label>
                              </span>
                            ))}
                            <button type="button" className={iconBtn} title="Готово (Enter)" onClick={commitEdit}>
                              <Check size={16} />
                            </button>
                          </>
                        ) : (
                          <>
                            {songChords.map((c) => (
                              <button key={c} type="button" onClick={() => setCell(i, c)}
                                className="px-1.5 h-7 rounded-md font-mono text-xs font-bold"
                                style={{ background: popupChord === c ? "color-mix(in srgb, var(--orange) 25%, transparent)" : undefined }}>
                                {c}
                              </button>
                            ))}
                            <span className="w-px h-5 mx-0.5" style={{ background: "var(--border, rgba(0,0,0,0.1))" }} />
                            <button type="button" className={iconBtn} title="Ввести акорд" onClick={() => startEdit(i)}><Pencil size={15} /></button>
                            <button type="button" className={iconBtn} title="Акорд на долю раніше" disabled={!popupChord || i === 0} onClick={() => moveChord(i, -1)}><ChevronLeft size={16} /></button>
                            <button type="button" className={iconBtn} title="Акорд на долю пізніше" disabled={!popupChord || i === beats.length - 1} onClick={() => moveChord(i, 1)}><ChevronRight size={16} /></button>
                            <button type="button" className={iconBtn} title="Прибрати акорд" disabled={!popupChord} onClick={() => setCell(i, null)}><Trash2 size={15} /></button>
                            <button type="button" className={iconBtn} title="Вставити порожню долю: акорди далі зсунуться вправо" onClick={() => insertBeat(i)}><BetweenVerticalStart size={15} /></button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            <datalist id="sync-roots">
              {["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B", "H"].map((r) => <option key={r} value={r} />)}
            </datalist>
            <datalist id="sync-types">
              {["m", "7", "m7", "maj7", "sus2", "sus4", "add9", "6", "m6", "9", "dim", "aug", "5"].map((t) => <option key={t} value={t} />)}
            </datalist>
          </div>
        )}
      </section>

      <section className={`${card} flex flex-wrap items-center gap-2`} style={{ position: "sticky", bottom: 8, zIndex: 30 }}>
        <Btn primary onClick={() => save(false)} disabled={saving || !canSave}>{saving ? "Зберігаю…" : "Зберегти"}</Btn>
        <Btn onClick={() => save(true)} disabled={saving || !canSave}>Прибрати синхронізацію</Btn>
        <TeButton shape="pill" size="sm" href={`/songs/${songSlug}?v=${variantId}`} className="px-3 text-xs font-bold">Відкрити пісню</TeButton>
        <span className="text-sm" role="status" style={{ color: "var(--text-muted)" }}>{msg}</span>
        {!canSave && (
          <span className="w-full text-[11px]" style={{ color: "var(--text-muted)" }}>
            Збереження вимкнене: у базі немає колонки line_sync (міграція 038).
          </span>
        )}
      </section>
    </div>
  );
}
