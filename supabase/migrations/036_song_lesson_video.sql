-- «Відео-розбір»: a separate YouTube video where someone shows how to play
-- the song, rendered under the lyrics. Distinct from songs.youtube_id, which
-- is the clip/audio used by the page player.
-- Set from the admin edit form (/admin/songs/edit).
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS lesson_youtube_id text;
