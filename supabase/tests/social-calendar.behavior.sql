-- ============================================================================
-- Behavioral proof: the social calendar's rows (migration 999018).
--
-- WHAT IS PROVED:
--   1. Disconnecting an account keeps its published, waiting and draft posts,
--      each with the account's name, picture and id at the network. A waiting
--      post becomes a draft; a published one is untouched. Another account's
--      posts are untouched.
--   2. Connecting the same account again gives them back, still drafts; the
--      same account of another person gives nothing.
--   3. A draft may have no date. A waiting post may not.
--   4. The browser roles cannot write scheduled_posts; an owner still reads
--      their own rows. An owner's direct disconnect keeps the posts too.
--   5. Deleting the person removes the rows.
--   6. A Calendar run (social_calendar_place): each post takes its account's
--      first free moment; a job run again saves nothing twice; the step's next
--      run replaces what nobody touched and keeps the rest; items of one run
--      keep each other; an older run never replaces a newer one; a stopped job
--      and another person's account get nothing; the browser roles cannot call
--      it. Two runs at once: backend/scripts/verify-social-calendar-concurrency.mjs.
--
-- Own uuid range ...-000099900501 upward.
-- Run against the migrated disposable database, never the shared cloud project.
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

CREATE FUNCTION pg_temp.attempt(stmt text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n::text;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-000099900501', 'calendar-a@test.invalid'),
  ('00000000-0000-4000-8000-000099900502', 'calendar-b@test.invalid');
INSERT INTO social_connections (id, user_id, platform, platform_user_id, platform_username, platform_avatar_url, display_name, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099900511', '00000000-0000-4000-8000-000099900501', 'x', 'acc-1', 'one', 'https://a.test/1.png', 'One', 't'),
  ('00000000-0000-4000-8000-000099900512', '00000000-0000-4000-8000-000099900501', 'x', 'acc-2', 'two', NULL, NULL, 't');
INSERT INTO scheduled_posts (id, user_id, connection_id, platform, action, scheduled_at, status, last_error) VALUES
  ('00000000-0000-4000-8000-000099900521', '00000000-0000-4000-8000-000099900501', '00000000-0000-4000-8000-000099900511', 'x', 'post-text', now() + interval '1 day', 'queued', NULL),
  ('00000000-0000-4000-8000-000099900522', '00000000-0000-4000-8000-000099900501', '00000000-0000-4000-8000-000099900511', 'x', 'post-text', now() - interval '1 day', 'published', NULL),
  ('00000000-0000-4000-8000-000099900523', '00000000-0000-4000-8000-000099900501', '00000000-0000-4000-8000-000099900511', 'x', 'post-text', NULL, 'draft', NULL),
  ('00000000-0000-4000-8000-000099900524', '00000000-0000-4000-8000-000099900501', '00000000-0000-4000-8000-000099900512', 'x', 'post-text', now() + interval '1 day', 'queued', NULL);

CREATE FUNCTION pg_temp.post(suffix text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', status, coalesce(right(connection_id::text, 3), 'none'), account_name, account_platform_user_id, last_error)
    FROM scheduled_posts WHERE id = ('00000000-0000-4000-8000-000099900' || suffix)::uuid
$$;

-- 3. dates
SELECT pg_temp.assert_eq('a waiting post needs a date', pg_temp.attempt(
  $q$UPDATE scheduled_posts SET scheduled_at = NULL WHERE id = '00000000-0000-4000-8000-000099900521'$q$), '23514');
SELECT pg_temp.assert_eq('an undated draft cannot start waiting', pg_temp.attempt(
  $q$UPDATE scheduled_posts SET status = 'queued' WHERE id = '00000000-0000-4000-8000-000099900523'$q$), '23514');

-- 4. privileges
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000099900501","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000099900501', true);
SELECT pg_temp.assert_eq(r || ' cannot ' || p, has_table_privilege(r, 'public.scheduled_posts', p)::text, 'false')
  FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) p;
SET LOCAL ROLE authenticated;
SELECT count(*)::text AS seen FROM scheduled_posts \gset
RESET ROLE;
SELECT pg_temp.assert_eq('an owner reads their posts', :'seen', '4');

-- 1. disconnect, as the owner directly
SET LOCAL ROLE authenticated;
DELETE FROM social_connections WHERE id = '00000000-0000-4000-8000-000099900511';
RESET ROLE;
SELECT pg_temp.assert_eq('the waiting post is a draft', pg_temp.post('521'), 'draft|none|One|acc-1|account_disconnected');
SELECT pg_temp.assert_eq('the published post is kept', pg_temp.post('522'), 'published|none|One|acc-1');
SELECT pg_temp.assert_eq('the draft is kept', pg_temp.post('523'), 'draft|none|One|acc-1');
SELECT pg_temp.assert_eq('the other account is untouched', pg_temp.post('524'), 'queued|512');

-- 2. connect again
INSERT INTO social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099900513', '00000000-0000-4000-8000-000099900502', 'x', 'acc-1', 't');
SELECT pg_temp.assert_eq('another person gets nothing', pg_temp.post('521'), 'draft|none|One|acc-1|account_disconnected');
INSERT INTO social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099900514', '00000000-0000-4000-8000-000099900501', 'x', 'acc-1', 't');
SELECT pg_temp.assert_eq('the post is back, still a draft', pg_temp.post('521'), 'draft|514|One|acc-1');
SELECT pg_temp.assert_eq('history is back', pg_temp.post('522'), 'published|514|One|acc-1');

-- 6. a Calendar run
INSERT INTO jobs (id, user_id, status) VALUES
  ('00000000-0000-4000-8000-000099900531', '00000000-0000-4000-8000-000099900501', 'processing'),
  ('00000000-0000-4000-8000-000099900532', '00000000-0000-4000-8000-000099900501', 'processing'),
  ('00000000-0000-4000-8000-000099900533', '00000000-0000-4000-8000-000099900501', 'processing'),
  ('00000000-0000-4000-8000-000099900534', '00000000-0000-4000-8000-000099900501', 'cancelled'),
  ('00000000-0000-4000-8000-000099900535', '00000000-0000-4000-8000-000099900501', 'processing');
-- job, run, when the run started, account
CREATE FUNCTION pg_temp.place(job text, run text, run_at text, account text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('|', placed->>'outcome', (
      SELECT string_agg(concat_ws(' ', post->>'status', to_char((post->>'scheduled_at')::timestamptz AT TIME ZONE 'UTC', 'DD')), ',') FROM jsonb_array_elements(placed->'posts') post))
    FROM social_calendar_place(
      '00000000-0000-4000-8000-000099900501', ('00000000-0000-4000-8000-000099900' || job)::uuid,
      '00000000-0000-4000-8000-000099900541', 'step', ('00000000-0000-4000-8000-000099900' || run)::uuid, run_at::timestamptz,
      jsonb_build_array(jsonb_build_object('connection_id', '00000000-0000-4000-8000-000099900' || account, 'action', 'post-tweet', 'payload', '{}'::jsonb,
        'media', '[]'::jsonb, 'status', 'queued', 'slots', '["2099-01-01T18:00:00Z","2099-01-02T18:00:00Z","2099-01-03T18:00:00Z"]'::jsonb))) placed
$$;
SELECT pg_temp.assert_eq('a run takes the first moment', pg_temp.place('531', '551', '2098-01-01', '514'), 'saved|queued 01');
SELECT pg_temp.assert_eq('the same job again saves nothing', pg_temp.place('531', '551', '2098-01-01', '514'), 'saved|queued 01');
SELECT pg_temp.assert_eq('another item of the run takes the next moment', pg_temp.place('532', '551', '2098-01-01', '514'), 'saved|queued 02');
SELECT pg_temp.assert_eq('a stopped job saves and replaces nothing', pg_temp.place('534', '552', '2098-01-02', '514'), 'stopped');
UPDATE scheduled_posts SET updated_at = updated_at + interval '1 second' WHERE group_id = '00000000-0000-4000-8000-000099900532';
SELECT pg_temp.assert_eq('the next run replaces only what nobody touched', pg_temp.place('533', '552', '2098-01-02', '514'), 'saved|queued 01');
SELECT pg_temp.assert_eq('the touched post stayed', (SELECT string_agg(right(group_id::text, 3), ',' ORDER BY group_id) FROM scheduled_posts WHERE source_node_id = 'step'), '532,533');
SELECT pg_temp.assert_eq('an older run that finishes late adds nothing', pg_temp.place('535', '553', '2098-01-01', '514'), 'superseded');
SELECT pg_temp.assert_eq('nothing goes to another person''s account', pg_temp.place('535', '554', '2098-01-03', '513'), 'saved');
SELECT pg_temp.assert_eq(r || ' cannot place posts', has_function_privilege(r, 'public.social_calendar_place(uuid,uuid,uuid,text,uuid,timestamptz,jsonb)', 'EXECUTE')::text, 'false')
  FROM unnest(ARRAY['anon', 'authenticated']) r;

-- 5. the person goes
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000099900501';
SELECT pg_temp.assert_eq('their posts go with them', (SELECT count(*)::text FROM scheduled_posts WHERE user_id = '00000000-0000-4000-8000-000099900501'), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
