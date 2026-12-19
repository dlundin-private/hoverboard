-- Hoverklipp backend schema.
-- Run this once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Then enable anonymous sign-ins: Authentication -> Sign In / Providers -> "Allow anonymous sign-ins".
--
-- Model:
--   profiles  a display name per player (players sign in anonymously, no e-mail needed)
--   tracks    race tracks. Real places store rings in latitude/longitude, so everyone riding the
--             same streets shares them; generated worlds and the playground store local metres
--             under a world_key instead.
--   runs      every finished run (time per segment); leaderboards and "most played in 21 days"
--             are computed from these.
--   admins    users who may hide or delete any track (moderation).

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text check (char_length(name) <= 24),
  created_at timestamptz not null default now()
);

create table if not exists public.admins (
  user_id uuid primary key references auth.users on delete cascade
);

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

create table if not exists public.tracks (
  id uuid primary key default gen_random_uuid(),
  author uuid default auth.uid() references auth.users on delete set null,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null default 'user' check (kind in ('auto', 'user')),
  world_key text check (char_length(world_key) <= 60),   -- null for real places
  place text check (char_length(place) <= 60),
  start jsonb not null,                                   -- [lat, lon, heading] or [x, z, heading]
  rings jsonb not null check (jsonb_typeof(rings) = 'array' and jsonb_array_length(rings) between 2 and 60),
  splits int[] not null default '{}',
  seg_names text[] not null default '{}',
  len_m real not null check (len_m > 0 and len_m < 20000),
  min_lat double precision, max_lat double precision,     -- bounding box of real-place tracks
  min_lon double precision, max_lon double precision,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists tracks_box on public.tracks (min_lat, max_lat, min_lon, max_lon);
create index if not exists tracks_world on public.tracks (world_key);

create table if not exists public.runs (
  id bigint generated always as identity primary key,
  track_id uuid not null references public.tracks on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  edge text not null check (edge in ('rakblad', 'laser')),
  shape text check (char_length(shape) <= 20),
  total real not null check (total > 3 and total < 7200),
  segs real[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists runs_track on public.runs (track_id, created_at desc);

-- Row level security: everyone reads, each player writes only their own things.
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.tracks enable row level security;
alter table public.runs enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select using (true);
drop policy if exists "profiles insert own" on public.profiles;
create policy "profiles insert own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update using (auth.uid() = id);

drop policy if exists "admins read" on public.admins;
create policy "admins read" on public.admins for select using (true);

drop policy if exists "tracks read" on public.tracks;
create policy "tracks read" on public.tracks for select using (not hidden or author = auth.uid() or public.is_admin());
drop policy if exists "tracks insert own" on public.tracks;
create policy "tracks insert own" on public.tracks for insert with check (author = auth.uid());
drop policy if exists "tracks update own or admin" on public.tracks;
create policy "tracks update own or admin" on public.tracks for update using (author = auth.uid() or public.is_admin());
drop policy if exists "tracks delete own or admin" on public.tracks;
create policy "tracks delete own or admin" on public.tracks for delete using (author = auth.uid() or public.is_admin());

drop policy if exists "runs read" on public.runs;
create policy "runs read" on public.runs for select using (true);
drop policy if exists "runs insert own" on public.runs;
create policy "runs insert own" on public.runs for insert with check (user_id = auth.uid());
drop policy if exists "runs delete own" on public.runs;
create policy "runs delete own" on public.runs for delete using (user_id = auth.uid());

-- The most played tracks everywhere in the last `days` days (the global leaderboard spots).
create or replace function public.popular_tracks(days int default 21, lim int default 10)
  returns table (id uuid, name text, place text, world_key text, start jsonb, len_m real,
                 min_lat double precision, max_lat double precision, min_lon double precision, max_lon double precision, plays bigint)
  language sql stable
  as $$
    select t.id, t.name, t.place, t.world_key, t.start, t.len_m, t.min_lat, t.max_lat, t.min_lon, t.max_lon, count(r.id) as plays
    from public.tracks t
    join public.runs r on r.track_id = t.id and r.created_at > now() - make_interval(days => days)
    where not t.hidden
    group by t.id
    order by plays desc
    limit lim
  $$;
grant execute on function public.popular_tracks(int, int) to anon, authenticated;
