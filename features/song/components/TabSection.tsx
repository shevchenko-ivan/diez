"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Maximize2 } from "lucide-react";
import { TabView, tabHasChords, type TabCursor } from "./TabView";
import { TabPlayer } from "./TabPlayer";
import { useTabChords } from "@/shared/hooks/useTabChords";

/**
 * A section's tab on the song page: player, fullscreen button and the tab.
 * A long tab is folded to about two and a half lines of tab so the chords
 * below stay in sight; «Показати весь таб» unfolds it, and so does playing.
 */
export function TabSection({ tab, fontSize, songChords, wrapChord, onFullscreen }: {
  tab: string;
  fontSize: number;
  songChords: string[];
  wrapChord?: (name: string, node: ReactNode) => ReactNode;
  /** Without it there is no full-screen button. */
  onFullscreen?: () => void;
}) {
  const [chordsOn, setChordsOn] = useTabChords();
  const hasChords = useMemo(() => tabHasChords(tab, songChords), [tab, songChords]);
  const [cursor, setCursor] = useState<TabCursor | null>(null);
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const innerRef = useRef<HTMLDivElement>(null);
  const rowH = Math.round(fontSize * 1.5);
  const gap = Math.round(rowH * 0.8);
  const PAD = 10;
  // Two full six-string lines, then half of the third (cut mid-way, so it's
  // plain that there's more), as on the 18.12.2026 sketch.
  const folded = PAD + rowH * (hasChords && chordsOn ? 18 : 15) + gap * 2;

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const check = () => setTall(el.scrollHeight > folded + rowH * 3);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [folded, rowH, tab]);

  const onStep = (c: TabCursor | null) => {
    setCursor(c);
    if (c) setOpen(true);
  };

  // Loop: first tap marks one end, second the other. Kept with its tab, so it
  // doesn't outlive a switch to another arrangement.
  const [loopState, setLoopState] = useState<{ tab: string; picking: boolean; range: [number, number] | null } | null>(null);
  const loop = loopState?.tab === tab ? loopState : null;
  const pickBar = (bar: number) => {
    const first = loop?.range?.[0];
    setLoopState(first === undefined
      ? { tab, picking: true, range: [bar, bar] }
      : { tab, picking: false, range: [Math.min(first, bar), Math.max(first, bar)] });
  };
  const toggleLoop = () => {
    if (loop) { setLoopState(null); return; }
    setLoopState({ tab, picking: true, range: null });
    setOpen(true); // every bar in reach
  };

  const collapsed = tall && !open;
  return (
    <div className="mb-3">
      <div className="relative">
        {/* A row above the tab, so the controls don't cover its chords and first notes. */}
        <div className="flex flex-wrap justify-end gap-1.5 mb-1.5">
          {hasChords && (
            <button
              type="button"
              onClick={() => setChordsOn(!chordsOn)}
              aria-pressed={chordsOn}
              title={chordsOn ? "Сховати акорди над табом" : "Показати акорди над табом"}
              className="inline-flex items-center rounded-lg px-2 text-xs font-mono font-bold te-pressable"
              style={{
                height: 28,
                background: "var(--surface)",
                border: "1px solid var(--border, rgba(0,0,0,0.1))",
                color: chordsOn ? "var(--orange)" : "var(--text-muted)",
              }}
            >
              Акорди
            </button>
          )}
          <TabPlayer tab={tab} onStep={onStep} picking={loop?.picking ?? false} range={loop?.range ?? null} onToggleLoop={toggleLoop} />
          {onFullscreen && (
            <button
              type="button"
              onClick={onFullscreen}
              aria-label="Таби на весь екран"
              className="inline-flex items-center justify-center rounded-lg te-pressable"
              style={{
                width: 28,
                height: 28,
                background: "var(--surface)",
                border: "1px solid var(--border, rgba(0,0,0,0.1))",
                color: "var(--text-muted)",
              }}
            >
              <Maximize2 size={14} />
            </button>
          )}
        </div>
        <div
          ref={innerRef}
          className="te-inset rounded-xl overflow-x-auto scrollbar-none"
          style={{
            padding: `${PAD}px 12px`,
            WebkitOverflowScrolling: "touch",
            ...(collapsed ? { maxHeight: folded, overflowY: "hidden" } : {}),
            // Fade the cut line so it reads as «continues below».
            ...(collapsed
              ? {
                  maskImage: `linear-gradient(to bottom, #000 ${folded - rowH * 3}px, transparent ${folded}px)`,
                  WebkitMaskImage: `linear-gradient(to bottom, #000 ${folded - rowH * 3}px, transparent ${folded}px)`,
                }
              : {}),
          }}
        >
          <TabView tab={tab} fontSize={fontSize} cursor={cursor} loop={{ range: loop?.range ?? null, onPick: loop?.picking ? pickBar : undefined }} showChords={chordsOn} songChords={songChords} wrapChord={wrapChord} bg="var(--surface)" />
        </div>
      </div>
      {tall && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 text-xs font-bold te-pressable rounded-lg"
          style={{ color: "var(--orange)" }}
        >
          {open ? <><ChevronUp size={14} /> Згорнути таб</> : <><ChevronDown size={14} /> Показати весь таб</>}
        </button>
      )}
    </div>
  );
}
