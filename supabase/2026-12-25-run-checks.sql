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
