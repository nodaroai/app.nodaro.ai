-- Separate personal entitlements. A successful job stays consumed after history deletion.
CREATE TABLE IF NOT EXISTS public.analysis_first_uses (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('smart','prompt')),
  job_id uuid UNIQUE,
  failures integer NOT NULL DEFAULT 0,
  list_price integer NOT NULL,
  charged integer NOT NULL,
  PRIMARY KEY (user_id,kind)
);
ALTER TABLE public.analysis_first_uses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.analysis_first_uses FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.analysis_offers(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'smartCeiling', CASE WHEN public.first_remake_never_paid(p_user_id)
      AND NOT EXISTS (SELECT FROM public.analysis_first_uses WHERE user_id=p_user_id AND kind='smart' AND job_id IS NOT NULL)
      THEN public.first_remake_price_ceiling() END,
    'freePrompt', NOT EXISTS (SELECT FROM public.analysis_first_uses WHERE user_id=p_user_id AND kind='prompt' AND job_id IS NOT NULL)
  )
$$;

-- Only a server-verified structured request may pass a source id. Recheck
-- ownership and eligibility under the account lock before taking either offer.
CREATE OR REPLACE FUNCTION public.claim_analysis_offer(p_user_id uuid,p_job_id uuid,p_price integer,p_source uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  k text := CASE WHEN p_source IS NULL THEN 'smart' ELSE 'prompt' END;
  balance integer;
  net integer;
BEGIN
  IF p_price IS NULL OR p_price <= 0 THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jobs WHERE id=p_job_id AND user_id=p_user_id AND status='pending'
    AND CASE WHEN p_source IS NULL THEN job_type='video-analysis' OR input_data->>'type'='video-analysis'
             ELSE input_data->>'type'='llm-structured' AND input_data->>'schemaName'='video_prompts'
               AND input_data->>'resolvedModel'='claude-opus-5.5' END FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT greatest(coalesce(subscription_credits,0)+coalesce(topup_credits,0),0) INTO balance
    FROM public.profiles WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_source IS NOT NULL THEN
    IF NOT EXISTS (SELECT FROM public.jobs WHERE id=p_source AND user_id=p_user_id AND status='completed'
      AND input_data->>'type'='video-analysis' AND input_data->>'llmModel'='smart') THEN RETURN NULL; END IF;
    net := 0;
  ELSE
    IF NOT public.first_remake_never_paid(p_user_id) THEN RETURN NULL; END IF;
    net := CASE WHEN p_price < public.first_remake_price_ceiling() THEN least(balance,p_price) ELSE p_price END;
  END IF;
  INSERT INTO public.analysis_first_uses(user_id,kind,job_id,list_price,charged)
    VALUES (p_user_id,k,p_job_id,p_price,net)
    ON CONFLICT (user_id,kind) DO UPDATE SET job_id=excluded.job_id,list_price=excluded.list_price,charged=excluded.charged
    WHERE analysis_first_uses.job_id IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN net;
END $$;

CREATE OR REPLACE FUNCTION public.release_failed_analysis_offer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.status='completed' THEN RETURN NULL; END IF;
  IF TG_OP='DELETE' THEN
    -- A refused reservation deletes its never-started job.
    IF OLD.status='pending' THEN
      UPDATE public.analysis_first_uses SET job_id=NULL WHERE job_id=OLD.id;
    END IF;
  ELSIF NEW.status IN ('failed','cancelled','canceled') THEN
    UPDATE public.analysis_first_uses SET job_id=NULL,failures=failures+1
      WHERE job_id=OLD.id AND failures < public.first_remake_failed_run_return_limit();
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS release_failed_analysis_offer ON public.jobs;
CREATE TRIGGER release_failed_analysis_offer AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW WHEN (NEW.status IN ('failed','cancelled','canceled') AND OLD.status IS DISTINCT FROM NEW.status
    AND (OLD.input_data->>'type' IN ('llm-structured','video-analysis') OR OLD.job_type='video-analysis'))
  EXECUTE FUNCTION public.release_failed_analysis_offer();
DROP TRIGGER IF EXISTS release_unstarted_analysis_offer ON public.jobs;
CREATE TRIGGER release_unstarted_analysis_offer AFTER DELETE ON public.jobs
  FOR EACH ROW WHEN (OLD.status='pending'
    AND (OLD.input_data->>'type' IN ('llm-structured','video-analysis') OR OLD.job_type='video-analysis'))
  EXECUTE FUNCTION public.release_failed_analysis_offer();
REVOKE ALL ON FUNCTION public.analysis_offers(uuid), public.claim_analysis_offer(uuid,uuid,integer,uuid),
  public.release_failed_analysis_offer() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.analysis_offers(uuid), public.claim_analysis_offer(uuid,uuid,integer,uuid) TO service_role;
