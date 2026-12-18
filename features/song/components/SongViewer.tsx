"use client";

import { useState, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { simplifyChord, simplifySong } from "../lib/simplify-chords";
import { isNoBarreSong } from "../lib/barre";
import dynamic from "next/dynamic";
import { Song, SongSection } from "@/features/song/types";
import { useHaptics } from "@/shared/hooks/useHaptics";
import { Gauge, Minus, Plus, ChevronDown, AArrowDown, AArrowUp, Sparkles, Pause, Pencil, X, Maximize2 } from "lucide-react";
import { transposeChord, ChordPanel, ChordHover, useVoicings } from "./ChordDiagram";
import { useScrollFade, buildFadeMask } from "@/shared/hooks/useScrollFade";
import { SongPlayer } from "./SongPlayer";
import { SongVideo } from "./SongVideo";
import { ControlBlock } from "@/shared/components/ControlBlock";
import { useFocusMode } from "@/shared/hooks/useFocusMode";
import { useShowTabs } from "@/shared/hooks/useShowTabs";
import { usePublishTranspose } from "@/shared/hooks/useCurrentTranspose";
import { TabView } from "./TabView";
import { TabPlayer } from "./TabPlayer";
import { TabFullscreenView } from "./TabFullscreenView";

// Heavy widgets (Web Audio, mic access) — lazy-loaded, client-only.
const StrumPatternList = dynamic(
  () => import("./StrumPatternList").then((m) => m.StrumPatternList),
  { ssr: false },
);
const TunerWidget = dynamic(
  () => import("@/features/tuner/components/TunerWidget").then((m) => m.TunerWidget),
  { ssr: false },
);
import { AdjusterButton } from "@/shared/components/AdjusterButton";
import { TeButton } from "@/shared/components/TeButton";
import { ToggleKnob } from "@/shared/components/ToggleKnob";
import { InstrumentSwitch } from "./InstrumentSwitch";

// ─── Popover feature detection ───────────────────────────────────────────────
// `el.matches(":popover-open")` throws `DOMException: SyntaxError — the string
// did not match the expected pattern` in engines that ship showPopover() but
// not the selector (Safari 17.0–17.3, early Firefox builds). The throw escaped
// the effect and took the whole song page down, so probe support once and fall
// back to a flag we maintain ourselves around show/hidePopover.
let popoverSelectorSupport: boolean | null = null;
function supportsPopoverSelector(): boolean {
  if (popoverSelectorSupport !== null) return popoverSelectorSupport;
  try {
    popoverSelectorSupport =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("selector(:popover-open)");
  } catch {
    popoverSelectorSupport = false;
  }
  return popoverSelectorSupport;
}

/** Is the drawer's popover currently shown? Never throws. */
function isPopoverOpen(el: HTMLElement, fallback: { current: boolean }): boolean {
  if (!supportsPopoverSelector()) return fallback.current;
  try {
    return el.matches(":popover-open");
  } catch {
    return fallback.current;
  }
}

// ─── Beginner-mode heuristics ────────────────────────────────────────────────
// Open/easy voicings a beginner can play without barre.
const OPEN_CHORDS = new Set([
  "C", "D", "E", "G", "A",
  "Am", "Em", "Dm",
  "D7", "E7", "A7", "G7", "C7", "B7",
  "Cmaj7", "Gmaj7", "Em7", "Am7", "Dm7",
  "Asus2", "Dsus2", "Esus4", "Asus4", "Dsus4",
]);
// Majors that have a known no-barre alternative (see NO_BARRE_ALTERNATIVES).
const EASY_WITH_ALT = new Set(["F", "F#", "Gb", "B", "Bb", "A#"]);

function chordDifficulty(chord: string): number {
  const m = chord.match(/^([A-G][#b]?)(m)?/);
  if (!m) return 2;
  const root = m[1];
  const isMinor = m[2] === "m";
  const key = isMinor ? `${root}m` : root;
  if (OPEN_CHORDS.has(key)) return 0;
  if (!isMinor && EASY_WITH_ALT.has(root)) return 1;
  return 2;
}

function bestBeginnerTranspose(chords: string[]): number {
  const order = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
  let best = 0;
  let bestScore = Infinity;
  for (const delta of order) {
    let score = 0;
    for (const c of chords) {
      score += chordDifficulty(transposeChord(c, delta));
    }
    if (score < bestScore) {
      bestScore = score;
      best = delta;
    }
  }
  return best;
}

// ─── Chord row layout and copy ──────────────────────────────────────────────
// Single-pass cluster-overlap fix: push later chords right so each gets at
// least 1ch of breathing room.
function placeChords(chords: { chord: string; col: number }[], transpose: number) {
  const sorted = [...chords].sort((a, b) => a.col - b.col);
  let lastEnd = -1;
  return sorted.map(({ chord, col }) => {
    const tr = transposeChord(chord, transpose);
    const finalCol = col > lastEnd ? col : lastEnd + 1;
    lastEnd = finalCol + tr.length;
    return { tr, col: finalCol };
  });
}

// The chord row as plain text, chords padded to their columns ("Am     C  G").
function chordLineText(placed: { tr: string; col: number }[]): string {
  let line = "";
  for (const { tr, col } of placed) line = line.padEnd(col, " ") + tr;
  return line;
}

// Copying the song puts chords over the lyrics with their spaces, the format
// the song editor reads back. Without it the absolutely placed chords come out
// glued together and the editor no longer sees them as chords.
function copyWithChordSpacing(e: React.ClipboardEvent<HTMLDivElement>) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  const frag = sel.getRangeAt(0).cloneContents();
  if (!frag.querySelector("[data-copy-chords]")) return;
  frag.querySelectorAll("[data-no-copy]").forEach((n) => n.remove());
  frag.querySelectorAll<HTMLElement>("[data-copy-chords]").forEach((n) => {
    n.textContent = n.dataset.copyChords ?? "";
  });
  frag.querySelectorAll<HTMLElement>("[data-copy-label]").forEach((n) => {
    n.textContent = `${n.dataset.copyLabel}:`;
    n.style.textTransform = "none";
  });
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-99999px;top:0;white-space:pre";
  box.appendChild(frag);
  document.body.appendChild(box);
  const text = box.innerText.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  box.remove();
  if (!text) return;
  e.clipboardData.setData("text/plain", text);
  e.preventDefault();
}

// ─── Line wrapping ──────────────────────────────────────────────────────────
// Split a chord+lyric line into segments that fit within `charsPerRow` columns.
// Each segment keeps its own lyric substring + chord list re-anchored to segment
// start, so the renderer can draw them as independent mono rows without losing
// chord-over-character alignment.
type LineSegment = {
  lyrics: string;
  lyricsCol: number;
  chords: { chord: string; col: number }[];
  inlineChords?: boolean;
  marker?: string;
};

function wrapLine(
  line: { lyrics: string; lyricsCol: number; chords: { chord: string; col: number }[]; inlineChords?: boolean; marker?: string },
  chords: { chord: string; col: number; len: number }[],
  charsPerRow: number,
): LineSegment[] {
  // Marker chips are tiny and never wrap — emit as a single segment.
  if (line.marker) {
    return [{ lyrics: "", lyricsCol: 0, chords: [], marker: line.marker }];
  }
  const lyricsEnd = line.lyricsCol + line.lyrics.length;
  const chordsEnd = chords.reduce((m, c) => Math.max(m, c.col + c.len), 0);
  const total = Math.max(lyricsEnd, chordsEnd);
  if (total <= charsPerRow || charsPerRow === Infinity) {
    return [{ lyrics: line.lyrics, lyricsCol: line.lyricsCol, chords: line.chords, inlineChords: line.inlineChords }];
  }

  const segments: LineSegment[] = [];
  let absStart = 0;
  while (absStart < total) {
    let absEnd = Math.min(absStart + charsPerRow, total);
    // Prefer breaking at a space inside the lyric window, never mid-chord.
    if (absEnd < total) {
      // Don't cut a chord in half.
      const chordStraddle = chords.find((c) => c.col < absEnd && c.col + c.len > absEnd);
      if (chordStraddle) absEnd = chordStraddle.col;

      // Try to back-off to a space within the lyric range.
      const lyricAbsStart = line.lyricsCol;
      const scanFrom = Math.min(absEnd, lyricsEnd);
      const minBreak = absStart + Math.max(8, Math.floor(charsPerRow / 3));
      for (let p = scanFrom; p > minBreak; p--) {
        const i = p - lyricAbsStart;
        if (i > 0 && i < line.lyrics.length && line.lyrics[i] === " ") {
          absEnd = p;
          break;
        }
      }
    }

    const lStart = Math.max(0, absStart - line.lyricsCol);
    const lEnd = Math.max(0, absEnd - line.lyricsCol);
    let segLyrics = line.lyrics.slice(lStart, lEnd);
    let segLyricsCol = absStart === 0 ? line.lyricsCol : Math.max(0, line.lyricsCol - absStart);

    // On wrapped continuations drop a leading space to avoid phantom indent,
    // and move the chords left by the same amount so they stay on their letters.
    // Without the shift an inline chord ("…з акордом Bm") was cut one char early:
    // a stray plain "B" before the orange "Bm".
    let shift = 0;
    if (absStart > 0 && segLyrics.startsWith(" ")) {
      const trimmed = segLyrics.replace(/^ +/, "");
      shift = segLyrics.length - trimmed.length;
      segLyrics = trimmed;
      segLyricsCol = 0;
    }

    const segChords = line.chords
      .filter((c) => c.col >= absStart && c.col < absEnd)
      .map((c) => ({ chord: c.chord, col: Math.max(0, c.col - absStart - shift) }));

    segments.push({ lyrics: segLyrics, lyricsCol: segLyricsCol, chords: segChords, inlineChords: line.inlineChords });
    absStart = absEnd;
  }
  return segments;
}

// ─── SongViewer ───────────────────────────────────────────────────────────────

export function SongViewer({
  song: sourceSong,
  editHref,
  editSlot,
  initialTranspose = 0,
  trackView = true,
  autoBeginner = false,
}: {
  song: Song;
  editHref?: string;
  /** Admin "Edit" button rendered at the bottom of the mobile tools sheet. */
  editSlot?: ReactNode;
  /** Saved transpose from the user's playlist (or ?t= URL param) — the song
   *  opens already shifted to the key it was saved in. The song page resolves
   *  this on the client after mount, so the prop can change once; we follow it. */
  initialTranspose?: number;
  /** Count a view for the active variant. The song page passes false until
   *  ?v= / the saved variant are resolved, so a shared `?v=` link doesn't also
   *  credit the primary arrangement it briefly mounted with. */
  trackView?: boolean;
  /** Turn the beginner toggle on once (the song was opened from
   *  «Для початківців»). Arrives after mount, like `initialTranspose`. */
  autoBeginner?: boolean;
}) {
  // «Простіші акорди»: Am7 → Am, Cmaj7 → C (see simplify-chords.ts). Every
  // chord the page shows comes from `song`, so swapping it here covers the
  // lyrics, the diagrams and copying.
  const [simpleChords, setSimpleChords] = useState(false);
  const song = useMemo(
    () => (simpleChords ? simplifySong(sourceSong) : sourceSong),
    [sourceSong, simpleChords],
  );
  const [transpose, setTranspose] = useState(initialTranspose);
  // Header save button stores this value into playlist_songs.transpose.
  usePublishTranspose(transpose);
  const [fontSize, setFontSize] = useState(16);
  const [scrollSpeed, setScrollSpeed] = useState(0);
  // Hide the auto-scroll control when the page already fits the viewport.
  const [pageScrollable, setPageScrollable] = useState(false);
  // Mirror to a ref so the global Space-key handler — bound once on mount with
  // empty deps — reads the latest value instead of the initial `false`.
  const pageScrollableRef = useRef(false);
  useEffect(() => { pageScrollableRef.current = pageScrollable; }, [pageScrollable]);
  const [noBarreMode, setNoBarreMode] = useState(false);
  const [beginnerMode, setBeginnerMode] = useState(false);
  // Follow a late `initialTranspose` (the song page resolves ?t= / the saved
  // key on the client, after mount) — but only while the user hasn't moved
  // the key themselves in the meantime; a saved +2 must not undo a manual +1
  // or unlight beginner mode. State adjusted during render, per the React
  // docs, so the new key commits in the same pass.
  //
  // A variant switch resets the key outright: arrangements are often written
  // in different keys, so +3 picked for one is rarely right for another. The
  // new variant opens in its own key (`initialTranspose` — ?t= or the key
  // saved with it, else 0); beginner mode stays on and re-picks the easiest
  // key for the new chords.
  const [seenInitialTranspose, setSeenInitialTranspose] = useState(initialTranspose);
  const [seenVariantId, setSeenVariantId] = useState(song.activeVariantId);
  const variantChanged = song.activeVariantId !== seenVariantId;
  if (variantChanged || initialTranspose !== seenInitialTranspose) {
    if (variantChanged) {
      setSeenVariantId(song.activeVariantId);
      setTranspose(beginnerMode ? bestBeginnerTranspose(song.chords) : initialTranspose);
    } else if (transpose === seenInitialTranspose && !beginnerMode) {
      setTranspose(initialTranspose);
    }
    setSeenInitialTranspose(initialTranspose);
  }
  const [autoBeginnerDone, setAutoBeginnerDone] = useState(false);
  if (autoBeginner && !autoBeginnerDone) {
    setAutoBeginnerDone(true);
    // Only when there is something to fix: a song that is already all open
    // chords stays as written, toggle off.
    if (!beginnerMode && !isNoBarreSong(song.chords)) {
      setBeginnerMode(true);
      setNoBarreMode(true);
      setTranspose(bestBeginnerTranspose(song.chords));
    }
  }
  const [focusMode, , toggleFocusMode] = useFocusMode();
  const [showTabs] = useShowTabs();
  const [tabsFsOpen, setTabsFsOpen] = useState(false);
  const sectionsRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [chWidth, setChWidth] = useState(0);

  // Track container width so we can word-wrap lines that don't fit.
  // useLayoutEffect (not useEffect) so the first measured re-wrap commits
  // before the browser paints the post-hydration frame — no visible jump.
  useLayoutEffect(() => {
    const el = sectionsRef.current;
    if (!el) return;
    const update = () => {
      const cs = getComputedStyle(el);
      const padL = parseFloat(cs.paddingLeft) || 0;
      const padR = parseFloat(cs.paddingRight) || 0;
      setContainerWidth(Math.max(0, el.clientWidth - padL - padR));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure real monospace char width from a 10-char probe at the active font
  // size. More reliable than an em multiplier — handles Cyrillic widths and the
  // specific mono stack we're rendering with.
  useLayoutEffect(() => {
    const el = probeRef.current;
    if (!el) return;
    const w = el.getBoundingClientRect().width / 10;
    if (w > 0) setChWidth(w);
  }, [fontSize, containerWidth]);

  // Available columns per row. Once the container is measured, use the exact
  // width (this is the canonical, final wrapping — identical for everyone).
  //
  // Before measurement (SSR + first client render) the page doesn't know the
  // device: it is served from the ISR cache, identical for phones and
  // desktops (it used to sniff the User-Agent, which forced a server render
  // per visit). So the pre-measure markup carries BOTH wrappings and lets CSS
  // pick — `md:hidden` shows the phone-width estimate below 768px, the
  // unwrapped copy above. Each viewport paints its own correct layout first,
  // then the measured re-wrap replaces both with the exact one (in a layout
  // effect, before the post-hydration paint). Without the phone copy the
  // server HTML is unwrapped and the re-wrap shifts the whole lyric block
  // down (~0.2 CLS on phones). Costs ~15–30 KB of raw HTML per song (the
  // lyric block is 9–13 % of the page), ~2–3 KB after Brotli.
  const effChWidth = chWidth || fontSize * 0.62;
  // ~360px phone minus the page's horizontal padding (px-4 = 16px each side).
  const SSR_MOBILE_LYRIC_WIDTH = 326;
  const colsFor = (width: number) => Math.max(12, Math.floor(width / effChWidth) - 1);
  const measuredCols = containerWidth ? colsFor(containerWidth) : null;
  const ssrMobileCols = colsFor(SSR_MOBILE_LYRIC_WIDTH);

  // Placeholder height for a content-visibility section, from data we already
  // have at render time: line count, which lines carry a chord row, and how
  // many visual rows each line wraps into at the current column width. Being
  // close matters — the browser lays the section out at this height until it
  // scrolls near the viewport, then snaps to the real one; every pixel of
  // error is a layout shift on slower devices (the old flat 500px was off by
  // up to ~430px per section and put long songs at field CLS 0.6–0.8).
  const estimateSectionHeight = (section: SongSection, charsPerRow: number): number => {
    const rowUnit = fontSize * 1.4;
    let h = section.label ? 28 : 0;
    for (const line of section.lines) {
      const totalCols = line.lyricsCol + line.lyrics.length;
      const visualRows =
        charsPerRow === Infinity ? 1 : Math.max(1, Math.ceil(Math.max(1, totalCols) / charsPerRow));
      const hasChordRow = !line.inlineChords && line.chords.length > 0;
      h += visualRows * (hasChordRow ? 2 : 1) * rowUnit + 4;
      if (visualRows > 1) h += 14; // wrapped lines push the next one down by 14px
    }
    return Math.max(60, Math.round(h));
  };

  const toggleBeginner = () => {
    trigger("light");
    if (beginnerMode) {
      setBeginnerMode(false);
      setNoBarreMode(false);
      setTranspose(0);
    } else {
      const delta = bestBeginnerTranspose(song.chords);
      setTranspose(delta);
      setNoBarreMode(true);
      setBeginnerMode(true);
    }
  };
  // Manual transpose breaks beginner mode's "no barre" guarantee: the chosen
  // key no longer matches bestBeginnerTranspose and most chords become barre
  // again. Drop the toggle so it doesn't stay lit while barre chords reappear.
  const adjustTranspose = (delta: number) => {
    setTranspose((p) => p + delta);
    if (beginnerMode) {
      setBeginnerMode(false);
      setNoBarreMode(false);
    }
  };
  const { trigger } = useHaptics();
  const voicingState = useVoicings(song.slug, song.chordVoicings);

  // Fire-and-forget view increment — once per variant per browser session.
  const activeVariantId = song.activeVariantId;
  useEffect(() => {
    if (!trackView || !activeVariantId) return;
    const key = `diez:viewed:${activeVariantId}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch {}
    // Straight to the Supabase RPC (migration 033), not through our own
    // /api route: one Vercel function call + CDN request less per view.
    // Plain fetch, not supabase-js — that client is a 60 KB lazy chunk.
    fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/increment_variant_views`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      },
      body: JSON.stringify({ v_id: activeVariantId }),
      keepalive: true,
    }).catch(() => {});
  }, [activeVariantId, trackView]);

  // Auto-scroll loop. Stops when the bottom of the last lyrics block reaches
  // the viewport bottom — so the footer never enters the fold during auto-play.
  useEffect(() => {
    if (scrollSpeed === 0) return;
    // Sub-pixel accumulator: allows speed < 1 px/tick for smooth slow scroll.
    // Base: scrollSpeed=1 → ~10 px/sec (1 px per 100ms tick).
    let acc = 0;
    const pxPerTick = scrollSpeed * 0.5;
    const interval = setInterval(() => {
      const el = sectionsRef.current;
      if (el) {
        const bottom = el.getBoundingClientRect().bottom;
        const limit = window.scrollY + bottom - window.innerHeight + 20;
        if (window.scrollY >= limit) {
          setScrollSpeed(0);
          return;
        }
      }
      acc += pxPerTick;
      if (acc >= 1) {
        const px = Math.floor(acc);
        acc -= px;
        window.scrollBy({ top: px, left: 0, behavior: "auto" });
      }
    }, 50);
    return () => clearInterval(interval);
  }, [scrollSpeed]);

  const handleScrollToggle = () => {
    if (!pageScrollableRef.current) return;
    trigger("light");
    setScrollSpeed((prev) => (prev === 0 ? 1 : 0));
  };

  // Hide auto-scroll when the lyrics block itself fits within the first
  // viewport — measuring the lyrics container directly (not the whole
  // document) so a tall sidebar or footer doesn't keep the widget around
  // when there's nothing left for the user to scroll *to*.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const el = sectionsRef.current;
      if (!el) { setPageScrollable(false); return; }
      const rect = el.getBoundingClientRect();
      const lyricsBottomAbs = rect.bottom + window.scrollY;
      setPageScrollable(lyricsBottomAbs > window.innerHeight + 24);
    };
    update();
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    if (sectionsRef.current) ro.observe(sectionsRef.current);
    return () => {
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, []);

  // If the page becomes non-scrollable while autoscrolling (e.g. focus mode
  // collapses content), stop the loop so it doesn't sit idle ticking.
  useEffect(() => {
    if (!pageScrollable && scrollSpeed > 0) setScrollSpeed(0);
  }, [pageScrollable, scrollSpeed]);

  // Global shortcuts: Space → toggle auto-scroll; F → toggle focus mode.
  // Layout-independent (uses e.code). Ignored in input/textarea/select/contenteditable.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const isSpace = e.code === "Space" || e.key === " ";
      const isF = e.code === "KeyF";
      const isT = e.code === "KeyT";
      if (!isSpace && !isF && !isT) return;
      const t = e.target as HTMLElement | null;
      if (t) {
        const tag = t.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable) return;
      }
      e.preventDefault();
      if (isSpace) handleScrollToggle();
      else if (isF) toggleFocusMode();
      else if (isT) toggleTool("tuner");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleScrollSpeed = (delta: number) => {
    trigger("light");
    setScrollSpeed((prev) => {
      if (prev === 0 && delta > 0) return 1;
      return Math.max(0, Math.min(5, prev + delta));
    });
  };

  const [expandedTool, setExpandedTool] = useState<"font" | "tuner" | null>(null);
  const toggleTool = (tool: "font" | "tuner") => {
    trigger("light");
    setExpandedTool((prev) => (prev === tool ? null : tool));
  };

  // Mobile bottom sheet — built on popover="manual" + vertical scroll-snap.
  // Browser handles the swipe-down dismissal gesture natively (momentum,
  // velocity, snap-to-position). YouTube iframe inside stays mounted across
  // open/close cycles because popover doesn't destroy DOM content. See
  // .dz-bottom-sheet styles in globals.css for the CSS architecture.
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetDrawerRef = useRef<HTMLDivElement | null>(null);
  // Mirrors the popover's open state for browsers where `:popover-open`
  // isn't a valid selector (see isPopoverOpen above).
  const popoverShownRef = useRef(false);
  const sheetScrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetContentRef = useRef<HTMLDivElement | null>(null);

  // Auto-collapse the expanded tool (e.g. tuner) when the sheet closes —
  // otherwise the mic would stay live in the background.
  useEffect(() => {
    if (!sheetOpen) setExpandedTool(null);
  }, [sheetOpen]);

  // Drive the popover lifecycle + initial scroll position from sheetOpen.
  // Desktop (>=lg) is `display:none` on the drawer, so showPopover() would
  // throw there — bail early.
  useEffect(() => {
    const drawer = sheetDrawerRef.current;
    const scroller = sheetScrollerRef.current;
    if (!drawer || !scroller) return;
    if (window.matchMedia("(min-width: 1024px)").matches) return;

    if (sheetOpen && !isPopoverOpen(drawer, popoverShownRef)) {
      try {
        drawer.showPopover();
      } catch {
        // Already shown, or the drawer isn't a valid popover target in this
        // browser — nothing to animate, and nothing worth crashing over.
        return;
      }
      popoverShownRef.current = true;
      // Browser opens the popover at scroll-initial-target (closed spacer
      // at top). Now scroll to the bottom (open) — scroll-behavior:smooth
      // animates the sheet in.
      const animateOpen = () => {
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
      };
      if (CSS.supports("scroll-initial-target", "nearest")) {
        animateOpen();
      } else {
        // Fallback (Safari/Firefox today): jump-scroll to closed first,
        // wait two frames so the jump commits, then animate open.
        scroller.scrollTo({ top: 0, behavior: "instant" });
        requestAnimationFrame(() => requestAnimationFrame(animateOpen));
      }
    } else if (!sheetOpen && isPopoverOpen(drawer, popoverShownRef)) {
      // Scroll to closed; the IntersectionObserver below hides the popover
      // once the sheet has fully left the viewport, so the close animation
      // is visible to the user.
      scroller.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [sheetOpen]);

  // IntersectionObserver — when the sheet leaves the viewport (closed via
  // swipe or scroll), hide the popover so the next open starts fresh.
  useEffect(() => {
    const drawer = sheetDrawerRef.current;
    const content = sheetContentRef.current;
    if (!drawer || !content) return;
    // innerHeight can be 0 (headless/backgrounded contexts) — 1/0 = Infinity
    // makes the IntersectionObserver constructor throw on a non-finite
    // threshold and takes the whole page down with it.
    const threshold = window.innerHeight > 0 ? Math.max(1 / window.innerHeight, 0.01) : 0.01;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio < threshold && isPopoverOpen(drawer, popoverShownRef)) {
          try {
            drawer.hidePopover();
          } catch {
            // Not open any more — harmless.
          }
          popoverShownRef.current = false;
          // Sync React state — important when dismissal came from a swipe
          // (no setSheetOpen call would have fired from the markup itself).
          setSheetOpen(false);
        }
      },
      { root: drawer, threshold: [threshold, 1] },
    );
    io.observe(content);
    return () => io.disconnect();
  }, []);

  // Backdrop fade fallback for browsers without scroll-driven animations
  // (Firefox today). Mirrors the @keyframes in globals.css.
  useEffect(() => {
    const scroller = sheetScrollerRef.current;
    const drawer = sheetDrawerRef.current;
    if (!scroller || !drawer) return;
    if (CSS.supports("animation-timeline: scroll()")) return;
    const onScroll = () => {
      const max = scroller.scrollHeight - scroller.clientHeight;
      const ratio = max > 0 ? scroller.scrollTop / max : 0;
      drawer.style.setProperty("--sheet-backdrop", String(ratio));
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, []);

  // Light-dismiss: tap on the backdrop region (anywhere in the drawer
  // outside the sheet content) closes it. Done manually because
  // popover="manual" disables the auto light-dismiss behaviour.
  useEffect(() => {
    const drawer = sheetDrawerRef.current;
    if (!drawer) return;
    const onClick = (e: MouseEvent) => {
      const content = sheetContentRef.current;
      if (content && !content.contains(e.target as Node)) {
        setSheetOpen(false);
      }
    };
    drawer.addEventListener("click", onClick);
    return () => drawer.removeEventListener("click", onClick);
  }, []);

  // Esc key — popover="manual" doesn't handle Esc automatically (only "auto"
  // does), so wire it up while the sheet is open.
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSheetOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheetOpen]);

  // Haptic feedback at the user-perceived close moment. Open already gets
  // haptic from the trigger button itself (the existing trigger("light")
  // onClick), so this useEffect only fires on the open→close transition —
  // covering all close paths (X button, light-dismiss tap, Esc, swipe-down).
  const wasSheetOpenRef = useRef(false);
  useEffect(() => {
    if (wasSheetOpenRef.current && !sheetOpen) {
      trigger("light");
    }
    wasSheetOpenRef.current = sheetOpen;
  }, [sheetOpen, trigger]);

  // Fade mask on the chord list — recomputes when chords, voicings, or transpose change
  // (voicing switches can change row count; transpose can change chord names).
  const chordScroll = useScrollFade<HTMLDivElement>([song.chords, transpose, noBarreMode, voicingState]);

  // A chord-less arrangement (fingerstyle / tab-only variant) has nothing for
  // the chord tooling to act on — hide diagrams, transpose, beginner mode and
  // the instrument switch, and let the lyrics take the freed column.
  const hasChords = song.chords.length > 0;

  const beginnerButton = (
    <button
      type="button"
      onClick={toggleBeginner}
      className="w-full te-surface px-3 py-2 flex items-center justify-between gap-2 transition-colors"
      style={{
        borderRadius: "1rem",
        background: beginnerMode ? "rgba(255,136,0,0.12)" : undefined,
      }}
    >
      <div className="flex items-center gap-2 text-left min-w-0">
        <Sparkles
          size={15}
          strokeWidth={2}
          style={{ color: beginnerMode ? "var(--orange)" : "var(--text-muted)", flexShrink: 0 }}
        />
        <div className="min-w-0">
          <div
            className="text-[13px] font-bold leading-tight"
            style={{ color: beginnerMode ? "var(--orange)" : "var(--text)" }}
          >
            Режим для новачка
          </div>
          <div
            className="text-[11px] leading-tight mt-0.5"
            style={{ color: "var(--text-muted)" }}
          >
            Тональність і аплікатури без баре
          </div>
        </div>
      </div>
      <ToggleKnob active={beginnerMode} />
    </button>
  );

  // Only offered when it would change something.
  const canSimplify = sourceSong.chords.some((c) => simplifyChord(c) !== c);
  const toggleSimple = () => {
    trigger("light");
    setSimpleChords((v) => !v);
  };
  const simpleButton = canSimplify ? (
    <button
      type="button"
      onClick={toggleSimple}
      className="w-full te-surface px-3 py-2 flex items-center justify-between gap-2 transition-colors"
      style={{
        borderRadius: "1rem",
        background: simpleChords ? "rgba(255,136,0,0.12)" : undefined,
      }}
    >
      <div className="min-w-0 text-left">
        <div
          className="text-[13px] font-bold leading-tight"
          style={{ color: simpleChords ? "var(--orange)" : "var(--text)" }}
        >
          Простіші акорди
        </div>
        <div className="text-[11px] leading-tight mt-0.5" style={{ color: "var(--text-muted)" }}>
          Am7 → Am, Cmaj7 → C
        </div>
      </div>
      <ToggleKnob active={simpleChords} />
    </button>
  ) : null;

  return (
    <div className="relative">
      {/* ── 3-column grid (desktop) ───────────────────────────────────────── */}
      <div
        className={focusMode ? "lg:mx-auto lg:max-w-3xl" : "lg:grid lg:gap-5"}
        // minmax(0, 1fr): a plain 1fr can't shrink below its content, so a long
        // unwrapped tab line widened the whole page before TabView measured it.
        style={focusMode ? undefined : { gridTemplateColumns: hasChords ? "280px minmax(0, 1fr) 260px" : "minmax(0, 1fr) 260px" }}
      >
        {/* ── LEFT: Chord diagrams + Transpose/Capo (sticky) — chord tools,
               dropped entirely for chord-less (tab-only) arrangements ───── */}
        {hasChords && (
        <aside
          className={`${focusMode ? "hidden" : "hidden lg:flex"} flex-col self-start sticky top-6 gap-4 min-h-0`}
          style={{ maxHeight: "calc(100vh - 3rem)" }}
        >
          {beginnerButton}
          {simpleButton}

          {/* Transpose */}
          <ControlBlock label="Транспонування">
            <div className="flex items-center justify-between">
              <AdjusterButton onClick={() => adjustTranspose(-1)} aria-label="Понизити тон"><Minus size={16} strokeWidth={2} /></AdjusterButton>
              <span className="font-mono font-bold text-sm" style={{ color: "var(--text)" }}>
                {transpose > 0 ? `+${transpose}` : transpose}
              </span>
              <AdjusterButton onClick={() => adjustTranspose(1)} aria-label="Підвищити тон"><Plus size={16} strokeWidth={2} /></AdjusterButton>
            </div>
          </ControlBlock>

          <div className="te-surface px-3 pt-4 pb-3 rounded-2xl flex flex-col min-h-0 overflow-hidden">
            <div className="mb-3 flex-shrink-0">
              <InstrumentSwitch />
            </div>
            <div
              ref={chordScroll.ref}
              onScroll={chordScroll.onScroll}
              className="overflow-y-auto -mx-1 px-1 -my-1 py-1 scrollbar-none"
              style={{
                WebkitMaskImage: buildFadeMask(chordScroll.fadeTop, chordScroll.fadeBottom),
                maskImage: buildFadeMask(chordScroll.fadeTop, chordScroll.fadeBottom),
                WebkitOverflowScrolling: "touch",
              }}
            >
              <ChordPanel chords={song.chords} transpose={transpose} voicingState={voicingState} noBarreMode={noBarreMode} customVoicings={song.customVoicings} />
            </div>
          </div>

        </aside>
        )}

        {/* ── CENTER: Lyrics ───────────────────────────────────────────────── */}
        <div>
          {/* Mobile: trigger button opens bottom sheet with all controls */}
          <button
            type="button"
            onClick={() => { trigger("light"); setSheetOpen(true); }}
            className="lg:hidden mb-4 w-full te-surface rounded-2xl px-4 py-3 flex items-center justify-between"
          >
            <span
              className="text-[10px] font-bold tracking-widest uppercase"
              style={{ color: "var(--text-muted)", opacity: 0.6 }}
            >
              Інструменти
            </span>
            <ChevronDown size={14} style={{ color: "var(--text-muted)" }} />
          </button>

          {/* Bottom sheet — popover="manual" + vertical scroll-snap pattern.
              Browser handles swipe-down dismissal natively (momentum,
              velocity, snap-to-position). Always mounted in DOM so the
              embedded YouTube iframe survives open/close cycles.

              Architecture: drawer popover wraps a vertical scroller with
              two snap stops — a viewport-height spacer at the top (closed)
              and the sheet content at the bottom (open). The user swipes
              the sheet down to dismiss; browser scroll-snap handles the
              gesture physics. See .dz-bottom-sheet styles in globals.css. */}
          <div
            ref={sheetDrawerRef}
            popover="manual"
            className="dz-bottom-sheet lg:hidden"
            aria-label="Інструменти"
          >
            <div ref={sheetScrollerRef} className="dz-bottom-sheet-scroller">
              {/* Closed-stop spacer — the empty viewport region the sheet
                  snaps to when dismissed. */}
              <div className="dz-bottom-sheet-spacer" aria-hidden="true" />
              {/* Open-stop content — the sheet itself. */}
              <div
                ref={sheetContentRef}
                className="dz-bottom-sheet-content te-surface"
                tabIndex={-1}
              >
                {/* Drag handle + header */}
                <div className="flex flex-col items-center pt-2 pb-1 flex-shrink-0">
                  <span
                    style={{
                      width: 36,
                      height: 4,
                      borderRadius: 2,
                      background: "var(--text-muted)",
                      opacity: 0.3,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between px-4 py-2 flex-shrink-0">
                  <span
                    className="text-[10px] font-bold tracking-widest uppercase"
                    style={{ color: "var(--text-muted)", opacity: 0.6 }}
                  >
                    Інструменти
                  </span>
                  <button
                    type="button"
                    onClick={() => setSheetOpen(false)}
                    aria-label="Закрити"
                    className="te-icon-btn te-icon-btn-sm"
                  >
                    <X size={16} strokeWidth={2} />
                  </button>
                </div>
                <div className="overflow-y-auto px-4 pb-5 pt-4 flex flex-col gap-5" style={{ WebkitOverflowScrolling: "touch" }}>{/* keyframes for translateY animation removed — scroll-snap drives the slide in/out now */}
              {/* Audio player (compact) — at top */}
              {song.youtubeId && (
                <div className="pb-3" style={{ borderBottom: "1px solid var(--border, rgba(0,0,0,0.08))" }}>
                  <SongPlayer
                    youtubeId={song.youtubeId}
                    title={song.title}
                    artist={song.artist}
                    compact
                  />
                </div>
              )}
              {/* Tuner */}
              <TeButton
                shape="pill"
                onClick={() => toggleTool("tuner")}
                active={expandedTool === "tuner"}
                icon={Gauge}
                iconSize={14}
                className="w-full py-2 text-xs font-bold justify-center"
                style={{
                  borderRadius: "1rem",
                  color: expandedTool === "tuner" ? "var(--orange)" : "var(--text-muted)",
                }}
              >
                Тюнер
              </TeButton>
              {expandedTool === "tuner" && (
                <div className="max-w-sm mx-auto w-full">
                  <TunerWidget onClose={() => setExpandedTool(null)} />
                </div>
              )}

              {/* Chords */}
              <div>
                {/* Rhythm — rendered only when the song has strumming patterns
                    AND the active variant has chords: strums accompany chord
                    playing, so a fingerstyle/tab-only variant hides them. */}
                {song.strumPatterns && song.strumPatterns.length > 0 && song.chords.length > 0 && (
                  <div className="mb-3">
                    <StrumPatternList patterns={song.strumPatterns} />
                  </div>
                )}
                {/* Chord tooling — hidden for chord-less (tab-only) variants. */}
                {hasChords && (
                <>
                {/* Beginner mode */}
                <button
                  type="button"
                  onClick={toggleBeginner}
                  className="mb-3 w-full flex items-center gap-2 px-3 py-2 transition-colors"
                  style={{
                    borderRadius: "0.75rem",
                    background: beginnerMode ? "rgba(255,136,0,0.10)" : "transparent",
                    border: "1px solid var(--border, rgba(0,0,0,0.06))",
                  }}
                >
                  <Sparkles
                    size={14}
                    strokeWidth={2}
                    style={{ color: beginnerMode ? "var(--orange)" : "var(--text-muted)", flexShrink: 0 }}
                  />
                  <span
                    className="text-[12px] font-bold flex-1 text-left"
                    style={{ color: beginnerMode ? "var(--orange)" : "var(--text)" }}
                  >
                    Без баре
                  </span>
                  <ToggleKnob active={beginnerMode} />
                </button>
                {canSimplify && (
                  <button
                    type="button"
                    onClick={toggleSimple}
                    className="mb-3 w-full flex items-center gap-2 px-3 py-2 transition-colors"
                    style={{
                      borderRadius: "0.75rem",
                      background: simpleChords ? "rgba(255,136,0,0.10)" : "transparent",
                      border: "1px solid var(--border, rgba(0,0,0,0.06))",
                    }}
                  >
                    <span
                      className="text-[12px] font-bold flex-1 text-left"
                      style={{ color: simpleChords ? "var(--orange)" : "var(--text)" }}
                    >
                      Простіші акорди
                    </span>
                    <ToggleKnob active={simpleChords} />
                  </button>
                )}
                {/* Transpose */}
                <div
                  className="mb-3 flex items-center justify-between gap-3 px-3 py-2"
                  style={{
                    borderRadius: "0.75rem",
                    border: "1px solid var(--border, rgba(0,0,0,0.06))",
                  }}
                >
                  <span className="text-xs font-bold" style={{ color: "var(--text)" }}>
                    Транспонування
                  </span>
                  <div className="flex items-center gap-2">
                    <AdjusterButton onClick={() => adjustTranspose(-1)} aria-label="Понизити тон">
                      <Minus size={16} strokeWidth={2} />
                    </AdjusterButton>
                    <span
                      className="font-mono font-bold text-sm"
                      style={{ color: "var(--text)", minWidth: 24, textAlign: "center" }}
                    >
                      {transpose > 0 ? `+${transpose}` : transpose}
                    </span>
                    <AdjusterButton onClick={() => adjustTranspose(1)} aria-label="Підвищити тон">
                      <Plus size={16} strokeWidth={2} />
                    </AdjusterButton>
                  </div>
                </div>
                <div className="mb-3"><InstrumentSwitch /></div>
                <ChordPanel
                  chords={song.chords}
                  transpose={transpose}
                  voicingState={voicingState}
                  diagramWidth={92}
                  diagramHeight={115}
                  noBarreMode={noBarreMode}
                  customVoicings={song.customVoicings}
                />
                </>
                )}
              </div>

              {/* Font size — under chord diagrams, above Edit */}
              <div
                className="flex items-center justify-between gap-3 px-3 py-2"
                style={{
                  borderRadius: "0.75rem",
                  border: "1px solid var(--border, rgba(0,0,0,0.06))",
                }}
              >
                <span className="text-xs font-bold" style={{ color: "var(--text)" }}>
                  Розмір тексту
                </span>
                <div className="flex items-center gap-2">
                  <AdjusterButton
                    onClick={() => setFontSize((p) => Math.max(12, p - 2))}
                    aria-label="Менший текст"
                  >
                    <AArrowDown size={16} strokeWidth={2} />
                  </AdjusterButton>
                  <span
                    className="font-mono font-bold text-sm"
                    style={{ color: "var(--text)", minWidth: 24, textAlign: "center" }}
                  >
                    {fontSize}
                  </span>
                  <AdjusterButton
                    onClick={() => setFontSize((p) => Math.min(28, p + 2))}
                    aria-label="Більший текст"
                  >
                    <AArrowUp size={20} strokeWidth={2} />
                  </AdjusterButton>
                </div>
              </div>

              {/* Edit (admin only) — `editHref` for direct prop wiring,
                  `editSlot` for server-streamed Suspense (preferred: avoids
                  blocking the viewer on the admin DB lookup). */}
              {editHref && (
                <TeButton
                  shape="pill"
                  href={editHref}
                  icon={Pencil}
                  iconSize={14}
                  className="w-full py-2 text-xs font-bold justify-center"
                  style={{ borderRadius: "1rem", color: "var(--orange)" }}
                >
                  Редагувати
                </TeButton>
              )}
              {editSlot}
                </div>
              </div>
            </div>
          </div>

          {/* Song sections — single unified block */}
          <div
            ref={sectionsRef}
            onCopy={copyWithChordSpacing}
            className="-mx-4 pl-4 pr-5 overflow-x-hidden md:mx-0 md:px-4 md:py-3 md:rounded-2xl md:te-surface"
          >
            {/* Hidden probe — measures actual monospace char width at current font size */}
            <span
              ref={probeRef}
              aria-hidden
              data-no-copy
              className="font-mono"
              style={{
                position: "absolute",
                visibility: "hidden",
                whiteSpace: "pre",
                fontSize: `${fontSize}px`,
                pointerEvents: "none",
              }}
            >
              абвгдеєжзи
            </span>
            {(() => {
              const renderSections = (charsPerRow: number) => song.sections.map((section: SongSection, sIdx: number) => (
              <div
                key={sIdx}
                className={sIdx > 0 ? "mt-5" : ""}
                // Defer paint for off-screen song sections after the first two
                // (which are above-the-fold on most songs and shouldn't have
                // any first-paint hiccup). The placeholder height is estimated
                // from the section's own line count instead of a constant —
                // a flat 500px was off by up to ~300px per section, and every
                // section scrolled into view on a slow device snapped to its
                // real height. That snap was the field CLS of 0.6–0.8 on long
                // songs (short songs have ≤2 sections, never hit this path,
                // and sat at CLS 0 — the split that exposed the bug). Once the
                // browser measures the real height it remembers it (the `auto`
                // keyword) — so `sectionsRef.current.getBoundingClientRect()`
                // stays accurate and the auto-scroll loop stops at the right
                // place. Baseline since 2025-09; older browsers ignore.
                style={
                  sIdx >= 2
                    ? {
                        contentVisibility: "auto",
                        // header (~28px) + per line: chord row + lyric row at
                        // fontSize 16 × 1.4 line-height + the space-y-1 gap.
                        containIntrinsicSize: `auto ${estimateSectionHeight(section, charsPerRow)}px`,
                      }
                    : undefined
                }
              >
                {section.label && (
                  <div className="mb-2 flex items-center gap-3">
                    <span
                      className="text-[10px] font-bold tracking-widest uppercase whitespace-nowrap"
                      // opacity bumped 0.75 → 1.0 to clear WCAG AA in dark mode
                      // (10px bold needs 4.5:1; var(--text-muted) alone is enough).
                      style={{ color: "var(--text-muted)" }}
                      data-copy-label={section.label}
                    >
                      {section.label}
                    </span>
                    <span
                      className="flex-1 h-px"
                      style={{ background: "var(--border, rgba(0,0,0,0.08))" }}
                    />
                  </div>
                )}
                <div className="space-y-1">
                  {/* Tab block — global toggle (header button) gates visibility.
                      Hidden by default; renders above the chord/lyric rows when on. */}
                  {section.tab && showTabs && (
                    <div className="relative mb-3">
                      {/* Expand to the dedicated fullscreen tab viewer (all song
                          tabs, zoomable). Sits outside the scroll area so it
                          doesn't drift with horizontal scroll. */}
                      <div className="absolute top-1.5 z-10" style={{ right: 40 }}>
                        <TabPlayer tab={section.tab} />
                      </div>
                      <button
                        type="button"
                        onClick={() => setTabsFsOpen(true)}
                        aria-label="Таби на весь екран"
                        className="absolute top-1.5 right-1.5 z-10 inline-flex items-center justify-center rounded-lg te-pressable"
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
                      <div
                        className="te-inset rounded-xl overflow-x-auto scrollbar-none"
                        style={{ padding: "10px 12px", WebkitOverflowScrolling: "touch" }}
                      >
                        <TabView
                          tab={section.tab}
                          fontSize={Math.max(11, fontSize * 0.7)}
                          bg="var(--surface)"
                        />
                      </div>
                    </div>
                  )}
                  {(() => {
                    // Pre-compute all segments so each line knows if the previous
                    // one wrapped — wrapped lines get a bigger top margin below
                    // to visually separate the next chord/lyric pair from the
                    // trailing continuation row.
                    const perLine = section.lines.map((line) => {
                      const chordsMeta = line.chords.map((c) => ({
                        chord: c.chord,
                        col: c.col,
                        len: transposeChord(c.chord, transpose).length,
                      }));
                      return wrapLine(line, chordsMeta, charsPerRow);
                    });
                    return section.lines.map((_, i) => {
                      const segments = perLine[i];
                      const prevWrapped = i > 0 && perLine[i - 1].length > 1;
                      return (
                      <div
                        key={i}
                        className="font-mono"
                        style={{
                          fontSize: `${fontSize}px`,
                          color: "var(--text)",
                          marginTop: prevWrapped ? 14 : 0,
                        }}
                      >
                        {segments.map((seg, sIdx) => {
                          if (seg.marker) {
                            return (
                              <div key={sIdx} className="flex items-center gap-3 my-2">
                                <span
                                  className="text-[10px] font-bold tracking-widest uppercase whitespace-nowrap"
                                  style={{ color: "var(--text-muted)", opacity: 0.75 }}
                                >
                                  {seg.marker}
                                </span>
                                <span
                                  className="flex-1 h-px"
                                  style={{ background: "var(--border, rgba(0,0,0,0.08))" }}
                                />
                              </div>
                            );
                          }
                          const inlineMode = !!seg.inlineChords;
                          const hasChords = !inlineMode && seg.chords.length > 0;
                          const hasLyrics = seg.lyrics.length > 0;
                          const isWrap = sIdx > 0;
                          return (
                            <div
                              key={sIdx}
                              style={{
                                position: "relative",
                                lineHeight: 1.4,
                                whiteSpace: "pre",
                                marginTop: isWrap ? 2 : 0,
                              }}
                            >
                              {isWrap && (
                                <span
                                  aria-hidden
                                  data-no-copy
                                  style={{
                                    position: "absolute",
                                    left: "-1.1ch",
                                    top: hasChords ? `${fontSize * 1.3}px` : 0,
                                    color: "var(--text-muted)",
                                    opacity: 0.4,
                                    fontWeight: 400,
                                  }}
                                >
                                  ↳
                                </span>
                              )}
                              {hasChords && (() => {
                                const placed = placeChords(seg.chords, transpose);
                                return (
                                <div
                                  style={{ position: "relative", height: `${fontSize * 1.3}px`, whiteSpace: "pre" }}
                                  // Chords sit at absolute positions, so a plain copy glues them
                                  // together ("AmCG"). copyWithChordSpacing swaps in this line.
                                  data-copy-chords={chordLineText(placed)}
                                >
                                  {(() => {
                                    // Tahoma→monospace translation happens at SCRAPE time (see
                                    // the import script's renderChordLine). So the stored
                                    // chord col is already the lyric char index where the chord
                                    // should sit, and render is straight absolute positioning.
                                    // Single-pass cluster-overlap fix only — push subsequent chords
                                    // right so each gets at least 1ch of breathing room.
                                    // `ch` resolves against the element's OWN font. The
                                    // bold chord face has a narrower "0" than the 450
                                    // lyric face (SF Mono: ~10.76px vs ~10.94px at 16px),
                                    // so `left: Nch` on the bold span drifted ~0.2px per
                                    // column — 4–5px by the end of a line, enough to
                                    // land over the previous letter. The outer span
                                    // carries the LYRIC weight so its `ch` equals one
                                    // lyric cell; only the inner span is bold.
                                    return placed.map(({ tr, col }, j) => (
                                      <span
                                        key={j}
                                        style={{
                                          position: "absolute",
                                          left: `${col}ch`,
                                          top: 0,
                                          fontWeight: 450,
                                          letterSpacing: "normal",
                                        }}
                                      >
                                        <span
                                          style={{
                                            color: "var(--orange)",
                                            fontWeight: 700,
                                            letterSpacing: "-0.02em",
                                          }}
                                        >
                                          <ChordHover chord={tr} voicingState={voicingState} customVoicings={song.customVoicings}>
                                            {tr}
                                          </ChordHover>
                                        </span>
                                      </span>
                                    ));
                                  })()}
                                </div>
                                );
                              })()}
                              {hasLyrics && !inlineMode && (
                                <div style={{ fontWeight: 450, whiteSpace: "pre" }}>
                                  {" ".repeat(seg.lyricsCol)}
                                  {seg.lyrics}
                                  {/* Wrap continuation: if a chord sits past the
                                      lyric end (over empty space), run a faint
                                      baseline dotted line to the end of the row
                                      so the chord visually belongs to THIS row,
                                      not the next one. */}
                                  {isWrap && (() => {
                                    const lyricsEnd = seg.lyricsCol + seg.lyrics.length;
                                    const chordsMaxCol = seg.chords.reduce((m, c) => {
                                      const len = transposeChord(c.chord, transpose).length;
                                      return Math.max(m, c.col + len);
                                    }, 0);
                                    if (chordsMaxCol <= lyricsEnd + 1) return null;
                                    const rowEnd = Number.isFinite(charsPerRow) ? charsPerRow : chordsMaxCol;
                                    const gap = Math.max(0, rowEnd - lyricsEnd);
                                    if (gap < 2) return null;
                                    // Spaced-dot pattern ". . . ." — sits on
                                    // baseline, exactly 2ch per pair, so it
                                    // never overflows charsPerRow (avoids the
                                    // scrollbar-ResizeObserver feedback loop).
                                    const pairs = Math.floor(gap / 2);
                                    return (
                                      <span
                                        aria-hidden
                                        data-no-copy
                                        style={{ color: "var(--text-muted)", opacity: 0.6 }}
                                      >
                                        {". ".repeat(pairs)}
                                      </span>
                                    );
                                  })()}
                                </div>
                              )}
                              {hasLyrics && inlineMode && (
                                <div style={{ fontWeight: 450, whiteSpace: "pre" }}>
                                  {" ".repeat(seg.lyricsCol)}
                                  {(() => {
                                    // Walk the lyric string, wrapping chord-token
                                    // substrings (at their `col` positions) in an
                                    // orange span. Offsets are relative to
                                    // segment start (lyrics without leading pad).
                                    const parts: React.ReactNode[] = [];
                                    const sorted = [...seg.chords].sort((a, b) => a.col - b.col);
                                    let cursor = 0;
                                    sorted.forEach(({ chord, col }, j) => {
                                      const localStart = col - seg.lyricsCol;
                                      const tr = transposeChord(chord, transpose);
                                      // chord substring length in source may
                                      // differ from transposed name — use the
                                      // original un-transposed source length.
                                      const srcLen = seg.lyrics.slice(localStart).match(/^\S+/)?.[0].length ?? tr.length;
                                      if (localStart > cursor) {
                                        parts.push(seg.lyrics.slice(cursor, localStart));
                                      }
                                      parts.push(
                                        <span
                                          key={j}
                                          style={{
                                            color: "var(--orange)",
                                            fontWeight: 700,
                                            letterSpacing: "-0.02em",
                                          }}
                                        >
                                          <ChordHover chord={tr} voicingState={voicingState} customVoicings={song.customVoicings}>
                                            {tr}
                                          </ChordHover>
                                        </span>
                                      );
                                      cursor = localStart + srcLen;
                                    });
                                    if (cursor < seg.lyrics.length) {
                                      parts.push(seg.lyrics.slice(cursor));
                                    }
                                    return parts;
                                  })()}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                    });
                  })()}
                </div>
              </div>
              ));
              // Arrays of keyed wrappers in both branches: after measurement
              // the copy that was visible keeps its key, so React patches its
              // rows in place and only unmounts the hidden twin — instead of
              // tearing both copies down and mounting a third tree.
              if (measuredCols !== null) {
                const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 767.98px)").matches;
                return [<div key={narrow ? "m" : "d"}>{renderSections(measuredCols)}</div>];
              }
              return [
                <div key="m" className="md:hidden">{renderSections(ssrMobileCols)}</div>,
                <div key="d" className="hidden md:block">{renderSections(Infinity)}</div>,
              ];
            })()}
          </div>

          {/* Video lesson under the lyrics (facade until tapped). */}
          {song.lessonYoutubeId && (
            <SongVideo lesson={song.lessonYoutubeId} title={song.title} artist={song.artist} />
          )}
        </div>

        {/* ── RIGHT: Controls (sticky) ─────────────────────────────────────── */}
        <aside className={`${focusMode ? "hidden" : "hidden lg:block"} self-start sticky top-6`}>
          <div className="space-y-4">
            {/* Font size + Tuner toggle row */}
            <div className="flex gap-2">
              <TeButton
                shape="pill"
                onClick={() => setFontSize((p) => Math.max(12, p - 2))}
                aria-label="Менший текст"
                icon={AArrowDown}
                iconSize={16}
                className="py-2 font-bold"
                style={{ borderRadius: "1rem", color: "var(--text-muted)", minWidth: 44 }}
              />
              <TeButton
                shape="pill"
                onClick={() => setFontSize((p) => Math.min(28, p + 2))}
                aria-label="Більший текст"
                icon={AArrowUp}
                iconSize={16}
                className="py-2 font-bold"
                style={{ borderRadius: "1rem", color: "var(--text-muted)", minWidth: 44 }}
              />
              <TeButton
                shape="pill"
                onClick={() => toggleTool("tuner")}
                active={expandedTool === "tuner"}
                icon={Gauge}
                iconSize={14}
                title="Тюнер (T) — клавіша T"
                aria-label="Тюнер (T) — клавіша T"
                className="flex-1 py-2 text-xs font-bold"
                style={{ borderRadius: "1rem", color: expandedTool === "tuner" ? "var(--orange)" : "var(--text-muted)" }}
              >
                Тюнер (T)
              </TeButton>
            </div>
            {expandedTool === "tuner" && (
              <TunerWidget onClose={() => setExpandedTool(null)} />
            )}

            {/* Auto scroll — hidden when the page already fits the viewport. */}
            {pageScrollable && (
            <ControlBlock label="Автоскрол">
              {scrollSpeed > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <AdjusterButton onClick={() => handleScrollSpeed(-1)} aria-label="Повільніше"><Minus size={14} strokeWidth={2.5} /></AdjusterButton>
                  <TeButton
                    shape="pill"
                    onClick={handleScrollToggle}
                    title="Пауза (Пробіл) — зупинити прокрутку"
                    aria-label="Пауза (Пробіл) — зупинити прокрутку"
                    className="flex-1 py-1.5 text-xs font-bold flex items-center justify-center gap-1.5"
                    style={{ borderRadius: "0.5rem", color: "var(--orange)" }}
                  >
                    <Pause size={12} strokeWidth={2.2} fill="currentColor" />
                    <span className="font-mono">{scrollSpeed}</span>
                    <span style={{ opacity: 0.7 }}>(Пробіл)</span>
                  </TeButton>
                  <AdjusterButton onClick={() => handleScrollSpeed(1)} aria-label="Швидше"><Plus size={14} strokeWidth={2.5} /></AdjusterButton>
                </div>
              ) : (
                <TeButton
                  shape="pill"
                  onClick={handleScrollToggle}
                  title="Старт (Пробіл) — почати прокрутку"
                  aria-label="Старт (Пробіл) — почати прокрутку"
                  className="w-full py-1.5 text-xs font-bold flex items-center justify-center gap-1.5"
                  style={{ borderRadius: "0.5rem", color: "var(--text-muted)" }}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <polygon points="3 6 21 6 12 20" />
                  </svg>
                  Старт (Пробіл)
                </TeButton>
              )}
            </ControlBlock>
            )}

            {/* Rhythm — only when the song has strumming patterns AND the
                active variant has chords (hidden on tab-only arrangements). */}
            {song.strumPatterns && song.strumPatterns.length > 0 && song.chords.length > 0 && (
              <StrumPatternList patterns={song.strumPatterns} />
            )}

            {/* Audio player */}
            {song.youtubeId && (
              <SongPlayer
                youtubeId={song.youtubeId}
                title={song.title}
                artist={song.artist}
              />
            )}
          </div>
        </aside>
      </div>

      {/* Mobile scroll FAB — hidden when the page fits the viewport. */}
      {pageScrollable && (
        <ScrollFab
          scrollSpeed={scrollSpeed}
          onToggle={handleScrollToggle}
          onSpeedChange={handleScrollSpeed}
        />
      )}

      {tabsFsOpen && (
        <TabFullscreenView
          tabs={song.sections
            .filter((s) => s.tab)
            .map((s) => ({ label: s.label, tab: s.tab as string }))}
          onClose={() => setTabsFsOpen(false)}
        />
      )}
    </div>
  );
}

// ─── Mobile auto-scroll FAB ───────────────────────────────────────────────────
// Single floating button, mobile-only. Idle: visible. Auto-scroll active: fades
// to transparent after 2.5s of no user interaction. Any touch/wheel wakes it
// back up so the user can reach stop/speed controls without hunting.
function ScrollFab({
  scrollSpeed,
  onToggle,
  onSpeedChange,
}: {
  scrollSpeed: number;
  onToggle: () => void;
  onSpeedChange: (delta: number) => void;
}) {
  const [dimmed, setDimmed] = useState(false);
  const { trigger } = useHaptics();

  useEffect(() => {
    if (scrollSpeed === 0) {
      setDimmed(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wake = () => {
      setDimmed(false);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setDimmed(true), 2500);
    };
    wake();
    const onTouch = () => wake();
    const onWheel = () => wake();
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("wheel", onWheel);
    };
  }, [scrollSpeed]);

  const active = scrollSpeed > 0;

  return (
    <div
      className="lg:hidden fixed z-40 flex flex-col"
      style={{
        right: "env(safe-area-inset-right, 0px)",
        bottom: 0,
        padding: "8px 16px 16px 8px",
        rowGap: 12,
        opacity: dimmed ? 0.35 : 1,
        pointerEvents: "auto",
        transition: "opacity 600ms ease",
        isolation: "isolate",
      }}
    >
      {/*
        L-shaped dock background — pure CSS. Two rounded rectangles (right
        column + bottom row) provide the outer convex 20px corners; a small
        radial-gradient square fills the inner angle with a 20px concave arc.
        Parent wrapper has `filter: drop-shadow` so the outer shadow follows
        the full L silhouette. See `.scrollfab-bg` in globals.css.
      */}
      {/*
        Asymmetric L silhouette — neck (plus column) is 20px narrower
        than play and foot (minus row) is 20px shorter than play. Play's
        top-left gets a 20px border-radius so the concave arc lands
        tangent to neck's left edge and foot's top edge — one smooth
        curve through the whole bend, no step/shelf artifacts.
      */}
      <span className={`scrollfab-bg ${active ? "" : "scrollfab-bg-collapsed"}`} aria-hidden>
        {active && <span className="scrollfab-bg-neck" aria-hidden />}
        <span className="scrollfab-bg-play" aria-hidden />
        {active && <span className="scrollfab-bg-foot" aria-hidden />}
      </span>
      {/* +/- only make sense once auto-scroll is running. Before that the play
          button stands alone — no L-shaped background, no adjusters. */}
      {active && (
        <div className="flex justify-end">
          <AdjusterButton
            onClick={() => { trigger("light"); onSpeedChange(1); }}
            aria-label="Швидше"
          >
            <Plus size={12} strokeWidth={2.5} />
          </AdjusterButton>
        </div>
      )}
      <div className="flex items-end" style={{ columnGap: 12 }}>
      {active && (
        <AdjusterButton
          onClick={() => { trigger("light"); onSpeedChange(-1); }}
          aria-label="Повільніше"
        >
          <Minus size={12} strokeWidth={2.5} />
        </AdjusterButton>
      )}
      <button
        type="button"
        onClick={() => { trigger("medium"); onToggle(); }}
        aria-label={active ? "Зупинити прокрутку" : "Почати прокрутку"}
        className="te-pill-btn flex flex-col items-center justify-center"
        style={{
          width: 48,
          height: 48,
          borderRadius: "50%",
          color: active ? "var(--orange)" : "var(--text)",
          gap: 1,
        }}
      >
        {active ? (
          <>
            <Pause size={14} strokeWidth={2.2} fill="currentColor" />
            <span
              className="font-mono font-bold"
              style={{ fontSize: 9, lineHeight: 1, color: "var(--text)" }}
            >
              {scrollSpeed}
            </span>
          </>
        ) : (
          // Play triangle rotated to point down — reads as "start, going down"
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            style={{ marginTop: 1 }}
          >
            <polygon points="3 6 21 6 12 20" />
          </svg>
        )}
      </button>
      </div>
    </div>
  );
}
