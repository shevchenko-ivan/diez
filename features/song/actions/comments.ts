"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export interface SongComment {
  id: string;
  body: string;
  createdAt: string;
  author: string;
  variantLabel?: string;
  /** The viewer wrote it, or the viewer is an admin: may delete it. */
  canDelete: boolean;
}

export interface SongCommentsState {
  /** false until migration 038 is applied: the block hides itself. */
  enabled: boolean;
  comments: SongComment[];
  signedIn: boolean;
}

export type AddCommentResult = { ok: true } | { ok: false; message: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_GAP_MS = 20_000;

async function viewer() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await createAdminClient()
    .from("profiles").select("is_admin, is_blocked").eq("id", user.id).single();
  return { id: user.id, isAdmin: !!data?.is_admin, isBlocked: !!data?.is_blocked };
}

async function songIdBySlug(slug: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("songs").select("id").eq("slug", slug).eq("status", "published").maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

export async function getSongComments(slug: string): Promise<SongCommentsState> {
  const me = await viewer();
  const songId = await songIdBySlug(slug);
  if (!songId) return { enabled: false, comments: [], signedIn: !!me };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("song_comments")
    .select("id, body, created_at, user_id, variant_id")
    .eq("song_id", songId)
    .order("created_at", { ascending: false })
    .limit(100);
  // Before migration 038 the table is missing (42P01): hide the block. Any other
  // error also hides it rather than showing a broken list.
  if (error) return { enabled: false, comments: [], signedIn: !!me };

  const rows = data ?? [];
  const userIds = [...new Set(rows.map((r) => r.user_id as string))];
  const variantIds = [...new Set(rows.map((r) => r.variant_id as string | null).filter((v): v is string => !!v))];
  const [{ data: profiles }, { data: variants }] = await Promise.all([
    userIds.length
      ? admin.from("profiles").select("id, username, is_admin").in("id", userIds)
      : Promise.resolve({ data: [] as { id: string; username: string | null; is_admin: boolean }[] }),
    variantIds.length
      ? admin.from("song_variants").select("id, label").in("id", variantIds)
      : Promise.resolve({ data: [] as { id: string; label: string }[] }),
  ]);
  const names = new Map((profiles ?? []).map((p) => [
    p.id as string,
    (p.username as string | null)?.trim() || (p.is_admin ? "Diez" : "Користувач"),
  ]));
  const labels = new Map((variants ?? []).map((v) => [v.id as string, v.label as string]));

  return {
    enabled: true,
    signedIn: !!me,
    comments: rows.map((r) => ({
      id: r.id as string,
      body: r.body as string,
      createdAt: r.created_at as string,
      author: names.get(r.user_id as string) ?? "Користувач",
      variantLabel: r.variant_id ? labels.get(r.variant_id as string) : undefined,
      canDelete: !!me && (me.isAdmin || me.id === r.user_id),
    })),
  };
}

export async function addSongComment(_prev: AddCommentResult | null, formData: FormData): Promise<AddCommentResult> {
  const me = await viewer();
  if (!me) return { ok: false, message: "Щоб коментувати, увійдіть у свій акаунт." };
  if (me.isBlocked) return { ok: false, message: "Ви не можете залишати коментарі." };

  const slug = (formData.get("slug") as string | null)?.trim() ?? "";
  const body = (formData.get("body") as string | null)?.trim().slice(0, 1000) ?? "";
  const variantRaw = (formData.get("variantId") as string | null)?.trim() ?? "";
  if (!body) return { ok: false, message: "Напишіть коментар." };

  const songId = await songIdBySlug(slug);
  if (!songId) return { ok: false, message: "Пісню не знайдено." };

  const admin = createAdminClient();
  // The variant must belong to this song; otherwise the comment goes on the song.
  let variantId: string | null = null;
  if (UUID_RE.test(variantRaw)) {
    const { data } = await admin.from("song_variants").select("song_id").eq("id", variantRaw).maybeSingle();
    if (data?.song_id === songId) variantId = variantRaw;
  }

  // A light brake on floods: one comment per user every 20 seconds.
  const { data: last } = await admin
    .from("song_comments").select("created_at").eq("user_id", me.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.created_at as string).getTime() < MIN_GAP_MS) {
    return { ok: false, message: "Зачекайте трохи перед наступним коментарем." };
  }

  const { error } = await admin
    .from("song_comments")
    .insert({ song_id: songId, variant_id: variantId, user_id: me.id, body });
  if (error) return { ok: false, message: "Не вдалося надіслати коментар. Спробуйте пізніше." };
  return { ok: true };
}

export async function deleteSongComment(id: string): Promise<{ ok: boolean }> {
  const me = await viewer();
  if (!me || !UUID_RE.test(id)) return { ok: false };
  const admin = createAdminClient();
  const { data } = await admin.from("song_comments").select("user_id").eq("id", id).maybeSingle();
  if (!data || (!me.isAdmin && data.user_id !== me.id)) return { ok: false };
  const { error } = await admin.from("song_comments").delete().eq("id", id);
  return { ok: !error };
}
