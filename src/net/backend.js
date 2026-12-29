// Shared tracks, runs and names in Supabase. Players sign in anonymously, so nobody needs an
// account; the session is kept in the browser. Every call returns plain data or throws.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, TIMES_SINCE } from './config.js';
import { captchaOn, captchaToken } from './captcha.js';

export const enabled = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
let sb = null;
export let me = null;

const TRACK_COLS = 'id,author,name,kind,world_key,place,start,rings,splits,seg_names,len_m,min_lat,max_lat,min_lon,max_lon,created_at';
const check = ({ data, error }) => { if (error) throw error; return data; };

/** Connects and signs in anonymously (once per browser). Returns the player's id. */
export async function connect() {
  if (!enabled) return null;
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  let { data: { session } } = await sb.auth.getSession();
  // first time in this browser: sign in anonymously, with a captcha token when hCaptcha is set up
  if (!session) session = check(await sb.auth.signInAnonymously(captchaOn ? { options: { captchaToken: await captchaToken() } } : undefined)).session;
  me = session.user.id;
  return me;
}

/** Tracks at a real place whose whole bounding box lies inside the given box. */
export async function tracksInBox(b) {
  return check(await sb.from('tracks').select(TRACK_COLS)
    .gte('min_lat', b.minLat).lte('max_lat', b.maxLat).gte('min_lon', b.minLon).lte('max_lon', b.maxLon)
    .is('world_key', null).limit(200));
}

/** Tracks in a generated world or the playground. */
export async function tracksForWorld(key) {
  return check(await sb.from('tracks').select(TRACK_COLS).eq('world_key', key).limit(200));
}

/** All runs on the given tracks (newest first), for leaderboards and play counts. */
export async function runsFor(ids) {
  if (!ids.length) return [];
  return check(await sb.from('runs').select('track_id,user_id,edge,shape,total,segs,created_at')
    .in('track_id', ids).gte('created_at', TIMES_SINCE).order('created_at', { ascending: false }).limit(5000));
}

export async function names(ids) {
  if (!ids.length) return [];
  return check(await sb.from('profiles').select('id,name').in('id', ids));
}

export async function setName(name) {
  check(await sb.from('profiles').upsert({ id: me, name: String(name).slice(0, 24) }));
}

export async function insertTrack(row) {
  return check(await sb.from('tracks').insert(row).select(TRACK_COLS).single());
}

export async function deleteTrack(id) {
  check(await sb.from('tracks').delete().eq('id', id));
}

/** A start ticket for a race (the database notes its own clock; see supabase/2026-12-25-run-checks.sql). */
export async function startRun(track) {
  return check(await sb.rpc('start_run', { track }));
}

export async function insertRun(row) {
  check(await sb.from('runs').insert(row));
}

/** The most played tracks everywhere in the last `days` days. */
export async function popular(days = 21, lim = 10) {
  return check(await sb.rpc('popular_tracks', { days, lim }));
}

export async function isAdmin() {
  const rows = check(await sb.from('admins').select('user_id').eq('user_id', me));
  return rows.length > 0;
}
