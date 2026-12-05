-- «Перевірено музикантом»: an admin (a guitar teacher, a studio) has checked
-- this arrangement's chords against the recording. Per variant, not per song:
-- a song's arrangements are checked one by one.
-- Set and cleared from the admin edit form (updateSongFull). A submitter's own
-- later edit clears it (updateMySubmission), so the mark never covers chords
-- nobody re-checked.
ALTER TABLE public.song_variants
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
