"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseLyricsWithChords } from "../lib/parseLyrics";
import { serializeSections } from "../lib/serialize-sections";
import { TAB_DRAFT_LABELS } from "../lib/tab-drafts";

// Machine-made tab drafts: nothing here touches a song until an admin
// approves the draft (see supabase/migrations/039_tab_drafts.sql).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: FormDataEntryValue | null, what: string) => {
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new Error(`Невалідний ${what}`);
  return v;
};

async function requireAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Не авторизовано");
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("is_admin").eq("id", user.id).single();
  if (!profile?.is_admin) throw new Error("Тільки для адміністраторів");
  return user.id;
}

/** «1:05» or «65» → seconds; empty or unreadable → null. */
function seconds(v: FormDataEntryValue | null): number | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  const m = s.match(/^(?:(\d{1,3}):)?(\d{1,4})$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2]);
}

const label = (v: FormDataEntryValue | null) =>
  TAB_DRAFT_LABELS.find((l) => l === v) ?? TAB_DRAFT_LABELS[0];

export interface TabSongHit { id: string; slug: string; title: string; artist: string }

/** Song picker of «Згенерувати нову»: published and draft songs by title or artist. */
export async function searchSongsForTab(q: string): Promise<TabSongHit[]> {
  await requireAdmin();
  // Letters, digits and spaces only: the term goes into a PostgREST or() filter.
  const term = q.replace(/[^\p{L}\p{N}\s'’-]/gu, " ").trim().slice(0, 60);
  if (term.length < 2) return [];
  const admin = createAdminClient();
  const { data } = await admin
    .from("songs")
    .select("id, slug, title, artist")
    .or(`title.ilike.%${term}%,artist.ilike.%${term}%`)
    .neq("status", "archived")
    .order("title")
    .limit(8);
  return (data ?? []) as TabSongHit[];
}

/** «Згенерувати нову»: puts a request into the queue for the transcription worker. */
export async function requestTabDraft(formData: FormData) {
  const adminId = await requireAdmin();
  const songId = uuid(formData.get("songId"), "ID пісні");
  const audioUrl = ((formData.get("audioUrl") as string) ?? "").trim();
  let parsedUrl: URL | null = null;
  try { parsedUrl = new URL(audioUrl); } catch { /* handled below */ }
  if (!parsedUrl || parsedUrl.protocol !== "https:") throw new Error("Посилання на аудіо має починатися з https://");
  const start = seconds(formData.get("start"));
  const end = seconds(formData.get("end"));
  if (start !== null && end !== null && end <= start) throw new Error("Кінець уривка має бути пізніше за початок");

  const admin = createAdminClient();
  const { error } = await admin.from("tab_drafts").insert({
    song_id: songId,
    status: "queued",
    label: label(formData.get("label")),
    audio_url: parsedUrl.toString(),
    start_sec: start,
    end_sec: end,
    note: ((formData.get("note") as string) ?? "").trim().slice(0, 500) || null,
    requested_by: adminId,
  });
  if (error) throw new Error(`Не вдалося додати в чергу: ${error.message}`);
  revalidatePath("/admin/tabs");
  redirect("/admin/tabs?done=queued");
}

/** «Зберегти правки»: the reviewer's corrected text, still waiting for approval. */
export async function saveTabDraft(formData: FormData) {
  await requireAdmin();
  const id = uuid(formData.get("draftId"), "ID чернетки");
  const tabText = ((formData.get("tab_text") as string) ?? "").replace(/\r\n/g, "\n").trim();
  if (!tabText) throw new Error("Таб порожній");
  const admin = createAdminClient();
  const { error } = await admin
    .from("tab_drafts")
    .update({ tab_text: tabText, label: label(formData.get("label")), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "ready");
  if (error) throw new Error(`Не вдалося зберегти: ${error.message}`);
  revalidatePath("/admin/tabs");
  redirect("/admin/tabs?done=saved");
}

/**
 * «Погодити»: writes the tab (as it stands in the form) at the top of the
 * song's variant as its own section, and closes the draft. The only path by
 * which a generated tab reaches a song.
 */
export async function approveTabDraft(formData: FormData) {
  const adminId = await requireAdmin();
  const id = uuid(formData.get("draftId"), "ID чернетки");
  const tabText = ((formData.get("tab_text") as string) ?? "").replace(/\r\n/g, "\n").trim();
  if (!tabText) throw new Error("Таб порожній");
  const sectionLabel = label(formData.get("label"));
  // The text must hold a tab the song page can draw.
  if (!parseLyricsWithChords(`${sectionLabel}:\n${tabText}`).sections.some((s) => s.tab)) {
    throw new Error("У тексті немає табу з шести струн — погодити нічого");
  }

  const admin = createAdminClient();
  const { data: draft } = await admin
    .from("tab_drafts")
    .select("id, song_id, variant_id, status")
    .eq("id", id)
    .single();
  if (!draft) throw new Error("Чернетку не знайдено");
  if (draft.status !== "ready") throw new Error("Цю чернетку вже розглянуто");

  const songId = draft.song_id as string;
  const { data: song } = await admin.from("songs").select("slug, primary_variant_id").eq("id", songId).single();
  if (!song) throw new Error("Пісню не знайдено");
  const variantId = (draft.variant_id as string | null) ?? (song.primary_variant_id as string);
  const { data: variant } = await admin.from("song_variants").select("id, sections").eq("id", variantId).single();
  if (!variant) throw new Error("Варіант пісні не знайдено");

  const raw = `${sectionLabel}:\n${tabText}\n\n${serializeSections(variant.sections).trim()}\n`;
  const parsed = parseLyricsWithChords(raw);
  const patch = { sections: { raw, sections: parsed.sections }, chords: parsed.chords };

  const { error } = await admin.from("song_variants").update(patch).eq("id", variantId);
  if (error) throw new Error(`Не вдалося записати таб у пісню: ${error.message}`);
  // The song row mirrors its primary variant (same as updateVariant).
  if (song.primary_variant_id === variantId) await admin.from("songs").update(patch).eq("id", songId);

  await admin
    .from("tab_drafts")
    .update({
      status: "approved", tab_text: tabText, label: sectionLabel, variant_id: variantId,
      reviewed_by: adminId, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  revalidatePath(`/songs/${song.slug}`);
  revalidatePath("/admin/tabs");
  redirect(`/songs/${song.slug}?v=${variantId}&saved=variant`);
}

/** «Не треба» for a draft, «Скасувати» for a queued or failed request. */
export async function rejectTabDraft(formData: FormData) {
  const adminId = await requireAdmin();
  const id = uuid(formData.get("draftId"), "ID чернетки");
  const admin = createAdminClient();
  const { error } = await admin
    .from("tab_drafts")
    .update({ status: "rejected", reviewed_by: adminId, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["ready", "queued", "failed"]);
  if (error) throw new Error(`Не вдалося: ${error.message}`);
  revalidatePath("/admin/tabs");
  redirect("/admin/tabs?done=rejected");
}

/** «Повернути на розгляд» for a rejected draft that has a tab. */
export async function reopenTabDraft(formData: FormData) {
  await requireAdmin();
  const id = uuid(formData.get("draftId"), "ID чернетки");
  const admin = createAdminClient();
  const { error } = await admin
    .from("tab_drafts")
    .update({ status: "ready", reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "rejected")
    .not("tab_text", "is", null);
  if (error) throw new Error(`Не вдалося: ${error.message}`);
  revalidatePath("/admin/tabs");
  redirect("/admin/tabs");
}
