/** Pull the 11-char YouTube video id out of a URL or a bare id. */
export function extractYoutubeId(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  // Bare ID — 11 chars of [A-Za-z0-9_-]
  if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  // Try to pull from a URL
  const m =
    v.match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** Seconds from a YouTube time code: "12", "12s", "1m30s", "1h2m3s". */
function parseYoutubeTime(raw: string | null | undefined): number {
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);
  const m = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m) return 0;
  return (Number(m[1] ?? 0) * 3600) + (Number(m[2] ?? 0) * 60) + Number(m[3] ?? 0);
}

/**
 * Lesson video as stored in songs.lesson_youtube_id: "<id>" or "<id>?t=<sec>".
 * Keeps the start time from links like youtu.be/ID?t=12 or watch?v=ID&t=1m5s.
 */
export function extractYoutubeLesson(value: string | null | undefined): string | null {
  const id = extractYoutubeId(value);
  if (!id) return null;
  const t = value!.match(/[?&#](?:t|start)=([0-9hms]+)/);
  const start = parseYoutubeTime(t?.[1]);
  return start > 0 ? `${id}?t=${start}` : id;
}

/** Splits a stored lesson value into video id and start second. */
export function parseYoutubeLesson(stored: string): { id: string; start: number } {
  const [id, query] = stored.split("?");
  const start = Number(new URLSearchParams(query ?? "").get("t") ?? 0);
  return { id, start: Number.isFinite(start) && start > 0 ? Math.floor(start) : 0 };
}
