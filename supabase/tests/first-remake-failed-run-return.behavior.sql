-- ============================================================================
-- Behavioral proof — 948_first_remake_ceiling_claim_failed_run_return.sql
--                    949_first_remake_return_under_price_ceiling.sql
-- ============================================================================
-- Runs after the full migration chain (CI: migration-behavior job), inside a
-- transaction it rolls back, through the real grant / reserve / commit /
-- metered-commit / refund RPCs. The return is decided at COMMIT (a deferred
-- constraint trigger); a transaction that rolls back never commits, so
-- `pg_temp.commit_point()` stands in for the commit: it fires the deferred
-- decisions queued so far, exactly as COMMIT would.
--   A  a covered run that fails (the cover paid nothing): every charge of it
--      back to the pools, balance as before, the run reads charged 0, the
--      offer released and still available;
--   B  a covered run that fails after the cover paid part, its last hold
--      settled METERED with an overrun: the overrun is returned too (the
--      decision runs after the settle wrote it), the cover's part stays the
--      offer's, the offer used;
--   C  a second finalize, a redelivered status write and a direct call
--      return nothing more;
--   D  with the limit at its default (3), the fourth failed first run keeps
--      what it was charged; with the setting at 0 nothing is returned;
--   E  a completed run, a cancelled run, and an account without the offer are
--      untouched;
--   F  an offer ended by the sweep's auto-end with a hold still out is never
--      returned; the sweep decides a return the end did not;
--   G  'needs_claim': an unclaimed never-paid account, which takes no cover;
--      withheld or paid reads 'not_eligible'; never paid is unchanged;
--   H  the price ceiling the API reads;
--   I  server only;
--   J  (949) only a run expected under the price ceiling is given back: the
--      expected price is the job's recorded quote read as the API reads it,
--      a covered run without a record is held to the quote of its cover, a
--      run the account paid itself without a record is not given back, and a
--      run kept for its price uses up none of the limit.
-- ============================================================================
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, got text, want text) RETURNS void AS $fn$
BEGIN
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION 'ASSERT FAILED: % — got %, want %', label, coalesce(got, '<null>'), coalesce(want, '<null>');
  END IF;
  RAISE NOTICE 'ok %', label;
END;
$fn$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.balance(p uuid) RETURNS integer AS $fn$
  SELECT COALESCE(subscription_credits, 0) + COALESCE(topup_credits, 0) FROM profiles WHERE id = p;
$fn$ LANGUAGE sql;

CREATE FUNCTION pg_temp.offer(j uuid) RETURNS text AS $fn$
  SELECT status || '/' || cover_remaining || '/' || cover_spent FROM first_remake_offers WHERE job_id = j;
$fn$ LANGUAGE sql;

CREATE FUNCTION pg_temp.returned(j uuid) RETURNS text AS $fn$
  SELECT coalesce(returned_credits::text, 'undecided') FROM first_remake_offers WHERE job_id = j;
$fn$ LANGUAGE sql;

-- What the run reads as charged: every hold the offer recorded, by the
-- server's one charge rule (511), and how many of them are not refunded.
CREATE FUNCTION pg_temp.charged(j uuid) RETURNS text AS $fn$
  SELECT coalesce(sum(usage_log_charge(u.status, u.credits_used, u.credits_charged)), 0)::text || '/' ||
         count(*) FILTER (WHERE u.status <> 'refunded')::text
    FROM first_remake_offers o JOIN usage_logs u ON u.id = ANY(o.hold_ids) WHERE o.job_id = j;
$fn$ LANGUAGE sql;

CREATE FUNCTION pg_temp.raises(p_sql text) RETURNS text AS $fn$
BEGIN
  EXECUTE p_sql;
  RETURN 'no error';
EXCEPTION WHEN OTHERS THEN
  RETURN split_part(SQLERRM, ':', 1);
END;
$fn$ LANGUAGE plpgsql;

-- The commit, for the deferred decisions: fires every one queued so far.
CREATE FUNCTION pg_temp.commit_point() RETURNS void AS $fn$
BEGIN
  SET CONSTRAINTS public.first_remake_offer_ended IMMEDIATE;
  SET CONSTRAINTS public.first_remake_offer_ended DEFERRED;
END;
$fn$ LANGUAGE plpgsql;

-- An account that never paid, with 300 free credits, and a run job of it.
CREATE FUNCTION pg_temp.account(u uuid, grant_state text DEFAULT 'granted') RETURNS void AS $fn$
BEGIN
  INSERT INTO auth.users (id, email) VALUES (u, u::text || '@example.com');
  UPDATE profiles SET subscription_credits = 300, topup_credits = 0, lifetime_topup_credits = 0,
         tier = 'free', subscription_tier = 'free', free_grant_state = grant_state WHERE id = u;
END;
$fn$ LANGUAGE plpgsql;
-- A run job records the quote it was admitted on, as the engine writes it at
-- insert; `quote` NULL is a run job with no record.
CREATE FUNCTION pg_temp.quote(expected integer, total integer DEFAULT NULL) RETURNS jsonb AS $fn$
  SELECT jsonb_build_object('v', 1, 'totalCredits', coalesce(total, expected + 40), 'expectedCredits', expected, 'breakdown', '{}'::jsonb);
$fn$ LANGUAGE sql;
CREATE FUNCTION pg_temp.job(id uuid, u uuid, kind text DEFAULT 'cast-swap', parent uuid DEFAULT NULL,
                            quote jsonb DEFAULT pg_temp.quote(250)) RETURNS uuid AS $fn$
  INSERT INTO jobs (id, user_id, status, job_type, input_data, parent_job_id)
  VALUES (id, u, 'pending', kind,
          jsonb_build_object('type', kind)
            || CASE WHEN kind = 'cast-swap' AND quote IS NOT NULL THEN jsonb_build_object('__castSwapQuote', quote) ELSE '{}'::jsonb END,
          parent)
  RETURNING id;
$fn$ LANGUAGE sql;

-- A first run the balance pays (cover 0), charged `own` on its fee, ended
-- with `final_status`, and committed. Its job records `quote` (NULL: none).
CREATE FUNCTION pg_temp.first_run(u uuid, j uuid, own integer, final_status text,
                                  quote jsonb DEFAULT pg_temp.quote(250)) RETURNS void AS $fn$
DECLARE v_fee uuid;
BEGIN
  PERFORM pg_temp.job(j, u, quote => quote);
  PERFORM grant_first_remake_cover(u, j, NULL);
  v_fee := reserve_credits(u, own, j, 'cast-swap');
  PERFORM commit_credits(v_fee, own);
  UPDATE jobs SET status = final_status WHERE id = j;
  PERFORM pg_temp.commit_point();
END;
$fn$ LANGUAGE plpgsql;

-- The default limit, whatever a deployment set.
DELETE FROM app_settings WHERE key = 'first_remake_failed_run_returns';

-- ----------------------------------- A: fails before the cover paid anything
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094801';
  j uuid := 'a0000000-0000-4000-8000-000000094801';
  p uuid := 'b0000000-0000-4000-8000-000000094801';
  v uuid := 'b0000000-0000-4000-8000-000000094811';
  v_fee uuid; v_pic uuid; v_video uuid;
BEGIN
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.job(j, u, quote => pg_temp.quote(480, 520));
  PERFORM pg_temp.job(p, u, 'generate-image', j);
  PERFORM pg_temp.job(v, u, 'generate-video', j);
  PERFORM grant_first_remake_cover(u, j, 520);
  v_fee := reserve_credits(u, 12, j, 'cast-swap');
  v_pic := reserve_credits(u, 40, p, 'gpt-image-2');
  PERFORM commit_credits(v_pic, 40);
  v_video := reserve_credits(u, 400, v, 'seedance-2-5');
  PERFORM refund_credits(v_video);
  UPDATE jobs SET status = 'failed' WHERE id = j;
  PERFORM commit_credits(v_fee, 12);
  PERFORM pg_temp.assert_eq('A ended as 684 decides: released (the cover paid nothing)', pg_temp.offer(j), 'released/0/0');
  PERFORM pg_temp.assert_eq('A before the commit: still charged, not yet decided',
    pg_temp.balance(u)::text || '/' || pg_temp.returned(j), '248/undecided');
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.assert_eq('A at the commit: everything the account paid is back', pg_temp.balance(u)::text, '300');
  PERFORM pg_temp.assert_eq('A recorded on the offer', pg_temp.returned(j), '52');
  PERFORM pg_temp.assert_eq('A the run reads charged 0, every hold refunded', pg_temp.charged(j), '0/0');
  PERFORM pg_temp.assert_eq('A one refund line per charge it gave back',
    (SELECT count(*) || '/' || sum(amount) FROM credit_transactions
      WHERE user_id = u AND source = 'refund' AND description LIKE 'First Remake on us, the run failed:%'), '2/52');
  PERFORM pg_temp.assert_eq('A marked for the credit audit',
    (SELECT string_agg(metadata->'first_remake_return'->>'credits', ',' ORDER BY credits_used) FROM usage_logs WHERE id IN (v_fee, v_pic)), '12,40');
  PERFORM pg_temp.assert_eq('A no top-up grant: a refund returns credits as if never spent',
    (SELECT count(*) FROM topup_grants WHERE user_id = u)::text, '0');
  PERFORM pg_temp.assert_eq('A the jobs read nothing charged',
    (SELECT string_agg(coalesce(credits_actual::text, 'null'), ',') FROM jobs WHERE id IN (j, p)), '0,0');
  PERFORM pg_temp.assert_eq('A the offer is still there to take', first_remake_offer_state(u), 'available');

  -- C: nothing more, however the end is told again.
  PERFORM pg_temp.assert_eq('C a second finalize', finalize_first_remake_offer(j), 'released');
  UPDATE jobs SET status = 'failed' WHERE id = j;
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.assert_eq('C a direct call: already decided',
    first_remake_return_failed_run((SELECT id FROM first_remake_offers WHERE job_id = j))->>'outcome', 'decided');
  PERFORM pg_temp.assert_eq('C nothing moved again',
    pg_temp.balance(u)::text || '/' || pg_temp.returned(j) || '/' ||
    (SELECT count(*) FROM credit_transactions WHERE user_id = u AND source = 'refund' AND description LIKE 'First Remake on us, the run failed:%'), '300/52/2');
END $$;

-- ------------- B: the cover paid part; the last hold settles metered, over
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094802';
  j uuid := 'a0000000-0000-4000-8000-000000094802';
  v uuid := 'b0000000-0000-4000-8000-000000094802';
  l uuid := 'b0000000-0000-4000-8000-000000094812';
  v_fee uuid; v_video uuid; v_met uuid; r jsonb;
BEGIN
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.job(j, u, quote => pg_temp.quote(480, 520));
  PERFORM pg_temp.job(v, u, 'generate-video', j);
  PERFORM pg_temp.job(l, u, 'llm-chat', j);
  PERFORM grant_first_remake_cover(u, j, 520);
  v_fee := reserve_credits(u, 12, j, 'cast-swap');
  v_video := reserve_credits(u, 400, v, 'seedance-2-5');
  PERFORM commit_credits(v_video, 400);
  v_met := reserve_credits(u, 100, l, 'llm-chat:gpt');
  PERFORM pg_temp.assert_eq('B own 288 then 112 + 100 of the cover', pg_temp.balance(u)::text || '/' || pg_temp.offer(j), '0/in_use/8/112');
  -- Credits that arrive while the run goes (an admin's, say): the overrun takes them.
  UPDATE profiles SET subscription_credits = 25 WHERE id = u;
  UPDATE jobs SET status = 'failed' WHERE id = j;
  PERFORM commit_credits(v_fee, 12);
  r := commit_credits_metered(v_met, 160);
  PERFORM pg_temp.assert_eq('B the overrun took the 25 after the offer ended',
    (r->>'collected_over_hold') || '/' || pg_temp.balance(u) || '/' || pg_temp.offer(j), '25/0/used/0/212');
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.assert_eq('B the run cost the account nothing: 300 + the 25 that arrived', pg_temp.balance(u)::text, '325');
  PERFORM pg_temp.assert_eq('B the metered charge returned whole, its overrun included',
    (SELECT status || '/' || credits_charged || '/' || (metadata->'first_remake_return'->>'credits') FROM usage_logs WHERE id = v_met), 'refunded/125/25');
  PERFORM pg_temp.assert_eq('B recorded', pg_temp.returned(j), '325');
  PERFORM pg_temp.assert_eq('B the run reads charged 0', pg_temp.charged(j), '0/0');
  PERFORM pg_temp.assert_eq('B the cover''s part stays the offer''s: used, its ledger line kept',
    pg_temp.offer(j) || '/' || first_remake_offer_state(u) || '/' ||
    (SELECT amount FROM credit_transactions WHERE user_id = u AND source = 'first_remake_cover'), 'used/0/212/used/212');
END $$;

-- ------------------------------------------------- D: the limit, and off
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094803';
  u0 uuid := '00000000-0000-4000-8000-000000094804';
BEGIN
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.assert_eq('D the default limit', first_remake_failed_run_return_limit()::text, '3');
  PERFORM pg_temp.first_run(u, 'a0000000-0000-4000-8000-000000094831', 40, 'failed');
  PERFORM pg_temp.first_run(u, 'a0000000-0000-4000-8000-000000094832', 40, 'failed');
  PERFORM pg_temp.first_run(u, 'a0000000-0000-4000-8000-000000094833', 40, 'failed');
  PERFORM pg_temp.assert_eq('D three failed first runs, each given back', pg_temp.balance(u)::text || '/' ||
    (SELECT count(*) FROM first_remake_offers WHERE user_id = u AND returned_credits = 40), '300/3');
  PERFORM pg_temp.first_run(u, 'a0000000-0000-4000-8000-000000094834', 40, 'failed');
  PERFORM pg_temp.assert_eq('D the fourth keeps what it was charged',
    pg_temp.balance(u)::text || '/' || pg_temp.returned('a0000000-0000-4000-8000-000000094834'), '260/0');
  PERFORM pg_temp.assert_eq('D its offer released as before', pg_temp.offer('a0000000-0000-4000-8000-000000094834'), 'released/0/0');

  INSERT INTO app_settings (key, value) VALUES ('first_remake_failed_run_returns', '0'::jsonb);
  PERFORM pg_temp.account(u0);
  PERFORM pg_temp.first_run(u0, 'a0000000-0000-4000-8000-000000094841', 40, 'failed');
  PERFORM pg_temp.assert_eq('D a setting of 0: nothing returned',
    pg_temp.balance(u0)::text || '/' || pg_temp.returned('a0000000-0000-4000-8000-000000094841'), '260/0');
  UPDATE app_settings SET value = '"5"'::jsonb WHERE key = 'first_remake_failed_run_returns';
  PERFORM pg_temp.assert_eq('D a numeric string is read', first_remake_failed_run_return_limit()::text, '5');
  UPDATE app_settings SET value = '-1'::jsonb WHERE key = 'first_remake_failed_run_returns';
  PERFORM pg_temp.assert_eq('D a value that is no whole number 0–1000 is the default', first_remake_failed_run_return_limit()::text, '3');
  DELETE FROM app_settings WHERE key = 'first_remake_failed_run_returns';
END $$;

-- ------------------------- E: completed, cancelled, an account without it
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094805';
  uc uuid := '00000000-0000-4000-8000-000000094806';
  up uuid := '00000000-0000-4000-8000-000000094807';
BEGIN
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.first_run(u, 'a0000000-0000-4000-8000-000000094851', 40, 'completed');
  PERFORM pg_temp.assert_eq('E a completed run: charged, used, decided with nothing',
    pg_temp.balance(u)::text || '/' || pg_temp.offer('a0000000-0000-4000-8000-000000094851') || '/' || pg_temp.returned('a0000000-0000-4000-8000-000000094851'),
    '260/used/0/0/0');

  PERFORM pg_temp.account(uc);
  PERFORM pg_temp.first_run(uc, 'a0000000-0000-4000-8000-000000094861', 40, 'cancelled');
  PERFORM pg_temp.assert_eq('E a cancelled run keeps what its steps cost',
    pg_temp.balance(uc)::text || '/' || pg_temp.offer('a0000000-0000-4000-8000-000000094861') || '/' || pg_temp.returned('a0000000-0000-4000-8000-000000094861'),
    '260/released/0/0/0');

  PERFORM pg_temp.account(up);
  UPDATE profiles SET lifetime_topup_credits = 100 WHERE id = up;
  PERFORM pg_temp.first_run(up, 'a0000000-0000-4000-8000-000000094871', 40, 'failed');
  PERFORM pg_temp.assert_eq('E an account without the offer: no offer, nothing returned',
    pg_temp.balance(up)::text || '/' || (SELECT count(*) FROM first_remake_offers WHERE user_id = up), '260/0');
END $$;

-- ------------------------------ F: the auto-end, and the sweep's backstop
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094808';
  j uuid := 'a0000000-0000-4000-8000-000000094808';
  c uuid := 'b0000000-0000-4000-8000-000000094808';
  us uuid := '00000000-0000-4000-8000-000000094809';
  js uuid := 'a0000000-0000-4000-8000-000000094809';
  v uuid; v_fee uuid;
BEGIN
  -- A run failed with a hold still out, ended by the sweep 24 hours later.
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.job(j, u, quote => pg_temp.quote(480, 520));
  PERFORM pg_temp.job(c, u, 'generate-video', j);
  PERFORM grant_first_remake_cover(u, j, 520);
  v_fee := reserve_credits(u, 12, j, 'cast-swap');
  PERFORM commit_credits(v_fee, 12);
  v := reserve_credits(u, 400, c, 'seedance-2-5');
  UPDATE jobs SET status = 'failed' WHERE id = j;
  UPDATE first_remake_offers SET run_ended_at = now() - interval '25 hours' WHERE job_id = j;
  PERFORM count(*) FROM sweep_first_remake_offers();
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.assert_eq('F an auto-ended run with a hold out: never returned',
    pg_temp.offer(j) || '/' || pg_temp.returned(j) || '/' || pg_temp.balance(u), 'used/0/0/0/0');

  -- An end whose decision never ran (it raised at the commit, say): the sweep decides it.
  PERFORM pg_temp.account(us);
  PERFORM pg_temp.job(js, us);
  PERFORM grant_first_remake_cover(us, js, NULL);
  v_fee := reserve_credits(us, 40, js, 'cast-swap');
  PERFORM commit_credits(v_fee, 40);
  UPDATE jobs SET status = 'failed' WHERE id = js;
  PERFORM pg_temp.assert_eq('F ended, not yet decided', pg_temp.offer(js) || '/' || pg_temp.returned(js), 'released/0/0/undecided');
  PERFORM count(*) FROM sweep_first_remake_offers();
  PERFORM pg_temp.assert_eq('F the sweep decided it', pg_temp.balance(us)::text || '/' || pg_temp.returned(js), '300/40');
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.assert_eq('F and the commit adds nothing', pg_temp.balance(us)::text || '/' || pg_temp.returned(js), '300/40');
END $$;

-- ------------------------------------------------------- G: needs_claim
DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094810';
  uw uuid := '00000000-0000-4000-8000-000000094820';
  ub uuid := '00000000-0000-4000-8000-000000094830';
  j uuid := 'a0000000-0000-4000-8000-000000094810';
  j2 uuid := 'a0000000-0000-4000-8000-000000094820';
BEGIN
  PERFORM pg_temp.account(u, 'unclaimed');
  PERFORM pg_temp.assert_eq('G an unclaimed never-paid account', first_remake_offer_state(u), 'needs_claim');
  PERFORM pg_temp.assert_eq('G its status', first_remake_offer_status(u)->>'state', 'needs_claim');
  PERFORM pg_temp.assert_eq('G never paid is unchanged: the grant is not made', first_remake_never_paid(u)::text, 'false');
  PERFORM pg_temp.job(j, u);
  PERFORM pg_temp.job(j2, u);
  PERFORM pg_temp.assert_eq('G it takes no cover',
    pg_temp.raises($q$SELECT grant_first_remake_cover('00000000-0000-4000-8000-000000094810', 'a0000000-0000-4000-8000-000000094810', 520)$q$),
    'FIRST_REMAKE_UNAVAILABLE');
  PERFORM pg_temp.assert_eq('G and a run it pays takes nothing',
    grant_first_remake_cover(u, j2, NULL)::text || '/' || (SELECT count(*) FROM first_remake_offers WHERE user_id = u), '0/0');
  UPDATE profiles SET free_grant_state = 'granted' WHERE id = u;
  PERFORM pg_temp.assert_eq('G once claimed: available', first_remake_offer_state(u), 'available');

  PERFORM pg_temp.account(uw, 'withheld');
  PERFORM pg_temp.assert_eq('G withheld: not eligible', first_remake_offer_state(uw), 'not_eligible');
  PERFORM pg_temp.account(ub, 'unclaimed');
  INSERT INTO credit_transactions (user_id, amount, credit_type, source, description, balance_after)
    VALUES (ub, 500, 'topup', 'one_time_purchase', 'a pack', 800);
  PERFORM pg_temp.assert_eq('G unclaimed but a purchase on record: not eligible', first_remake_offer_state(ub), 'not_eligible');
END $$;

-- ----------------------------------------------------- H: the price ceiling
SELECT pg_temp.assert_eq('H the ceiling', first_remake_price_ceiling()::text, '800');
SELECT pg_temp.assert_eq('H the status carries it',
  (first_remake_offer_status('00000000-0000-4000-8000-000000094801')->>'price_ceiling'), '800');

-- ----------------------------------------------------------- I: server only
SELECT pg_temp.assert_eq('I the return and the limit are server only',
  (has_function_privilege('authenticated', 'public.first_remake_return_failed_run(uuid)', 'EXECUTE')
   OR has_function_privilege('anon', 'public.first_remake_return_failed_run(uuid)', 'EXECUTE')
   OR has_function_privilege('authenticated', 'public.first_remake_failed_run_return_limit()', 'EXECUTE')
   OR has_function_privilege('authenticated', 'public.first_remake_no_purchase(uuid)', 'EXECUTE')
   OR has_function_privilege('anon', 'public.first_remake_offer_status(uuid)', 'EXECUTE'))::text, 'false');

-- ------------------------------ J: only a run expected under the ceiling
-- What the return answered for the run `j` (a direct call after the commit
-- reads 'decided'; these ask before it, so the commit then adds nothing).
CREATE FUNCTION pg_temp.decide(j uuid) RETURNS jsonb AS $fn$
  SELECT first_remake_return_failed_run((SELECT id FROM first_remake_offers WHERE job_id = j));
$fn$ LANGUAGE sql;
-- A first run the balance pays, charged `own`, failed, and decided by a
-- direct call: outcome / what it gave back / the expected price it read.
CREATE FUNCTION pg_temp.failed_own_run(u uuid, j uuid, own integer, quote jsonb) RETURNS text AS $fn$
DECLARE v_fee uuid; r jsonb;
BEGIN
  PERFORM pg_temp.job(j, u, quote => quote);
  PERFORM grant_first_remake_cover(u, j, NULL);
  v_fee := reserve_credits(u, own, j, 'cast-swap');
  PERFORM commit_credits(v_fee, own);
  UPDATE jobs SET status = 'failed' WHERE id = j;
  r := pg_temp.decide(j);
  PERFORM pg_temp.commit_point();
  RETURN (r->>'outcome') || '/' || (r->>'credits') || '/' || coalesce(r->>'expected_credits', 'null');
END;
$fn$ LANGUAGE plpgsql;

DO $$
DECLARE
  u uuid := '00000000-0000-4000-8000-000000094901';
  ub uuid := '00000000-0000-4000-8000-000000094902';
  uc uuid := '00000000-0000-4000-8000-000000094903';
  ul uuid := '00000000-0000-4000-8000-000000094904';
  jc uuid := 'a0000000-0000-4000-8000-000000094931';
  jv uuid := 'a0000000-0000-4000-8000-000000094932';
  v_fee uuid;
BEGIN
  -- The expected price, read as the API reads the record.
  PERFORM pg_temp.account(u);
  PERFORM pg_temp.assert_eq('J the ceiling these are held to', first_remake_price_ceiling()::text, '800');
  PERFORM pg_temp.assert_eq('J just under the ceiling: given back',
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094901', 40, pg_temp.quote(799, 1200)) || '/' || pg_temp.balance(u), 'returned/40/799/300');
  PERFORM pg_temp.assert_eq('J exactly at the ceiling: kept',
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094902', 40, pg_temp.quote(800, 1200)) || '/' || pg_temp.balance(u), 'over_ceiling/0/800/260');
  PERFORM pg_temp.assert_eq('J kept, decided once, its offer released as 684 decides and still there to take',
    pg_temp.returned('a0000000-0000-4000-8000-000000094902') || '/' || pg_temp.offer('a0000000-0000-4000-8000-000000094902') || '/' ||
    (pg_temp.decide('a0000000-0000-4000-8000-000000094902')->>'outcome') || '/' || first_remake_offer_state(u), '0/released/0/0/decided/available');
  PERFORM pg_temp.assert_eq('J kept: its charge stands, no refund line',
    pg_temp.charged('a0000000-0000-4000-8000-000000094902') || '/' ||
    (SELECT count(*) FROM credit_transactions WHERE user_id = u AND source = 'refund' AND description LIKE 'First Remake on us, the run failed:%'), '40/1/1');
  PERFORM pg_temp.assert_eq('J no expected price on the record: its total stands in, under',
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094903', 40, '{"v":1,"totalCredits":600,"breakdown":{}}'::jsonb), 'returned/40/600');
  PERFORM pg_temp.assert_eq('J and over',
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094904', 40, '{"v":1,"totalCredits":900,"breakdown":{}}'::jsonb), 'over_ceiling/0/900');
  PERFORM pg_temp.assert_eq('J an expected price that is no number of 0 or more is not read: the total stands in',
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094905', 40, '{"v":1,"totalCredits":900,"expectedCredits":"100"}'::jsonb) || ' ' ||
    pg_temp.failed_own_run(u, 'a0000000-0000-4000-8000-000000094906', 40, '{"v":1,"totalCredits":900,"expectedCredits":-5}'::jsonb), 'over_ceiling/0/900 over_ceiling/0/900');
  PERFORM pg_temp.assert_eq('J the expected price is read, not the hold above it',
    first_remake_run_expected_credits('a0000000-0000-4000-8000-000000094901')::text, '799');

  -- A run the account paid itself, with no readable record: not given back.
  PERFORM pg_temp.account(ub);
  PERFORM pg_temp.assert_eq('J no record at all',
    pg_temp.failed_own_run(ub, 'a0000000-0000-4000-8000-000000094911', 40, NULL) || '/' || pg_temp.balance(ub), 'price_unknown/0/null/260');
  PERFORM pg_temp.assert_eq('J a record of another version is none',
    pg_temp.failed_own_run(ub, 'a0000000-0000-4000-8000-000000094912', 40, '{"v":2,"totalCredits":100,"expectedCredits":100}'::jsonb), 'price_unknown/0/null');
  PERFORM pg_temp.assert_eq('J nor is one without a total, or with a version that is no number',
    pg_temp.failed_own_run(ub, 'a0000000-0000-4000-8000-000000094913', 40, '{"v":1,"expectedCredits":100}'::jsonb) || ' ' ||
    pg_temp.failed_own_run(ub, 'a0000000-0000-4000-8000-000000094914', 40, '{"v":"1","totalCredits":100}'::jsonb) || ' ' ||
    pg_temp.failed_own_run(ub, 'a0000000-0000-4000-8000-000000094915', 40, '"a string"'::jsonb), 'price_unknown/0/null price_unknown/0/null price_unknown/0/null');
  PERFORM pg_temp.assert_eq('J a job that is gone has no price',
    coalesce(first_remake_run_expected_credits('a0000000-0000-4000-8000-0000000949ff')::text, 'null') || '/' ||
    coalesce(first_remake_run_expected_credits(NULL)::text, 'null'), 'null/null');

  -- A run the offer covered: without a record it is held to the quote its
  -- cover was sized from; with one, to the record.
  PERFORM pg_temp.account(uc);
  PERFORM pg_temp.job(jc, uc, quote => NULL);
  PERFORM grant_first_remake_cover(uc, jc, 520);
  v_fee := reserve_credits(uc, 12, jc, 'cast-swap');
  PERFORM commit_credits(v_fee, 12);
  UPDATE jobs SET status = 'failed' WHERE id = jc;
  PERFORM pg_temp.assert_eq('J a covered run with no record: its cover''s quote, given back',
    (SELECT (r->>'outcome') || '/' || (r->>'credits') || '/' || (r->>'expected_credits') FROM pg_temp.decide(jc) r) || '/' || pg_temp.balance(uc), 'returned/12/520/300');
  PERFORM pg_temp.commit_point();
  PERFORM pg_temp.job(jv, uc, quote => pg_temp.quote(820, 900));
  PERFORM grant_first_remake_cover(uc, jv, 900);
  v_fee := reserve_credits(uc, 12, jv, 'cast-swap');
  PERFORM commit_credits(v_fee, 12);
  UPDATE jobs SET status = 'failed' WHERE id = jv;
  PERFORM pg_temp.assert_eq('J a covered run whose record reads at or above the ceiling: kept',
    (SELECT (r->>'outcome') || '/' || (r->>'credits') || '/' || (r->>'expected_credits') FROM pg_temp.decide(jv) r) || '/' || pg_temp.balance(uc), 'over_ceiling/0/820/288');
  PERFORM pg_temp.commit_point();

  -- A run kept for its price uses up none of the limit.
  PERFORM pg_temp.account(ul);
  UPDATE profiles SET subscription_credits = 3000 WHERE id = ul;
  PERFORM pg_temp.assert_eq('J a large first run its own credits paid, failed: kept',
    pg_temp.failed_own_run(ul, 'a0000000-0000-4000-8000-000000094941', 2000, pg_temp.quote(2400)) || '/' || pg_temp.balance(ul), 'over_ceiling/0/2400/1000');
  PERFORM pg_temp.first_run(ul, 'a0000000-0000-4000-8000-000000094942', 40, 'failed');
  PERFORM pg_temp.first_run(ul, 'a0000000-0000-4000-8000-000000094943', 40, 'failed');
  PERFORM pg_temp.first_run(ul, 'a0000000-0000-4000-8000-000000094944', 40, 'failed');
  PERFORM pg_temp.assert_eq('J the three after it are each given back', pg_temp.balance(ul)::text || '/' ||
    (SELECT count(*) FROM first_remake_offers WHERE user_id = ul AND returned_credits = 40), '1000/3');
  PERFORM pg_temp.first_run(ul, 'a0000000-0000-4000-8000-000000094945', 40, 'failed');
  PERFORM pg_temp.assert_eq('J and the limit holds from there', pg_temp.balance(ul)::text, '960');
END $$;

SELECT pg_temp.assert_eq('J the price read is server only',
  (has_function_privilege('authenticated', 'public.first_remake_run_expected_credits(uuid)', 'EXECUTE')
   OR has_function_privilege('anon', 'public.first_remake_run_expected_credits(uuid)', 'EXECUTE'))::text, 'false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;

ROLLBACK;
