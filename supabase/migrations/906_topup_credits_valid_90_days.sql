-- 906 — credits bought separately (top-up credits) are valid for 90 days,
-- no longer 12 months, from now on.
--
-- A top-up grant's expiry is written ON the grant when it is made
-- (topup_grants.expires_at, migration 314), and the daily sweep
-- (expire_topup_credits) reads each grant's own date. So this file changes
-- only the three functions that write a new grant, and nothing else:
--   - add_topup_credits            — subscription carryover into top-up
--                                    (source 'system'; also the refund's
--                                    fallback when refund_credits fails — the
--                                    regular refund writes no grant);
--   - grant_topup_credits_idempotent — a purchase (source 'purchase');
--   - admin_adjust_credits         — an admin's top-up grant (source 'admin').
-- Every one now writes `now() + interval '90 days'`.
--
-- CREDITS ALREADY BOUGHT KEEP THEIR DATE. Nothing here reads, updates or
-- deletes an existing topup_grants row, and the sweep is not replaced: a
-- grant made before this migration keeps the expiry it was given (12 months
-- from its grant) and expires on that date, never earlier
-- (supabase/tests/topup-validity-90-days.behavior.sql proves it).
--
-- The function-replacement rules of migration 314's header hold: each body
-- below is the latest one with only its interval changed (add_topup_credits
-- from 314; the other two from 725), every signature is identical (no new
-- overload), every function restates its own search_path, and its REVOKEs
-- and GRANT are restated after it. expire_topup_credits, lifetime_topup_credits
-- and the transactions ledger are not touched.

-- ============================================================
-- 1. add_topup_credits — body from migration 314
-- ============================================================
CREATE OR REPLACE FUNCTION add_topup_credits(p_user_id UUID, p_credits INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_credits <= 0 THEN
    RAISE EXCEPTION 'Credits must be positive, got %', p_credits;
  END IF;
  UPDATE profiles SET topup_credits = topup_credits + p_credits WHERE id = p_user_id;
  INSERT INTO topup_grants (user_id, amount, source, granted_at, expires_at)
  VALUES (p_user_id, p_credits, 'system', NOW(), NOW() + INTERVAL '90 days');
END;
$$;

REVOKE EXECUTE ON FUNCTION add_topup_credits(UUID, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION add_topup_credits(UUID, INTEGER) FROM authenticated, anon;

-- ============================================================
-- 2. grant_topup_credits_idempotent — body from migration 725
-- ============================================================
CREATE OR REPLACE FUNCTION public.grant_topup_credits_idempotent(
  p_user_id uuid, p_credits integer, p_stripe_transaction_id text, p_amount_usd decimal
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.transactions(user_id,stripe_transaction_id,type,amount_usd,credits_granted)
    VALUES(p_user_id,p_stripe_transaction_id,'topup',p_amount_usd,p_credits)
    ON CONFLICT (stripe_transaction_id) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_credits <= 0 THEN RAISE EXCEPTION 'Credits must be positive, got %',p_credits; END IF;

  UPDATE public.profiles SET topup_credits=topup_credits+p_credits,
    lifetime_topup_credits=coalesce(lifetime_topup_credits,0)+p_credits,last_topup_at=now()
    WHERE id=p_user_id;
  INSERT INTO public.topup_grants(user_id,amount,source,granted_at,expires_at)
    VALUES(p_user_id,p_credits,'purchase',now(),now()+interval '90 days');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.grant_topup_credits_idempotent(uuid,integer,text,decimal) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grant_topup_credits_idempotent(uuid,integer,text,decimal) TO service_role;

-- ============================================================
-- 3. admin_adjust_credits — body from migration 725
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_adjust_credits(p_user_id uuid,p_field text,p_amount integer)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_field NOT IN ('subscription_credits','topup_credits') THEN
    RAISE EXCEPTION 'admin_adjust_credits: invalid field %',p_field;
  END IF;
  IF p_field='subscription_credits' THEN
    UPDATE public.profiles SET subscription_credits=greatest(0,coalesce(subscription_credits,0)+p_amount) WHERE id=p_user_id;
  ELSE
    UPDATE public.profiles SET topup_credits=greatest(0,coalesce(topup_credits,0)+p_amount) WHERE id=p_user_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'admin_adjust_credits: user profile not found %',p_user_id; END IF;
  IF p_field='topup_credits' AND p_amount>0 THEN
    INSERT INTO public.topup_grants(user_id,amount,source,granted_at,expires_at)
      VALUES(p_user_id,p_amount,'admin',now(),now()+interval '90 days');
  END IF;
  RETURN (SELECT json_build_object('subscription_credits',subscription_credits,'topup_credits',topup_credits)
    FROM public.profiles WHERE id=p_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_adjust_credits(uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_credits(uuid,text,integer) TO service_role;
