-- ============================================================================
-- Behavioral proof: releasing an unfinished upload's storage, and using a
-- given-up file id again (migrations 988 and 990, on top of 983).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000098801 upward).
--
--   * a release is begin (still counted, no Media row can be written) -> the
--     server deletes the file -> finish (given back once); a stop between the
--     steps leaves a `releasing` row the daily cleanup finishes; a finish asked
--     twice gives back once; 983's return cannot give a releasing row back;
--     nothing is released while a Media row has the id or names the object;
--   * a new upload under the same id takes over a row another upload left
--     returned (counted anew); another upload's row that still holds its bytes
--     is never taken over (`busy`); the upload whose own row was returned still
--     answers `refunded`; a row written before uploads were named keeps 983's
--     answers;
--   * a Media row is taken under a named reservation only for that file (its
--     object key and size);
--   * a refunded row is reopened only for the upload that left it;
--   * every step after the reserve is bound to its upload: another upload's
--     refund, begin ('other') and finish touch nothing; the cleanup's batch
--     carries each row's upload, size and object tag, and never spends a place
--     on a row a Media row names;
--   * the old-row cleanups leave alone the rows the server releases itself, and
--     remove a reserved row that names its object once a Media row has its id
--     (no refund) or its object (refunded);
--   * an insert that names its upload is recorded only under that upload's own
--     reserved row, and the name is taken off the stored row; every other
--     insert is decided as before;
--   * the cleanup takes a reserved row only past the age the server gives
--     (never under an hour);
--   * 983's reserve answers 'busy' for a named row still holding its bytes or
--     being released, and 983's refund returns only unnamed rows;
--   * a recorded row whose Media row was deleted is taken over by either
--     reserve, counted once and within the limit, but never while another
--     Media row names its object or the key the upload would join at
--     ('taken' from the named reserve, 'busy' from 983's);
--   * an insert that names no upload is refused under a named upload's
--     reserved row; an unnamed insert under a recorded row is decided as
--     before.
--
-- Run locally as the 983 proof is run (see supabase/tests/upload-storage-reservations.behavior.sql).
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
  ('00000000-0000-4000-8000-000000098801', 'release-a@example.com'),
  ('00000000-0000-4000-8000-000000098802', 'release-b@example.com');
UPDATE public.profiles SET tier = 'free', storage_limit_bytes = 1000, storage_used_bytes = 0
 WHERE id IN ('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098802');

CREATE FUNCTION pg_temp.used(u uuid) RETURNS text LANGUAGE sql AS $$
  SELECT storage_used_bytes::text FROM public.profiles WHERE id = u
$$;
CREATE FUNCTION pg_temp.state(a uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT state FROM public.upload_storage_reservations WHERE asset_id = a), '<none>')
$$;
-- A Media row under `a` of `n` bytes (the reservation's own size when not given): 'inserted', or 'refused' when
-- the insert trigger refuses it.
CREATE FUNCTION pg_temp.record_sized(a uuid, u uuid, k text, n bigint) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
  VALUES (a, u, 'video', 'f.mp4', 'video/mp4', k, 'https://cdn.test/' || k,
          coalesce(n, (SELECT bytes FROM public.upload_storage_reservations WHERE asset_id = a), 1), 'manual_upload', '{}');
  RETURN 'inserted';
EXCEPTION WHEN raise_exception THEN
  RETURN 'refused';
END $$;
CREATE FUNCTION pg_temp.record(a uuid, u uuid, k text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.record_sized(a, u, k, NULL)
$$;
-- A Media row whose insert names its upload (the `upload_reservation` metadata key).
CREATE FUNCTION pg_temp.record_named(a uuid, u uuid, k text, n bigint, up text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
  VALUES (a, u, 'video', 'f.mp4', 'video/mp4', k, 'https://cdn.test/' || k, n, 'manual_upload',
          jsonb_build_object('upload_reservation', up, 'sent_size_bytes', n));
  RETURN 'inserted';
EXCEPTION
  WHEN raise_exception THEN RETURN 'refused';
  WHEN unique_violation THEN RETURN 'duplicate';
END $$;

-- ── A release: begin, (the server deletes the file), finish. ──
SELECT pg_temp.assert_eq('reserve names its upload, object and tag',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 300, true, 'up-1', 'k/a1', 'tag-a1'), 'reserved');
SELECT pg_temp.assert_eq('the row keeps the tag',
  (SELECT object_tag FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988a1'), 'tag-a1');
SELECT pg_temp.assert_eq('the same upload again is held',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 300, true, 'up-1', 'k/a1'), 'held');
SELECT pg_temp.assert_eq('counted once', pg_temp.used('00000000-0000-4000-8000-000000098801'), '300');
SELECT pg_temp.assert_eq('begin by another upload answers other',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'k/a1', 'up-other'), 'other');
SELECT pg_temp.assert_eq('and changes nothing', pg_temp.state('00000000-0000-4000-8000-0000000988a1'), 'reserved');
SELECT pg_temp.assert_eq('begin moves it to releasing',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'k/a1', 'up-1'), 'releasing');
SELECT pg_temp.assert_eq('still counted while releasing', pg_temp.used('00000000-0000-4000-8000-000000098801'), '300');
SELECT pg_temp.assert_eq('begin again answers releasing',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'k/a1', 'up-1'), 'releasing');
SELECT pg_temp.assert_eq('no Media row while releasing',
  pg_temp.record('00000000-0000-4000-8000-0000000988a1', '00000000-0000-4000-8000-000000098801', 'k/a1'), 'refused');
SELECT pg_temp.assert_eq('983 return cannot give back a releasing row',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1')::text, 'false');
SELECT pg_temp.assert_eq('983 reserve answers a release as busy (asked again)',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 300), 'busy');
SELECT pg_temp.assert_eq('another upload waits while releasing',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 200, true, 'up-2', 'k/a1'), 'releasing');
SELECT pg_temp.assert_eq('still counted once', pg_temp.used('00000000-0000-4000-8000-000000098801'), '300');
SELECT pg_temp.assert_eq('finish by another upload gives nothing',
  public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-other')::text, 'false');
SELECT pg_temp.assert_eq('finish gives back',
  public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-1')::text, 'true');
SELECT pg_temp.assert_eq('finish again gives nothing',
  public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-1')::text, 'false');
SELECT pg_temp.assert_eq('given back once', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');
SELECT pg_temp.assert_eq('the row is refunded', pg_temp.state('00000000-0000-4000-8000-0000000988a1'), 'refunded');
SELECT pg_temp.assert_eq('983 return after a release gives nothing',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1')::text, 'false');
SELECT pg_temp.assert_eq('begin on a refunded row answers refunded',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'k/a1', 'up-1'), 'refunded');

-- ── Using the id again. ──
SELECT pg_temp.assert_eq('the upload that was given up stays given up',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 300, true, 'up-1', 'k/a1'), 'refunded');
SELECT pg_temp.assert_eq('reopen refuses another upload''s row',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-9'), 'refunded');
SELECT pg_temp.assert_eq('reopen refuses no upload',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', NULL), 'refunded');
SELECT pg_temp.assert_eq('reopen by another account finds nothing',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988a1', 'up-1'), 'none');
SELECT pg_temp.assert_eq('reopen for the upload that left it',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-1'), 'reopened');
SELECT pg_temp.assert_eq('reopen again: the id is free',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-1'), 'none');
SELECT pg_temp.assert_eq('a new upload reserves the id',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 250, true, 'up-2', 'k/a1'), 'reserved');
SELECT pg_temp.assert_eq('and records under it',
  pg_temp.record_named('00000000-0000-4000-8000-0000000988a1', '00000000-0000-4000-8000-000000098801', 'k/a1', 250, 'up-2'), 'inserted');
SELECT pg_temp.assert_eq('the record took the reservation', pg_temp.state('00000000-0000-4000-8000-0000000988a1'), 'recorded');
SELECT pg_temp.assert_eq('counted once for the new file', pg_temp.used('00000000-0000-4000-8000-000000098801'), '250');
SELECT pg_temp.assert_eq('reopen never removes a recorded id',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'up-2'), 'recorded');
SELECT pg_temp.assert_eq('nothing released while a Media row has the id',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 'k/a1', 'up-2'), 'recorded');
SELECT pg_temp.assert_eq('a recorded id is not taken over',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988a1', 100, true, 'up-3', 'k/a1'), 'recorded');
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098801';

-- A refunded row another upload left is taken over at the next upload's reserve (a signed-in retry key).
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 300, true, 'up-b1', 'k/b1');
SELECT public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 'up-b1');
SELECT pg_temp.assert_eq('nothing counted after the refund', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');
SELECT pg_temp.assert_eq('the next upload under the id is counted',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 400, true, 'up-b2', 'k/b1'), 'reserved');
SELECT pg_temp.assert_eq('counted once, at the new size', pg_temp.used('00000000-0000-4000-8000-000000098801'), '400');
SELECT pg_temp.assert_eq('the row names the new upload',
  (SELECT upload_id FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988b1'), 'up-b2');

-- A reserved row another upload holds (it may still be completing): never taken over, nothing changed.
SELECT pg_temp.assert_eq('another upload''s reservation answers busy',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 500, true, 'up-b3', 'k/b1'), 'busy');
SELECT pg_temp.assert_eq('count unchanged while busy', pg_temp.used('00000000-0000-4000-8000-000000098801'), '400');
SELECT pg_temp.assert_eq('the earlier upload still holds the row',
  (SELECT upload_id || ':' || bytes || ':' || state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988b1'), 'up-b2:400:reserved');
-- Another upload under the same id that fails before its own reserve (A reserved, its Media insert still to come):
-- its refund and its release touch nothing of A's.
SELECT pg_temp.assert_eq('the other upload''s refund returns nothing',
  public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 'up-b3')::text, 'false');
SELECT pg_temp.assert_eq('the other upload''s release begins nothing',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b1', 'k/b1', 'up-b3'), 'other');
SELECT pg_temp.assert_eq('A''s reservation and count unchanged',
  (SELECT upload_id || ':' || bytes || ':' || state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988b1')
    || ':' || pg_temp.used('00000000-0000-4000-8000-000000098801'), 'up-b2:400:reserved:400');
-- The reservation binds its file: another object or another size is refused; the file itself is taken.
SELECT pg_temp.assert_eq('a larger file under the reservation is refused',
  pg_temp.record_named('00000000-0000-4000-8000-0000000988b1', '00000000-0000-4000-8000-000000098801', 'k/b1', 900, 'up-b2'), 'refused');
SELECT pg_temp.assert_eq('another object under the reservation is refused',
  pg_temp.record_named('00000000-0000-4000-8000-0000000988b1', '00000000-0000-4000-8000-000000098801', 'k/other', 400, 'up-b2'), 'refused');
-- An insert that names no upload, under a named upload's reservation (its own file and size): refused, nothing moved.
SELECT pg_temp.assert_eq('an unnamed insert under a named reservation is refused',
  pg_temp.record_sized('00000000-0000-4000-8000-0000000988b1', '00000000-0000-4000-8000-000000098801', 'k/b1', 400), 'refused');
SELECT pg_temp.assert_eq('still reserved after the refusals, counted once',
  pg_temp.state('00000000-0000-4000-8000-0000000988b1') || ':' || pg_temp.used('00000000-0000-4000-8000-000000098801'), 'reserved:400');
SELECT pg_temp.assert_eq('its own file is taken',
  pg_temp.record_named('00000000-0000-4000-8000-0000000988b1', '00000000-0000-4000-8000-000000098801', 'k/b1', 400, 'up-b2'), 'inserted');
SELECT pg_temp.assert_eq('recorded once, counted once', pg_temp.state('00000000-0000-4000-8000-0000000988b1') || ':' || pg_temp.used('00000000-0000-4000-8000-000000098801'), 'recorded:400');
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098801';
-- A takeover of a returned row that does not fit leaves the row and the count as they were.
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b2', 300, true, 'up-b5', 'k/b2');
SELECT public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b2', 'up-b5');
SELECT pg_temp.assert_eq('over the quota is refused',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b2', 1200, true, 'up-b6', 'k/b2'), 'refused');
SELECT pg_temp.assert_eq('count unchanged after the refusal', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');
SELECT pg_temp.assert_eq('the returned row stays the earlier upload''s',
  (SELECT upload_id || ':' || state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988b2'), 'up-b5:refunded');

-- The bound refund gives back the upload's own reservation, once, and names an unnamed row for the upload.
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b3', 100, true, 'up-b7', 'k/b3');
SELECT pg_temp.assert_eq('its own upload''s refund gives back',
  public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b3', 'up-b7')::text, 'true');
SELECT pg_temp.assert_eq('once',
  public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b3', 'up-b7')::text, 'false');
SELECT pg_temp.assert_eq('nothing left counted', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b4', 100, true);
SELECT pg_temp.assert_eq('an unnamed row is refunded by the upload asking',
  public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b4', 'up-b8')::text, 'true');
SELECT pg_temp.assert_eq('and named for it',
  (SELECT upload_id || ':' || state FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988b4'), 'up-b8:refunded');
SELECT pg_temp.assert_eq('no upload named refunds nothing',
  public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988b4', NULL)::text, 'false');

-- A row written by 983's reserve (no upload named) keeps 983's answers.
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988c1', 100);
SELECT public.refund_upload_storage('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988c1');
SELECT pg_temp.assert_eq('an unnamed refunded row stays given up',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988c1', 100, true, 'up-c2', 'k/c1'), 'refunded');

-- ── A release that stopped, and old unfinished files: the daily cleanup. ──
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098802';
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d1', 100, true, 'up-d1', 'k/d1');
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d2', 200, true, 'up-d2', 'k/d2', 'tag-d2');
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d3', 50, true, 'up-d3', 'k/d3');
SELECT public.begin_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d1', 'k/d1', 'up-d1');
-- d1: a release that stopped 20 minutes ago. d2: an unfinished file from three days ago. d3: fresh.
UPDATE public.upload_storage_reservations SET releasing_at = now() - interval '20 minutes'
 WHERE asset_id = '00000000-0000-4000-8000-0000000988d1';
UPDATE public.upload_storage_reservations SET created_at = now() - interval '3 days'
 WHERE asset_id = '00000000-0000-4000-8000-0000000988d2';
SELECT pg_temp.assert_eq('983 daily batch leaves both alone', public.return_stale_upload_reservations(100)::text, '0');
SELECT pg_temp.assert_eq('983 reserve leaves both alone',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d4', 1), 'reserved');
SELECT pg_temp.assert_eq('both still counted', pg_temp.used('00000000-0000-4000-8000-000000098802'), '351');
SELECT pg_temp.assert_eq('the cleanup takes the stopped release and the old file, each with its upload, size and tag',
  (SELECT string_agg(object_key || ':' || upload_id || ':' || bytes || ':' || coalesce(object_tag, '-'), ',' ORDER BY object_key)
     FROM public.claim_unfinished_upload_reservations(100)), 'k/d1:up-d1:100:-,k/d2:up-d2:200:tag-d2');
SELECT pg_temp.assert_eq('the old file is being released', pg_temp.state('00000000-0000-4000-8000-0000000988d2'), 'releasing');
SELECT pg_temp.assert_eq('the fresh one is untouched', pg_temp.state('00000000-0000-4000-8000-0000000988d3'), 'reserved');
SELECT pg_temp.assert_eq('a release just begun is not handed out again',
  (SELECT count(*)::text FROM public.claim_unfinished_upload_reservations(100)), '0');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d1', 'up-d1');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988d2', 'up-d2');
SELECT pg_temp.assert_eq('each given back once', pg_temp.used('00000000-0000-4000-8000-000000098802'), '51');
-- An unfinished file whose object a Media row names under another id is never handed out.
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988e1', 10, true, 'up-e1', 'k/e1');
UPDATE public.upload_storage_reservations SET created_at = now() - interval '3 days'
 WHERE asset_id = '00000000-0000-4000-8000-0000000988e1';
SELECT pg_temp.record('00000000-0000-4000-8000-0000000988e2', '00000000-0000-4000-8000-000000098802', 'k/e1');
SELECT pg_temp.assert_eq('an object a Media row names is kept',
  (SELECT count(*)::text FROM public.claim_unfinished_upload_reservations(100)), '0');
-- Such a row never takes a place in a batch: with one place, the next unfinished file is handed out.
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988e3', 10, true, 'up-e3', 'k/e3');
UPDATE public.upload_storage_reservations SET created_at = now() - interval '2 days'
 WHERE asset_id = '00000000-0000-4000-8000-0000000988e3';
SELECT pg_temp.assert_eq('a batch of one skips the recorded object',
  (SELECT string_agg(object_key, ',') FROM public.claim_unfinished_upload_reservations(1)), 'k/e3');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988e3', 'up-e3');
SELECT pg_temp.assert_eq('begin refuses an object a Media row names',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988e1', 'k/e1', 'up-e1'), 'recorded');
SELECT pg_temp.assert_eq('begin with no row answers none',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f1', 'k/f1', 'up-k-f1'), 'none');

-- A row reserved before this migration (983's reserve, no upload named) takes the releasing upload's name, so once
-- given back another upload's reserve takes it over, and the id is never left refusing every later upload.
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f2', 10, true);
SELECT pg_temp.assert_eq('a pre-migration row is released',
  public.begin_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f2', 'k/f2', 'up-old'), 'releasing');
SELECT pg_temp.assert_eq('it takes the releasing upload''s name',
  (SELECT upload_id || ' ' || object_key FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988f2'), 'up-old k/f2');
SELECT pg_temp.assert_eq('finished once',
  public.finish_upload_storage_release('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f2', 'up-old')::text, 'true');
SELECT pg_temp.assert_eq('another upload takes the released id over',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f2', 10, true, 'up-new', 'k/f2'), 'reserved');
SELECT pg_temp.assert_eq('the leaving upload reopens nothing it no longer names',
  public.reopen_upload_reservation('00000000-0000-4000-8000-000000098802', '00000000-0000-4000-8000-0000000988f2', 'up-old'), 'reserved');

-- ── An insert that names its upload (the `upload_reservation` metadata key). ──
UPDATE public.profiles SET storage_used_bytes = 0, storage_limit_bytes = 100000 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('named, with no reservation under the id: refused',
  pg_temp.record_named('00000000-0000-4000-8000-000000098871', '00000000-0000-4000-8000-000000098801', 'k/g1', 10, 'up-g1'), 'refused');
SELECT pg_temp.assert_eq('and nothing is stored',
  (SELECT count(*)::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098871'), '0');
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098872', 10, true, 'up-g2', 'k/g2', 'tag-g2');
SELECT pg_temp.assert_eq('named by another upload than the reserved one: refused',
  pg_temp.record_named('00000000-0000-4000-8000-000000098872', '00000000-0000-4000-8000-000000098801', 'k/g2', 10, 'up-late'), 'refused');
SELECT pg_temp.assert_eq('the reservation is untouched', pg_temp.state('00000000-0000-4000-8000-000000098872'), 'reserved');
SELECT pg_temp.assert_eq('named by its own upload: recorded',
  pg_temp.record_named('00000000-0000-4000-8000-000000098872', '00000000-0000-4000-8000-000000098801', 'k/g2', 10, 'up-g2'), 'inserted');
SELECT pg_temp.assert_eq('the reservation is recorded', pg_temp.state('00000000-0000-4000-8000-000000098872'), 'recorded');
SELECT pg_temp.assert_eq('the name is taken off the stored row, the rest kept',
  (SELECT (metadata ? 'upload_reservation')::text || ' ' || (metadata ->> 'sent_size_bytes') FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098872'), 'false 10');
SELECT pg_temp.assert_eq('the same upload again meets its own row (the duplicate the server reads)',
  pg_temp.record_named('00000000-0000-4000-8000-000000098872', '00000000-0000-4000-8000-000000098801', 'k/g2', 10, 'up-g2'), 'duplicate');
SELECT pg_temp.assert_eq('another upload under a recorded id: refused',
  pg_temp.record_named('00000000-0000-4000-8000-000000098872', '00000000-0000-4000-8000-000000098801', 'k/g2', 10, 'up-other'), 'refused');
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098872';
SELECT pg_temp.assert_eq('its own upload again once its Media row is gone: refused (nothing of it is counted)',
  pg_temp.record_named('00000000-0000-4000-8000-000000098872', '00000000-0000-4000-8000-000000098801', 'k/g2', 10, 'up-g2'), 'refused');
-- A completion that lost its claim and stalled: its upload is shut, its reservation released, the id reopened.
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098873', 10, true, 'up-g3', 'k/g3', 'tag-g3');
SELECT public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098873', 'k/g3', 'up-g3');
SELECT pg_temp.assert_eq('named while its release runs: refused',
  pg_temp.record_named('00000000-0000-4000-8000-000000098873', '00000000-0000-4000-8000-000000098801', 'k/g3', 10, 'up-g3'), 'refused');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098873', 'up-g3');
SELECT pg_temp.assert_eq('reopened', public.reopen_upload_reservation('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098873', 'up-g3'), 'reopened');
SELECT pg_temp.assert_eq('the stalled completion''s insert lands after: refused',
  pg_temp.record_named('00000000-0000-4000-8000-000000098873', '00000000-0000-4000-8000-000000098801', 'k/g3', 10, 'up-g3'), 'refused');
SELECT pg_temp.assert_eq('nothing given back twice or counted', pg_temp.used('00000000-0000-4000-8000-000000098801'), '10');
SELECT pg_temp.assert_eq('an insert that names no upload is decided as before (a one-request file)',
  pg_temp.record_sized('00000000-0000-4000-8000-000000098873', '00000000-0000-4000-8000-000000098801', 'k/g3b', 5), 'inserted');

-- A row written by 983's reserve (no upload named), as an upload reserved before this migration left it.
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098874', 10, true);
SELECT pg_temp.assert_eq('the named reserve holds it',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098874', 10, true, 'up-g4', 'k/g4', 'tag-g4'), 'held');
SELECT pg_temp.assert_eq('a named insert under an unnamed reservation: recorded as before',
  pg_temp.record_named('00000000-0000-4000-8000-000000098874', '00000000-0000-4000-8000-000000098801', 'k/g4', 10, 'up-g4'), 'inserted');
SELECT pg_temp.assert_eq('the unnamed row is recorded', pg_temp.state('00000000-0000-4000-8000-000000098874'), 'recorded');
SELECT pg_temp.assert_eq('again: the duplicate the server reads',
  pg_temp.record_named('00000000-0000-4000-8000-000000098874', '00000000-0000-4000-8000-000000098801', 'k/g4', 10, 'up-g4'), 'duplicate');
-- The unnamed row counted another size than the file the named upload records: the count follows the file.
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098877', 10, true);
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098877', 7, true, 'up-g7', 'k/g7', 'tag-g7');
SELECT pg_temp.assert_eq('a smaller file recorded under an unnamed row of 10',
  pg_temp.record_named('00000000-0000-4000-8000-000000098877', '00000000-0000-4000-8000-000000098801', 'k/g7', 7, 'up-g7'), 'inserted');
SELECT pg_temp.assert_eq('counted at the file''s size', pg_temp.used('00000000-0000-4000-8000-000000098801'), '7');
SELECT pg_temp.assert_eq('the row keeps the recorded size (smaller)',
  (SELECT bytes::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-000000098877'), '7');
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098878', 4, true);
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098878', 6, true, 'up-g8', 'k/g8', 'tag-g8');
SELECT pg_temp.assert_eq('a larger file recorded under an unnamed row of 4',
  pg_temp.record_named('00000000-0000-4000-8000-000000098878', '00000000-0000-4000-8000-000000098801', 'k/g8', 6, 'up-g8'), 'inserted');
SELECT pg_temp.assert_eq('counted at both files'' sizes', pg_temp.used('00000000-0000-4000-8000-000000098801'), '13');
SELECT pg_temp.assert_eq('the row keeps the recorded size',
  (SELECT bytes::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-000000098878'), '6');
-- A recorded file of the reserved size (Media rows always carry their size): nothing moves.
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098879', 10, true);
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098879', 10, true, 'up-g9', 'k/g9', 'tag-g9');
SELECT pg_temp.assert_eq('a file of the same size recorded under an unnamed row of 10',
  pg_temp.record_named('00000000-0000-4000-8000-000000098879', '00000000-0000-4000-8000-000000098801', 'k/g9', 10, 'up-g9'), 'inserted');
SELECT pg_temp.assert_eq('count unchanged (13 + 10)', pg_temp.used('00000000-0000-4000-8000-000000098801'), '23');
SELECT pg_temp.assert_eq('the row keeps its bytes',
  (SELECT bytes::text FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-000000098879'), '10');

-- ── A recorded row whose Media row was since deleted (its bytes went with it): taken over, counted once. ──
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098877';
UPDATE public.profiles SET storage_used_bytes = storage_used_bytes - 7 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('the named reserve takes a recorded row with no Media row',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098877', 9, true, 'up-g7b', 'k/g7', 'tag-g7b'), 'reserved');
SELECT pg_temp.assert_eq('the new file counted (16 + 9)', pg_temp.used('00000000-0000-4000-8000-000000098801'), '25');
SELECT pg_temp.assert_eq('the row is the new upload''s',
  (SELECT state || ' ' || bytes || ' ' || upload_id || ' ' || object_tag FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-000000098877'),
  'reserved 9 up-g7b tag-g7b');
SELECT pg_temp.assert_eq('the new upload records under it',
  pg_temp.record_named('00000000-0000-4000-8000-000000098877', '00000000-0000-4000-8000-000000098801', 'k/g7', 9, 'up-g7b'), 'inserted');
SELECT pg_temp.assert_eq('counted once', pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || pg_temp.state('00000000-0000-4000-8000-000000098877'), '25 recorded');
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098878';
UPDATE public.profiles SET storage_used_bytes = storage_used_bytes - 6 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('983''s reserve takes such a row over too',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098878', 5, true), 'reserved');
SELECT pg_temp.assert_eq('counted (19 + 5), unnamed',
  pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || (SELECT state || ' ' || bytes || ' ' || coalesce(upload_id, '<none>') FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-000000098878'),
  '24 reserved 5 <none>');
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-000000098877';
UPDATE public.profiles SET storage_used_bytes = storage_used_bytes - 9, storage_limit_bytes = 20 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('one that does not fit is refused',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098877', 50, true, 'up-g7c', 'k/g7', 'tag-g7c'), 'refused');
SELECT pg_temp.assert_eq('and the row stays as it was', pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || pg_temp.state('00000000-0000-4000-8000-000000098877'), '15 recorded');
SELECT pg_temp.assert_eq('983''s reserve refuses it alike',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098877', 50, true), 'refused');
SELECT pg_temp.assert_eq('a recorded row with its Media row is still recorded',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098879', 1, true, 'up-other', 'k/g9', 'tag-x'), 'recorded');
UPDATE public.profiles SET storage_limit_bytes = 100000 WHERE id = '00000000-0000-4000-8000-000000098801';
-- A recorded row whose Media row is gone while another Media row still names its object (the file a join at the key
-- would write over): never taken over. The named reserve answers 'taken' (the upload ends), 983's 'busy'.
SELECT pg_temp.assert_eq('setup: j1 recorded',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ab', 4, true, 'up-j1', 'k/j1', 'tag-j1')
    || ' ' || pg_temp.record_named('00000000-0000-4000-8000-0000000988ab', '00000000-0000-4000-8000-000000098801', 'k/j1', 4, 'up-j1'), 'reserved inserted');
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-0000000988ac', '00000000-0000-4000-8000-000000098801', 'video', 'f.mp4', 'video/mp4', 'k/j1', 'https://cdn.test/k/j1', 4, 'manual_upload', '{}');
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-0000000988ab';
UPDATE public.profiles SET storage_used_bytes = 50 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('the named reserve answers taken',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ab', 6, true, 'up-j1b', 'k/j1', 'tag-j1b'), 'taken');
SELECT pg_temp.assert_eq('983''s reserve answers busy',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ab', 6, true), 'busy');
SELECT pg_temp.assert_eq('nothing counted, the row unchanged',
  pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || (SELECT state || ' ' || bytes || ' ' || upload_id FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988ab'),
  '50 recorded 4 up-j1');
-- The object this upload would join at named by another Media row (the row's own key differs): taken too.
UPDATE public.upload_storage_reservations SET object_key = 'k/j-old' WHERE asset_id = '00000000-0000-4000-8000-0000000988ab';
SELECT pg_temp.assert_eq('the key it would join at is another row''s: taken',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ab', 6, true, 'up-j1b', 'k/j1', 'tag-j1b'), 'taken');
DELETE FROM public.assets WHERE id = '00000000-0000-4000-8000-0000000988ac';
SELECT pg_temp.assert_eq('once no Media row names it, taken over as before',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ab', 6, true, 'up-j1b', 'k/j1', 'tag-j1b')
    || ' ' || pg_temp.used('00000000-0000-4000-8000-000000098801'), 'reserved 56');

-- No reservation row (none yet, or one the stale cleanup removed) while another Media row names the object this
-- upload would join at: taken, nothing counted, no row written.
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-0000000988ae', '00000000-0000-4000-8000-000000098801', 'video', 'f.mp4', 'video/mp4', 'k/j3', 'https://cdn.test/k/j3', 4, 'manual_upload', '{}');
UPDATE public.profiles SET storage_used_bytes = 50 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT pg_temp.assert_eq('no row, another Media row names the object: taken',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988ad', 6, true, 'up-j3', 'k/j3', 'tag-j3'), 'taken');
SELECT pg_temp.assert_eq('nothing counted, no row written',
  pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || pg_temp.state('00000000-0000-4000-8000-0000000988ad'), '50 <none>');
-- Another upload's returned row under the id while another Media row names the object: taken, nothing counted.
SELECT pg_temp.assert_eq('setup: a returned row of another upload',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988af', 4, true, 'up-j4', 'k/j4', 'tag-j4')
    || ' ' || public.refund_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988af', 'up-j4')::text
    || ' ' || pg_temp.state('00000000-0000-4000-8000-0000000988af'), 'reserved true refunded');
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-0000000988a2', '00000000-0000-4000-8000-000000098801', 'video', 'f.mp4', 'video/mp4', 'k/j4', 'https://cdn.test/k/j4', 4, 'manual_upload', '{}');
SELECT pg_temp.assert_eq('a returned row, another Media row names the object: taken',
  public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-0000000988af', 6, true, 'up-j5', 'k/j4', 'tag-j5'), 'taken');
SELECT pg_temp.assert_eq('nothing counted, the returned row unchanged',
  pg_temp.used('00000000-0000-4000-8000-000000098801') || ' ' || (SELECT state || ' ' || upload_id FROM public.upload_storage_reservations WHERE asset_id = '00000000-0000-4000-8000-0000000988af'),
  '50 refunded up-j4');

-- ── 983's own functions meet named rows (a server built before this migration, or one in its first minute). ──
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 10, true, 'up-g5', 'k/g5', 'tag-g5');
SELECT pg_temp.assert_eq('983 reserve on a named reserved row: busy (never held, never refunded)',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 10, true), 'busy');
SELECT pg_temp.assert_eq('983 refund never returns a named row',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875')::text, 'false');
SELECT pg_temp.assert_eq('still reserved and counted',
  pg_temp.state('00000000-0000-4000-8000-000000098875') || ' ' || pg_temp.used('00000000-0000-4000-8000-000000098801'), 'reserved 10');
SELECT public.begin_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 'k/g5', 'up-g5');
SELECT pg_temp.assert_eq('983 reserve on a row being released: busy',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 10, true), 'busy');
SELECT pg_temp.assert_eq('983 refund leaves a release alone',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875')::text, 'false');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 'up-g5');
SELECT pg_temp.assert_eq('983 reserve on a named returned row: refunded, as 983 answered',
  public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098875', 10, true), 'refunded');
SELECT pg_temp.assert_eq('given back once', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');
SELECT public.reserve_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098876', 7, true);
SELECT pg_temp.assert_eq('983 refund still returns an unnamed row',
  public.refund_upload_storage('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098876')::text, 'true');
SELECT pg_temp.assert_eq('and gives its bytes back', pg_temp.used('00000000-0000-4000-8000-000000098801'), '0');

-- ── The cleanup's age for reserved rows. ──
UPDATE public.profiles SET storage_used_bytes = 0 WHERE id = '00000000-0000-4000-8000-000000098801';
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098881', 10, true, 'up-h1', 'k/h1', 'tag-h1');
SELECT public.reserve_upload_storage_for('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098882', 10, true, 'up-h2', 'k/h2', 'tag-h2');
UPDATE public.upload_storage_reservations SET created_at = now() - interval '9 hours'
 WHERE asset_id = '00000000-0000-4000-8000-000000098881';
UPDATE public.upload_storage_reservations SET created_at = now() - interval '30 minutes'
 WHERE asset_id = '00000000-0000-4000-8000-000000098882';
SELECT pg_temp.assert_eq('the default age (a day) takes neither',
  (SELECT count(*)::text FROM public.claim_unfinished_upload_reservations(100)), '0');
SELECT pg_temp.assert_eq('eight hours takes the nine-hour row only',
  (SELECT string_agg(object_key, ',') FROM public.claim_unfinished_upload_reservations(100, 8 * 3600)), 'k/h1');
SELECT pg_temp.assert_eq('never a row under an hour old, whatever is asked',
  (SELECT count(*)::text FROM public.claim_unfinished_upload_reservations(100, 0)), '0');
SELECT public.finish_upload_storage_release('00000000-0000-4000-8000-000000098801', '00000000-0000-4000-8000-000000098881', 'up-h1');

-- ── A reserved row that names its object and has a Media row: the old-row cleanup's. ──
UPDATE public.profiles SET storage_used_bytes = 100 WHERE id = '00000000-0000-4000-8000-000000098801';
-- i1: a Media row has its id (it holds the count). i2: a Media row under another id names its object.
INSERT INTO public.assets (id, user_id, type, filename, mime_type, r2_key, r2_url, size_bytes, upload_source, metadata)
VALUES ('00000000-0000-4000-8000-000000098891', '00000000-0000-4000-8000-000000098801', 'video', 'f.mp4', 'video/mp4', 'k/i1', 'https://cdn.test/k/i1', 30, 'manual_upload', '{}'),
       ('00000000-0000-4000-8000-000000098893', '00000000-0000-4000-8000-000000098801', 'video', 'f.mp4', 'video/mp4', 'k/i2', 'https://cdn.test/k/i2', 40, 'manual_upload', '{}');
INSERT INTO public.upload_storage_reservations (asset_id, user_id, bytes, state, upload_id, object_key, object_tag, created_at) VALUES
  ('00000000-0000-4000-8000-000000098891', '00000000-0000-4000-8000-000000098801', 30, 'reserved', 'up-i1', 'k/i1', 'tag-i1', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000098892', '00000000-0000-4000-8000-000000098801', 20, 'reserved', 'up-i2', 'k/i2', 'tag-i2', now() - interval '3 days');
SELECT pg_temp.assert_eq('the server''s cleanup never hands them out',
  (SELECT count(*)::text FROM public.claim_unfinished_upload_reservations(100, 3600)), '0');
SELECT pg_temp.assert_eq('the old-row cleanup removes both', public.return_stale_upload_reservations(100)::text, '2');
SELECT pg_temp.assert_eq('the row under a Media id gives nothing back; the other gives its own bytes back',
  pg_temp.used('00000000-0000-4000-8000-000000098801'), '80');
SELECT pg_temp.assert_eq('their Media rows are kept',
  (SELECT count(*)::text FROM public.assets WHERE id IN ('00000000-0000-4000-8000-000000098891', '00000000-0000-4000-8000-000000098893')), '2');

-- Server-only.
SELECT pg_temp.assert_eq('browser roles cannot reserve',
  has_function_privilege('authenticated', 'public.reserve_upload_storage_for(uuid,uuid,bigint,boolean,text,text,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('anon cannot reopen',
  has_function_privilege('anon', 'public.reopen_upload_reservation(uuid,uuid,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('anon cannot begin a release',
  has_function_privilege('anon', 'public.begin_upload_storage_release(uuid,uuid,text,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot finish a release',
  has_function_privilege('authenticated', 'public.finish_upload_storage_release(uuid,uuid,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('authenticated cannot refund',
  has_function_privilege('authenticated', 'public.refund_upload_storage_for(uuid,uuid,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('anon cannot refund',
  has_function_privilege('anon', 'public.refund_upload_storage_for(uuid,uuid,text)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('service_role can refund',
  has_function_privilege('service_role', 'public.refund_upload_storage_for(uuid,uuid,text)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq('authenticated cannot run the cleanup',
  has_function_privilege('authenticated', 'public.claim_unfinished_upload_reservations(integer,integer)', 'EXECUTE')::text, 'false');
SELECT pg_temp.assert_eq('service_role can reserve',
  has_function_privilege('service_role', 'public.reserve_upload_storage_for(uuid,uuid,bigint,boolean,text,text,text)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq('service_role can run the cleanup',
  has_function_privilege('service_role', 'public.claim_unfinished_upload_reservations(integer,integer)', 'EXECUTE')::text, 'true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
