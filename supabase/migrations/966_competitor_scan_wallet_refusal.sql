-- 966: what a deployment's external wallet said when it declined a scan.
--
-- A tracked brand's (or topic's) row tells why its last scan, or its
-- scheduled start, fell short in `last_scan_error`, a plain line. When the
-- scan was declined by a deployment's external wallet, that wallet may say
-- why (`reason`) and offer a next step at its own link (`offer`,
-- `actionUrl`): the same words a declined call's 402 `external_wallet_denied`
-- carries. They are kept here, beside the line, so the page can tell them
-- and offer the step after the person comes back.
--
-- The words belong to the line they were written with: a write that changes
-- `last_scan_error` without writing this column clears it, so a later line
-- (a scan that ran, another failure) is never shown beside an older
-- wallet's words. A trigger cannot tell a column left out of a write from one
-- written again unchanged: words beside a new line are kept only when they
-- differ from the old ones, so a writer stores words that name their line.

ALTER TABLE public.tracked_competitors
  ADD COLUMN IF NOT EXISTS last_scan_wallet_refusal JSONB
    CHECK (last_scan_wallet_refusal IS NULL OR jsonb_typeof(last_scan_wallet_refusal) = 'object');

CREATE OR REPLACE FUNCTION public.tracked_competitors_wallet_refusal_follows_line()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.last_scan_error IS DISTINCT FROM OLD.last_scan_error
     AND NEW.last_scan_wallet_refusal IS NOT DISTINCT FROM OLD.last_scan_wallet_refusal THEN
    NEW.last_scan_wallet_refusal := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tracked_competitors_wallet_refusal_follows_line() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tracked_competitors_wallet_refusal_follows_line ON public.tracked_competitors;
CREATE TRIGGER tracked_competitors_wallet_refusal_follows_line
  BEFORE UPDATE ON public.tracked_competitors
  FOR EACH ROW
  EXECUTE FUNCTION public.tracked_competitors_wallet_refusal_follows_line();
