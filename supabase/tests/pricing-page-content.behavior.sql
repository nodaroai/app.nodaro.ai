-- ============================================================================
-- Behavioral proof: the pricing page's content and its history (migration 909).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back.
--
-- 1. Every write of the content is recorded with its environment, who saved
--    it, when, and the content before and after; a save of the same content
--    again is recorded too (every save is a save).
-- 2. Each environment keeps its own row: a save in one never touches
--    another's (staging and production share this database).
-- 3. The usage medians count each customer on an active plan (no trial), on
--    one of the given prices, once; a customer who made nothing with 0; only
--    finished top-level jobs, only in the window.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/pricing-page-content.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
-- Expect the last line: NOTICE:  ALL BEHAVIOR ASSERTIONS PASSED
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, actual text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: got % expected %', label, coalesce(actual, '<null>'), coalesce(expected, '<null>');
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- 1. The history follows every write.
DELETE FROM public.pricing_page_content;
DELETE FROM public.pricing_page_content_changes;

INSERT INTO public.pricing_page_content (runtime_env, content, updated_at, updated_by)
VALUES ('staging', '{"rows":[],"v":1}'::jsonb, '2026-12-05T10:00:00Z', '00000000-0000-4000-8000-000000909001');
SELECT pg_temp.assert_eq('a first save is recorded with its environment and no content before it',
  (SELECT count(*)::text FROM public.pricing_page_content_changes) || ':' ||
  (SELECT runtime_env || ':' || coalesce(old_content::text, 'null') || ':' || (new_content ->> 'v') || ':' || changed_by::text
     FROM public.pricing_page_content_changes LIMIT 1),
  '1:staging:null:1:00000000-0000-4000-8000-000000909001');

INSERT INTO public.pricing_page_content (runtime_env, content, updated_at, updated_by)
VALUES ('staging', '{"rows":[],"v":2}'::jsonb, '2026-12-06T09:00:00Z', '00000000-0000-4000-8000-000000909002')
ON CONFLICT (runtime_env) DO UPDATE SET content = EXCLUDED.content, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
SELECT pg_temp.assert_eq('a later save (the backend''s upsert) is recorded with the content before and after, who and when',
  (SELECT (old_content ->> 'v') || ':' || (new_content ->> 'v') || ':' || changed_by::text || ':' || to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')
     FROM public.pricing_page_content_changes ORDER BY changed_at DESC LIMIT 1),
  '1:2:00000000-0000-4000-8000-000000909002:2026-12-06 09:00');

UPDATE public.pricing_page_content SET updated_at = '2026-12-06T09:05:00Z' WHERE runtime_env = 'staging';
SELECT pg_temp.assert_eq('a save of the same content is recorded too',
  (SELECT count(*)::text FROM public.pricing_page_content_changes), '3');

-- 2. Each environment its own row.
INSERT INTO public.pricing_page_content (runtime_env, content, updated_at)
VALUES ('production', '{"rows":[],"v":9}'::jsonb, '2026-12-06T10:00:00Z');
SELECT pg_temp.assert_eq('a save in one environment leaves another''s content as it is',
  (SELECT string_agg(runtime_env || '=' || (content ->> 'v'), ',' ORDER BY runtime_env) FROM public.pricing_page_content),
  'production=9,staging=2');
SELECT pg_temp.assert_eq('each environment''s history is its own',
  (SELECT count(*)::text FROM public.pricing_page_content_changes WHERE runtime_env = 'production'), '1');
DO $$
BEGIN
  INSERT INTO public.pricing_page_content (runtime_env, content) VALUES ('', '{}'::jsonb);
  RAISE EXCEPTION 'ASSERT FAIL [an environment with no name is refused]: it was written';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok  an environment with no name is refused';
END $$;

-- 3. The usage medians.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000909101', 'ppc-one@ppc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000909102', 'ppc-two@ppc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000909103', 'ppc-three@ppc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000909104', 'ppc-gone@ppc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000909105', 'ppc-trial@ppc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000909106', 'ppc-other@ppc.test', '{}', 'authenticated', 'authenticated');

-- Three customers on an active plan at this environment's prices (one with an older plan that ended
-- too); one whose plan ended; one on a trial; one on a price of the other environment's catalog.
INSERT INTO public.subscriptions (user_id, tier, status, stripe_price_id) VALUES
  ('00000000-0000-4000-8000-000000909101', 'pro', 'active', 'price_here_pro'),
  ('00000000-0000-4000-8000-000000909101', 'basic', 'canceled', 'price_here_basic'),
  ('00000000-0000-4000-8000-000000909102', 'basic', 'active', 'price_here_basic'),
  ('00000000-0000-4000-8000-000000909103', 'standard', 'active', 'price_here_standard'),
  ('00000000-0000-4000-8000-000000909104', 'pro', 'canceled', 'price_here_pro'),
  ('00000000-0000-4000-8000-000000909105', 'pro', 'trialing', 'price_here_pro'),
  ('00000000-0000-4000-8000-000000909106', 'pro', 'active', 'price_elsewhere_pro');

-- One: 4 images and 2 videos in the window, plus a failed image, an old video and a step of another job.
-- Two: 2 images. Three: nothing. The others' jobs never count.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at)
VALUES ('00000000-0000-4000-8000-0000009091a1', '00000000-0000-4000-8000-000000909101', 'completed', 'ppc-video', now() - interval '2 days');
INSERT INTO public.jobs (user_id, status, job_type, created_at, parent_job_id)
SELECT '00000000-0000-4000-8000-000000909101'::uuid, 'completed', 'ppc-image', now() - interval '1 day', NULL::uuid FROM generate_series(1, 4)
UNION ALL SELECT '00000000-0000-4000-8000-000000909101'::uuid, 'completed', 'ppc-video', now() - interval '2 days', NULL::uuid
UNION ALL SELECT '00000000-0000-4000-8000-000000909101'::uuid, 'completed', 'ppc-video', now() - interval '2 days', '00000000-0000-4000-8000-0000009091a1'::uuid
UNION ALL SELECT '00000000-0000-4000-8000-000000909101'::uuid, 'failed', 'ppc-image', now() - interval '1 day', NULL::uuid
UNION ALL SELECT '00000000-0000-4000-8000-000000909101'::uuid, 'completed', 'ppc-video', now() - interval '45 days', NULL::uuid
UNION ALL SELECT '00000000-0000-4000-8000-000000909102'::uuid, 'completed', 'ppc-image', now() - interval '3 days', NULL::uuid FROM generate_series(1, 2)
UNION ALL SELECT '00000000-0000-4000-8000-000000909104'::uuid, 'completed', 'ppc-video', now() - interval '1 day', NULL::uuid FROM generate_series(1, 9)
UNION ALL SELECT '00000000-0000-4000-8000-000000909105'::uuid, 'completed', 'ppc-video', now() - interval '1 day', NULL::uuid FROM generate_series(1, 9)
UNION ALL SELECT '00000000-0000-4000-8000-000000909106'::uuid, 'completed', 'ppc-video', now() - interval '1 day', NULL::uuid FROM generate_series(1, 9);

-- The proof runs on the migration chain alone: these are the only subscriptions.
SELECT pg_temp.assert_eq('the proof starts with no other subscription',
  (SELECT count(*)::text FROM public.subscriptions WHERE user_id::text NOT LIKE '00000000-0000-4000-8000-000000909%'), '0');
-- Images 4, 2, 0: the median is 2. Videos 2, 0, 0: the median is 0.
SELECT pg_temp.assert_eq('each active customer on these prices once, the medians of the top-level jobs they finished in the window',
  (SELECT customers::text || ':' || median_images::text || ':' || median_videos::text
     FROM public.pricing_page_usage_medians(now() - interval '30 days', ARRAY['active'],
          ARRAY['price_here_pro', 'price_here_basic', 'price_here_standard'], ARRAY['ppc-image'], ARRAY['ppc-video'])),
  '3:2:0');

-- 4. Who may run it, and who may write the history.
SELECT pg_temp.assert_eq('the service runs the usage medians',
  has_function_privilege('service_role', 'public.pricing_page_usage_medians(timestamptz, text[], text[], text[], text[])', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq('a signed-in session does not',
  has_function_privilege('authenticated', 'public.pricing_page_usage_medians(timestamptz, text[], text[], text[], text[])', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('no app role writes the history',
  (has_table_privilege('service_role', 'public.pricing_page_content_changes', 'INSERT')
    OR has_table_privilege('authenticated', 'public.pricing_page_content_changes', 'INSERT'))::text, 'false');
SELECT pg_temp.assert_eq('a signed-in session does not write the content',
  has_table_privilege('authenticated', 'public.pricing_page_content', 'UPDATE')::text, 'false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
