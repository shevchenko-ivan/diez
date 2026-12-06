"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { parseYoutubeLesson } from "../lib/youtube";

interface SongVideoProps {
  /** Stored lesson value: "<id>" or "<id>?t=<sec>". */
  lesson: string;
  title: string;
  artist: string;
}

/**
 * YouTube video lesson ("розбір") under the lyrics. Facade pattern: until the user taps,
 * only a lazy thumbnail is rendered — no iframe, no third-party requests.
 * After the tap we mount a youtube-nocookie iframe with autoplay.
 */
export function SongVideo({ lesson, title, artist }: SongVideoProps) {
  const { id: youtubeId, start } = parseYoutubeLesson(lesson);
  const [active, setActive] = useState(false);
  const label = `Як грати: ${artist} — ${title}`;

  return (
    <section className="mt-6" aria-label="Відео-розбір">
      <h2
        className="text-[10px] font-bold tracking-widest uppercase mb-2"
        style={{ color: "var(--text-muted)", opacity: 0.6 }}
      >
        Відео-розбір
      </h2>
      <div
        className="relative w-full overflow-hidden rounded-2xl te-surface"
        style={{ aspectRatio: "16 / 9" }}
      >
        {active ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=1&rel=0&playsinline=1${start ? `&start=${start}` : ""}`}
            title={label}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            className="absolute inset-0 w-full h-full border-0"
          />
        ) : (
          <button
            type="button"
            onClick={() => setActive(true)}
            aria-label={`Дивитися розбір: ${label}`}
            className="group absolute inset-0 w-full h-full cursor-pointer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <span className="absolute inset-0 bg-black/20 transition-colors group-hover:bg-black/30" />
            <span
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full shadow-lg transition-transform group-hover:scale-105"
              style={{ width: 64, height: 64, background: "var(--orange)" }}
            >
              <Play size={28} fill="#fff" color="#fff" style={{ marginLeft: 3 }} />
            </span>
            <span className="absolute left-3 bottom-3 right-3 text-left text-xs font-semibold text-white drop-shadow line-clamp-1">
              {label}
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
