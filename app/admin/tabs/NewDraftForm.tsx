"use client";

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { requestTabDraft, searchSongsForTab, type TabSongHit } from "@/features/song/actions/tab-drafts";
import { TAB_DRAFT_LABELS } from "@/features/song/lib/tab-drafts";

/** «Згенерувати нову»: pick the song, give the audio, send it to the queue. */
export function NewDraftForm() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<TabSongHit[]>([]);
  const [song, setSong] = useState<TabSongHit | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (song || term.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      searchSongsForTab(term).then((r) => { if (live) setHits(r); }).catch(() => { if (live) setHits([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, song]);

  const shown = !song && q.trim().length >= 2 ? hits : [];

  return (
    <form action={requestTabDraft} className="space-y-4">
      <div>
        <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Пісня</span>
        {song ? (
          <div className="te-inset flex items-center justify-between gap-3 px-4 py-2.5 text-sm" style={{ borderRadius: "0.75rem", color: "var(--text)" }}>
            <span className="min-w-0 truncate">{song.title} — {song.artist}</span>
            <button type="button" onClick={() => { setSong(null); setHits([]); }} aria-label="Вибрати іншу пісню" className="te-pressable" style={{ color: "var(--text-muted)" }}>
              <X size={16} />
            </button>
            <input type="hidden" name="songId" value={song.id} />
          </div>
        ) : (
          <div className="relative">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 opacity-50 pointer-events-none" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Назва або виконавець…"
              aria-label="Пошук пісні"
              className="te-inset w-full pl-10 pr-4 py-2.5 text-sm rounded-xl outline-none"
            />
            {shown.length > 0 && (
              <ul className="te-surface mt-2 p-1.5 text-sm" style={{ borderRadius: "0.75rem" }}>
                {shown.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => setSong(h)} className="w-full text-left px-3 py-2 rounded-lg te-pressable" style={{ color: "var(--text)" }}>
                      {h.title} <span style={{ color: "var(--text-muted)" }}>— {h.artist}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <label className="block">
        <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Посилання на аудіо</span>
        <input type="url" name="audioUrl" required placeholder="https://…" className="field-input w-full text-sm" />
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <label className="block">
          <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Частина пісні</span>
          <select name="label" defaultValue={TAB_DRAFT_LABELS[0]} className="field-input w-full text-sm">
            {TAB_DRAFT_LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Початок уривка</span>
          <input type="text" name="start" inputMode="numeric" placeholder="0:12" pattern="(\d{1,3}:)?\d{1,4}" className="field-input w-full text-sm" />
        </label>
        <label className="block">
          <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Кінець уривка</span>
          <input type="text" name="end" inputMode="numeric" placeholder="0:40" pattern="(\d{1,3}:)?\d{1,4}" className="field-input w-full text-sm" />
        </label>
      </div>

      <label className="block">
        <span className="block text-xs font-bold mb-1.5" style={{ color: "var(--text-muted)" }}>Примітка, якщо треба</span>
        <input type="text" name="note" maxLength={500} placeholder="Наприклад: перебір у вступі, каподастр на 3" className="field-input w-full text-sm" />
      </label>

      <div className="flex justify-end">
        <button type="submit" disabled={!song} className="te-pill-btn px-5 py-2.5 text-xs font-bold disabled:opacity-50" style={{ color: "var(--orange)" }}>
          Згенерувати таб
        </button>
      </div>
    </form>
  );
}
