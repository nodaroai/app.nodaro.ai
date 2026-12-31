-- ============================================================================
-- Behavioral proof: a Facebook Page linked to an auto-reply account
-- (migration 999131).
--
-- WHAT IS PROVED:
--   1. Disconnecting the Instagram account deletes its Page row (the cascade)
--      and the stored webhook events of that Page. Events of another Page are
--      untouched.
--   2. While another row still holds the same Page, its events stay; removing
--      the last one deletes them.
--   3. Replacing an account's Page with another forgets the old Page's events.
--   4. One Page row per Instagram account.
--   5. Rules and sends say where they answer: `instagram` by default, and only
--      `instagram` or `facebook`.
--   6. The browser roles cannot read the Page rows or call the trigger function.
--
-- Own uuid range ...-000099913101 upward.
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

CREATE FUNCTION pg_temp.events(account text) RETURNS text
LANGUAGE sql AS $$
  SELECT count(*)::text FROM public.ig_webhook_events WHERE ig_account_id = account
$$;

CREATE FUNCTION pg_temp.refused(statement text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RETURN 'accepted';
EXCEPTION WHEN check_violation OR unique_violation THEN
  RETURN 'refused';
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-000099913101', 'fb-a@test.invalid'),
  ('00000000-0000-4000-8000-000099913102', 'fb-b@test.invalid');
INSERT INTO public.profiles (id, email)
  SELECT u.id, u.email FROM auth.users AS u
   WHERE u.id IN ('00000000-0000-4000-8000-000099913101', '00000000-0000-4000-8000-000099913102')
  ON CONFLICT (id) DO NOTHING;

INSERT INTO public.social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099913111', '00000000-0000-4000-8000-000099913101', 'instagram-standalone', 'fbt-ig-1', 't'),
  ('00000000-0000-4000-8000-000099913112', '00000000-0000-4000-8000-000099913101', 'instagram-standalone', 'fbt-ig-2', 't'),
  ('00000000-0000-4000-8000-000099913113', '00000000-0000-4000-8000-000099913102', 'instagram-standalone', 'fbt-ig-2', 't'),
  ('00000000-0000-4000-8000-000099913114', '00000000-0000-4000-8000-000099913102', 'instagram-standalone', 'fbt-ig-4', 't');

INSERT INTO public.ig_autoreply_pages (user_id, connection_id, page_id, page_name, instagram_account_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099913101', '00000000-0000-4000-8000-000099913111', '9913101', 'Page one', 'fbt-ig-1', 't'),
  ('00000000-0000-4000-8000-000099913101', '00000000-0000-4000-8000-000099913112', '9913102', 'Page two', 'fbt-ig-2', 't'),
  ('00000000-0000-4000-8000-000099913102', '00000000-0000-4000-8000-000099913113', '9913102', 'Page two', 'fbt-ig-2', 't'),
  ('00000000-0000-4000-8000-000099913102', '00000000-0000-4000-8000-000099913114', '9913104', 'Page four', 'fbt-ig-4', 't');

INSERT INTO public.ig_webhook_events (event_key, ig_account_id, field, payload) VALUES
  ('fb_comment:9913101:1', '9913101', 'feed', '{}'),
  ('fb_comment:9913102:1', '9913102', 'feed', '{}'),
  ('fb_comment:9913104:1', '9913104', 'feed', '{}');

-- 1. A disconnect takes the Page row and the Page's events, and only those.
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099913111';
SELECT pg_temp.assert_eq('the Page row goes with its account',
  (SELECT count(*)::text FROM public.ig_autoreply_pages WHERE connection_id = '00000000-0000-4000-8000-000099913111'), '0');
SELECT pg_temp.assert_eq('a disconnect deletes the Page''s events', pg_temp.events('9913101'), '0');
SELECT pg_temp.assert_eq('another Page''s events stay', pg_temp.events('9913102'), '1');

-- 2. The same Page held by two rows: the events stay until the last goes.
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099913112';
SELECT pg_temp.assert_eq('events stay while another row holds the Page', pg_temp.events('9913102'), '1');
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099913113';
SELECT pg_temp.assert_eq('the last row takes the events', pg_temp.events('9913102'), '0');

-- 3. A Page replaced by another forgets the old Page's events.
UPDATE public.ig_autoreply_pages SET page_id = '9913105' WHERE connection_id = '00000000-0000-4000-8000-000099913114';
SELECT pg_temp.assert_eq('a replaced Page''s events go', pg_temp.events('9913104'), '0');

-- 4. One Page per Instagram account.
SELECT pg_temp.assert_eq('a second Page row for one account is refused', pg_temp.refused($q$
  INSERT INTO public.ig_autoreply_pages (user_id, connection_id, page_id, page_name, instagram_account_id, access_token_encrypted)
  VALUES ('00000000-0000-4000-8000-000099913102', '00000000-0000-4000-8000-000099913114', '9913106', 'Another', 'fbt-ig-4', 't')
$q$), 'refused');

-- 5. Where a rule answers.
INSERT INTO public.ig_autoreply_rules (id, user_id, connection_id, name, trigger, dm_text) VALUES
  ('00000000-0000-4000-8000-000099913121', '00000000-0000-4000-8000-000099913102', '00000000-0000-4000-8000-000099913114', 'Guide', 'comment', 'Here it is');
SELECT pg_temp.assert_eq('a rule answers on Instagram by default',
  (SELECT channel FROM public.ig_autoreply_rules WHERE id = '00000000-0000-4000-8000-000099913121'), 'instagram');
SELECT pg_temp.assert_eq('a rule may answer on Facebook', pg_temp.refused($q$
  UPDATE public.ig_autoreply_rules SET channel = 'facebook' WHERE id = '00000000-0000-4000-8000-000099913121'
$q$), 'accepted');
SELECT pg_temp.assert_eq('no other channel', pg_temp.refused($q$
  UPDATE public.ig_autoreply_rules SET channel = 'groups' WHERE id = '00000000-0000-4000-8000-000099913121'
$q$), 'refused');
SELECT pg_temp.assert_eq('a send says no other channel', pg_temp.refused($q$
  INSERT INTO public.ig_autoreply_sends (user_id, connection_id, kind, status, channel)
  VALUES ('00000000-0000-4000-8000-000099913102', '00000000-0000-4000-8000-000099913114', 'dm', 'sent', 'groups')
$q$), 'refused');

-- 6. Closed to the browser roles.
SELECT pg_temp.assert_eq('anon cannot read the Page rows', has_table_privilege('anon', 'public.ig_autoreply_pages', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot read the Page rows', has_table_privilege('authenticated', 'public.ig_autoreply_pages', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot call the trigger function',
  has_function_privilege('authenticated', 'public.ig_page_forget_events()', 'EXECUTE')::text, 'false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
