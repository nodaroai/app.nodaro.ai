-- ============================================================================
-- 888 — how the privacy popup is answered, counted anonymously (Cloud only;
-- ee/routes/consent-count.ts).
--
-- The shared header of the Nodaro sites shows a privacy popup: the banner that
-- asks first ('in') and the notice ('no'). It now comes in more than one
-- wording (`version`), and each show and each answer is counted here, so the
-- admin's Site analytics page can say how often each wording is accepted or
-- rejected.
--
-- One row per day (UTC), environment, version, popup, country and event,
-- holding only a count. Nobody is in it: no account, no address, no
-- identifier of a browser; the country is the edge's, '??' where it is not
-- known. Staging shares this database with production, so each row says which
-- backend wrote it (`env`), and production's rows stay apart from staging's.
--
-- Written by bump_consent_count (one statement: insert, or add one) and read
-- by the server only, with the service role. RLS on, no policies.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.consent_counts (
  day date NOT NULL,
  env text NOT NULL CHECK (env IN ('production', 'staging')),
  version smallint NOT NULL CHECK (version BETWEEN 1 AND 99),
  mode text NOT NULL CHECK (mode IN ('in', 'no')),
  country text NOT NULL CHECK (country ~ '^[A-Z]{2}$' OR country = '??'),
  event text NOT NULL CHECK (event IN ('shown', 'accept', 'reject', 'custom-measure', 'custom-none', 'browsed', 'welcome')),
  count bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, env, version, mode, country, event)
);

COMMENT ON TABLE public.consent_counts IS
  'How often each wording of the privacy popup was shown and answered, per day, environment, popup, country and event. Counts only: nobody is in it. Service role only. Migration 888.';

ALTER TABLE public.consent_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.consent_counts FROM PUBLIC, anon, authenticated;

-- Adds one to a count, creating its row on the first one. SECURITY DEFINER
-- and the grants below: PostgREST publishes public functions at
-- /rest/v1/rpc/, and only the service-role backend may write a count.
CREATE OR REPLACE FUNCTION public.bump_consent_count(
  p_day date,
  p_env text,
  p_version smallint,
  p_mode text,
  p_country text,
  p_event text
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.consent_counts AS c (day, env, version, mode, country, event, count)
  VALUES (p_day, p_env, p_version, p_mode, p_country, p_event, 1)
  ON CONFLICT (day, env, version, mode, country, event)
  DO UPDATE SET count = c.count + 1;
$$;

REVOKE EXECUTE ON FUNCTION public.bump_consent_count(date, text, smallint, text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bump_consent_count(date, text, smallint, text, text, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.bump_consent_count(date, text, smallint, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.bump_consent_count(date, text, smallint, text, text, text) TO service_role;
