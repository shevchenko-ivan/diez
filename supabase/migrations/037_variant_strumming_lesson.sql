-- Per-variant strumming and lesson video. A simpler arrangement of a song
-- often has its own strumming and its own «відео-розбір».
--
-- Override rule (viewer and admin): a variant's own value wins when set;
-- otherwise the song-level one is shown.
--   * song_strumming_patterns.variant_id NULL  → song-level patterns (as before)
--     song_strumming_patterns.variant_id = X   → patterns of variant X only;
--     if X has any, they replace the song-level ones on X.
--   * song_variants.lesson_youtube_id → replaces songs.lesson_youtube_id on
--     that variant (same «ID?t=12» format as migration 036).
-- Existing rows keep variant_id NULL, so nothing changes until an admin
-- sets a variant's own values in /admin/songs/edit.

ALTER TABLE public.song_strumming_patterns
  ADD COLUMN IF NOT EXISTS variant_id uuid
    REFERENCES public.song_variants(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS song_strumming_patterns_variant_id_idx
  ON public.song_strumming_patterns (variant_id)
  WHERE variant_id IS NOT NULL;

ALTER TABLE public.song_variants
  ADD COLUMN IF NOT EXISTS lesson_youtube_id text;
