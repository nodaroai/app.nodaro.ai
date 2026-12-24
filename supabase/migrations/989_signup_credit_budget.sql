-- Both claim_signup_grant and activate_signup_grant update the profile first
-- and return its unchanged state on a skipped UPDATE. The ledger is written
-- later, so a sum of ledger entries alone cannot enforce a concurrent cap.
CREATE TABLE IF NOT EXISTS public.signup_credit_months (
  month_start date PRIMARY KEY,
  issued bigint NOT NULL CHECK (issued >= 0)
);
ALTER TABLE public.signup_credit_months ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.signup_credit_months FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.signup_credit_months TO service_role;

CREATE OR REPLACE FUNCTION public.account_signup_credit_grant()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  month_key date := date_trunc('month', clock_timestamp() AT TIME ZONE 'Asia/Jerusalem')::date;
  added bigint := greatest(NEW.subscription_credits - OLD.subscription_credits, 0);
  cap jsonb;
  spent bigint;
BEGIN
  -- Lock the counter before checking the settings. Concurrent grants queue
  -- here and a rollback releases the reserved room in the same transaction.
  INSERT INTO public.signup_credit_months(month_start, issued)
    VALUES (month_key, 0) ON CONFLICT (month_start) DO NOTHING;
  SELECT issued INTO STRICT spent FROM public.signup_credit_months
    WHERE month_start = month_key FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.app_settings
              WHERE key = 'signup_grant_enabled' AND value <> 'true'::jsonb) THEN
    RETURN NULL;
  END IF;
  SELECT value INTO cap FROM public.app_settings WHERE key = 'signup_grant_monthly_limit';
  IF cap IS NOT NULL AND cap <> '"unlimited"'::jsonb THEN
    IF jsonb_typeof(cap) <> 'number' OR spent + greatest(NEW.subscription_credits, added) > cap::numeric THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE public.signup_credit_months SET issued = issued + added WHERE month_start = month_key;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.account_signup_credit_grant() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER account_signup_credit_grant
BEFORE UPDATE OF free_grant_state ON public.profiles
FOR EACH ROW
WHEN (OLD.free_grant_state IN ('unclaimed', 'withheld') AND NEW.free_grant_state = 'granted')
EXECUTE FUNCTION public.account_signup_credit_grant();

-- Seed the current Israel calendar month once. Refunds and take-backs never
-- replenish this budget. The counter keeps running with an unlimited cap.
WITH period AS (
  SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem') AS start_at
)
INSERT INTO public.signup_credit_months(month_start, issued)
SELECT start_at::date, COALESCE((
  SELECT SUM(amount) FROM public.credit_transactions
  WHERE source = 'signup_grant' AND amount > 0
    AND created_at >= start_at AT TIME ZONE 'Asia/Jerusalem'
    AND created_at < (start_at + interval '1 month') AT TIME ZONE 'Asia/Jerusalem'
), 0) FROM period ON CONFLICT (month_start) DO NOTHING;

NOTIFY pgrst, 'reload schema';
