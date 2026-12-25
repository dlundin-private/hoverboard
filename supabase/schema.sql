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

-- Run checks (2026-12-25): times can no longer be made up in the browser.
--
-- 1. When a race starts ("KÖR!") the game calls start_run(track) and gets a start ticket; the
--    database notes its own clock.
-- 2. A run can only be saved with an unused ticket of the same player and track. A trigger checks
--    that the claimed time matches the database's clock (the time between the ticket and the save,
--    allowing a few seconds for the network), so nobody can claim a time shorter than the time
--    that really passed, and that it is physically possible (at most 45 m/s, about 160 km/h, along
--    the straight lines between the rings). The segment times must add up.
-- 3. At most 30 tickets a minute per player.
--
-- Run once in the Supabase SQL editor (safe to run again). Runs saved before this keep standing.

create table if not exists public.run_starts (
  id uuid primary key default gen_random_uuid(),
  track_id uuid not null references public.tracks on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  started_at timestamptz not null default now(),
  used boolean not null default false
);
create index if not exists run_starts_user on public.run_starts (user_id, started_at desc);
alter table public.run_starts enable row level security;
-- no policies: players never read or write tickets directly, only through the functions below

alter table public.runs add column if not exists start_id uuid references public.run_starts on delete set null;

create or replace function public.start_run(track uuid) returns uuid
  language plpgsql security definer set search_path = public
  as $$
  declare tid uuid;
  begin
    if auth.uid() is null then raise exception 'not signed in'; end if;
    if not exists (select 1 from tracks where id = track and not hidden) then raise exception 'no such track'; end if;
    if (select count(*) from run_starts where user_id = auth.uid() and started_at > now() - interval '1 minute') >= 30 then
      raise exception 'too many starts';
    end if;
    insert into run_starts (track_id, user_id) values (track, auth.uid()) returning id into tid;
    return tid;
  end $$;
revoke all on function public.start_run(uuid) from public;
grant execute on function public.start_run(uuid) to authenticated;

create or replace function public.check_run() returns trigger
  language plpgsql security definer set search_path = public
  as $$
  declare s run_starts; elapsed double precision; min_t double precision; seg_sum double precision;
  begin
    if new.start_id is null then raise exception 'run needs a start ticket'; end if;
    select * into s from run_starts where id = new.start_id for update;
    if not found or s.user_id <> new.user_id or s.track_id <> new.track_id then raise exception 'bad start ticket'; end if;
    if s.used then raise exception 'start ticket already used'; end if;
    elapsed := extract(epoch from now() - s.started_at);
    -- the claimed time must match the real time that passed (network delay at start and finish)
    if new.total < elapsed - 4 or new.total > elapsed + 2 then raise exception 'time does not match the clock'; end if;
    -- physically possible: no faster than 45 m/s along the track
    select len_m / 45.0 into min_t from tracks where id = new.track_id;
    if new.total < min_t then raise exception 'time too short for the track'; end if;
    select coalesce(sum(v), 0) into seg_sum from unnest(new.segs) as v where v is not null;
    if seg_sum > new.total + 0.5 or exists (select 1 from unnest(new.segs) as v where v is not null and v <= 0) then
      raise exception 'segment times do not add up';
    end if;
    update run_starts set used = true where id = s.id;
    return new;
  end $$;

drop trigger if exists runs_check on public.runs;
create trigger runs_check before insert on public.runs for each row execute function public.check_run();
