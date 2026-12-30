-- 999114: where an account's audience is, and how each scheduled post's time
-- was chosen.
--
-- social_connections.audience_country / audience_timezone: the country (ISO
-- 3166-1 alpha-2), or the state of one with several clocks (ISO 3166-2,
-- 'US-TX'), the account's posts are timed for and its IANA zone. NULL =
-- never chosen. They go with the account when it is disconnected.
--
-- scheduled_posts: the audience the post was timed for, how its time was
-- chosen, and for a recommended time the slot and the version of the slot
-- table it came from (backend/src/services/social/recommended-time/slots.ts).
-- NULL on every post saved before this, and on a first comment.
--
-- Only adds nullable columns: nothing the running code does stops working
-- before or after this. Locks: ACCESS EXCLUSIVE for a moment on two small
-- tables, bounded by the lock_timeout. Safe to re-run.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.social_connections
  ADD COLUMN IF NOT EXISTS audience_country TEXT,
  ADD COLUMN IF NOT EXISTS audience_timezone TEXT;

ALTER TABLE public.scheduled_posts
  ADD COLUMN IF NOT EXISTS audience_country TEXT,
  ADD COLUMN IF NOT EXISTS audience_timezone TEXT,
  ADD COLUMN IF NOT EXISTS recommended_slot TEXT,
  ADD COLUMN IF NOT EXISTS slot_table_version TEXT,
  ADD COLUMN IF NOT EXISTS time_choice TEXT;

ALTER TABLE public.scheduled_posts DROP CONSTRAINT IF EXISTS scheduled_posts_time_choice_known;
ALTER TABLE public.scheduled_posts
  ADD CONSTRAINT scheduled_posts_time_choice_known
  CHECK (time_choice IN ('now', 'usual', 'manual', 'recommended_48h', 'recommended_week'));
