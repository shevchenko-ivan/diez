export const dynamic = "force-dynamic";

import Link from "next/link";
import { redirect } from "next/navigation";
import { PageShell } from "@/shared/components/PageShell";
import { PageHeader } from "@/shared/components/PageHeader";
import { BackButton } from "@/shared/components/BackButton";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rejectTabDraft, reopenTabDraft } from "@/features/song/actions/tab-drafts";
import type { TabDraft } from "@/features/song/lib/tab-drafts";
import { DraftCard } from "./DraftCard";
import { NewDraftForm } from "./NewDraftForm";

export const metadata = { title: "Таби на погодження — Адмінка | Diez" };

const DONE: Record<string, string> = {
  queued: "Запит додано в чергу. Таб з'явиться в «Чекають погодження», коли його розберуть.",
  saved: "Правки збережено.",
  rejected: "Чернетку відхилено.",
};

const time = (s: number | null) => (s === null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

export default async function AdminTabsPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("is_admin").eq("id", user.id).single();
  if (!profile?.is_admin) redirect("/");

  const { done } = await searchParams;
  const { data, error } = await admin
    .from("tab_drafts")
    .select("id, song_id, variant_id, status, label, audio_url, start_sec, end_sec, tab_text, quality, note, error, created_at, reviewed_at, song:songs(slug, title, artist, chords)")
    .order("created_at", { ascending: false })
    .limit(300);

  // PostgREST types the embedded song as an array; a draft has exactly one.
  const drafts = ((data ?? []) as unknown as (Omit<TabDraft, "song"> & { song: TabDraft["song"] | TabDraft["song"][] })[])
    .map((d) => ({ ...d, song: Array.isArray(d.song) ? (d.song[0] ?? null) : d.song })) as TabDraft[];
  const ready = drafts.filter((d) => d.status === "ready");
  const waiting = drafts.filter((d) => d.status === "queued" || d.status === "processing" || d.status === "failed");
  const closed = drafts.filter((d) => d.status === "approved" || d.status === "rejected");

  return (
    <PageShell maxWidth="5xl" footer={false}>
      <div className="mb-8"><BackButton fallback="/admin" /></div>
      <PageHeader
        title="Таби на погодження"
        subtitle="Згенерований таб потрапляє в пісню лише після того, як його прослухали й погодили тут"
      />

      {error ? (
        <div className="te-surface p-6 text-sm" style={{ borderRadius: "1.25rem", color: "var(--text-mid)" }}>
          Таблиці чернеток ще немає в базі (міграція 039 не застосована).
        </div>
      ) : (
        <>
          {done && DONE[done] && (
            <div className="te-inset px-4 py-3 mb-6 text-sm" style={{ borderRadius: "1rem", color: "var(--text)" }}>{DONE[done]}</div>
          )}

          <Group title="Чекають погодження" count={ready.length} empty="Нових чернеток немає.">
            {ready.map((d) => <DraftCard key={d.id} draft={d} />)}
          </Group>

          <div className="te-surface p-5 md:p-6 mb-10" style={{ borderRadius: "1.5rem" }}>
            <h2 className="text-lg font-bold uppercase tracking-tighter mb-1" style={{ color: "var(--text)" }}>Згенерувати нову</h2>
            <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
              Найкраще виходить запис, де чути одну гітару перебором. Перевантажену гітару й повний гурт програма розбирає погано.
            </p>
            <NewDraftForm />
          </div>

          <Group title="У черзі" count={waiting.length} empty="Черга порожня.">
            {waiting.map((d) => (
              <Row key={d.id} draft={d}>
                <span className="text-xs font-bold" style={{ color: d.status === "failed" ? "#dc3c3c" : "var(--text-muted)" }}>
                  {d.status === "queued" ? "Чекає розбору" : d.status === "processing" ? "Розбирається" : `Не вийшло${d.error ? `: ${d.error}` : ""}`}
                </span>
                {d.status !== "processing" && (
                  <form action={rejectTabDraft}>
                    <input type="hidden" name="draftId" value={d.id} />
                    <button type="submit" className="px-3 py-2 text-xs font-bold" style={{ color: "var(--text-muted)" }}>Скасувати</button>
                  </form>
                )}
              </Row>
            ))}
          </Group>

          <Group title="Розглянуті" count={closed.length} empty="Ще нічого не розглянуто.">
            {closed.slice(0, 60).map((d) => (
              <Row key={d.id} draft={d}>
                <span className="text-xs font-bold" style={{ color: d.status === "approved" ? "#10b981" : "var(--text-muted)" }}>
                  {d.status === "approved" ? "Погоджено" : "Відхилено"}
                  {d.reviewed_at ? `, ${new Date(d.reviewed_at).toLocaleDateString("uk-UA")}` : ""}
                </span>
                {d.status === "rejected" && d.tab_text && (
                  <form action={reopenTabDraft}>
                    <input type="hidden" name="draftId" value={d.id} />
                    <button type="submit" className="px-3 py-2 text-xs font-bold" style={{ color: "var(--orange)" }}>Повернути на розгляд</button>
                  </form>
                )}
              </Row>
            ))}
          </Group>
        </>
      )}
    </PageShell>
  );
}

function Group({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "var(--text-muted)" }}>
        {title} <span className="font-mono opacity-60">{count}</span>
      </h2>
      {count === 0 ? (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>{empty}</p>
      ) : (
        <div className="space-y-3">{children}</div>
      )}
    </section>
  );
}

function Row({ draft, children }: { draft: TabDraft; children: React.ReactNode }) {
  return (
    <div className="te-surface px-5 py-4 flex items-center justify-between gap-4 flex-wrap" style={{ borderRadius: "1.25rem" }}>
      <div className="min-w-0">
        {draft.song ? (
          <Link href={`/songs/${draft.song.slug}`} className="text-sm font-bold hover:underline" style={{ color: "var(--text)" }}>
            {draft.song.title} — {draft.song.artist}
          </Link>
        ) : (
          <span className="text-sm" style={{ color: "var(--text-muted)" }}>Пісню видалено</span>
        )}
        <div className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
          {draft.label}
          {draft.start_sec !== null || draft.end_sec !== null ? `, уривок ${time(draft.start_sec) || "0:00"}–${time(draft.end_sec) || "кінець"}` : ""}
          {draft.audio_url && (
            <>
              {" · "}
              <a href={draft.audio_url} target="_blank" rel="noopener noreferrer" className="hover:underline">аудіо</a>
            </>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap">{children}</div>
    </div>
  );
}
