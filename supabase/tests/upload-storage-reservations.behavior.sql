-- ============================================================================
-- Behavioral proof: upload_storage_reservations (migration 983).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000098301 upward).
--
-- A file's storage is reserved and returned once: a second reserve for the
-- same file counts nothing, a second return gives nothing back, a file that
-- became a Media file is never returned (its delete subtracts its size, as
-- before), a file whose storage was returned cannot be recorded, a reserve
-- that does not fit counts nothing, and under a deployment payer the bytes are
-- counted without the quota check. Two reserves for one file from two
-- sessions serialise on the account's profile row (FOR UPDATE), the same as
-- the reserve-twice case here; this harness runs one session.
--
-- Lock order (not provable in one session; stated so a change keeps it): every
-- function and the insert trigger lock the account's `profiles` row FOR UPDATE
-- before the reservation row, and the trigger does so only for an id with a
-- `reserved` row. Checked below as far as one session can: the trigger's path
-- for a reserved id records it, and an insert with no reservation is untouched.
--
-- Run locally (throwaway container; CI runs the image named below):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/upload-storage-reservations.behavior.sql mig-test:/tmp/t.sql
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

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-000000098301', 'reserve-a@example.com'),
  ('00000000-0000-4000-8000-000000098302', 'reserve-b@example.com');
UPDATE public.profiles SET tier = 'free', storage_limit_bytes = 1000, storage_used_bytes = 0
 WHERE id IN ('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-000000098302');

CREATE FUNCTION pg_temp.used(u uuid) RETURNS text LANGUAGE sql AS $$
  SELECT storage_used_bytes::text FROM public.profiles WHERE id = u
$$;

-- Reserve twice: counted once.
SELECT pg_temp.assert_eq('first reserve counts',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983a1', 300), 'reserved');
SELECT pg_temp.assert_eq('second reserve for the same file is held',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983a1', 300), 'held');
SELECT pg_temp.assert_eq('counted once', pg_temp.used('00000000-0000-4000-8000-000000098301'), '300');

-- Return twice: given back once.
SELECT pg_temp.assert_eq('first return gives back',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983a1')::text, 'true');
SELECT pg_temp.assert_eq('second return gives nothing',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983a1')::text, 'false');
SELECT pg_temp.assert_eq('given back once', pg_temp.used('00000000-0000-4000-8000-000000098301'), '0');
SELECT pg_temp.assert_eq('a returned file is not reserved again',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983a1', 300), 'refunded');
SELECT pg_temp.assert_eq('still nothing counted', pg_temp.used('00000000-0000-4000-8000-000000098301'), '0');

-- A returned file cannot be recorded.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
    VALUES ('00000000-0000-4000-8000-0000000983a1', '00000000-0000-4000-8000-000000098301', 'video', 'a.mp4', 'video/mp4',
            'uploads/video/00000000-0000-4000-8000-000000098301/00000000-0000-4000-8000-0000000983a1.mp4',
            'https://cdn.test/a.mp4', 300, 'manual_upload', '{}');
    RAISE EXCEPTION 'ASSERT FAIL [returned file recorded]';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'ASSERT FAIL%' THEN RAISE; END IF;
    RAISE NOTICE 'ok  a returned file cannot be recorded';
  END;
END $$;

-- Recorded: the Media row takes the reservation; it is never returned; the delete path subtracts it once.
SELECT pg_temp.assert_eq('reserve b',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983b1', 400), 'reserved');
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-0000000983b1', '00000000-0000-4000-8000-000000098301', 'video', 'b.mp4', 'video/mp4',
        'uploads/video/00000000-0000-4000-8000-000000098301/00000000-0000-4000-8000-0000000983b1.mp4',
        'https://cdn.test/b.mp4', 400, 'manual_upload', '{}');
SELECT pg_temp.assert_eq('the insert records the reservation',
  (SELECT state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000983b1'), 'recorded');
SELECT pg_temp.assert_eq('a recorded file is never returned',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983b1')::text, 'false');
SELECT pg_temp.assert_eq('a reserve for a recorded file counts nothing',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983b1', 400), 'recorded');
SELECT pg_temp.assert_eq('counted once while recorded', pg_temp.used('00000000-0000-4000-8000-000000098301'), '400');
-- The person deletes it: the delete path subtracts its size (lib/asset-delete.ts), and the reservation gives nothing more.
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-0000000983b1';
SELECT public.decrement_storage('00000000-0000-4000-8000-000000098301', 400);
SELECT pg_temp.assert_eq('after its delete, a return gives nothing',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983b1')::text, 'false');
SELECT pg_temp.assert_eq('subtracted once', pg_temp.used('00000000-0000-4000-8000-000000098301'), '0');

-- A Media row with no reservation (every other upload path) is untouched.
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-0000000983c1', '00000000-0000-4000-8000-000000098301', 'image', 'c.png', 'image/png',
        'uploads/images/00000000-0000-4000-8000-0000000983c1.png', 'https://cdn.test/c.png', 10, 'manual_upload', '{}');
SELECT pg_temp.assert_eq('other uploads keep no reservation',
  (SELECT count(*)::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000983c1'), '0');

-- Quota: a reserve that does not fit counts nothing and keeps no row.
SELECT pg_temp.assert_eq('over the quota is refused',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098302', '00000000-0000-4000-8000-0000000983d1', 5000), 'refused');
SELECT pg_temp.assert_eq('refused counts nothing', pg_temp.used('00000000-0000-4000-8000-000000098302'), '0');
SELECT pg_temp.assert_eq('refused keeps no row',
  (SELECT count(*)::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000983d1'), '0');

-- Deployment payer: counted without the quota check, once.
SELECT pg_temp.assert_eq('payer mode counts past the quota',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098302', '00000000-0000-4000-8000-0000000983d2', 5000, false), 'reserved');
SELECT pg_temp.assert_eq('payer mode, second reserve held',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098302', '00000000-0000-4000-8000-0000000983d2', 5000, false), 'held');
SELECT pg_temp.assert_eq('payer mode counted once', pg_temp.used('00000000-0000-4000-8000-000000098302'), '5000');

-- Old rows: removed by the next reserve, and an old reservation never recorded gives its bytes back.
UPDATE public.upload_storage_reservations SET created_at = now() - interval '3 days'
 WHERE asset_id = '00000000-0000-4000-8000-0000000983d2';
SELECT pg_temp.assert_eq('next reserve',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098302', '00000000-0000-4000-8000-0000000983d3', 10, false), 'reserved');
SELECT pg_temp.assert_eq('the old row is gone',
  (SELECT count(*)::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000983d2'), '0');
SELECT pg_temp.assert_eq('its bytes came back', pg_temp.used('00000000-0000-4000-8000-000000098302'), '10');

-- The account's own stale rows are removed at most 20 a reserve; the daily batch takes the rest.
INSERT INTO public.upload_storage_reservations (asset_id, user_id, bytes, state, created_at)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000098302', 1, 'recorded', now() - interval '5 days'
  FROM generate_series(1, 25);
SELECT pg_temp.assert_eq('reserve removes a bounded batch',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098302', '00000000-0000-4000-8000-0000000983d4', 10, false), 'reserved');
SELECT pg_temp.assert_eq('20 removed, 5 left',
  (SELECT count(*)::text FROM public.upload_storage_reservations
    WHERE user_id = '00000000-0000-4000-8000-000000098302' AND created_at < now() - interval '2 days'), '5');
INSERT INTO public.upload_storage_reservations (asset_id, user_id, bytes, state, created_at) VALUES
  ('00000000-0000-4000-8000-0000000983e1', '00000000-0000-4000-8000-000000098301', 70, 'reserved', now() - interval '3 days');
UPDATE public.profiles SET storage_used_bytes = 70 WHERE id = '00000000-0000-4000-8000-000000098301';
SELECT pg_temp.assert_eq('the daily batch is bounded',
  public.return_stale_upload_reservations(3)::text, '3');
SELECT public.return_stale_upload_reservations(1000);
SELECT pg_temp.assert_eq('no row older than two days is left',
  (SELECT count(*)::text FROM public.upload_storage_reservations WHERE created_at < now() - interval '2 days'), '0');
SELECT pg_temp.assert_eq('a stale reservation never recorded gave its bytes back',
  pg_temp.used('00000000-0000-4000-8000-000000098301'), '0');
SELECT pg_temp.assert_eq('a fresh reservation is kept',
  (SELECT state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000983d4'), 'reserved');

-- Another account cannot return it.
SELECT pg_temp.assert_eq('another account returns nothing',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098301', '00000000-0000-4000-8000-0000000983d3')::text, 'false');

-- Server-only.
SELECT pg_temp.assert_eq('browser roles cannot reserve',
  has_function_privilege('authenticated', 'public.reserve_upload_storage(uuid,uuid,bigint,boolean)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('browser roles cannot return',
  has_function_privilege('anon', 'public.refund_upload_storage(uuid,uuid)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('service_role can reserve',
  has_function_privilege('service_role', 'public.reserve_upload_storage(uuid,uuid,bigint,boolean)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq('browser roles cannot run the daily batch',
  has_function_privilege('authenticated', 'public.return_stale_upload_reservations(integer)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('the table is closed to browser roles',
  has_table_privilege('authenticated', 'public.upload_storage_reservations', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('RLS is on',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.upload_storage_reservations'::regclass), 'true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
