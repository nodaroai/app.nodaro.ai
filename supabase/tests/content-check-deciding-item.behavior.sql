-- ============================================================================
-- Behavioral proof: what the item that decided a content check was
-- (migration 950, `content_checks.worst_item_kind` / `worst_item_role`).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000950001 upward).
--
-- WHAT IT PROVES.
--   1. The two columns are there, nullable, with no default: a record written
--      without them (every record from before the migration, and one written
--      by a server that does not know them) holds null in both.
--   2. Their shape: a kind is `text`, `image` or `video`; a role is a field's
--      key, 1 to 64 letters, digits or `_ . - [ ]`. Anything else is refused,
--      an address and a sentence included.
--   3. They are the server's alone, as the table is: no privilege for anon or
--      authenticated, on the table or on either column.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/content-check-deciding-item.behavior.sql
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

-- The statement refused by a CHECK.
CREATE FUNCTION pg_temp.assert_refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'ASSERT FAIL [%]: not refused', label;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok  %', label;
END $$;

-- This file's ids: checks 201-299.
CREATE FUNCTION pg_temp.uid(p_n int) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-000000950' || lpad(p_n::text, 3, '0'))::uuid $$;

-- A check's record as the server writes it, with the deciding item given.
CREATE FUNCTION pg_temp.check_sql(p_n int, p_item text, p_kind text, p_role text) RETURNS text
LANGUAGE sql AS $$
  SELECT format(
    'INSERT INTO public.content_checks (id, runtime_env, hook, supplier, mode, decision, worst_item, worst_item_kind, worst_item_role) VALUES (%L, %L, %L, %L, %L, %L, %s, %L, %L)',
    pg_temp.uid(p_n), 'item-test', 'request', 'fal', 'enforce', 'blocked', coalesce(p_item, 'NULL'), p_kind, p_role)
$$;

-- ---------------------------------------------------------------------------
-- 1. The columns
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the two columns are text, nullable, with no default',
  (SELECT string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '<none>'), ',' ORDER BY column_name)
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'content_checks' AND column_name IN ('worst_item_kind', 'worst_item_role')),
  'worst_item_kind:text:YES:<none>,worst_item_role:text:YES:<none>');

-- A record written without them, as every record from before the migration was.
INSERT INTO public.content_checks (id, runtime_env, hook, supplier, mode, decision, worst_item)
VALUES (pg_temp.uid(201), 'item-test', 'request', 'fal', 'enforce', 'blocked', 2);
SELECT pg_temp.assert_eq('a record written without them keeps its position and holds null in both',
  (SELECT worst_item::text || ',' || coalesce(worst_item_kind, '<null>') || ',' || coalesce(worst_item_role, '<null>') FROM public.content_checks WHERE id = pg_temp.uid(201)),
  '2,<null>,<null>');

-- ---------------------------------------------------------------------------
-- 2. Their shape
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  EXECUTE pg_temp.check_sql(202, '0', 'text', 'prompt');
  EXECUTE pg_temp.check_sql(203, '1', 'image', 'list_a[].field-b.0');
  EXECUTE pg_temp.check_sql(204, '4', 'video', repeat('k', 64));
  -- A kind with no field named, and a record that names no item at all.
  EXECUTE pg_temp.check_sql(205, '0', 'image', NULL);
  EXECUTE pg_temp.check_sql(206, NULL, NULL, NULL);
END $$;
SELECT pg_temp.assert_eq('each kind is kept with its field, a field of 64 characters included',
  (SELECT string_agg(worst_item_kind || ':' || length(worst_item_role)::text, ',' ORDER BY id) FROM public.content_checks WHERE id IN (pg_temp.uid(202), pg_temp.uid(203), pg_temp.uid(204))),
  'text:6,image:18,video:64');
SELECT pg_temp.assert_eq('a kind with no field named, and a record that names no item, are kept',
  (SELECT string_agg(coalesce(worst_item_kind, '<null>') || ':' || coalesce(worst_item_role, '<null>'), ',' ORDER BY id) FROM public.content_checks WHERE id IN (pg_temp.uid(205), pg_temp.uid(206))),
  'image:<null>,<null>:<null>');

SELECT pg_temp.assert_refused('a kind that is not text, image or video is refused', pg_temp.check_sql(207, '0', 'audio', 'prompt'));
SELECT pg_temp.assert_refused('a kind in another case is refused', pg_temp.check_sql(208, '0', 'Image', 'prompt'));
SELECT pg_temp.assert_refused('an empty field is refused', pg_temp.check_sql(209, '0', 'text', ''));
SELECT pg_temp.assert_refused('a field of 65 characters is refused', pg_temp.check_sql(210, '0', 'text', repeat('k', 65)));
SELECT pg_temp.assert_refused('an address is refused', pg_temp.check_sql(211, '0', 'image', 'https://files.example.test/a.png'));
SELECT pg_temp.assert_refused('a sentence is refused', pg_temp.check_sql(212, '0', 'text', 'a storm at sea'));
SELECT pg_temp.assert_refused('a key with a line break is refused', pg_temp.check_sql(213, '0', 'text', E'prompt\nmore'));
SELECT pg_temp.assert_eq('nothing of a refused record is kept',
  (SELECT count(*)::text FROM public.content_checks WHERE id BETWEEN pg_temp.uid(207) AND pg_temp.uid(213)), '0');

-- ---------------------------------------------------------------------------
-- 3. The server's alone
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('no client role may read or write the table or either column',
  (SELECT string_agg(r || ':' || p || ':' || (has_table_privilege(r, 'public.content_checks', p)
                                            OR has_column_privilege(r, 'public.content_checks', 'worst_item_kind', p)
                                            OR has_column_privilege(r, 'public.content_checks', 'worst_item_role', p))::text, ',' ORDER BY r, p)
     FROM unnest(ARRAY['anon', 'authenticated']) AS r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS p),
  'anon:INSERT:false,anon:SELECT:false,anon:UPDATE:false,authenticated:INSERT:false,authenticated:SELECT:false,authenticated:UPDATE:false');
SELECT pg_temp.assert_eq('the service role reads and writes both',
  (has_column_privilege('service_role', 'public.content_checks', 'worst_item_kind', 'SELECT')
   AND has_column_privilege('service_role', 'public.content_checks', 'worst_item_role', 'UPDATE'))::text, 'true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
