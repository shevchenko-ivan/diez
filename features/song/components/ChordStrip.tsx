"use client";

import { useMemo } from "react";
import { ChordDiagram, lookupChord, transposeChord } from "./ChordDiagram";
import type { BeatGrid } from "../lib/lineSync";

const CELL = 40;

interface ChordStripProps {
  grid: BeatGrid;
  /** Player time in seconds. */
  time: number;
  transpose: number;
  onSeek: (t: number) => void;
}

/**
 * Beat strip under the synced recording: one cell per beat, a bar line before
 * each downbeat, the chord written on the beat where it changes. The current
 * beat is dark; the current chord is shown large with its diagram.
 */
export function ChordStrip({ grid, time, transpose, onSeek }: ChordStripProps) {
  // Beats: 4 per bar, interpolated between measured bar starts.
  const beats = useMemo(() => {
    const out: { t: number; down: boolean; chord?: string }[] = [];
    const bars = grid.bars;
    for (let i = 0; i < bars.length; i++) {
      const len = i + 1 < bars.length ? bars[i + 1] - bars[i] : grid.barLength;
      for (let b = 0; b < 4; b++) out.push({ t: bars[i] + (len * b) / 4, down: b === 0 });
    }
    // Put each chord change on its nearest beat.
    for (const [t, chord] of grid.chords) {
      let best = 0;
      for (let i = 1; i < out.length; i++) {
        if (Math.abs(out[i].t - t) < Math.abs(out[best].t - t)) best = i;
      }
      if (out[best]) out[best].chord = chord;
    }
    return out;
  }, [grid]);

  let cur = -1;
  for (let i = 0; i < beats.length; i++) {
    if (beats[i].t <= time + 0.05) cur = i;
    else break;
  }
  let curChord: string | undefined;
  let nextChord: string | undefined;
  for (let i = Math.max(cur, 0); i >= 0 && cur >= 0; i--) {
    if (beats[i].chord) { curChord = beats[i].chord; break; }
  }
  for (let i = cur + 1; i < beats.length; i++) {
    if (beats[i].chord) { nextChord = beats[i].chord; break; }
  }
  const shown = curChord ? transposeChord(curChord, transpose) : undefined;
  const shownNext = nextChord ? transposeChord(nextChord, transpose) : undefined;
  const def = shown ? lookupChord(shown)?.[0] : undefined;

  // Keep the current beat second from the left so the next change is visible.
  const offset = Math.max(0, cur - 1) * CELL;

  return (
    <div className="mt-2 rounded-2xl te-surface overflow-hidden" aria-label="Такти й акорди">
      <div className="flex items-center gap-3 px-3 pt-3">
        <div className="shrink-0" style={{ width: 72, height: 90 }}>
          {def && shown ? <ChordDiagram name={shown} def={def} width={72} height={90} /> : null}
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-bold tracking-widest uppercase" style={{ color: "var(--text-muted)" }}>
            Зараз
          </div>
          <div className="font-mono font-bold leading-none" style={{ fontSize: 34, color: "var(--orange)" }}>
            {shown ?? "—"}
          </div>
          <div className="mt-1 text-xs font-mono" style={{ color: "var(--text-muted)" }}>
            далі: <b style={{ color: "var(--text)" }}>{shownNext ?? "—"}</b>
          </div>
        </div>
      </div>
      <div className="overflow-hidden mt-2 pb-3 px-3">
        <div
          className="flex"
          style={{ transform: `translateX(${-offset}px)`, transition: "transform 0.2s linear" }}
        >
          {beats.map((b, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSeek(b.t)}
              aria-label={b.chord ? `Перейти до ${b.chord}` : undefined}
              tabIndex={-1}
              className="shrink-0 font-mono font-bold text-sm flex items-center justify-start"
              style={{
                width: CELL - 3,
                height: CELL,
                marginRight: 3,
                paddingLeft: 3,
                borderRadius: 4,
                borderLeft: b.down ? "3px solid var(--text-muted)" : "3px solid transparent",
                background: i === cur ? "var(--text)" : "color-mix(in srgb, var(--orange) 14%, transparent)",
                color: i === cur ? "var(--surface, #fff)" : "var(--text)",
                opacity: i < cur ? 0.45 : 1,
                // Skip painting cells far from the playhead.
                visibility: Math.abs(i - cur) > 40 ? "hidden" : "visible",
              }}
            >
              {b.chord ? transposeChord(b.chord, transpose) : ""}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
