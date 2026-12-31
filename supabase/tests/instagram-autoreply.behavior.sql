-- ============================================================================
-- Behavioral proof: Instagram auto-reply events leave with their account
-- (migration 999129).
--
-- WHAT IS PROVED:
--   1. Disconnecting an `instagram-standalone` account deletes the stored
--      webhook events of that Instagram account at once. Events of another
--      Instagram account are untouched.
--   2. While another connection still holds the same Instagram account, its
--      events stay; removing the last one deletes them.
--   3. Deleting the person (the cascade through profiles) deletes the events
--      of their accounts, and their rules, sends and contacts.
--   4. Another platform's connection with the same id at its network does not
--      touch the events.
--   5. The browser roles cannot read the events or call the trigger function.
--
-- Own uuid range ...-000099912601 upward.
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

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-000099912601', 'ig-a@test.invalid'),
  ('00000000-0000-4000-8000-000099912602', 'ig-b@test.invalid');
INSERT INTO public.profiles (id, email)
  SELECT u.id, u.email FROM auth.users AS u
   WHERE u.id IN ('00000000-0000-4000-8000-000099912601', '00000000-0000-4000-8000-000099912602')
  ON CONFLICT (id) DO NOTHING;

INSERT INTO public.social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-000099912611', '00000000-0000-4000-8000-000099912601', 'instagram-standalone', 'ig-acc-1', 't'),
  ('00000000-0000-4000-8000-000099912612', '00000000-0000-4000-8000-000099912601', 'instagram-standalone', 'ig-acc-2', 't'),
  ('00000000-0000-4000-8000-000099912613', '00000000-0000-4000-8000-000099912602', 'instagram-standalone', 'ig-acc-2', 't'),
  ('00000000-0000-4000-8000-000099912614', '00000000-0000-4000-8000-000099912602', 'x', 'ig-acc-3', 't'),
  ('00000000-0000-4000-8000-000099912615', '00000000-0000-4000-8000-000099912601', 'instagram-standalone', 'ig-acc-3', 't');

INSERT INTO public.ig_webhook_events (event_key, ig_account_id, field, payload) VALUES
  ('comment:ig-acc-1:1', 'ig-acc-1', 'comments', '{}'),
  ('comment:ig-acc-1:2', 'ig-acc-1', 'comments', '{}'),
  ('comment:ig-acc-2:1', 'ig-acc-2', 'comments', '{}'),
  ('comment:ig-acc-3:1', 'ig-acc-3', 'comments', '{}');

INSERT INTO public.ig_autoreply_rules (id, user_id, connection_id, name, trigger, dm_text) VALUES
  ('00000000-0000-4000-8000-000099912621', '00000000-0000-4000-8000-000099912601', '00000000-0000-4000-8000-000099912615', 'Guide', 'comment', 'Here it is');
INSERT INTO public.ig_autoreply_sends (user_id, connection_id, rule_id, kind, status, comment_id) VALUES
  ('00000000-0000-4000-8000-000099912601', '00000000-0000-4000-8000-000099912615', '00000000-0000-4000-8000-000099912621', 'private_reply', 'sent', 'c-1');
INSERT INTO public.ig_autoreply_contacts (user_id, connection_id, igsid) VALUES
  ('00000000-0000-4000-8000-000099912601', '00000000-0000-4000-8000-000099912615', 'igsid-1');

-- 1. A disconnect deletes that account's events, and only those.
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099912611';
SELECT pg_temp.assert_eq('a disconnect deletes the account''s events', pg_temp.events('ig-acc-1'), '0');
SELECT pg_temp.assert_eq('another account''s events stay', pg_temp.events('ig-acc-2'), '1');

-- 2. The same Instagram account held by two connections: the events stay until the last goes.
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099912612';
SELECT pg_temp.assert_eq('events stay while another connection holds the account', pg_temp.events('ig-acc-2'), '1');
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099912613';
SELECT pg_temp.assert_eq('the last connection takes the events', pg_temp.events('ig-acc-2'), '0');

-- 4. Another platform's connection with the same network id changes nothing.
DELETE FROM public.social_connections WHERE id = '00000000-0000-4000-8000-000099912614';
SELECT pg_temp.assert_eq('another platform leaves the events alone', pg_temp.events('ig-acc-3'), '1');

-- 3. Deleting the person removes the events of their accounts and their rows.
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000099912601';
SELECT pg_temp.assert_eq('deleting the person deletes the events', pg_temp.events('ig-acc-3'), '0');
SELECT pg_temp.assert_eq('their rules go', (SELECT count(*)::text FROM public.ig_autoreply_rules WHERE user_id = '00000000-0000-4000-8000-000099912601'), '0');
SELECT pg_temp.assert_eq('their sends go', (SELECT count(*)::text FROM public.ig_autoreply_sends WHERE user_id = '00000000-0000-4000-8000-000099912601'), '0');
SELECT pg_temp.assert_eq('their contacts go', (SELECT count(*)::text FROM public.ig_autoreply_contacts WHERE user_id = '00000000-0000-4000-8000-000099912601'), '0');

-- 5. Closed to the browser roles.
SELECT pg_temp.assert_eq('anon cannot read the events', has_table_privilege('anon', 'public.ig_webhook_events', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot read the events', has_table_privilege('authenticated', 'public.ig_webhook_events', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot call the trigger function',
  has_function_privilege('authenticated', 'public.ig_connection_forget_events()', 'EXECUTE')::text, 'false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
