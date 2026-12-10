"use client";

import { useActionState, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Flag, X, CheckCircle2, PencilLine } from "lucide-react";
import { reportSong } from "@/features/song/actions/reports";

const REASONS = [
  { value: "russian", label: "Російськомовний контент" },
  { value: "copyright", label: "Порушення авторських прав" },
  { value: "wrong", label: "Неправильний текст / акорди" },
  { value: "spam", label: "Спам або сміття" },
  { value: "other", label: "Інше" },
];

/** `mistake`: the visible «Знайшли помилку?» button under the song, opens the same
 *  form with «Неправильний текст / акорди» chosen. Default: the small complaint link. */
export function ReportButton({ slug, mode = "complaint" }: { slug: string; mode?: "complaint" | "mistake" }) {
  const isMistake = mode === "mistake";
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [result, formAction, pending] = useActionState(reportSong, null);
  // useActionState keeps the last result forever — without acknowledging it,
  // reopening the modal would show the stale "Дякуємо" screen and make a
  // second report impossible. Closing after success acknowledges; a new
  // submit clears the acknowledgement so its own thank-you can show.
  const [acked, setAcked] = useState(false);

  const close = () => {
    if (result?.ok) setAcked(true);
    setOpen(false);
  };

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (open) document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, [open]);
  // Escape closes the modal like a click on the backdrop.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (result?.ok) setAcked(true);
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, result]);

  return (
    <>
      {isMistake ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="te-pressable inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold"
          style={{ borderRadius: "999px", color: "var(--orange)" }}
        >
          <PencilLine size={15} /> Знайшли помилку в акордах чи тексті?
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 text-xs transition-opacity hover:opacity-100"
          style={{ color: "var(--text-muted)", opacity: 0.7 }}
        >
          <Flag size={12} /> Поскаржитись
        </button>
      )}

      {mounted && open && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={close}
        >
          <div
            className="te-surface w-full max-w-md p-6 relative"
            style={{ borderRadius: "1.5rem" }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={close}
              aria-label="Закрити"
              className="te-icon-btn"
              // Inline position beats the .te-icon-btn class (which sets
              // position: relative and would otherwise drop it inline).
              style={{ position: "absolute", top: 16, right: 16, width: 32, height: 32, color: "var(--text-muted)", zIndex: 1 }}
            >
              <X size={16} />
            </button>

            {result?.ok && !acked ? (
              <div className="text-center py-6 space-y-3">
                <CheckCircle2 size={36} style={{ color: "var(--orange)", margin: "0 auto" }} />
                <h3 className="text-base font-bold" style={{ color: "var(--text)" }}>{isMistake ? "Дякуємо, що підказали" : "Дякуємо за скаргу"}</h3>
                <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                  Ми розглянемо її якнайшвидше.
                </p>
                <button type="button" onClick={close} className="te-pill-btn px-5 py-2.5 text-sm font-bold">
                  Закрити
                </button>
              </div>
            ) : (
              <form action={formAction} onSubmit={() => setAcked(false)} className="space-y-4">
                <h3 className="text-base font-bold pr-8" style={{ color: "var(--text)" }}>{isMistake ? "Знайшли помилку?" : "Поскаржитись на пісню"}</h3>
                <input type="hidden" name="slug" value={slug} />

                <div className="space-y-2">
                  <label className="text-xs font-bold tracking-widest uppercase" style={{ color: "var(--text-muted)" }}>Причина</label>
                  <div className="space-y-1.5">
                    {REASONS.map((r, i) => (
                      <label key={r.value} className="flex items-center gap-2.5 text-sm cursor-pointer" style={{ color: "var(--text)" }}>
                        <input type="radio" name="reason" value={r.value} defaultChecked={isMistake ? r.value === "wrong" : i === 0} className="accent-orange-500" />
                        {r.label}
                      </label>
                    ))}
                  </div>
                </div>

                <div className="te-inset p-3" style={{ borderRadius: "1rem" }}>
                  <textarea
                    name="details"
                    rows={3}
                    maxLength={1000}
                    placeholder={isMistake ? "Що саме не так: рядок, акорд, куплет" : "Деталі (необовʼязково)"}
                    className="w-full bg-transparent outline-none text-sm resize-y"
                    style={{ color: "var(--text)" }}
                  />
                </div>

                {result && !result.ok && (
                  <p className="text-xs" style={{ color: "#dc3c3c" }}>{result.message}</p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={close} className="px-4 py-2.5 text-sm font-bold" style={{ color: "var(--text-muted)" }}>
                    Скасувати
                  </button>
                  <button type="submit" disabled={pending} className="te-pill-btn px-5 py-2.5 text-sm font-bold disabled:opacity-50">
                    {pending ? "Надсилаємо…" : "Надіслати"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
