"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Play } from "lucide-react";
import { ChordStrip } from "./ChordStrip";
import type { BeatGrid } from "../lib/lineSync";

/* eslint-disable @typescript-eslint/no-explicit-any */

interface SongSyncProps {
  videoId: string;
  title: string;
  artist: string;
  /** Called ~5×/s while the player exists. */
  onTime: (t: number, playing: boolean) => void;
  /** SongViewer calls this to jump to a line the user tapped. */
  seekRef: MutableRefObject<((t: number) => void) | null>;
  /** Tap mode (?sync=tap): lines in play order, for setting timings. */
  tapLines?: { key: string; text: string }[];
  /** Stick to the top of the lyrics column while playing (phones). The
   *  desktop copy sits in the already-sticky right column instead. */
  sticky?: boolean;
  /** Beat grid + chord times: shows the beat strip under the video. */
  grid?: BeatGrid;
  transpose?: number;
}

/**
 * Official recording on YouTube that drives line highlighting in the lyrics.
 * Facade until the first tap (no third-party requests on page load), then a
 * visible youtube-nocookie player via the IFrame API so we can read
 * currentTime. Sticks to the top of the lyrics column while it plays.
 */
export function SongSync({ videoId, title, artist, onTime, seekRef, tapLines, sticky = true, grid, transpose = 0 }: SongSyncProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [active, setActive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const onTimeRef = useRef(onTime);
  useEffect(() => { onTimeRef.current = onTime; }, [onTime]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const init = () => {
      if (cancelled || !mountRef.current) return;
      playerRef.current = new window.YT.Player(mountRef.current, {
        videoId,
        host: "https://www.youtube-nocookie.com",
        playerVars: {
          autoplay: 1,
          rel: 0,
          playsinline: 1,
          modestbranding: 1,
          origin: window.location.origin,
        },
        events: {
          onStateChange: (e: any) => setPlaying(e.data === window.YT.PlayerState.PLAYING),
        },
      });
      poll = setInterval(() => {
        const p = playerRef.current;
        if (!p?.getCurrentTime) return;
        const isPlaying = p.getPlayerState?.() === window.YT.PlayerState.PLAYING;
        const t = p.getCurrentTime() ?? 0;
        setTime(t);
        onTimeRef.current(t, isPlaying);
      }, 100);
    };
    const tryInit = () => {
      if (cancelled) return;
      if (window.YT?.Player) return init();
      if (!document.getElementById("yt-api-script")) {
        const s = document.createElement("script");
        s.id = "yt-api-script";
        s.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(s);
      }
      timer = setTimeout(tryInit, 100);
    };
    tryInit();
    seekRef.current = (t: number) => {
      const p = playerRef.current;
      if (!p?.seekTo) return;
      p.seekTo(Math.max(0, t - 0.3), true);
      p.playVideo?.();
    };
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (poll) clearInterval(poll);
      seekRef.current = null;
      try { playerRef.current?.pauseVideo?.(); } catch {}
      try { playerRef.current?.destroy?.(); } catch {}
      onTimeRef.current(0, false);
    };
  }, [active, videoId, seekRef]);

  const label = `${artist} — ${title}`;

  return (
    <section
      aria-label="Грати під запис"
      data-sync-player={sticky ? "" : undefined}
      className={sticky ? "mb-4 md:mb-5" : undefined}
      style={active && sticky ? { position: "sticky", top: 0, zIndex: 20, paddingTop: 8, paddingBottom: 6, background: "var(--bg)" } : undefined}
    >
      {(!active || !sticky) && (
        <h2
          className="text-[10px] font-bold tracking-widest uppercase mb-2"
          style={{ color: "var(--text-muted)", opacity: 0.6 }}
        >
          Грати під запис
        </h2>
      )}
      <div
        className={`relative w-full overflow-hidden rounded-2xl te-surface ${sticky ? "md:max-w-[420px] shadow-lg" : ""}`}
        style={{ aspectRatio: "16 / 9" }}
      >
        {active ? (
          <div ref={mountRef} className="absolute inset-0 w-full h-full [&>iframe]:w-full [&>iframe]:h-full" />
        ) : (
          <button
            type="button"
            onClick={() => setActive(true)}
            aria-label={`Увімкнути запис і підсвічування рядків: ${label}`}
            className="group absolute inset-0 w-full h-full cursor-pointer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <span className="absolute inset-0 bg-black/25 transition-colors group-hover:bg-black/35" />
            <span
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full shadow-lg transition-transform group-hover:scale-105"
              style={{ width: 56, height: 56, background: "var(--orange)" }}
            >
              <Play size={24} fill="#fff" color="#fff" style={{ marginLeft: 3 }} />
            </span>
            <span className="absolute left-3 bottom-3 right-3 text-left text-xs font-semibold text-white drop-shadow line-clamp-2">
              Офіційний запис · рядки з акордами підсвічуються під музику
            </span>
          </button>
        )}
      </div>
      {grid && active && (
        <ChordStrip grid={grid} time={time} transpose={transpose} onSeek={(t) => seekRef.current?.(t)} />
      )}
      {tapLines && active && (
        <TapPanel tapLines={tapLines} playerRef={playerRef} playing={playing} />
      )}
    </section>
  );
}

/**
 * Admin helper: press «Тап» (or Enter) at the start of each line while the
 * recording plays; copy the JSON into lineSync.ts (later: saved to the DB).
 */
function TapPanel({
  tapLines,
  playerRef,
  playing,
}: {
  tapLines: { key: string; text: string }[];
  playerRef: MutableRefObject<any>;
  playing: boolean;
}) {
  const [times, setTimes] = useState<number[]>([]);
  const next = tapLines[times.length];

  const tap = useCallback(() => {
    const t = playerRef.current?.getCurrentTime?.();
    if (typeof t !== "number") return;
    setTimes((prev) => (prev.length < tapLines.length ? [...prev, Math.round(t * 10) / 10] : prev));
  }, [playerRef, tapLines.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Enter" && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        tap();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tap]);

  const json = JSON.stringify(
    Object.fromEntries(times.map((t, i) => [tapLines[i].key, t])),
    null,
    0,
  );

  return (
    <div className="mt-2 rounded-xl te-surface p-3 text-xs space-y-2 md:max-w-[420px]">
      <div style={{ color: "var(--text-muted)" }}>
        Розмітка: {times.length}/{tapLines.length}. Наступний рядок:{" "}
        <b style={{ color: "var(--text)" }}>{next?.text || "—"}</b>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={tap} disabled={!playing || !next} className="te-btn px-3 py-1.5 rounded-lg font-semibold" style={{ background: "var(--orange)", color: "#fff" }}>
          Тап (Enter)
        </button>
        <button type="button" onClick={() => setTimes((p) => p.slice(0, -1))} className="px-3 py-1.5 rounded-lg te-pressable">
          Назад
        </button>
      </div>
      <textarea readOnly value={json} className="w-full h-20 font-mono text-[11px] p-2 rounded-lg te-inset" />
    </div>
  );
}
