-- A paused grant returns the actual state through the existing RPCs, and
-- the original claim remains available once a full grant fits again.
BEGIN;
DO $$
DECLARE
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  m date := date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem')::date;
BEGIN
  INSERT INTO auth.users(id, email) VALUES (a, a::text || '@example.com'), (b, b::text || '@example.com');
  UPDATE profiles SET subscription_credits = 0, free_grant_state = 'unclaimed' WHERE id IN (a, b);
  INSERT INTO signup_credit_months(month_start, issued) VALUES (m, 0)
    ON CONFLICT (month_start) DO UPDATE SET issued = 0;
  INSERT INTO app_settings(key, value) VALUES
    ('signup_grant_enabled', 'true'), ('signup_grant_monthly_limit', '500')
    ON CONFLICT (key) DO UPDATE SET value = excluded.value;
  IF (SELECT did_claim FROM claim_signup_grant(a, 300)) IS NOT TRUE THEN
    RAISE EXCEPTION 'first grant should fit';
  END IF;
  PERFORM claim_signup_grant(a, 300);
  IF (SELECT state FROM claim_signup_grant(b, 300)) IS DISTINCT FROM 'unclaimed' THEN
    RAISE EXCEPTION 'the remaining 200 must not consume eligibility';
  END IF;
  UPDATE profiles SET free_grant_state = 'withheld' WHERE id = b;
  IF (SELECT did_activate FROM activate_signup_grant(b, 300)) IS NOT FALSE THEN
    RAISE EXCEPTION 'purchase cannot bypass the cap';
  END IF;
  UPDATE app_settings SET value = '600' WHERE key = 'signup_grant_monthly_limit';
  UPDATE app_settings SET value = 'false' WHERE key = 'signup_grant_enabled';
  IF (SELECT state FROM activate_signup_grant(b, 300)) IS DISTINCT FROM 'withheld' THEN
    RAISE EXCEPTION 'manual pause must prevail';
  END IF;
  UPDATE app_settings SET value = 'true' WHERE key = 'signup_grant_enabled';
  IF (SELECT did_activate FROM activate_signup_grant(b, 300)) IS NOT TRUE THEN
    RAISE EXCEPTION 'the last full grant should fit';
  END IF;
  IF (SELECT issued FROM signup_credit_months WHERE month_start = m) IS DISTINCT FROM 600 THEN
    RAISE EXCEPTION 'purchase and automatic grants share one budget';
  END IF;
  RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED';
END;
$$;
ROLLBACK;
