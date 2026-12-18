"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Maximize2 } from "lucide-react";
import { TabView, type TabCursor } from "./TabView";
import { TabPlayer } from "./TabPlayer";

/**
 * A section's tab on the song page: player, fullscreen button and the tab.
 * A long tab is folded to about two and a half lines of tab so the chords
 * below stay in sight; «Показати весь таб» unfolds it, and so does playing.
 */
export function TabSection({ tab, fontSize, onFullscreen }: { tab: string; fontSize: number; onFullscreen: () => void }) {
  const [cursor, setCursor] = useState<TabCursor | null>(null);
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const innerRef = useRef<HTMLDivElement>(null);
  const rowH = Math.round(fontSize * 1.5);
  const gap = Math.round(rowH * 0.8);
  const PAD = 10;
  // Two full six-string lines, then half of the third (cut mid-way, so it's
  // plain that there's more), as on the 18.12.2026 sketch.
  const folded = PAD + rowH * 15 + gap * 2;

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

  const collapsed = tall && !open;
  return (
    <div className="mb-3">
      <div className="relative">
        {/* Phones: a row above the tab, so the controls don't cover its first notes. */}
        <div className="flex justify-end gap-1.5 mb-1.5 sm:mb-0 sm:absolute sm:top-1.5 sm:right-1.5 sm:z-10">
          <TabPlayer tab={tab} onStep={onStep} />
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
          <TabView tab={tab} fontSize={fontSize} cursor={cursor} bg="var(--surface)" />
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
