-- ============================================================================
-- Behavioral proof: a tracked row's stored wallet words follow its line
-- (migration 964).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back.
--
-- WHY THIS PROOF EXISTS. A row's `last_scan_wallet_refusal` is what a
-- deployment's wallet said when it declined the scan its `last_scan_error`
-- line tells of. The page shows the words beside that line, so they must
-- never outlive it: a write that changes the line without writing the words
-- clears them. A later migration that drops or narrows the trigger fails here.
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
  ('00000000-0000-4000-8000-000000964001', 'cw-owner@cw.test', '{}', 'authenticated', 'authenticated');

INSERT INTO public.tracked_competitors (id, user_id, brand) VALUES
  ('00000000-0000-4000-8000-000000964101', '00000000-0000-4000-8000-000000964001', 'Acme Paint');

CREATE FUNCTION pg_temp.words() RETURNS text
LANGUAGE sql AS $$
  SELECT last_scan_wallet_refusal::text FROM public.tracked_competitors WHERE id = '00000000-0000-4000-8000-000000964101'
$$;

-- The line and the words written together are kept together.
UPDATE public.tracked_competitors
   SET last_scan_error = 'The scheduled scan was skipped: the shared wallet did not authorize it.',
       last_scan_wallet_refusal = '{"reason":"daily_cap","offer":"upgrade","actionUrl":"https://wallet.example/upgrade"}'
 WHERE id = '00000000-0000-4000-8000-000000964101';
SELECT pg_temp.assert_eq('written with the line: kept', pg_temp.words(),
  '{"offer": "upgrade", "reason": "daily_cap", "actionUrl": "https://wallet.example/upgrade"}');

-- A write that leaves the line alone leaves the words alone.
UPDATE public.tracked_competitors SET scan_job_id = NULL WHERE id = '00000000-0000-4000-8000-000000964101';
SELECT pg_temp.assert_eq('the line unchanged: the words stay', (pg_temp.words() IS NOT NULL)::text, 'true');

-- The same line written again, the words alone changed: the new words.
UPDATE public.tracked_competitors SET last_scan_wallet_refusal = '{"reason":"payg_cap"}'
 WHERE id = '00000000-0000-4000-8000-000000964101';
SELECT pg_temp.assert_eq('new words beside the same line', pg_temp.words(), '{"reason": "payg_cap"}');

-- Another line written without words (another failure): the words go.
UPDATE public.tracked_competitors SET last_scan_error = 'Every search failed.'
 WHERE id = '00000000-0000-4000-8000-000000964101';
SELECT pg_temp.assert_eq('another line: the words cleared', pg_temp.words(), NULL);

-- A scan that ran clears the line, and any words with it.
UPDATE public.tracked_competitors
   SET last_scan_error = 'The scheduled scan was skipped: the shared wallet did not authorize it.',
       last_scan_wallet_refusal = '{"reason":"not_in_plan"}'
 WHERE id = '00000000-0000-4000-8000-000000964101';
UPDATE public.tracked_competitors SET last_scan_error = NULL WHERE id = '00000000-0000-4000-8000-000000964101';
SELECT pg_temp.assert_eq('the line cleared: the words cleared', pg_temp.words(), NULL);

-- Only an object is stored.
DO $$
BEGIN
  BEGIN
    UPDATE public.tracked_competitors SET last_scan_wallet_refusal = '["daily_cap"]'
     WHERE id = '00000000-0000-4000-8000-000000964101';
    RAISE EXCEPTION 'ASSERT FAIL [an array is refused]: it was stored';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'ok  an array is refused';
  END;
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
