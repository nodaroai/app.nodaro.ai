-- 907 — a creator's earnings are top-up grants with no expiry date.
--
-- WHY. process_app_monetization (604) adds a creator's earnings to
-- topup_credits and writes no topup_grants row. The expiry sweep
-- (expire_topup_credits, migration 314) reads what was spent as
--   SUM(grants.amount) - SUM(grants.expired_amount) - topup_credits,
-- so earnings held in the balance with no grant hid spending: what a creator
-- spent was counted against the earnings first, and credits the creator
-- bought could expire while the earnings stayed. From here every earning is a
-- grant of its own with no expiry date (expires_at 'infinity', source
-- 'earnings'): the spending the sweep reads includes it, and the earnings
-- still never expire. (Migration 908 then counts spending against the grants
-- that expire soonest first, so a grant with no expiry date is counted last.)
--
--   1. A trigger on credit_transactions writes the grant. Every version of
--      process_app_monetization (083 to 604) writes one ledger row for each
--      earning it credits (source 'app_earnings', credit_type 'topup', the
--      amount credited), in the same transaction as the balance credit.
--      Hooking that row, not the function, covers every way an earning is
--      credited, now or later, including a call already running the earlier
--      function body while this file applies: creating the trigger waits for
--      the writes to credit_transactions in flight, and every write after it
--      fires it. The trigger is created first, then the backfill reads, so no
--      earning falls between the two.
--   2. The source 'earnings' joins the sources a grant may have.
--   3. Earnings already credited get one grant per account, with no expiry
--      date: the sum of the account's earnings records (app_earnings
--      .total_earned, what each run credited it) written after top-up grants
--      began. Top-up grants began with migration 314's 'grandfather' grants,
--      all written at one instant, which already hold every top-up balance of
--      that moment, earnings before it included; earnings after it had no
--      grant. The grant is dated at the account's latest such earning. A database
--      with no grandfather grant gives no start: nothing is backfilled there
--      and a notice says so, never a guess (a fresh database has nothing to
--      backfill). An account that already has an 'earnings' grant is skipped,
--      so the file can run again without adding a second one.
--
-- NO CREDIT EXPIRES EARLIER THAN IT WOULD HAVE. A grant with no expiry date
-- adds its amount to what the sweep reads as spent and is never due itself.
-- Whatever its place in the order the sweep counts spending in, every due
-- grant's unspent remainder stays the same or shrinks: the change can only
-- keep credits that would have expired (supabase/tests/topup-earnings-grants
-- .behavior.sql proves it).
--
-- Locks: SHARE ROW EXCLUSIVE on credit_transactions (a trigger is attached)
-- and ACCESS EXCLUSIVE on topup_grants (its check is replaced), held until
-- the file commits; the backfill reads app_earnings through its creator
-- index. Writes to the two tables wait, reads do not. The lock_timeout bounds
-- the wait behind a long writer: a failed migration is simply run again,
-- never writes queued behind it.
SET LOCAL lock_timeout = '2s';

-- ============================================================
-- 1. Every earning credited writes its grant
-- ============================================================
CREATE OR REPLACE FUNCTION public.record_earnings_topup_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.topup_grants(user_id,amount,source,granted_at,expires_at)
    VALUES(NEW.user_id,NEW.amount,'earnings',coalesce(NEW.created_at,now()),'infinity');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_earnings_topup_grant() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE TRIGGER record_earnings_topup_grant AFTER INSERT ON public.credit_transactions
  FOR EACH ROW WHEN (NEW.source = 'app_earnings' AND NEW.credit_type = 'topup' AND NEW.amount > 0)
  EXECUTE FUNCTION public.record_earnings_topup_grant();

-- ============================================================
-- 2. 'earnings' is a grant source
-- ============================================================
ALTER TABLE public.topup_grants DROP CONSTRAINT IF EXISTS topup_grants_source_check;
ALTER TABLE public.topup_grants ADD CONSTRAINT topup_grants_source_check
  CHECK (source IN ('purchase', 'system', 'admin', 'grandfather', 'earnings'));

-- ============================================================
-- 3. Earnings credited since top-up grants began: one grant per account
-- ============================================================
DO $$
DECLARE
  v_start timestamptz;
  v_accounts integer;
BEGIN
  SELECT min(granted_at) INTO v_start FROM public.topup_grants WHERE source = 'grandfather';
  IF v_start IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.app_earnings WHERE total_earned > 0) THEN
      RAISE NOTICE '907: earnings exist but no grandfather grant marks when top-up grants began, so none was backfilled';
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.topup_grants(user_id,amount,source,granted_at,expires_at)
  SELECT e.creator_id, sum(e.total_earned), 'earnings', max(e.created_at), 'infinity'
    FROM public.app_earnings AS e
    JOIN public.profiles AS p ON p.id = e.creator_id
   WHERE e.total_earned > 0
     AND e.created_at > v_start
     AND NOT EXISTS (SELECT 1 FROM public.topup_grants AS g WHERE g.user_id = e.creator_id AND g.source = 'earnings')
   GROUP BY e.creator_id;
  GET DIAGNOSTICS v_accounts = ROW_COUNT;
  RAISE NOTICE '907: % account(s) given a grant for the earnings credited since %', v_accounts, v_start;
END $$;
