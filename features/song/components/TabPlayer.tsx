"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Play, Plus, Square, X } from "lucide-react";
import { parseTabText, stepsPerBar, tabTempo } from "@/features/song/lib/tab-grid";
import { playGrid } from "@/features/song/lib/tab-audio";
import { TAB_SPEEDS, useTabPlayPrefs } from "@/shared/hooks/useTabPlayPrefs";
import type { TabCursor } from "./TabView";

/** Stops the tab that plays now, whichever section it is in. */
let current: (() => void) | null = null;
export function stopTabPlayer() {
  const halt = current;
  current = null;
  halt?.();
}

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
  const haltRef = useRef<(() => void) | null>(null);
  const onStepRef = useRef(onStep);
  useEffect(() => { live.current = { bpm, metronome: prefs.metronome, range: picking ? null : range }; });
  useEffect(() => { onStepRef.current = onStep; }, [onStep]);
  useEffect(() => () => {
    if (current === haltRef.current) current = null;
    stopRef.current?.();
  }, []);

  if (!grid || !Object.keys(grid.notes).length) return null;
  const per = stepsPerBar(grid);
  const playing = col !== null;

  const report = (c: number | null) => {
    setLoading(false);
    setCol(c);
    onStepRef.current?.(c === null ? null : { bar: Math.floor(c / per), step: c % per, per });
  };
  const halt = () => {
    stopRef.current?.();
    stopRef.current = null;
    setCount(null);
    report(null);
  };
  const toggle = () => {
    if (stopRef.current) return halt();
    stopTabPlayer(); // one tab sounds at a time
    current = haltRef.current = halt;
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

  const toggleBtn = (label: string, on: boolean, title: string, onClick: () => void) => (
    <button type="button" onClick={onClick} aria-pressed={on} title={title} className="tab-tool">{label}</button>
  );

  return (
    <>
      <button type="button" onClick={toggle} className="tab-tool tab-tool-main" title={playing || loading ? "Зупинити таб" : "Відтворити таб"}>
        {loading ? <><Square size={12} /> Завантаження…</> : playing ? <><Square size={12} /> Стоп</> : <><Play size={12} /> Відтворити</>}
      </button>
      {playing && (
        <span aria-live="polite" title="Такт" className="text-xs font-bold text-center tabular-nums" style={{ minWidth: 36, color: count ? "var(--tool-on)" : "var(--text-muted)" }}>
          {count ?? `${Math.floor(col! / per) + 1}/${grid.bars}`}
        </span>
      )}
      <div className="inline-flex items-center gap-1" role="group" aria-label="Темп">
        <button type="button" onClick={() => setManual(Math.max(20, bpm - 5))} className="tab-tool tab-tool-icon" aria-label="Повільніше"><Minus size={12} /></button>
        <span title="Темп, ударів за хвилину" className="text-xs font-bold text-center tabular-nums" style={{ minWidth: 26, color: "var(--text)" }}>{bpm}</span>
        <button type="button" onClick={() => setManual(Math.min(240, bpm + 5))} className="tab-tool tab-tool-icon" aria-label="Швидше"><Plus size={12} /></button>
      </div>
      <div className="inline-flex gap-1.5" role="group" aria-label="Темп у відсотках">
        {TAB_SPEEDS.map((s) => (
          <button key={s} type="button" aria-pressed={manual === null && prefs.speed === s} title={`${s} % від темпу табу`}
            onClick={() => { setManual(null); setPrefs({ speed: s }); }} className="tab-tool">
            {s}%
          </button>
        ))}
      </div>
      {toggleBtn("Відлік", prefs.countIn, "Один такт клацань перед стартом", () => setPrefs({ countIn: !prefs.countIn }))}
      {toggleBtn("Метроном", prefs.metronome, "Клацання на кожну долю", () => setPrefs({ metronome: !prefs.metronome }))}
      {toggleBtn("Петля", picking || range !== null, "Повторювати вибрані такти", onToggleLoop)}
      {picking ? (
        <span role="status" className="text-xs font-bold px-1" style={{ color: "var(--text)" }}>
          {range ? `Від такту ${range[0] + 1}. Торкніться останнього` : "Торкніться першого такту"}
        </span>
      ) : range && (
        <button type="button" onClick={onToggleLoop} title="Зняти петлю" aria-label={`Зняти петлю: такти ${range[0] + 1}–${range[1] + 1}`} className="tab-tool" style={{ color: "var(--text)" }}>
          {range[0] === range[1] ? `Такт ${range[0] + 1}` : `Такти ${range[0] + 1}–${range[1] + 1}`} <X size={12} />
        </button>
      )}
    </>
  );
}
