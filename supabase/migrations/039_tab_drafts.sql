-- Machine-made tab drafts and their review queue (/admin/tabs).
--
-- Rule (19.12.2026): a generated tab never reaches a song on its own. It
-- waits here until an admin (the music teacher) listens to it, corrects it in
-- the tab builder and approves it — only then is it written into the variant's
-- text. An admin can also ask for a new draft: song + link to the audio; the
-- request sits as `queued` until the transcription worker picks it up.
--
-- status:
--   queued     → requested, not transcribed yet
--   processing → the worker is on it
--   ready      → transcribed, waits for review
--   failed     → the worker could not make a tab (see `error`)
--   approved   → reviewed and written into the song
--   rejected   → reviewed, not used
--
-- No policies on purpose: every read and write goes through the service role
-- (server actions after an is_admin check, and the transcription worker).

create table if not exists public.tab_drafts (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs(id) on delete cascade,
  variant_id uuid references public.song_variants(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'failed', 'approved', 'rejected')),
  label text not null default 'Вступ',   -- section the tab goes under
  audio_url text,                         -- where the worker takes the sound
  start_sec numeric,                      -- fragment of the audio, optional
  end_sec numeric,
  tab_text text,                          -- «♩=75», optional chord line, ASCII tab
  quality jsonb,                          -- worker's own checks (playability, counts)
  note text,                              -- requester's or reviewer's remark
  error text,
  requested_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tab_drafts_status_idx
  on public.tab_drafts (status, created_at desc);
create index if not exists tab_drafts_song_idx
  on public.tab_drafts (song_id);

alter table public.tab_drafts enable row level security;
