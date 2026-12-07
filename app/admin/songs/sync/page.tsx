export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { PageShell } from "@/shared/components/PageShell";
import { BackButton } from "@/shared/components/BackButton";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { parseLyricsWithChords } from "@/features/song/lib/parseLyrics";
import { getLineSync, parseLineSync } from "@/features/song/lib/lineSync";
import type { SongSection } from "@/features/song/types";
import { SyncEditor } from "./SyncEditor";

export const metadata = { title: "Синхронізація з записом — Diez" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sectionsOf(value: unknown): SongSection[] {
  // Same rule as the song page: re-parse `raw` so line indexes match the viewer.
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.raw === "string") return parseLyricsWithChords(obj.raw).sections;
    if (Array.isArray(obj.sections)) return obj.sections as SongSection[];
  }
  return Array.isArray(value) ? (value as SongSection[]) : [];
}

export default async function SongSyncPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; variant?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("is_admin").eq("id", user.id).single();
  if (!profile?.is_admin) redirect("/");

  const { id, variant: variantParam } = await searchParams;
  if (!id || !UUID_RE.test(id)) redirect("/admin/songs");

  const { data: song } = await admin
    .from("songs")
    .select("id, slug, title, artist, youtube_id, primary_variant_id")
    .eq("id", id)
    .single();
  if (!song) redirect("/admin/songs");

  // `line_sync` comes with migration 038; without it the editor still opens
  // (and can export JSON) but cannot save.
  const cols = "id, label, sections, verified_at";
  const first = await admin.from("song_variants").select(`${cols}, line_sync`).eq("song_id", id);
  const hasColumn = first.error?.code !== "42703";
  const rows = (hasColumn
    ? first.data
    : (await admin.from("song_variants").select(cols).eq("song_id", id)).data) as
    | Record<string, unknown>[]
    | null;
  const variants = rows ?? [];
  const variant =
    variants.find((v) => v.id === variantParam) ??
    variants.find((v) => v.id === song.primary_variant_id) ??
    variants[0];
  if (!variant) redirect("/admin/songs");

  const variantId = variant.id as string;
  const initial = parseLineSync(variant.line_sync) ?? getLineSync(variantId) ?? null;

  return (
    <PageShell maxWidth="5xl" footer={false}>
      <div className="flex items-center gap-3 mb-4">
        <BackButton fallback={`/admin/songs/edit?id=${id}`} />
        <div>
          <h1 className="text-xl font-bold" style={{ color: "var(--text)" }}>
            Синхронізація з записом
          </h1>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            {song.artist} — {song.title} · {variant.label as string}
          </p>
        </div>
      </div>
      <SyncEditor
        variantId={variantId}
        songSlug={song.slug as string}
        sections={sectionsOf(variant.sections)}
        initial={initial}
        defaultVideoId={(song.youtube_id as string | null) ?? ""}
        verified={!!variant.verified_at}
        canSave={hasColumn}
      />
    </PageShell>
  );
}
