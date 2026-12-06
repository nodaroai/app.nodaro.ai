-- 908 — the expiry sweep counts what was spent against the credits that
-- expire soonest.
--
-- WHY. expire_topup_credits (migration 314) reads what was spent as
--   SUM(grants.amount) - SUM(grants.expired_amount) - topup_credits
-- and attributes it to the grants oldest first (by granted_at). That was
-- right while every grant lasted 12 months: the oldest grant was always the
-- one to expire first. Since 906 a new grant lasts 90 days and an earlier one
-- keeps its 12 months, and since 907 a creator's earnings are grants with no
-- expiry date. Oldest first then counts spending against a 12-month grant and
-- leaves a newer 90-day grant untouched, so it expires though the customer
-- spent as much: 5,000 credits bought for 12 months, 1,000 more for 90 days,
-- 1,000 spent before the 90 days end, and the 1,000 expired.
--
-- From here spending is attributed to the grant that expires soonest first
-- (expires_at, then granted_at, then id): the credits about to expire are the
-- ones counted as spent, and a grant with no expiry date ('infinity', a
-- creator's earnings) is counted last. In the example nothing expires and
-- 5,000 remain.
--
-- NOTHING EARLIER CHANGES. Only the order of the loop below changes; no
-- grant's date, amount or expired_amount is written here. Before 906 every
-- grant expired 12 months after it was granted, so the two orders are the
-- same order and every sweep already run would have expired exactly what it
-- did: the change acts only on grants of different lengths, which 906 and
-- 907 introduce.
--
-- The rules of migration 314's header hold: the body is 314's with only its
-- ORDER BY changed, the signature is identical, the function restates its
-- search_path, its REVOKEs are restated after it, and it still never touches
-- lifetime_topup_credits or the transactions ledger.

CREATE OR REPLACE FUNCTION expire_topup_credits(p_user_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_topup INTEGER;
  v_granted_total INTEGER;
  v_expired_prior INTEGER;
  v_consumed INTEGER;
  v_total_expired INTEGER := 0;
  v_alloc INTEGER;
  v_live INTEGER;
  v_expire INTEGER;
  g RECORD;
BEGIN
  -- Lock the profile row so a concurrent spend can't land between the
  -- consumption computation and the balance decrement (same discipline as
  -- deduct_credits).
  SELECT COALESCE(topup_credits, 0) INTO v_topup
    FROM profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(expired_amount), 0)
    INTO v_granted_total, v_expired_prior
    FROM topup_grants WHERE user_id = p_user_id;

  -- What the user has spent out of the topup pool, total, attributed to the
  -- grants that expire soonest first.
  v_consumed := GREATEST(0, v_granted_total - v_expired_prior - v_topup);

  FOR g IN
    SELECT id, amount, expired_amount, expires_at
      FROM topup_grants
     WHERE user_id = p_user_id AND expired_amount < amount
     ORDER BY expires_at ASC, granted_at ASC, id ASC
     FOR UPDATE
  LOOP
    v_live := g.amount - g.expired_amount;
    v_alloc := LEAST(v_consumed, v_live);   -- consumption covers the soonest-expiring first
    v_consumed := v_consumed - v_alloc;

    IF g.expires_at <= NOW() THEN
      v_expire := v_live - v_alloc;         -- unconsumed remainder of a due grant
      IF v_expire > 0 THEN
        UPDATE topup_grants
           SET expired_amount = expired_amount + v_expire
         WHERE id = g.id;
        v_total_expired := v_total_expired + v_expire;
      END IF;
    END IF;
  END LOOP;

  IF v_total_expired > 0 THEN
    UPDATE profiles
       SET topup_credits = GREATEST(0, COALESCE(topup_credits, 0) - v_total_expired)
     WHERE id = p_user_id;
  END IF;

  RETURN v_total_expired;
END;
$$;

REVOKE EXECUTE ON FUNCTION expire_topup_credits(UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION expire_topup_credits(UUID) FROM authenticated, anon;
