"use client";

import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { MessageSquare, Trash2 } from "lucide-react";
import {
  addSongComment,
  deleteSongComment,
  getSongComments,
  type SongCommentsState,
} from "@/features/song/actions/comments";
import { useSongPage } from "./SongPageClient";

const dateFmt = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long", year: "numeric" });

/** Comments under the song. Loads when it scrolls near the screen, so a cached
 *  page view costs no database read for readers who never reach it. Hidden
 *  until migration 038 is applied (the action then reports enabled: false). */
export function SongComments({ slug }: { slug: string }) {
  const { song } = useSongPage();
  const [state, setState] = useState<SongCommentsState | null>(null);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [result, formAction, pending] = useActionState(addSongComment, null);
  const [deleting, startDelete] = useTransition();

  const load = useCallback(() => {
    getSongComments(slug).then(setState).catch(() => setState(null));
  }, [slug]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  // After a successful post: clear the field and show the new comment.
  useEffect(() => {
    if (result?.ok) {
      formRef.current?.reset();
      load();
    }
  }, [result, load]);

  if (state && !state.enabled) return null;

  return (
    <section ref={ref} className="mt-8" aria-labelledby="song-comments-title">
      {state && (
        <>
          <h2
            id="song-comments-title"
            className="flex items-center gap-2 text-base font-bold mb-1"
            style={{ color: "var(--text)" }}
          >
            <MessageSquare size={16} /> Коментарі
            {state.comments.length > 0 && (
              <span className="text-sm font-normal" style={{ color: "var(--text-muted)" }}>
                {state.comments.length}
              </span>
            )}
          </h2>
          <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
            Який варіант зручніший, що грається інакше, де помилка.
          </p>

          {state.signedIn ? (
            <form ref={formRef} action={formAction} className="space-y-2 mb-6">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="variantId" value={song.activeVariantId ?? ""} />
              <div className="te-inset p-3" style={{ borderRadius: "1rem" }}>
                <textarea
                  name="body"
                  rows={3}
                  maxLength={1000}
                  required
                  placeholder="Ваш коментар"
                  aria-label="Ваш коментар"
                  className="w-full bg-transparent outline-none text-base resize-y"
                  style={{ color: "var(--text)" }}
                />
              </div>
              {result && !result.ok && (
                <p className="text-xs" style={{ color: "#dc3c3c" }}>{result.message}</p>
              )}
              <div className="flex justify-end">
                <button type="submit" disabled={pending} className="te-pill-btn px-5 py-2.5 text-sm font-bold disabled:opacity-50">
                  {pending ? "Надсилаємо…" : "Надіслати"}
                </button>
              </div>
            </form>
          ) : (
            <p className="text-sm mb-6" style={{ color: "var(--text-muted)" }}>
              <Link href="/auth/login" className="font-bold" style={{ color: "var(--orange)" }}>
                Увійдіть
              </Link>
              , щоб залишити коментар.
            </p>
          )}

          {state.comments.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>Поки що без коментарів.</p>
          ) : (
            <ul className="space-y-4">
              {state.comments.map((c) => (
                <li key={c.id} className="te-surface p-4" style={{ borderRadius: "1rem" }}>
                  <div className="flex items-baseline gap-2 flex-wrap text-xs mb-1.5" style={{ color: "var(--text-muted)" }}>
                    <span className="font-bold" style={{ color: "var(--text)" }}>{c.author}</span>
                    <span>{dateFmt.format(new Date(c.createdAt))}</span>
                    {c.variantLabel && <span>· {c.variantLabel}</span>}
                    {c.canDelete && (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() =>
                          startDelete(async () => {
                            const r = await deleteSongComment(c.id);
                            if (r.ok) load();
                          })
                        }
                        aria-label="Видалити коментар"
                        className="ml-auto inline-flex items-center p-1 disabled:opacity-50"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <p className="text-sm whitespace-pre-line" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>
                    {c.body}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
