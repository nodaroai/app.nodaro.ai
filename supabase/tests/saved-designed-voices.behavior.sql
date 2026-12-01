-- ============================================================================
-- Behavioral proof: the custom-voice list is written through the API only, a
-- save is let through and recorded as one step per account, and
-- `save_designed_voice` keeps the limit and "one saved voice per job" with the
-- insert (migration 896).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000896001 upward).
--
-- #2 and #3 hold the list's rule: a signed-in user reads their own voices and
-- nothing else, and no client role reaches the list, the saves an account has
-- spent, or either function. A row names a voice of the speech provider
-- account, so only the API may write one. A policy text review cannot prove
-- that; executing as the role can. It also fails if a later migration GRANTs a
-- write back or adds a permissive policy.
-- #4 is the reserve: let through, already saved, the account's limit, its
-- allowance of saves in the period (which a delete does not give back), and the
-- deployment's own ceiling. #5 is the save itself.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/saved-designed-voices.behavior.sql mig-test:/tmp/t.sql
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

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000896001', 'voice-owner@voices.test',    '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000896002', 'voice-stranger@voices.test', '{}', 'authenticated', 'authenticated');

-- 0. The proof is not vacuous: each person holds a voice cloned before cloning
--    was retired (written as the service role would write it — as postgres here).
INSERT INTO public.voice_clones (id, user_id, name, elevenlabs_voice_id, sample_audio_url) VALUES
  ('00000000-0000-4000-8000-000000896011', '00000000-0000-4000-8000-000000896001', 'Owner clone',    'ownerCloneVoice00001', 'https://cdn.example.com/owner.mp3'),
  ('00000000-0000-4000-8000-000000896012', '00000000-0000-4000-8000-000000896002', 'Stranger clone', 'strangerCloneVoice01', 'https://cdn.example.com/stranger.mp3');
SELECT pg_temp.assert_eq('a row written before the column existed is a clone',
  (SELECT source FROM public.voice_clones WHERE id = '00000000-0000-4000-8000-000000896011'), 'clone');
SELECT pg_temp.assert_eq('a clone names no job',
  (SELECT (source_job_id IS NULL)::text FROM public.voice_clones WHERE id = '00000000-0000-4000-8000-000000896011'), 'true');

-- 1. Shape: RLS on, one policy and it is a read, no write privilege for the API roles.
SELECT pg_temp.assert_eq('row level security is enabled on voice_clones',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.voice_clones'::regclass), 'true');
SELECT pg_temp.assert_eq('the only policy on voice_clones is a read',
  (SELECT string_agg(cmd, ',' ORDER BY cmd) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'voice_clones'), 'SELECT');
SELECT pg_temp.assert_eq('authenticated may read voice_clones',
  has_table_privilege('authenticated', 'public.voice_clones', 'SELECT')::text, 'true');
SELECT pg_temp.assert_eq('authenticated holds no INSERT, UPDATE or DELETE privilege on voice_clones',
  (has_table_privilege('authenticated', 'public.voice_clones', 'INSERT')
   OR has_table_privilege('authenticated', 'public.voice_clones', 'UPDATE')
   OR has_table_privilege('authenticated', 'public.voice_clones', 'DELETE'))::text, 'false');
SELECT pg_temp.assert_eq('anon holds no privilege on voice_clones',
  (has_table_privilege('anon', 'public.voice_clones', 'SELECT')
   OR has_table_privilege('anon', 'public.voice_clones', 'INSERT')
   OR has_table_privilege('anon', 'public.voice_clones', 'UPDATE')
   OR has_table_privilege('anon', 'public.voice_clones', 'DELETE'))::text, 'false');
SELECT pg_temp.assert_eq('the service role keeps every privilege on voice_clones',
  (has_table_privilege('service_role', 'public.voice_clones', 'SELECT')
   AND has_table_privilege('service_role', 'public.voice_clones', 'INSERT')
   AND has_table_privilege('service_role', 'public.voice_clones', 'UPDATE')
   AND has_table_privilege('service_role', 'public.voice_clones', 'DELETE'))::text, 'true');
SELECT pg_temp.assert_eq('row level security is enabled on designed_voice_saves',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.designed_voice_saves'::regclass), 'true');
SELECT pg_temp.assert_eq('designed_voice_saves has no policy: no client role is let in',
  (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'designed_voice_saves'), '0');
SELECT pg_temp.assert_eq('the client roles hold no privilege on designed_voice_saves',
  (has_table_privilege('authenticated', 'public.designed_voice_saves', 'SELECT')
   OR has_table_privilege('authenticated', 'public.designed_voice_saves', 'INSERT')
   OR has_table_privilege('authenticated', 'public.designed_voice_saves', 'UPDATE')
   OR has_table_privilege('authenticated', 'public.designed_voice_saves', 'DELETE')
   OR has_table_privilege('anon', 'public.designed_voice_saves', 'SELECT')
   OR has_table_privilege('anon', 'public.designed_voice_saves', 'INSERT')
   OR has_table_privilege('anon', 'public.designed_voice_saves', 'UPDATE')
   OR has_table_privilege('anon', 'public.designed_voice_saves', 'DELETE'))::text, 'false');
SELECT pg_temp.assert_eq('the service role reads and writes designed_voice_saves',
  (has_table_privilege('service_role', 'public.designed_voice_saves', 'SELECT')
   AND has_table_privilege('service_role', 'public.designed_voice_saves', 'INSERT')
   AND has_table_privilege('service_role', 'public.designed_voice_saves', 'DELETE'))::text, 'true');
SELECT pg_temp.assert_eq('the client roles may run neither function',
  (has_function_privilege('authenticated', 'public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer)', 'EXECUTE')
   OR has_function_privilege('anon', 'public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer)', 'EXECUTE')
   OR has_function_privilege('authenticated', 'public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer)', 'EXECUTE')
   OR has_function_privilege('anon', 'public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer)', 'EXECUTE'))::text, 'false');
SELECT pg_temp.assert_eq('the service role may run both functions',
  (has_function_privilege('service_role', 'public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer)', 'EXECUTE')
   AND has_function_privilege('service_role', 'public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer)', 'EXECUTE'))::text, 'true');

-- 2. The rows' OWNER, signed in, reads their own voices and can write none of
--    them through the API role.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000896001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000896001';
-- (Plain blocks under a switched role: the helper above lives in this session's
-- temporary schema, which only the role that made it may use.)
DO $$
DECLARE names text;
BEGIN
  SELECT string_agg(name, ',' ORDER BY name) INTO names FROM public.voice_clones;
  IF names IS DISTINCT FROM 'Owner clone' THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user reads their own voices and nobody else''s]: got %', coalesce(names, '<null>');
  END IF;
  RAISE NOTICE 'ok  a signed-in user reads their own voices and nobody else''s';
END $$;
DO $$
DECLARE denied boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.voice_clones (user_id, name, elevenlabs_voice_id)
    VALUES ('00000000-0000-4000-8000-000000896001', 'Not through the API', 'strangerCloneVoice01');
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot INSERT a voice row]: the insert succeeded';
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot INSERT a voice row (privilege denied)';
END $$;
DO $$
DECLARE denied boolean := false;
BEGIN
  BEGIN
    UPDATE public.voice_clones SET elevenlabs_voice_id = 'strangerCloneVoice01', gender = 'male'
     WHERE id = '00000000-0000-4000-8000-000000896011';
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot UPDATE their own voice row]: the update succeeded';
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot UPDATE the voice id or the gender of their own row (privilege denied)';
END $$;
DO $$
DECLARE denied boolean := false;
BEGIN
  BEGIN
    DELETE FROM public.voice_clones WHERE id = '00000000-0000-4000-8000-000000896011';
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot DELETE a voice row past the API]: the delete succeeded';
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot DELETE a voice row past the API (privilege denied)';
END $$;
DO $$
DECLARE denied boolean := false; answer jsonb;
BEGIN
  BEGIN
    answer := public.save_designed_voice(
      '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021',
      'Not through the API', NULL, 'strangerCloneVoice01', NULL, NULL, 1000);
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot run save_designed_voice]: the call succeeded';
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot run save_designed_voice (privilege denied)';
END $$;
DO $$
DECLARE denied boolean := false; answer jsonb;
BEGIN
  BEGIN
    answer := public.reserve_designed_voice_save(
      '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021', 1000, 1000, 30, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot run reserve_designed_voice_save]: the call succeeded';
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot run reserve_designed_voice_save (privilege denied)';
END $$;
DO $$
DECLARE denied boolean := false; n int;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.designed_voice_saves;
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [a signed-in user cannot read designed_voice_saves]: the read succeeded (% rows)', n;
  END IF;
  RAISE NOTICE 'ok  a signed-in user cannot read the saves an account has spent (privilege denied)';
END $$;
RESET ROLE;

-- 3. Anonymous reads nothing. Clear the JWT so this is a true anon read, not
--    the previous user's claims lingering under a different role.
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL ROLE anon;
DO $$
DECLARE denied boolean := false; n int;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.voice_clones;
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN
    RAISE EXCEPTION 'ASSERT FAIL [anon cannot SELECT voice_clones]: the read succeeded (% rows)', n;
  END IF;
  RAISE NOTICE 'ok  anon cannot SELECT voice_clones (privilege denied)';
END $$;
RESET ROLE;

-- 4. The reserve, then the save, as the API runs them (the service role).
-- 4a. A first save is let through and recorded; the voice is then written, and
--     the answer carries the row.
SET LOCAL ROLE service_role;
DO $$
DECLARE answer jsonb;
BEGIN
  answer := public.reserve_designed_voice_save(
    '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021', 2, 3, 30, NULL);
  IF answer->>'outcome' IS DISTINCT FROM 'reserved' OR answer->>'reservation' IS NULL THEN
    RAISE EXCEPTION 'ASSERT FAIL [the service role reserves a save]: got %', answer;
  END IF;
  RAISE NOTICE 'ok  the service role reserves a save, and the answer names the row that records it';
  answer := public.save_designed_voice(
    '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021',
    'Narrator', 'a warm narrator', 'designedVoiceOne0001', 'https://cdn.example.com/design-1.mp3', 'https://cdn.example.com/preview-1.mp3', 2);
  IF answer->>'outcome' IS DISTINCT FROM 'created'
     OR answer->'voice'->>'elevenlabs_voice_id' IS DISTINCT FROM 'designedVoiceOne0001'
     OR answer->'voice'->>'id' IS NULL THEN
    RAISE EXCEPTION 'ASSERT FAIL [the service role saves a designed voice]: got %', answer;
  END IF;
  RAISE NOTICE 'ok  the service role saves a designed voice, and the answer carries the row';
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq('the reserve recorded one save for the account',
  (SELECT count(*)::text FROM public.designed_voice_saves WHERE user_id = '00000000-0000-4000-8000-000000896001'), '1');
SELECT pg_temp.assert_eq('the saved row is a design that names its job, its name, its sample and the provider''s own sample',
  (SELECT source || '|' || source_job_id::text || '|' || name || '|' || elevenlabs_voice_id || '|' || sample_audio_url || '|' || preview_url || '|' || description
     FROM public.voice_clones
    WHERE user_id = '00000000-0000-4000-8000-000000896001' AND source_job_id = '00000000-0000-4000-8000-000000896021'),
  'design|00000000-0000-4000-8000-000000896021|Narrator|designedVoiceOne0001|https://cdn.example.com/design-1.mp3|https://cdn.example.com/preview-1.mp3|a warm narrator');
-- 4b. A job that is already saved: the reserve answers the saved voice and
--     records nothing, and so does the save.
SELECT pg_temp.assert_eq('reserving a job that is already saved answers the saved voice',
  (SELECT a->>'outcome' || '|' || (a->'voice'->>'elevenlabs_voice_id')
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021', 2, 3, 30, NULL) AS a),
  'existing|designedVoiceOne0001');
SELECT pg_temp.assert_eq('saving the same job again answers the saved voice',
  (SELECT a->>'outcome' || '|' || (a->'voice'->>'elevenlabs_voice_id')
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896021',
       'Narrator again', NULL, 'designedVoiceDup00001', NULL, NULL, 2) AS a),
  'existing|designedVoiceOne0001');
SELECT pg_temp.assert_eq('an already saved job wrote no row and spent no save',
  (SELECT (SELECT count(*) FROM public.voice_clones WHERE user_id = '00000000-0000-4000-8000-000000896001' AND source = 'design')::text
       || '|' || (SELECT count(*) FROM public.designed_voice_saves WHERE user_id = '00000000-0000-4000-8000-000000896001')::text),
  '1|1');
-- 4c. At the account's limit of kept voices nothing is let through.
SELECT pg_temp.assert_eq('a second job is not let through at a limit of one',
  (SELECT a->>'outcome' || '|' || (a->>'count')
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896022', 1, 3, 30, NULL) AS a),
  'limit_reached|1');
-- 4d. The account's allowance of saves in the period: used up, the answer says
--     how many were spent and when one is free again, and nothing is recorded.
SELECT pg_temp.assert_eq('a save past the period''s allowance is not let through',
  (SELECT a->>'outcome' || '|' || (a->>'count') || '|' || ((a->>'next_at') IS NOT NULL)::text
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896022', 2, 1, 30, NULL) AS a),
  'period_limit_reached|1|true');
SELECT pg_temp.assert_eq('a refused reserve recorded nothing',
  (SELECT count(*)::text FROM public.designed_voice_saves WHERE user_id = '00000000-0000-4000-8000-000000896001'), '1');
-- 4e. A save older than the period no longer counts.
UPDATE public.designed_voice_saves SET created_at = now() - interval '31 days'
 WHERE user_id = '00000000-0000-4000-8000-000000896001';
SELECT pg_temp.assert_eq('a save from before the period is not counted',
  (SELECT a->>'outcome'
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896022', 2, 1, 30, NULL) AS a),
  'reserved');

-- 5. The save itself.
-- 5a. A second job is saved while the account is under its limit.
SELECT pg_temp.assert_eq('a second job is saved under the limit',
  (SELECT a->>'outcome'
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896022',
       'Host', NULL, 'designedVoiceTwo0002', NULL, NULL, 2) AS a),
  'created');
-- 5b. At the limit nothing is written, and the answer says how many are kept.
SELECT pg_temp.assert_eq('a third job is refused at a limit of two',
  (SELECT a->>'outcome' || '|' || (a->>'count')
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896023',
       'Third', NULL, 'designedVoiceThree03', NULL, NULL, 2) AS a),
  'limit_reached|2');
SELECT pg_temp.assert_eq('a refused save wrote no row',
  (SELECT count(*)::text FROM public.voice_clones WHERE elevenlabs_voice_id = 'designedVoiceThree03'), '0');
-- 5c. A voice cloned before cloning was retired does not count: the owner holds
--     one clone and two designs, and a limit of three still has room for one.
SELECT pg_temp.assert_eq('a cloned voice does not count toward the limit of designed voices',
  (SELECT a->>'outcome'
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896001', '00000000-0000-4000-8000-000000896023',
       'Third', NULL, 'designedVoiceThree03', NULL, NULL, 3) AS a),
  'created');
-- 5d. The deployment's own ceiling counts every account's designed voices
--     (three are kept now), and no ceiling means none.
SELECT pg_temp.assert_eq('at the deployment''s ceiling no account is let through',
  (SELECT a->>'outcome' || '|' || (a->>'count')
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896021', 5, 5, 30, 3) AS a),
  'deployment_full|3');
SELECT pg_temp.assert_eq('under the deployment''s ceiling an account is let through',
  (SELECT a->>'outcome'
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896021', 5, 5, 30, 4) AS a),
  'reserved');
-- 5e. One account's voices never count against another's limit, and the same
--     job id may be saved by another account.
SELECT pg_temp.assert_eq('another account saves under its own limit',
  (SELECT a->>'outcome'
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896021',
       'Other', NULL, 'designedVoiceOther04', NULL, NULL, 1) AS a),
  'created');
-- 5f. One account's saves never count against another's allowance: the first
--     account spent two, this one spent one and has room for one more of two.
SELECT pg_temp.assert_eq('another account''s saves are not counted',
  (SELECT a->>'outcome'
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896029', 5, 2, 30, NULL) AS a),
  'reserved');
-- 5g. Deleting a saved voice frees its place but gives no save back.
DELETE FROM public.voice_clones
 WHERE user_id = '00000000-0000-4000-8000-000000896002' AND source_job_id = '00000000-0000-4000-8000-000000896021';
SELECT pg_temp.assert_eq('a deleted voice gives no save back',
  (SELECT a->>'outcome' || '|' || (a->>'count')
     FROM public.reserve_designed_voice_save(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896021', 5, 2, 30, NULL) AS a),
  'period_limit_reached|2');
-- 5g2. A provider voice the account's list already names is that voice: no
--      second row is made for it, whatever job the save names.
SELECT pg_temp.assert_eq('a voice the account''s list already names is answered, not written again',
  (SELECT a->>'outcome' || '|' || (a->'voice'->>'name')
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896030',
       'Stranger again', NULL, 'strangerCloneVoice01', NULL, NULL, 5) AS a),
  'existing|Stranger clone');
SELECT pg_temp.assert_eq('the list names that provider voice once',
  (SELECT count(*)::text FROM public.voice_clones
    WHERE user_id = '00000000-0000-4000-8000-000000896002' AND elevenlabs_voice_id = 'strangerCloneVoice01'), '1');
-- 5h. A limit of zero saves nothing.
SELECT pg_temp.assert_eq('a limit of zero refuses every save',
  (SELECT a->>'outcome'
     FROM public.save_designed_voice(
       '00000000-0000-4000-8000-000000896002', '00000000-0000-4000-8000-000000896029',
       'None', NULL, 'designedVoiceNone005', NULL, NULL, 0) AS a),
  'limit_reached');
-- 5i. Each call names what it needs.
DO $$
DECLARE refused boolean := false; answer jsonb;
BEGIN
  BEGIN
    answer := public.save_designed_voice(
      '00000000-0000-4000-8000-000000896001', NULL, 'No job', NULL, 'designedVoiceNoJob06', NULL, NULL, 2);
  EXCEPTION WHEN raise_exception THEN
    refused := true;
  END;
  IF NOT refused THEN
    RAISE EXCEPTION 'ASSERT FAIL [a save without a job is refused]: the call succeeded';
  END IF;
  RAISE NOTICE 'ok  a save without a job is refused';
  refused := false;
  BEGIN
    answer := public.reserve_designed_voice_save(NULL, '00000000-0000-4000-8000-000000896021', 2, 3, 30, NULL);
  EXCEPTION WHEN raise_exception THEN
    refused := true;
  END;
  IF NOT refused THEN
    RAISE EXCEPTION 'ASSERT FAIL [a reserve without an account is refused]: the call succeeded';
  END IF;
  RAISE NOTICE 'ok  a reserve without an account is refused';
END $$;

-- 6. Integrity the save relies on.
-- 6a. One saved voice per account per job, whoever writes the row.
DO $$
DECLARE dup boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.voice_clones (user_id, name, elevenlabs_voice_id, source, source_job_id)
    VALUES ('00000000-0000-4000-8000-000000896001', 'Twice', 'designedVoiceTwice07', 'design', '00000000-0000-4000-8000-000000896021');
  EXCEPTION WHEN unique_violation THEN
    dup := true;
  END;
  IF NOT dup THEN
    RAISE EXCEPTION 'ASSERT FAIL [a job is saved once per account]: the insert succeeded';
  END IF;
  RAISE NOTICE 'ok  a job is saved once per account (unique_violation)';
END $$;
-- 6b. Only the two kinds of voice.
DO $$
DECLARE refused boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.voice_clones (user_id, name, elevenlabs_voice_id, source)
    VALUES ('00000000-0000-4000-8000-000000896001', 'Other kind', 'designedVoiceKind0008', 'library');
  EXCEPTION WHEN check_violation THEN
    refused := true;
  END;
  IF NOT refused THEN
    RAISE EXCEPTION 'ASSERT FAIL [a voice is a clone or a design]: the insert succeeded';
  END IF;
  RAISE NOTICE 'ok  a voice is a clone or a design (check_violation)';
END $$;
-- 6c. Deleting the account removes its voices and its record of saves; the
--     other account's stay.
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000896001';
SELECT pg_temp.assert_eq('deleting the account removes its voices and its record of saves',
  (SELECT (SELECT count(*) FROM public.voice_clones WHERE user_id = '00000000-0000-4000-8000-000000896001')::text
       || '|' || (SELECT count(*) FROM public.designed_voice_saves WHERE user_id = '00000000-0000-4000-8000-000000896001')::text),
  '0|0');
SELECT pg_temp.assert_eq('another account''s voices and saves are untouched',
  (SELECT (SELECT count(*) FROM public.voice_clones WHERE user_id = '00000000-0000-4000-8000-000000896002')::text
       || '|' || (SELECT count(*) FROM public.designed_voice_saves WHERE user_id = '00000000-0000-4000-8000-000000896002')::text),
  '1|2');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
