// Shared by the tab-draft actions and the /admin/tabs page.

/** Section headers a draft can go under; all are read by parseLyricsWithChords. */
export const TAB_DRAFT_LABELS = ["Вступ", "Куплет", "Приспів", "Програш", "Соло"] as const;

export type TabDraftStatus = "queued" | "processing" | "ready" | "failed" | "approved" | "rejected";

/** What the program says about its own draft; shown on the review card. */
export interface TabDraftQuality { playable: string; notes: string[] }

export interface TabDraft {
  id: string;
  song_id: string;
  variant_id: string | null;
  status: TabDraftStatus;
  label: string;
  audio_url: string | null;
  start_sec: number | null;
  end_sec: number | null;
  tab_text: string | null;
  quality: Record<string, unknown> | null;
  note: string | null;
  error: string | null;
  created_at: string;
  reviewed_at: string | null;
  song: { slug: string; title: string; artist: string; chords: string[] | null } | null;
}
