"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, RotateCw } from "lucide-react";
import { stopTabPlayer } from "./TabPlayer";
import { TabSection } from "./TabSection";
import { sizeForWholeBars } from "./TabView";

// Dedicated fullscreen viewer for a song's tablature. Collects every section's
// tab block into one focused, zoomable, scrollable overlay — handy on the phone
// where inline tabs are cramped. Portals to <body> because the song page uses
// content-visibility/transform which break position:fixed inside the tree.

export interface TabFsItem {
  label?: string;
  tab: string;
}

const MIN = 12;
const MAX = 30;
const DEFAULT = 17;
export function TabFullscreenView({ tabs, songChords, onClose }: { tabs: TabFsItem[]; songChords: string[]; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [fontSize, setFontSize] = useState(DEFAULT);

  useEffect(() => {
    stopTabPlayer(); // the same tab may be playing on the page below
    // On a phone a bar broken in two makes every other line short, so start at
    // a size that keeps bars whole. 56 = the paddings around the tab.
    setFontSize(sizeForWholeBars(tabs.map((t) => t.tab), document.documentElement.clientWidth - 56, MIN, DEFAULT));
    setMounted(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden"; // lock background scroll
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (!mounted) return null;

  const dec = () => setFontSize((f) => Math.max(MIN, f - 2));
  const inc = () => setFontSize((f) => Math.min(MAX, f + 2));

  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, zIndex: 120, background: "var(--bg)", display: "flex", flexDirection: "column" }}
    >
      {/* Top bar */}
      <div
        className="flex items-center justify-between gap-3 px-4"
        style={{ height: 56, flexShrink: 0, borderBottom: "1px solid var(--border, rgba(0,0,0,0.08))" }}
      >
        <h2 className="text-sm font-bold uppercase tracking-widest" style={{ color: "var(--text)" }}>
          Табулатура
        </h2>
        <div className="flex items-center gap-1.5">
          {/* No bare number here: it read as the tempo. */}
          <button type="button" onClick={dec} disabled={fontSize <= MIN} aria-label="Зменшити шрифт" title="Зменшити шрифт" className="tab-tool tab-tool-icon" style={{ width: 40, height: 40, fontSize: 13, color: "var(--text)" }}>A−</button>
          <button type="button" onClick={inc} disabled={fontSize >= MAX} aria-label="Збільшити шрифт" title="Збільшити шрифт" className="tab-tool tab-tool-icon" style={{ width: 40, height: 40, fontSize: 17, color: "var(--text)" }}>A+</button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="tab-tool tab-tool-icon ml-1"
            style={{ width: 40, height: 40, color: "var(--text)" }}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="tab-full-scroll flex-1 overflow-y-auto px-4 py-5" style={{ WebkitOverflowScrolling: "touch" }}>
        {/* Rotate hint — only useful on a narrow screen, where wide tabs overflow. */}
        <p
          className="sm:hidden flex items-center gap-1.5 text-[11px] mb-4"
          style={{ color: "var(--text-muted)" }}
        >
          <RotateCw size={13} /> Поверніть телефон горизонтально для ширших табів.
        </p>

        <div className="space-y-6 max-w-5xl mx-auto">
          {tabs.map((t, i) => (
            <div key={i}>
              {t.label && (
                <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>
                  {t.label}
                </div>
              )}
              <TabSection tab={t.tab} fontSize={fontSize} songChords={songChords} full />
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
