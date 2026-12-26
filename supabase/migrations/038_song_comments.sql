-- Comments under songs: people rate arrangements and point out mistakes
-- (idea from the guitar teacher, 10.12.2026). All reads and writes go through
-- server actions with the service role (features/song/actions/comments.ts),
-- so RLS stays on with no policies: the table is never exposed to the client.

create table if not exists public.song_comments (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs(id) on delete cascade,
  -- The arrangement the comment was written on; kept when it is deleted.
  variant_id uuid references public.song_variants(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists song_comments_song_idx
  on public.song_comments (song_id, created_at desc);
create index if not exists song_comments_user_idx
  on public.song_comments (user_id, created_at desc);

alter table public.song_comments enable row level security;
