"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Play, Plus, Square } from "lucide-react";
import { parseTabText, stepsPerBar, tabTempo } from "@/features/song/lib/tab-grid";
import { playGrid } from "@/features/song/lib/tab-audio";
import type { TabCursor } from "./TabView";

/**
 * «Програти» over a tab block on the song page: synth playback of the ASCII
 * tab (same sound as the admin tab builder) with a tempo control. Rhythm is
 * each note's place in the bar, so tabs made in the builder play exactly.
 * Tempo starts at the «♩=75» line saved above the tab, else 80.
 */
export function TabPlayer({ tab, onStep }: { tab: string; onStep?: (c: TabCursor | null) => void }) {
  const grid = useMemo(() => parseTabText(tab)?.grid ?? null, [tab]);
  const [bpm, setBpm] = useState(() => tabTempo(tab) ?? 80);
  const [col, setCol] = useState<number | null>(null);
  const bpmRef = useRef(bpm);
  const stopRef = useRef<(() => void) | null>(null);
  const onStepRef = useRef(onStep);
  useEffect(() => { bpmRef.current = bpm; }, [bpm]);
  useEffect(() => { onStepRef.current = onStep; }, [onStep]);
  useEffect(() => () => stopRef.current?.(), []);

  if (!grid || !Object.keys(grid.notes).length) return null;
  const per = stepsPerBar(grid);
  const total = per * grid.bars;
  const playing = col !== null;

  const report = (c: number | null) => {
    setCol(c);
    onStepRef.current?.(c === null ? null : { bar: Math.floor(c / per), step: c % per, per });
  };
  const toggle = () => {
    if (stopRef.current) {
      stopRef.current();
      stopRef.current = null;
      report(null);
      return;
    }
    stopRef.current = playGrid(grid, () => bpmRef.current, (c) => {
      report(c);
      if (c === null) stopRef.current = null;
    }, { total });
  };

  const btn = "inline-flex items-center justify-center rounded-md te-pressable";
  return (
    <div
      className="inline-flex items-center gap-1 rounded-lg px-1 text-xs font-mono"
      style={{
        height: 28,
        background: "var(--surface)",
        border: "1px solid var(--border, rgba(0,0,0,0.1))",
        color: "var(--text-muted)",
      }}
    >
      <button type="button" onClick={toggle} className={btn} style={{ width: 22, height: 22, color: "var(--orange)" }}
        aria-label={playing ? "Зупинити таб" : "Програти таб"} title={playing ? "Стоп" : "Програти таб"}>
        {playing ? <Square size={12} /> : <Play size={12} />}
      </button>
      {playing && (
        <span aria-live="polite" style={{ minWidth: 44, textAlign: "center" }}>
          {Math.floor(col! / per) + 1}/{grid.bars}
        </span>
      )}
      <button type="button" onClick={() => setBpm((b) => Math.max(40, b - 5))} className={btn} style={{ width: 20, height: 22 }} aria-label="Повільніше">
        <Minus size={11} />
      </button>
      <span title="Темп, ударів за хвилину" style={{ minWidth: 22, textAlign: "center", color: "var(--text)" }}>{bpm}</span>
      <button type="button" onClick={() => setBpm((b) => Math.min(240, b + 5))} className={btn} style={{ width: 20, height: 22 }} aria-label="Швидше">
        <Plus size={11} />
      </button>
    </div>
  );
}
