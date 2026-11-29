-- ============================================================================
-- Behavioral proof: the welcome credits in two parts (migration 862).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000000941 upward).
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
  ('00000000-0000-4000-8000-000000000941', 'wp-one@wp.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000942', 'wp-both@wp.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000943', 'wp-withheld@wp.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000944', 'wp-whole@wp.test', '{}', 'authenticated', 'authenticated');

-- 1. No consent, no credits.
SELECT pg_temp.assert_eq('nothing without a consent',
  (SELECT state || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['email','measurement'], 150)), 'unclaimed 0');

-- 2. One part, then the other, each once.
INSERT INTO user_consents (user_id, kind, status) VALUES ('00000000-0000-4000-8000-000000000941', 'measurement_cookies', 'granted');
SELECT pg_temp.assert_eq('only the consented part is paid',
  (SELECT state || ' ' || new_credits || ' ' || array_to_string(added, ',') FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['email','measurement'], 150)), 'granted 150 measurement');
SELECT pg_temp.assert_eq('a part is paid once',
  (SELECT did_claim || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['measurement'], 150)), 'false 150');
UPDATE profiles SET subscription_credits = 20 WHERE id = '00000000-0000-4000-8000-000000000941';
INSERT INTO user_consents (user_id, kind, status) VALUES ('00000000-0000-4000-8000-000000000941', 'marketing_email', 'granted');
SELECT pg_temp.assert_eq('the other part is added to what is left',
  (SELECT new_credits::text FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['email'], 150)), '170');
UPDATE user_consents SET status = 'withdrawn' WHERE user_id = '00000000-0000-4000-8000-000000000941';
UPDATE user_consents SET status = 'granted' WHERE user_id = '00000000-0000-4000-8000-000000000941';
SELECT pg_temp.assert_eq('withdrawing and saying yes again pays nothing',
  (SELECT did_claim || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['email','measurement'], 150)), 'false 170');

-- 3. Both at once, each once, whatever else is named.
INSERT INTO user_consents (user_id, kind, status) VALUES
  ('00000000-0000-4000-8000-000000000942', 'marketing_email', 'granted'),
  ('00000000-0000-4000-8000-000000000942', 'measurement_cookies', 'granted');
SELECT pg_temp.assert_eq('both at once, each once',
  (SELECT state || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000942', ARRAY['email','measurement','email','terms'], 150)), 'granted 300');

-- 4. Withheld: recorded, not paid.
INSERT INTO user_consents (user_id, kind, status) VALUES ('00000000-0000-4000-8000-000000000943', 'marketing_email', 'granted');
SELECT pg_temp.assert_eq('a withheld claim moves nothing',
  (SELECT state || ' ' || did_claim || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000943', ARRAY['email'], 150, true)), 'withheld false 0');
INSERT INTO user_consents (user_id, kind, status) VALUES ('00000000-0000-4000-8000-000000000943', 'measurement_cookies', 'granted');
SELECT pg_temp.assert_eq('a later answer does not lift the withhold',
  (SELECT state || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000943', ARRAY['measurement'], 150)), 'withheld 0');
SELECT pg_temp.assert_eq('both answers are recorded for the activation',
  (SELECT sum(credits)::text FROM welcome_grant_parts WHERE user_id = '00000000-0000-4000-8000-000000000943'), '300');

-- 5. A grant made whole is never offered a part; a revoked one neither.
UPDATE profiles SET free_grant_state = 'granted', subscription_credits = 300 WHERE id = '00000000-0000-4000-8000-000000000944';
INSERT INTO user_consents (user_id, kind, status) VALUES ('00000000-0000-4000-8000-000000000944', 'measurement_cookies', 'granted');
SELECT pg_temp.assert_eq('a whole grant gets no part',
  (SELECT did_claim || ' ' || new_credits FROM claim_welcome_parts('00000000-0000-4000-8000-000000000944', ARRAY['measurement'], 150)), 'false 300');
UPDATE profiles SET free_grant_state = 'revoked' WHERE id = '00000000-0000-4000-8000-000000000942';
SELECT pg_temp.assert_eq('a revoked grant gets no part',
  (SELECT did_claim::text FROM claim_welcome_parts('00000000-0000-4000-8000-000000000942', ARRAY['email'], 150)), 'false');

-- 6. The client roles reach neither the function nor the table.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM * FROM claim_welcome_parts('00000000-0000-4000-8000-000000000941', ARRAY['email'], 150);
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in user called claim_welcome_parts';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in user cannot claim a part directly';
END $$;
DO $$ BEGIN
  PERFORM count(*) FROM welcome_grant_parts;
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in user read welcome_grant_parts';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in user cannot read the parts';
END $$;
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;

ROLLBACK;
