"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { TabSection } from "@/features/song/components/TabSection";
import { TabFullscreenView } from "@/features/song/components/TabFullscreenView";
import { parseLyricsWithChords } from "@/features/song/lib/parseLyrics";
import { approveTabDraft, rejectTabDraft, saveTabDraft } from "@/features/song/actions/tab-drafts";
import { TAB_DRAFT_LABELS, type TabDraft } from "@/features/song/lib/tab-drafts";
import { TabBuilder } from "../songs/edit/TabBuilder";

/** What the program noted about its own draft, in plain words. */
function remarks(q: TabDraft["quality"]): string[] {
  if (!q) return [];
  const out: string[] = [];
  if (typeof q.verdict === "string") out.push(q.verdict);
  if (typeof q.playable === "string") out.push(q.playable);
  if (Array.isArray(q.notes)) for (const n of q.notes) if (typeof n === "string") out.push(n);
  return out;
}

/**
 * One draft waiting for review: listen, correct in the tab builder (or as text),
 * then «Погодити» writes it into the song, «Не треба» drops it.
 */
export function DraftCard({ draft }: { draft: TabDraft }) {
  const [text, setText] = useState(draft.tab_text ?? "");
  const [full, setFull] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const tab = useMemo(
    () => parseLyricsWithChords(`Вступ:\n${text}`).sections.find((s) => s.tab)?.tab ?? null,
    [text],
  );
  const notes = remarks(draft.quality);
  const changed = text.trim() !== (draft.tab_text ?? "").trim();

  return (
    <form className="te-surface p-5 md:p-6" style={{ borderRadius: "1.5rem" }}>
      <input type="hidden" name="draftId" value={draft.id} />
      <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
        <div className="min-w-0">
          {draft.song ? (
            <Link href={`/songs/${draft.song.slug}`} target="_blank" className="text-base font-bold hover:underline" style={{ color: "var(--text)" }}>
              {draft.song.title} — {draft.song.artist}
            </Link>
          ) : (
            <span className="text-base font-bold" style={{ color: "var(--text-muted)" }}>Пісню видалено</span>
          )}
          <div className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
            {new Date(draft.created_at).toLocaleDateString("uk-UA")}
            {draft.audio_url && (
              <>
                {" · "}
                <a href={draft.audio_url} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: "var(--orange)" }}>
                  послухати оригінал
                </a>
              </>
            )}
            {draft.note ? ` · ${draft.note}` : ""}
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold" style={{ color: "var(--text-muted)" }}>
          Частина пісні
          <select name="label" defaultValue={draft.label} className="field-input text-xs py-1.5">
            {TAB_DRAFT_LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
      </div>

      {notes.length > 0 && (
        <ul className="te-inset px-4 py-3 mb-4 text-xs space-y-1" style={{ borderRadius: "0.75rem", color: "var(--text-mid)" }}>
          {notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}

      {tab ? (
        <TabSection tab={tab} fontSize={12} songChords={draft.song?.chords ?? []} onFullscreen={() => setFull(true)} />
      ) : (
        <p className="text-sm mb-3" style={{ color: "#dc3c3c" }}>У тексті немає табу з шести струн.</p>
      )}
      {full && tab && (
        <TabFullscreenView tabs={[{ label: draft.label, tab }]} songChords={draft.song?.chords ?? []} onClose={() => setFull(false)} />
      )}

      {/* The builder is the editor; the same tab as plain text stays at hand for a quick fix. */}
      <div className="flex items-center justify-between gap-3 flex-wrap mt-3 mb-2">
        <TabBuilder lyricsFieldName="tab_text" wholeField />
        {changed && <span className="text-xs" style={{ color: "var(--text-muted)" }}>Є незбережені правки</span>}
      </div>
      <details className="mb-4">
        <summary className="text-xs font-bold cursor-pointer select-none" style={{ color: "var(--text-muted)" }}>Показати таб як текст</summary>
        <textarea
          name="tab_text"
          aria-label="Таб як текст"
          value={text}
          onChange={(e) => setText(e.target.value)}
          // The builder writes into the field directly and fires `input`.
          onInput={(e) => setText(e.currentTarget.value)}
          rows={Math.min(24, Math.max(8, text.split("\n").length + 1))}
          spellCheck={false}
          wrap="off"
          className="field-input w-full font-mono text-xs leading-relaxed mt-3"
          style={{ color: "var(--text)", whiteSpace: "pre", overflowX: "auto" }}
        />
      </details>

      <div className="flex items-center justify-end gap-2 flex-wrap">
        <button type="submit" formAction={rejectTabDraft} className="px-3 py-2 text-xs font-bold" style={{ color: "var(--text-muted)" }}>
          Не треба
        </button>
        {changed && (
          <button type="submit" formAction={saveTabDraft} className="te-pill-btn px-3 py-2 text-xs font-bold">
            Зберегти правки
          </button>
        )}
        {confirm ? (
          <>
            <span className="text-xs" style={{ color: "var(--text-mid)" }}>Таб буде видно на сторінці пісні. Точно?</span>
            <button type="button" onClick={() => setConfirm(false)} className="px-3 py-2 text-xs font-bold" style={{ color: "var(--text-muted)" }}>
              Ні
            </button>
            <button type="submit" formAction={approveTabDraft} disabled={!tab} className="te-pill-btn px-4 py-2 text-xs font-bold disabled:opacity-50" style={{ color: "var(--orange)" }}>
              Так, додати в пісню
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} disabled={!tab} className="te-pill-btn px-4 py-2 text-xs font-bold disabled:opacity-50" style={{ color: "var(--orange)" }}>
            Погодити
          </button>
        )}
      </div>
    </form>
  );
}
