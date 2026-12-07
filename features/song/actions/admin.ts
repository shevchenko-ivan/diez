"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { pingIndexNow } from "@/lib/indexnow";
import { slugify, dedupeSlug } from "@/lib/slugify";
import { parseLyricsWithChords } from "../lib/parseLyrics";
import { extractYoutubeId, extractYoutubeLesson } from "../lib/youtube";
import { parseLineSync } from "../lib/lineSync";
import { revalidateCatalog, type SongRef } from "../lib/revalidate-catalog";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string | null | undefined, label = "ID"): string {
  if (!value || !UUID_RE.test(value)) throw new Error(`Невалідний ${label}`);
  return value;
}

// Parse a "chord -> voicing index" map from a form field. Skips invalid entries
// so a bad input can't poison the row. Returns null when the field is missing
// or unparseable (caller decides whether to leave the existing value alone).
function parseChordVoicings(raw: unknown): Record<string, number> | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const n = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(n) && n >= 0 && Number.isInteger(n) && typeof k === "string" && k.length <= 16) {
        out[k] = n;
      }
    }
    return out;
  } catch {
    return null;
  }
}

// Validate admin-drawn custom voicings: { chord -> { strings[6], baseFret, barre? } }.
// strings entries: -1 (muted) .. 24 (fret). Anything malformed is dropped.
function parseCustomVoicings(raw: unknown): Record<string, { strings: number[]; baseFret: number; barre?: number }> | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, { strings: number[]; baseFret: number; barre?: number }> = {};
    for (const [chord, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof chord !== "string" || chord.length > 16) continue;
      if (!v || typeof v !== "object") continue;
      const def = v as Record<string, unknown>;
      const strings = def.strings;
      if (!Array.isArray(strings) || strings.length !== 6) continue;
      const cleanStrings = strings.map((s) => {
        const n = typeof s === "number" ? s : Number(s);
        return Number.isInteger(n) && n >= -1 && n <= 24 ? n : -1;
      });
      // Need at least one sounding string (open or fretted).
      if (!cleanStrings.some((s) => s >= 0)) continue;
      const baseFretN = typeof def.baseFret === "number" ? def.baseFret : Number(def.baseFret);
      const baseFret = Number.isInteger(baseFretN) && baseFretN >= 1 && baseFretN <= 24 ? baseFretN : 1;
      const barreN = typeof def.barre === "number" ? def.barre : Number(def.barre);
      const barre = Number.isInteger(barreN) && barreN >= 1 && barreN <= 24 ? barreN : undefined;
      out[chord] = barre !== undefined ? { strings: cleanStrings, baseFret, barre } : { strings: cleanStrings, baseFret };
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function sanitizeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith("https://") && !value.startsWith("http://")) return null;
  return value;
}

// Extract an 11-char YouTube video ID from any of:
// - bare ID                               (LIqeDVeWeHY)
// - https://youtu.be/LIqeDVeWeHY?si=...
// - https://www.youtube.com/watch?v=LIqeDVeWeHY&...
// - https://www.youtube.com/embed/LIqeDVeWeHY
// - https://www.youtube.com/shorts/LIqeDVeWeHY
// Returns null if nothing looks like a YouTube ID.
async function requireAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Не авторизовано");

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .single();

  if (!profile?.is_admin) throw new Error("Тільки для адміністраторів");
  return user.id;
}


// ─── Create song ──────────────────────────────────────────────────────────────

export async function createSong(formData: FormData) {
  const adminId = await requireAdmin();

  const title = (formData.get("title") as string)?.trim();
  const artist = (formData.get("artist") as string)?.trim();
  const genre = (formData.get("genre") as string)?.trim() || "Інше";
  const key = (formData.get("key") as string)?.trim() || "Am";
  const difficulty = (formData.get("difficulty") as string) || "easy";
  const time_signature = (formData.get("time_signature") as string)?.trim() || null;
  const lyricsRaw = (formData.get("lyrics_with_chords") as string)?.trim();

  if (!title || !artist || !lyricsRaw) {
    throw new Error("Заповніть обов'язкові поля: назва, виконавець, текст");
  }

  const slug = slugify(title) || `song-${Date.now()}`;
  const parsed = parseLyricsWithChords(lyricsRaw);

  const admin = createAdminClient();

  // Slug collision → human-readable fallbacks (artist suffix, then numbers);
  // timestamp only as the last resort (crawler-hostile, see dedupeSlug).
  const artistSlugPart = slugify(artist);
  const finalSlug = await dedupeSlug(
    slug,
    async (s) => {
      const { data } = await admin.from("songs").select("slug").eq("slug", s).maybeSingle();
      return !!data;
    },
    artistSlugPart ? [`${slug}-${artistSlugPart}`] : [],
  );

  // Create the song first (primary_variant_id filled in a second step).
  const { data: songRow, error: songErr } = await admin
    .from("songs")
    .insert({
      slug: finalSlug,
      title,
      artist,
      genre,
      key,
      difficulty,
      time_signature,
      chords: parsed.chords,
      sections: { raw: lyricsRaw, sections: parsed.sections },
      status: "published",
      submitted_by: adminId,
      reviewed_by: adminId,
      reviewed_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (songErr || !songRow) throw new Error(`Помилка збереження: ${songErr?.message}`);

  const { data: variantRow, error: varErr } = await admin
    .from("song_variants")
    .insert({
      song_id: songRow.id,
      label: "Основний",
      sections: { raw: lyricsRaw, sections: parsed.sections },
      chords: parsed.chords,
      key,
      status: "published",
      author_id: adminId,
    })
    .select("id")
    .single();

  if (varErr || !variantRow) throw new Error(`Помилка варіанта: ${varErr?.message}`);

  await admin.from("songs").update({ primary_variant_id: variantRow.id }).eq("id", songRow.id);

  revalidateCatalog([{ slug: finalSlug, artist }], "published");
  revalidatePath("/songs");
  revalidatePath("/artists");
  revalidatePath("/");
  // Push the fresh URL to Bing/DDG via IndexNow. `after()` — the ping must
  // not delay the redirect, and a bare un-awaited fetch can be killed when
  // the serverless invocation ends.
  after(() => pingIndexNow([`/songs/${finalSlug}`, "/songs"]));
  redirect(`/songs/${finalSlug}`);
}

// ─── Partial updates ─────────────────────────────────────────────────────────
//
// The edit forms do not carry every column: /admin/songs/edit has no capo and
// no time-signature input. A field the form did not send keeps its stored
// value; a field sent empty is cleared.
function capoPatchFrom(formData: FormData): { capo?: number | null } {
  if (!formData.has("capo")) return {};
  const raw = formData.get("capo");
  return { capo: raw ? Number(raw) : null };
}

function timeSignaturePatchFrom(formData: FormData): { time_signature?: string | null } {
  if (!formData.has("time_signature")) return {};
  return { time_signature: (formData.get("time_signature") as string)?.trim() || null };
}

// ─── Song variants ────────────────────────────────────────────────────────────

async function getSongSlug(songId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin.from("songs").select("slug").eq("id", songId).single();
  return (data?.slug as string | undefined) ?? null;
}

async function getSongRefs(songIds: string[]): Promise<SongRef[]> {
  const admin = createAdminClient();
  const out: SongRef[] = [];
  for (let i = 0; i < songIds.length; i += 200) {
    const { data } = await admin.from("songs").select("slug, artist, status").in("id", songIds.slice(i, i + 200));
    for (const row of data ?? []) out.push({ slug: row.slug as string, artist: row.artist as string, status: row.status as string });
  }
  return out;
}


// /songs/[slug] is served from the ISR cache (daily revalidate), so every
// action that changes what a song URL serves must invalidate that path —
// otherwise the edit shows up tomorrow. Tag invalidation alone is not enough:
// the page's data isn't behind a tagged unstable_cache.
function revalidateSongPages(slugs: (string | null | undefined)[]) {
  for (const slug of slugs) if (slug) revalidatePath(`/songs/${slug}`);
}

export async function createVariant(formData: FormData) {
  const adminId = await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");
  const label = (formData.get("label") as string)?.trim() || "Новий варіант";
  const key = (formData.get("key") as string)?.trim() || "Am";
  const capo = formData.get("capo") ? Number(formData.get("capo")) : null;
  const lyricsRaw = (formData.get("lyrics_with_chords") as string)?.trim();
  const makePrimary = formData.get("make_primary") === "on";
  const verified = formData.get("verified") === "on";

  if (!lyricsRaw) throw new Error("Потрібен текст з акордами");

  const parsed = parseLyricsWithChords(lyricsRaw);
  const voicings = parseChordVoicings(formData.get("chord_voicings"));
  const customVoicings = parseCustomVoicings(formData.get("custom_voicings"));
  const admin = createAdminClient();

  const { data: variant, error } = await admin
    .from("song_variants")
    .insert({
      song_id: songId,
      label,
      sections: { raw: lyricsRaw, sections: parsed.sections },
      chords: parsed.chords,
      key,
      capo,
      status: "published",
      author_id: adminId,
      ...(voicings ? { chord_voicings: voicings } : {}),
      ...(customVoicings ? { custom_voicings: customVoicings } : {}),
      ...(verified ? { verified_at: new Date().toISOString(), verified_by: adminId } : {}),
    })
    .select("id")
    .single();

  if (error || !variant) throw new Error(`Помилка: ${error?.message}`);

  if (makePrimary) {
    await admin.from("songs").update({ primary_variant_id: variant.id }).eq("id", songId);
  }

  // A checked variant (or a new primary) changes the «Перевірено» icon in
  // song lists and cards, which are cached under "songs" + the artist tag.
  if (verified || makePrimary) {
    const refs = await getSongRefs([songId]);
    revalidateCatalog(refs, refs[0]?.status ?? null);
  }

  const slug = await getSongSlug(songId);
  // Variant edits change only this song's page (songs.chords and the list
  // caches are not touched), so no revalidateTag("songs") — that tag is
  // inherited by every ISR page via the footer's ranked-artists cache and
  // would mark the whole site stale per keystroke of an editing session.
  if (slug) revalidatePath(`/songs/${slug}`);
  revalidatePath("/admin");
  if (slug) redirect(`/songs/${slug}?v=${variant.id}`);
}

export async function updateVariant(formData: FormData) {
  await requireAdmin();

  const variantId = assertUuid(formData.get("variantId") as string, "ID варіанта");
  const label = (formData.get("label") as string)?.trim();
  const key = (formData.get("key") as string)?.trim();
  const capoPatch = capoPatchFrom(formData);
  const lyricsRaw = (formData.get("lyrics_with_chords") as string)?.trim();

  const parsed = lyricsRaw ? parseLyricsWithChords(lyricsRaw) : null;

  const admin = createAdminClient();
  const { data: variant } = await admin
    .from("song_variants")
    .select("song_id")
    .eq("id", variantId)
    .single();
  if (!variant) throw new Error("Варіант не знайдено");

  const { error } = await admin
    .from("song_variants")
    .update({
      ...(label ? { label } : {}),
      ...(key ? { key } : {}),
      ...capoPatch,
      ...(parsed
        ? {
            sections: { raw: lyricsRaw, sections: parsed.sections },
            chords: parsed.chords,
          }
        : {}),
    })
    .eq("id", variantId);

  if (error) throw new Error(`Помилка: ${error.message}`);

  // Mirror key/capo/sections/chords to songs table when this variant is the
  // primary — the view page reads these from songs-level columns via
  // applyVariant fallback, and this guards against join/RLS quirks.
  const songId = variant.song_id as string;
  const { data: parentSong } = await admin
    .from("songs")
    .select("primary_variant_id")
    .eq("id", songId)
    .single();
  if (parentSong?.primary_variant_id === variantId) {
    await admin
      .from("songs")
      .update({
        ...(key ? { key } : {}),
        ...capoPatch,
        ...(parsed
          ? {
              sections: { raw: lyricsRaw, sections: parsed.sections },
              chords: parsed.chords,
            }
          : {}),
      })
      .eq("id", songId);
  }

  const slug = await getSongSlug(songId);
  // Variant edits change only this song's page (songs.chords and the list
  // caches are not touched), so no revalidateTag("songs") — that tag is
  // inherited by every ISR page via the footer's ranked-artists cache and
  // would mark the whole site stale per keystroke of an editing session.
  if (slug) revalidatePath(`/songs/${slug}`);
  revalidatePath("/admin");

  const returnTo = (formData.get("returnTo") as string) || (slug ? `/songs/${slug}?v=${variantId}` : "/admin");
  const safeReturn = returnTo.startsWith("/") ? returnTo : "/admin";
  const sep = safeReturn.includes("?") ? "&" : "?";
  redirect(`${safeReturn}${sep}saved=variant`);
}

/**
 * Saves (or clears, when `json` is empty) a variant's sync with an official
 * recording — see migration 038. Called from /admin/songs/sync.
 */
export async function saveLineSync(
  variantId: string,
  json: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const id = assertUuid(variantId, "ID варіанта");
  let value: ReturnType<typeof parseLineSync> = null;
  if (json.trim()) {
    if (json.length > 400_000) return { ok: false, error: "Завеликий обсяг даних" };
    try {
      value = parseLineSync(JSON.parse(json));
    } catch {
      value = null;
    }
    if (!value) return { ok: false, error: "Невалідні дані синхронізації" };
  }
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("song_variants")
    .update({ line_sync: value })
    .eq("id", id)
    .select("song_id")
    .single();
  if (error) {
    return {
      ok: false,
      error: error.code === "42703" || error.code === "PGRST204"
        ? "У базі ще немає колонки line_sync (міграція 038 не застосована)"
        : error.message,
    };
  }
  const slug = await getSongSlug(data.song_id as string);
  if (slug) revalidatePath(`/songs/${slug}`);
  return { ok: true };
}

export async function setPrimaryVariant(formData: FormData) {
  await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");
  const variantId = assertUuid(formData.get("variantId") as string, "ID варіанта");

  const admin = createAdminClient();
  // Ensure the variant actually belongs to this song.
  const { data: variant } = await admin
    .from("song_variants")
    .select("song_id")
    .eq("id", variantId)
    .single();
  if (!variant || variant.song_id !== songId) throw new Error("Варіант не належить пісні");

  const { error } = await admin
    .from("songs")
    .update({ primary_variant_id: variantId })
    .eq("id", songId);
  if (error) throw new Error(`Помилка: ${error.message}`);

  // The list/card «Перевірено» icon follows the primary variant: refresh the
  // list caches only when this song has a checked variant at all.
  const { count: checkedCount } = await admin
    .from("song_variants")
    .select("id", { count: "exact", head: true })
    .eq("song_id", songId)
    .not("verified_at", "is", null);
  if (checkedCount) {
    const refs = await getSongRefs([songId]);
    revalidateCatalog(refs, refs[0]?.status ?? null);
  }

  const slug = await getSongSlug(songId);
  // Variant edits change only this song's page (songs.chords and the list
  // caches are not touched), so no revalidateTag("songs") — that tag is
  // inherited by every ISR page via the footer's ranked-artists cache and
  // would mark the whole site stale per keystroke of an editing session.
  if (slug) revalidatePath(`/songs/${slug}`);
  revalidatePath("/admin");
}

export async function deleteVariant(formData: FormData) {
  await requireAdmin();

  const variantId = assertUuid(formData.get("variantId") as string, "ID варіанта");

  const admin = createAdminClient();
  const { data: variant } = await admin
    .from("song_variants")
    .select("song_id")
    .eq("id", variantId)
    .single();
  if (!variant) throw new Error("Варіант не знайдено");

  // Refuse to delete the last variant or the current primary — keep data safe.
  const { data: song } = await admin
    .from("songs")
    .select("primary_variant_id")
    .eq("id", variant.song_id)
    .single();
  if (song?.primary_variant_id === variantId) {
    throw new Error("Не можна видалити основний варіант — спочатку оберіть інший");
  }
  const { count } = await admin
    .from("song_variants")
    .select("id", { count: "exact", head: true })
    .eq("song_id", variant.song_id);
  if ((count ?? 0) <= 1) throw new Error("Має лишитися хоча б один варіант");

  const { error } = await admin.from("song_variants").delete().eq("id", variantId);
  if (error) throw new Error(`Помилка: ${error.message}`);

  const slug = await getSongSlug(variant.song_id as string);
  // Variant edits change only this song's page (songs.chords and the list
  // caches are not touched), so no revalidateTag("songs") — that tag is
  // inherited by every ISR page via the footer's ranked-artists cache and
  // would mark the whole site stale per keystroke of an editing session.
  if (slug) revalidatePath(`/songs/${slug}`);
  revalidatePath("/admin");
}

// ─── Update song status ───────────────────────────────────────────────────────

export async function updateSongStatus(formData: FormData) {
  const adminId = await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");
  const status = formData.get("status") as string;

  if (!status) throw new Error("Відсутні параметри");
  if (!["published", "archived", "draft"].includes(status)) {
    throw new Error("Невалідний статус");
  }

  const admin = createAdminClient();
  const [changed] = await getSongRefs([songId]); // before the update — see revalidateCatalog
  const { error } = await admin
    .from("songs")
    .update({
      status,
      reviewed_by: adminId,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", songId);

  if (error) throw new Error(`Помилка оновлення: ${error.message}`);

  revalidatePath("/songs");
  revalidatePath("/artists");
  revalidatePath("/admin");
  revalidatePath("/");
  // Any status flip changes what the URL serves (published → live page,
  // archived/draft → 404) — drop the cached page and have IndexNow recrawl.
  const changedSlug = changed?.slug ?? null;
  revalidateCatalog(changed ? [changed] : [], status);
  if (changedSlug) after(() => pingIndexNow([`/songs/${changedSlug}`, "/songs"]));

  // The moderation preview publishes from its own page — land on the result.
  const returnTo = formData.get("returnTo") as string | null;
  if (returnTo === "song" && changedSlug && status === "published") redirect(`/songs/${changedSlug}`);
}

// ─── Update song ──────────────────────────────────────────────────────────────

export async function updateSong(formData: FormData) {
  await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");

  const title = (formData.get("title") as string)?.trim();
  const artist = (formData.get("artist") as string)?.trim();
  const album = (formData.get("album") as string)?.trim() || null;
  const genre = (formData.get("genre") as string)?.trim() || null;
  const key = (formData.get("key") as string)?.trim() || undefined;
  const capoPatch = capoPatchFrom(formData);
  const timeSignaturePatch = timeSignaturePatchFrom(formData);
  const difficulty = (formData.get("difficulty") as string) || null;
  const status = (formData.get("status") as string) || null;
  const cover_image = sanitizeUrl((formData.get("cover_image") as string)?.trim());
  const youtube_id = extractYoutubeId(formData.get("youtube_id") as string);
  // Lesson video (migration 036). Only sent when the form shows the field.
  const lessonPatch = formData.has("lesson_youtube_id")
    ? { lesson_youtube_id: extractYoutubeLesson(formData.get("lesson_youtube_id") as string) }
    : {};
  const lyricsRaw = (formData.get("lyrics_with_chords") as string)?.trim();

  if (!title || !artist) throw new Error("Назва та виконавець обов'язкові");

  const parsed = lyricsRaw
    ? parseLyricsWithChords(lyricsRaw)
    : null;

  const admin = createAdminClient();
  const [before] = await getSongRefs([songId]);
  const { data: songBefore, error } = await admin
    .from("songs")
    .update({
      title, artist, album, genre, ...(key ? { key } : {}), ...capoPatch, ...timeSignaturePatch,
      difficulty, status, cover_image, youtube_id, ...lessonPatch,
      ...(parsed ? {
        sections: { raw: lyricsRaw, sections: parsed.sections },
        chords: parsed.chords,
      } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", songId)
    .select("primary_variant_id")
    .single();

  if (error) throw new Error(`Помилка збереження: ${error.message}`);

  // Keep the primary variant in sync with the song-level edit — so switching
  // between the "song" edit and variant dropdown stays consistent.
  if (songBefore?.primary_variant_id) {
    await admin
      .from("song_variants")
      .update({
        ...(key ? { key } : {}),
        ...capoPatch,
        ...(parsed ? {
          sections: { raw: lyricsRaw, sections: parsed.sections },
          chords: parsed.chords,
        } : {}),
      })
      .eq("id", songBefore.primary_variant_id);
  }

  revalidatePath("/songs");
  revalidatePath("/admin/songs");
  revalidatePath("/admin");
  revalidatePath("/");
  // Old artist too: a renamed artist field moves the song between two lists.
  revalidateCatalog(before ? [before] : [], status, [artist]);

  const returnTo = (formData.get("returnTo") as string) || "/admin/songs";
  const safeReturn = returnTo.startsWith("/") ? returnTo : "/admin/songs";
  const sep = safeReturn.includes("?") ? "&" : "?";
  redirect(`${safeReturn}${sep}saved=meta`);
}

// ─── Update song + active variant in one go ─────────────────────────────────
// Unified save path used by the admin edit page. Keeps the form single-button
// so there are no ambiguous "save-meta vs save-variant" states.

export async function updateSongFull(formData: FormData) {
  const adminId = await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");
  const variantId = assertUuid(formData.get("variantId") as string, "ID варіанта");

  // ── Song-level (meta) ─────────────────────────────────────────────────────
  const title = (formData.get("title") as string)?.trim();
  const artist = (formData.get("artist") as string)?.trim();
  const album = (formData.get("album") as string)?.trim() || null;
  const genre = (formData.get("genre") as string)?.trim() || null;
  const difficulty = (formData.get("difficulty") as string) || null;
  const status = (formData.get("status") as string) || null;
  const timeSignaturePatch = timeSignaturePatchFrom(formData);
  const cover_image = sanitizeUrl((formData.get("cover_image") as string)?.trim());
  const youtube_id = extractYoutubeId(formData.get("youtube_id") as string);
  // Lesson video (migration 036). Only sent when the form shows the field.
  const lessonPatch = formData.has("lesson_youtube_id")
    ? { lesson_youtube_id: extractYoutubeLesson(formData.get("lesson_youtube_id") as string) }
    : {};

  if (!title || !artist) throw new Error("Назва та виконавець обов'язкові");

  // ── Variant-level ─────────────────────────────────────────────────────────
  const label = (formData.get("label") as string)?.trim();
  const key = (formData.get("key") as string)?.trim();
  const capoPatch = capoPatchFrom(formData);
  const lyricsRaw = (formData.get("lyrics_with_chords") as string)?.trim();
  const parsed = lyricsRaw ? parseLyricsWithChords(lyricsRaw) : null;
  const voicings = parseChordVoicings(formData.get("chord_voicings"));
  const customVoicings = parseCustomVoicings(formData.get("custom_voicings"));
  // «Перевірено експертом» checkbox. Absent from the form (old cached page)
  // = leave the mark as it is.
  const verifiedField = formData.get("verified_present") === "1";
  // The variant's own lesson video (migration 037). Sent only when the form
  // shows that field; empty clears it (the song's video shows again).
  const variantLessonPatch = formData.has("variant_lesson_youtube_id")
    ? { lesson_youtube_id: extractYoutubeLesson(formData.get("variant_lesson_youtube_id") as string) }
    : {};
  const verified = formData.get("verified") === "on";

  const admin = createAdminClient();

  // Make sure the variant belongs to this song (guards against forged IDs).
  const { data: variantRow } = await admin
    .from("song_variants")
    .select("song_id, verified_at")
    .eq("id", variantId)
    .single();
  if (!variantRow || variantRow.song_id !== songId) {
    throw new Error("Варіант не належить пісні");
  }
  // Ticking stamps who and when; keeping it ticked keeps the original stamp;
  // unticking clears it.
  const verifiedPatch = !verifiedField
    ? {}
    : verified
      ? (variantRow.verified_at ? {} : { verified_at: new Date().toISOString(), verified_by: adminId })
      : { verified_at: null, verified_by: null };

  // 1) Update the variant. Force status to 'published' when the parent song
  //    is being saved as published — otherwise a stale draft status on a
  //    variant would make it invisible to the public viewer via RLS.
  const { error: variantErr } = await admin
    .from("song_variants")
    .update({
      ...(label ? { label } : {}),
      ...(key ? { key } : {}),
      ...capoPatch,
      ...(parsed
        ? { sections: { raw: lyricsRaw, sections: parsed.sections }, chords: parsed.chords }
        : {}),
      ...(status === "published" ? { status: "published" } : {}),
      ...(voicings ? { chord_voicings: voicings } : {}),
      ...(customVoicings ? { custom_voicings: customVoicings } : {}),
      ...verifiedPatch,
      ...variantLessonPatch,
    })
    .eq("id", variantId);
  if (variantErr) throw new Error(`Помилка варіанта: ${variantErr.message}`);

  // 2) Update the song meta — and mirror variant-level fields to songs when
  //    this variant is the primary (so view-page reads stay consistent).
  const { data: songRow } = await admin
    .from("songs")
    .select("primary_variant_id, slug, artist, status")
    .eq("id", songId)
    .single();
  const isPrimary = songRow?.primary_variant_id === variantId;

  const { error: songErr } = await admin
    .from("songs")
    .update({
      title, artist, album, genre, difficulty, status, ...timeSignaturePatch,
      cover_image, youtube_id, ...lessonPatch,
      ...(isPrimary
        ? {
            ...(key ? { key } : {}),
            ...capoPatch,
            ...(parsed
              ? { sections: { raw: lyricsRaw, sections: parsed.sections }, chords: parsed.chords }
              : {}),
          }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", songId);
  if (songErr) throw new Error(`Помилка пісні: ${songErr.message}`);

  revalidatePath("/songs");
  revalidatePath("/admin/songs");
  revalidatePath("/admin");
  revalidatePath("/");
  // Old artist too (read before the update): a changed artist field moves
  // the song between two artists' lists.
  revalidateCatalog(
    [{ slug: songRow?.slug, artist: songRow?.artist as string | undefined, status: songRow?.status as string | undefined }],
    status,
    [artist],
  );

  const returnTo = (formData.get("returnTo") as string) || "/admin/songs";
  const safeReturn = returnTo.startsWith("/") ? returnTo : "/admin/songs";
  const sep = safeReturn.includes("?") ? "&" : "?";
  redirect(`${safeReturn}${sep}saved=meta`);
}

// ─── Delete song (only from archive) ─────────────────────────────────────────

// A submission always arrives as a separate pending song. When that song is
// already on the site, the admin can fold the submission into it instead:
// its primary variant becomes a new variant of the published song (credited
// to the submitter), and the pending duplicate is deleted.
export async function mergeSubmissionAsVariant(formData: FormData) {
  await requireAdmin();

  const pendingId = assertUuid(formData.get("songId") as string, "ID пропозиції");
  const targetSlug = (formData.get("targetSlug") as string | null)?.trim();
  if (!targetSlug) throw new Error("Не вказано, до якої пісні додати варіант");

  const admin = createAdminClient();
  const { data: pending } = await admin
    .from("songs")
    .select("id, status, submitted_by, primary_variant_id")
    .eq("id", pendingId)
    .single();
  if (!pending || pending.status !== "pending") throw new Error("Це вже не пропозиція на модерації");

  const { data: target } = await admin
    .from("songs")
    .select("id, slug")
    .eq("slug", targetSlug)
    .eq("status", "published")
    .single();
  if (!target) throw new Error("Опубліковану пісню не знайдено");

  const { data: source } = await admin
    .from("song_variants")
    .select("sections, chords, key, capo, chord_voicings, custom_voicings, author_id")
    .eq("id", pending.primary_variant_id)
    .single();
  if (!source) throw new Error("У пропозиції немає тексту з акордами");

  const { count } = await admin
    .from("song_variants")
    .select("id", { count: "exact", head: true })
    .eq("song_id", target.id);

  const { data: variant, error } = await admin
    .from("song_variants")
    .insert({
      song_id: target.id,
      label: `Варіант ${(count ?? 1) + 1}`,
      sections: source.sections,
      chords: source.chords,
      key: source.key,
      capo: source.capo,
      status: "published",
      author_id: pending.submitted_by ?? source.author_id,
      ...(source.chord_voicings ? { chord_voicings: source.chord_voicings } : {}),
      ...(source.custom_voicings ? { custom_voicings: source.custom_voicings } : {}),
    })
    .select("id")
    .single();
  if (error || !variant) throw new Error(`Помилка: ${error?.message}`);

  // The submitter's strumming becomes the new variant's own (migration 037;
  // before it, the update fails and the patterns go with the pending copy).
  const { error: patErr } = await admin
    .from("song_strumming_patterns")
    .update({ song_id: target.id, variant_id: variant.id })
    .eq("song_id", pending.id);
  if (patErr) console.error("[mergeSubmissionAsVariant] patterns not moved:", patErr.message);

  // The content now lives on the published song; the pending copy goes.
  const { error: delErr } = await admin.from("songs").delete().eq("id", pending.id);
  if (delErr) throw new Error(`Варіант додано, але дубль не видалено: ${delErr.message}`);

  revalidatePath(`/songs/${target.slug}`);
  revalidatePath("/admin");
  revalidatePath("/admin/songs");
  redirect(`/songs/${target.slug}?v=${variant.id}`);
}

export async function deleteSong(formData: FormData) {
  await requireAdmin();

  const songId = assertUuid(formData.get("songId") as string, "ID пісні");

  const admin = createAdminClient();
  // Only allow deleting archived songs
  const { data: song } = await admin.from("songs").select("status, slug, artist").eq("id", songId).single();
  if (song?.status !== "archived") throw new Error("Спочатку заархівуйте пісню");

  const { error } = await admin.from("songs").delete().eq("id", songId);

  if (error) throw new Error(`Помилка видалення: ${error.message}`);

  revalidatePath("/songs");
  revalidatePath("/artists");
  revalidatePath("/admin");
  revalidatePath("/");
  // Only archived songs can be deleted: they left every public list when they
  // were archived, so only the URL itself needs dropping.
  revalidateCatalog([{ slug: song.slug as string, artist: song.artist as string, status: "archived" }], "archived");
}

// ─── Bulk song operations ─────────────────────────────────────────────────────

export async function bulkUpdateSongStatus(formData: FormData) {
  await requireAdmin();

  const ids = (formData.get("ids") as string)?.split(",").filter(id => UUID_RE.test(id));
  const status = formData.get("status") as string;

  if (!ids?.length) return;
  if (!["published", "archived", "draft"].includes(status)) throw new Error("Невалідний статус");

  const admin = createAdminClient();
  const refs = await getSongRefs(ids); // before the update — see revalidateCatalog
  const updated_at = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { error } = await admin
      .from("songs")
      .update({ status, updated_at })
      .in("id", chunk);
    if (error) throw new Error(`Помилка: ${error.message}`);
  }

  revalidatePath("/songs");
  revalidatePath("/admin/songs");
  revalidatePath("/admin");
  revalidatePath("/");
  revalidateCatalog(refs, status);
}

export async function bulkDeleteSongs(formData: FormData) {
  await requireAdmin();

  const ids = (formData.get("ids") as string)?.split(",").filter(id => UUID_RE.test(id));
  if (!ids?.length) return;

  const admin = createAdminClient();
  const refs = await getSongRefs(ids);
  // Only delete archived songs
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { error } = await admin
      .from("songs")
      .delete()
      .in("id", chunk)
      .eq("status", "archived");
    if (error) throw new Error(`Помилка: ${error.message}`);
  }

  revalidatePath("/songs");
  revalidatePath("/admin/songs");
  revalidatePath("/admin");
  revalidatePath("/");
  revalidateCatalog(refs, "archived");
}
