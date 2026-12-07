"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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

function uniformBars(bpm: number, offset: number, duration: number): number[] {
  const bar = (60 / bpm) * BEATS_PER_BAR;
  const bars: number[] = [];
  for (let t = offset; t < duration; t += bar) bars.push(r2(t));
  return bars;
}

export function SyncEditor({ variantId, songSlug, sections, initial, defaultVideoId, verified, canSave }: Props) {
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
  const [custom, setCustom] = useState("");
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

  /** Move the whole grid by one beat; chords stay in their cells. */
  const shiftGrid = (dir: 1 | -1) => {
    const beat = 60 / bpm;
    setBars((prev) => prev.map((t) => r2(t + dir * beat)).filter((t) => t >= 0));
    setOffset((o) => r2(Math.max(0, o + dir * beat)));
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
      if (e.code === "Enter") { e.preventDefault(); tapLine(); return; }
      if (selected === null) return;
      if (e.code === "Backspace" || e.code === "Delete") { e.preventDefault(); setCell(selected, null); }
      if (e.code === "ArrowRight") { e.preventDefault(); setSelected(Math.min(beats.length - 1, selected + 1)); }
      if (e.code === "ArrowLeft") { e.preventDefault(); setSelected(Math.max(0, selected - 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, beats.length, tapLine]);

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
  const btn = "px-3 py-1.5 rounded-lg text-sm font-semibold te-pressable";
  const label = "text-[10px] font-bold tracking-widest uppercase";
  const timedCount = sungLines.filter((l) => lines[l.key] !== undefined).length;

  return (
    <div className="space-y-4" style={{ color: "var(--text)" }}>
      {!verified && (
        <p className={card} style={{ color: "var(--orange)" }}>
          Цей варіант не має позначки «Перевірено експертом». Синхронізуємо лише перевірені акорди.
        </p>
      )}
      {!canSave && (
        <p className={card} style={{ color: "var(--orange)" }}>
          У базі ще немає колонки для синхронізації (міграція 038). Редактор працює, але зберегти не вийде.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <div className={label} style={{ color: "var(--text-muted)" }}>1. Офіційний запис</div>
          <input
            value={videoInput}
            onChange={(e) => setVideoInput(e.target.value)}
            placeholder="https://youtu.be/…"
            className="field-input w-full"
          />
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            Лише офіційний канал артиста або YouTube Music. Не кавер і не розбір.
          </p>
          <div className="relative w-full overflow-hidden rounded-xl" style={{ aspectRatio: "16 / 9", background: "#000" }}>
            <div ref={mountRef} className="absolute inset-0 [&_iframe]:w-full [&_iframe]:h-full" />
          </div>
        </section>

        <div className="space-y-4">
          <section className={card}>
            <div className={label} style={{ color: "var(--text-muted)" }}>2. Темп і перша доля</div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs">
                BPM
                <input type="number" step="0.1" min={30} max={300} value={bpm}
                  onChange={(e) => setBpm(Number(e.target.value) || 120)} className="field-input w-24 block" />
              </label>
              <button type="button" onClick={tapTempo} className={btn}>Настукати темп</button>
              <label className="text-xs">
                Перша доля, с
                <input type="number" step="0.01" min={0} value={offset}
                  onChange={(e) => setOffset(Number(e.target.value) || 0)} className="field-input w-24 block" />
              </label>
              <button type="button" onClick={firstBeatNow} className={btn}>Перша доля = зараз</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={buildGrid} className={btn} style={{ background: "var(--orange)", color: "#fff" }}>
                Побудувати сітку
              </button>
              <button type="button" onClick={() => shiftGrid(-1)} className={btn}>◀ на долю</button>
              <button type="button" onClick={() => shiftGrid(1)} className={btn}>на долю ▶</button>
            </div>
          </section>

          <section className={card}>
            <div className={label} style={{ color: "var(--text-muted)" }}>
              3. Час рядків · {timedCount}/{sungLines.length}
            </div>
            <textarea
              value={lrc}
              onChange={(e) => setLrc(e.target.value)}
              placeholder={"Вставте синхронний текст (LRC):\n[00:10.18] перший рядок\n[00:13.98] другий рядок"}
              className="field-input w-full h-20 font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={applyLrc} className={btn}>Прив&apos;язати з LRC</button>
              <button type="button" onClick={tapLine} disabled={!nextUntimed} className={btn}>Тап рядка (Enter)</button>
              <button type="button" onClick={() => nudgeLines(-0.1)} className={btn}>−0,1 с</button>
              <button type="button" onClick={() => nudgeLines(0.1)} className={btn}>+0,1 с</button>
              <button type="button" onClick={() => setLines({})} className={btn}>Очистити</button>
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
          <button type="button" onClick={autoFill} className={btn} style={{ background: "var(--orange)", color: "#fff" }}>
            Розкласти акорди з тексту
          </button>
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>
            Клітинка = доля. Клік вибирає й перемотує. ←/→ рух, Delete прибирає акорд.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sticky top-2 z-10 py-2" style={{ background: "var(--surface)" }}>
          {songChords.map((c) => (
            <button key={c} type="button" disabled={selected === null} onClick={() => selected !== null && setCell(selected, c)}
              className={`${btn} font-mono`}>
              {c}
            </button>
          ))}
          <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="інший" className="field-input w-20 font-mono" />
          <button type="button" disabled={selected === null || !custom.trim()} className={btn}
            onClick={() => selected !== null && setCell(selected, custom.trim())}>
            Поставити
          </button>
          <button type="button" disabled={selected === null} onClick={() => selected !== null && setCell(selected, null)} className={btn}>
            Прибрати
          </button>
        </div>
        {beats.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>Сітки ще немає. Задайте темп і першу долю, потім «Побудувати сітку».</p>
        ) : (
          <div className="space-y-1 overflow-x-auto">
            {rows.map((row) => (
              <div key={row[0]} className="flex" style={{ minWidth: 640 }}>
                {row.map((i) => (
                  <button
                    key={i}
                    type="button"
                    title={lineStarts[i] ? `${beats[i].toFixed(2)} с · ${lineStarts[i]}` : `${beats[i].toFixed(2)} с`}
                    onClick={() => { setSelected(i); seek(beats[i]); }}
                    className="relative flex-1 font-mono font-bold text-sm text-left"
                    style={{
                      height: 38,
                      marginRight: 2,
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
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={`${card} flex flex-wrap items-center gap-2`} style={{ position: "sticky", bottom: 8 }}>
        <button type="button" onClick={() => save(false)} disabled={saving || !canSave} className={btn} style={{ background: "var(--orange)", color: "#fff" }}>
          {saving ? "Зберігаю…" : "Зберегти"}
        </button>
        <button type="button" onClick={() => save(true)} disabled={saving || !canSave} className={btn}>Прибрати синхронізацію</button>
        <Link href={`/songs/${songSlug}?v=${variantId}`} className={btn}>Відкрити пісню</Link>
        <span className="text-sm" role="status" style={{ color: "var(--text-muted)" }}>{msg}</span>
      </section>
    </div>
  );
}
