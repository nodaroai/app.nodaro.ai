-- Apply the subscription default in the same row write as the grant. A
-- redelivered grant sees the actual previous tier, even after a concurrent
-- opt-in. Run before trg_stamp_outputs_public_since (713).
CREATE OR REPLACE FUNCTION public.default_subscriber_privacy()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  paid CONSTANT text[] := ARRAY['basic','starter','standard','pro','business'];
BEGIN
  IF coalesce(NEW.tier, NEW.subscription_tier, 'free') = ANY(paid) THEN
    IF TG_OP = 'INSERT' OR NOT (coalesce(OLD.tier, OLD.subscription_tier, 'free') = ANY(paid)) THEN
      NEW.public_outputs := false;
    ELSE
      -- A paid switch is never an instruction to publish, even from
      -- a previous server version downgrading to Basic.
      NEW.public_outputs := OLD.public_outputs;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.default_subscriber_privacy() FROM PUBLIC, anon, authenticated;

-- Creating the trigger and backfilling once are atomic. Replaying the
-- migration must preserve later choices and the current reporting period.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.profiles'::regclass
                 AND tgname = 'trg_default_subscriber_privacy') THEN
    CREATE OR REPLACE TRIGGER trg_default_subscriber_privacy
      BEFORE INSERT OR UPDATE OF tier, subscription_tier ON public.profiles
      FOR EACH ROW EXECUTE FUNCTION public.default_subscriber_privacy();

    -- Unlike an explicit make_outputs_private request, leave past jobs alone.
    UPDATE public.profiles SET public_outputs = false
    WHERE coalesce(tier, subscription_tier, 'free') IN ('basic','starter','standard','pro','business')
      AND public_outputs IS DISTINCT FROM false;

    LOCK TABLE public.pricing_rollouts IN SHARE ROW EXCLUSIVE MODE;
    INSERT INTO public.pricing_rollouts(runtime_env, revision, b_percent, subscriber_pack)
    SELECT env.name, coalesce(prev.revision,0)+1, coalesce(prev.b_percent,0), coalesce(prev.subscriber_pack,false)
    FROM (VALUES ('production'),('staging')) env(name)
    LEFT JOIN LATERAL (
      SELECT revision, b_percent, subscriber_pack FROM public.pricing_rollouts
      WHERE runtime_env = env.name ORDER BY revision DESC LIMIT 1
    ) prev ON true;
  END IF;
END;
$$;
