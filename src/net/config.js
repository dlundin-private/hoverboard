// Supabase project for shared tracks, times and leaderboards.
// The URL and the publishable (anon) key are meant to be public: what players may read and
// write is enforced by row level security in supabase/schema.sql.
// Leave them empty to run in local mode (tracks and times stay on the device).
export const SUPABASE_URL = 'https://rxvrimepoxkaqmqcwobv.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_X9nUBDh46RVqRkHVH8eZKQ_5jRGOqSh';

// hCaptcha site key (public, like the key above) for the anonymous sign-in. Empty = no captcha.
// The matching secret key is entered in Supabase (Authentication > Attack Protection), never here.
export const HCAPTCHA_SITEKEY = '0a58cde4-ddf4-41a8-8fe0-643ef49298a2';

// Leaderboards count runs from this moment: the pumping physics made older times incomparable.
// Move it forward if the physics changes that much again.
export const TIMES_SINCE = '2026-12-29T08:03:00Z';
