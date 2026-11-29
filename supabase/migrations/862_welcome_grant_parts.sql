-- The welcome credits in two parts (decided 2026-11-29): one for a yes to
-- product emails, one for a yes to measurement cookies, each paid once and
-- each on its own, so an account that answered one may answer the other later.
--
-- A row here is one answered part. An account granted before this (or through
-- the extension) holds its whole grant and has no row: it is never offered a
-- part. Withdrawing a consent later removes nothing: a part once paid stays.
--
-- Off until an admin sets app_settings.welcome_offer_split_enabled = true:
-- until then nothing calls this function and claim_signup_grant decides the
-- whole grant exactly as before.
--
-- Server only: RLS on, no policy, no privilege for the client roles.

CREATE TABLE IF NOT EXISTS public.welcome_grant_parts (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  part       text        NOT NULL CHECK (part IN ('email', 'measurement')),
  credits    integer     NOT NULL CHECK (credits > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, part)
);

ALTER TABLE public.welcome_grant_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.welcome_grant_parts FROM PUBLIC;
REVOKE ALL ON TABLE public.welcome_grant_parts FROM anon;
REVOKE ALL ON TABLE public.welcome_grant_parts FROM authenticated;
GRANT ALL ON TABLE public.welcome_grant_parts TO service_role;

-- Claims the named parts the account has consented to and was not paid yet.
--
-- The consent is read here, inside the transaction, not only by the caller.
-- The profile row is locked first, so two claims at once pay each part once.
--   unclaimed            the abuse gate's answer decides (p_withhold); the
--                        grant tops the balance up, never resets it
--   granted, with parts  the remaining part is added to the balance
--   withheld, with parts the part is recorded and paid by the activation
--   anything else        nothing moves
CREATE OR REPLACE FUNCTION public.claim_welcome_parts(
  p_user_id uuid,
  p_parts text[],
  p_part_credits integer,
  p_withhold boolean DEFAULT false
)
RETURNS TABLE (did_claim boolean, old_credits integer, new_credits integer, state text, added text[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_open text[];
  v_amount integer;
BEGIN
  IF p_part_credits IS NULL OR p_part_credits <= 0 THEN
    RAISE EXCEPTION 'claim_welcome_parts: credits must be positive';
  END IF;

  SELECT p.subscription_credits, p.free_grant_state
    INTO old_credits, state
    FROM public.profiles AS p
   WHERE p.id = p_user_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  did_claim := false;
  new_credits := old_credits;
  added := '{}';

  IF state = 'unclaimed'
     OR (state IN ('granted', 'withheld')
         AND EXISTS (SELECT 1 FROM public.welcome_grant_parts w WHERE w.user_id = p_user_id)) THEN
    v_open := ARRAY(
      SELECT DISTINCT asked.part
        FROM unnest(p_parts) AS asked(part)
       WHERE asked.part IN ('email', 'measurement')
         AND EXISTS (
           SELECT 1 FROM public.user_consents c
            WHERE c.user_id = p_user_id
              AND c.status = 'granted'
              AND c.kind = CASE asked.part WHEN 'email' THEN 'marketing_email' ELSE 'measurement_cookies' END)
         AND NOT EXISTS (
           SELECT 1 FROM public.welcome_grant_parts w
            WHERE w.user_id = p_user_id AND w.part = asked.part)
       ORDER BY asked.part);
  ELSE
    v_open := '{}';
  END IF;

  IF cardinality(v_open) = 0 THEN
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.welcome_grant_parts (user_id, part, credits)
  SELECT p_user_id, o.part, p_part_credits FROM unnest(v_open) AS o(part);
  added := v_open;
  v_amount := cardinality(v_open) * p_part_credits;

  IF state = 'unclaimed' AND p_withhold THEN
    state := 'withheld';
  ELSIF state = 'unclaimed' THEN
    state := 'granted';
    new_credits := GREATEST(old_credits, v_amount);
    did_claim := true;
  ELSIF state = 'granted' THEN
    new_credits := old_credits + v_amount;
    did_claim := true;
  END IF;

  UPDATE public.profiles AS p
     SET free_grant_state = claim_welcome_parts.state,
         subscription_credits = claim_welcome_parts.new_credits
   WHERE p.id = p_user_id;

  RETURN NEXT;
  RETURN;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_welcome_parts(uuid, text[], integer, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.claim_welcome_parts(uuid, text[], integer, boolean) FROM anon;
REVOKE EXECUTE ON FUNCTION public.claim_welcome_parts(uuid, text[], integer, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_welcome_parts(uuid, text[], integer, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
