-- Sync of a variant's lines and chords with an official recording on YouTube
-- (the "play along" block on the song page). NULL = no sync, nothing shown.
--
-- Shape (written by /admin/songs/sync, read by the song page):
--   {
--     "videoId": "<11-char YouTube id>",
--     "source":  "<free text: where timings came from>",
--     "edit":    { "bpm": 136.1, "offset": 0.18 },      -- editor inputs
--     "lines":   { "<section>.<line>": <seconds>, ... }, -- line start times
--     "grid":    { "bars": [<sec>...], "barLength": <sec>,
--                  "chords": [[<sec>, "<chord>"], ...] }
--   }
-- Chords come from the variant's own (verified) text; only times are added.

ALTER TABLE public.song_variants
  ADD COLUMN IF NOT EXISTS line_sync jsonb;
