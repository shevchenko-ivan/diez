"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Play, Plus, Square, X } from "lucide-react";
import { parseTabText, stepsPerBar, tabTempo } from "@/features/song/lib/tab-grid";
import { playGrid } from "@/features/song/lib/tab-audio";
import { TAB_SPEEDS, useTabPlayPrefs } from "@/shared/hooks/useTabPlayPrefs";
import type { TabCursor } from "./TabView";

/**
 * «Відтворити» over a tab block on the song page: playback of the ASCII tab
 * (same sound as the admin tab builder) with tempo, count-in, metronome and a
 * loop over chosen bars. Rhythm is each note's place in the bar, so tabs made
 * in the builder play exactly. Full speed is the «♩=75» line saved above the
 * tab, else 80.
 */
export function TabPlayer({ tab, onStep, picking, range, onToggleLoop }: {
  tab: string;
  onStep?: (c: TabCursor | null) => void;
  /** The visitor is choosing the loop's bars in the tab. */
  picking: boolean;
  /** Chosen bars, or just the first one while picking. */
  range: [number, number] | null;
  onToggleLoop: () => void;
}) {
  const grid = useMemo(() => parseTabText(tab)?.grid ?? null, [tab]);
  const [prefs, setPrefs] = useTabPlayPrefs();
  // Tempo set with −/+; choosing a percentage drops it.
  const [manual, setManual] = useState<number | null>(null);
  const bpm = manual ?? Math.round(((tabTempo(tab) ?? 80) * prefs.speed) / 100);
  const [col, setCol] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  // What the running player reads every step.
  const live = useRef({ bpm, metronome: prefs.metronome, range: picking ? null : range });
  const stopRef = useRef<(() => void) | null>(null);
  const onStepRef = useRef(onStep);
  useEffect(() => { live.current = { bpm, metronome: prefs.metronome, range: picking ? null : range }; });
  useEffect(() => { onStepRef.current = onStep; }, [onStep]);
  useEffect(() => () => stopRef.current?.(), []);

  if (!grid || !Object.keys(grid.notes).length) return null;
  const per = stepsPerBar(grid);
  const playing = col !== null;

  const report = (c: number | null) => {
    setLoading(false);
    setCol(c);
    onStepRef.current?.(c === null ? null : { bar: Math.floor(c / per), step: c % per, per });
  };
  const toggle = () => {
    if (stopRef.current) {
      stopRef.current();
      stopRef.current = null;
      setCount(null);
      report(null);
      return;
    }
    stopRef.current = playGrid(grid, () => live.current.bpm, (c) => {
      report(c);
      if (c === null) stopRef.current = null;
    }, {
      range: () => live.current.range,
      metronome: () => live.current.metronome,
      countIn: prefs.countIn,
      onCount: setCount,
      // Cleared by the first step, so the button doesn't flash back in between.
      onLoading: (on) => { if (on) setLoading(true); },
    });
  };

  const btn = "inline-flex items-center justify-center rounded-md te-pressable";
  const box = {
    height: 28,
    background: "var(--surface)",
    border: "1px solid var(--border, rgba(0,0,0,0.1))",
    color: "var(--text-muted)",
  };
  const pill = "inline-flex items-center gap-1 rounded-lg px-1 text-xs font-mono";
  const toggleBtn = (label: string, on: boolean, title: string, onClick: () => void) => (
    <button type="button" onClick={onClick} aria-pressed={on} title={title}
      className="inline-flex items-center rounded-lg px-2 text-xs font-mono font-bold te-pressable"
      style={{ ...box, color: on ? "var(--orange)" : "var(--text-muted)" }}>
      {label}
    </button>
  );

  return (
    <>
      <div className={pill} style={box}>
        <button type="button" onClick={toggle} className={`${btn} gap-1.5 px-1.5 font-bold`} style={{ height: 22, color: "var(--orange)" }}
          title={playing || loading ? "Зупинити таб" : "Відтворити таб"}>
          {loading ? <><Square size={12} /> Завантаження…</> : playing ? <><Square size={12} /> Стоп</> : <><Play size={12} /> Відтворити</>}
        </button>
        {playing && (
          <span aria-live="polite" style={{ minWidth: 44, textAlign: "center", ...(count ? { color: "var(--orange)", fontWeight: 700 } : {}) }}>
            {count ?? `${Math.floor(col! / per) + 1}/${grid.bars}`}
          </span>
        )}
        <button type="button" onClick={() => setManual(Math.max(20, bpm - 5))} className={btn} style={{ width: 20, height: 22 }} aria-label="Повільніше">
          <Minus size={11} />
        </button>
        <span title="Темп, ударів за хвилину" style={{ minWidth: 22, textAlign: "center", color: "var(--text)" }}>{bpm}</span>
        <button type="button" onClick={() => setManual(Math.min(240, bpm + 5))} className={btn} style={{ width: 20, height: 22 }} aria-label="Швидше">
          <Plus size={11} />
        </button>
      </div>
      <div className={pill} style={box} role="group" aria-label="Темп у відсотках">
        {TAB_SPEEDS.map((s) => {
          const on = manual === null && prefs.speed === s;
          return (
            <button key={s} type="button" aria-pressed={on} title={`${s} % від темпу табу`}
              onClick={() => { setManual(null); setPrefs({ speed: s }); }}
              className={`${btn} px-1 font-bold`} style={{ height: 22, color: on ? "var(--orange)" : "var(--text-muted)" }}>
              {s}%
            </button>
          );
        })}
      </div>
      {toggleBtn("Відлік", prefs.countIn, "Один такт клацань перед стартом", () => setPrefs({ countIn: !prefs.countIn }))}
      {toggleBtn("Метроном", prefs.metronome, "Клацання на кожну долю", () => setPrefs({ metronome: !prefs.metronome }))}
      {toggleBtn("Петля", picking || range !== null, "Повторювати вибрані такти", onToggleLoop)}
      {picking ? (
        <span role="status" className={`${pill} px-2`} style={{ ...box, color: "var(--text)" }}>
          {range ? `Від такту ${range[0] + 1}. Торкніться останнього` : "Торкніться першого такту"}
        </span>
      ) : range && (
        <span className={`${pill} pl-2`} style={{ ...box, color: "var(--text)" }}>
          {range[0] === range[1] ? `Такт ${range[0] + 1}` : `Такти ${range[0] + 1}–${range[1] + 1}`}
          <button type="button" onClick={onToggleLoop} aria-label="Зняти петлю" className={btn} style={{ width: 20, height: 22 }}>
            <X size={12} />
          </button>
        </span>
      )}
    </>
  );
}
