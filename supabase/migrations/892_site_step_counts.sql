-- ============================================================================
-- 892 — the visitor steps of the Nodaro sites, counted without knowing who
-- (Cloud only; ee/routes/site-step.ts writes them, the admin funnel reads them).
--
-- 1. site_step_counts: one row per day (UTC), environment, site, audience
--    (signed out 'out' or signed in 'in'), mark, service, reason, country and
--    device, holding only a count. Nobody is in it: no account, no address, no
--    identifier of a browser. That a browser was counted once today is kept in
--    Redis alone, under a day key that cannot be turned back into anybody, and
--    for 48 hours. '*' is the all-sites or all-reasons row, '' a step with no
--    service or reason, '??' an unknown country, '' an unknown device. Staging
--    shares this database with production, so each row says which backend
--    wrote it (`env`).
--
--    The marks are the seven of the /v1/site/step contract, 'signup': a
--    new account met at its first signed-in request (audience 'in'), its
--    reason saying what its visitor did before that day, and 'held_back': a
--    visitor-day not counted because its network had already brought 50 new
--    ones that day (every site; audience 'in' when the page only claimed its
--    visitor was signed in, with no session).
--
--    Written by bump_site_step (one statement: insert, or add one) and read by
--    the server only, with the service role. RLS on, no policies.
--
-- 2. journey_events may hold a 'pricing_opened' step: a signed-in account
--    opened the pricing, once a day.
--
-- 3. funnel_service_runs(): per service (the origin a run carries,
--    jobs.input_data ->> 'origin'), how many accounts of a sign-up range ran
--    it within p_window_days days of signing up, the company's own accounts
--    (p_internal) left out. A run counts when the account asked for it itself
--    (analytics_counted_runs().asked, migration 871): a workflow's step, a
--    sub-step or the server's own run is not one.
--
-- 4. The admin funnel's reads of the counts, summed here so the server never
--    pages through the rows: site_step_sums() (an environment's every-site
--    totals over a range of days, and the sign-in reasons per site summed),
--    site_step_first_days() (the first day each mark was counted) and
--    funnel_consented_visitor_days() (distinct visitor and UTC day of the
--    production sites' visits recorded for visitors who allowed tracking).
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── 1. The counts ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.site_step_counts (
  day date NOT NULL,
  env text NOT NULL CHECK (env IN ('production', 'staging')),
  site text NOT NULL CHECK (site ~ '^[a-z0-9.*-]{1,60}$'),
  audience text NOT NULL CHECK (audience IN ('out', 'in')),
  mark text NOT NULL CHECK (mark IN ('visit', 'signin_shown', 'pricing_open', 'service_open', 'service_touch', 'generate_blocked', 'resumed_run', 'signup', 'held_back')),
  service text NOT NULL DEFAULT '' CHECK (service IN ('', '*') OR service ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  reason text NOT NULL DEFAULT '' CHECK (reason IN ('', '*') OR reason ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  country text NOT NULL DEFAULT '??' CHECK (country ~ '^[A-Z]{2}$' OR country = '??'),
  device text NOT NULL DEFAULT '' CHECK (device IN ('', 'desktop', 'mobile', 'tablet')),
  count bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, env, site, audience, mark, service, reason, country, device)
);

COMMENT ON TABLE public.site_step_counts IS
  'How many browsers reached each visitor step of the Nodaro sites, per day, environment, site, audience, mark, service, reason, country and device. Counts only: nobody is in it. Service role only. Migration 892.';

-- From when each mark is counted (site_step_first_days): its first day under
-- each environment and mark.
CREATE INDEX IF NOT EXISTS idx_site_step_counts_env_mark_day ON public.site_step_counts (env, mark, day);

ALTER TABLE public.site_step_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_step_counts FROM PUBLIC, anon, authenticated;

-- Adds one to a count, creating its row on the first one. SECURITY DEFINER
-- and the grants below: PostgREST publishes public functions at
-- /rest/v1/rpc/, and only the service-role backend may write a count.
CREATE OR REPLACE FUNCTION public.bump_site_step(
  p_day date,
  p_env text,
  p_site text,
  p_audience text,
  p_mark text,
  p_service text,
  p_reason text,
  p_country text,
  p_device text
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.site_step_counts AS c (day, env, site, audience, mark, service, reason, country, device, count)
  VALUES (p_day, p_env, p_site, p_audience, p_mark, p_service, p_reason, p_country, p_device, 1)
  ON CONFLICT (day, env, site, audience, mark, service, reason, country, device)
  DO UPDATE SET count = c.count + 1;
$$;

REVOKE EXECUTE ON FUNCTION public.bump_site_step(date, text, text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bump_site_step(date, text, text, text, text, text, text, text, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.bump_site_step(date, text, text, text, text, text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.bump_site_step(date, text, text, text, text, text, text, text, text) TO service_role;

-- ── 2. The pricing step ─────────────────────────────────────────────────────
-- Dropped, added NOT VALID and validated in this one migration transaction, so
-- the ACCESS EXCLUSIVE lock DROP/ADD take is held until commit, through the
-- VALIDATE scan. Harmless here: journey_events is small, and lock_timeout
-- (2 s, above) gives up rather than queue writers behind a long wait.
ALTER TABLE public.journey_events DROP CONSTRAINT IF EXISTS journey_events_name_check;
ALTER TABLE public.journey_events ADD CONSTRAINT journey_events_name_check CHECK (name IN (
  'signup', 'login', 'credits_claimed', 'first_generation', 'checkout_started', 'paid', 'onboarding_answer', 'pricing_opened'
)) NOT VALID;
ALTER TABLE public.journey_events VALIDATE CONSTRAINT journey_events_name_check;

-- ── 3. The services the cohort ran ──────────────────────────────────────────
-- Each cohort account's runs inside its window are read through its
-- (user_id, created_at) index, and each is asked of analytics_counted_runs()
-- by its id (one lookup by primary key), as funnel_account_facts() does
-- (889): what a counted, asked-for run is stays said there alone. A deleted
-- run keeps no origin, so it names no service.
CREATE OR REPLACE FUNCTION public.funnel_service_runs(
  p_from timestamptz,
  p_to timestamptz,
  p_window_days integer,
  p_internal uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH cohort AS MATERIALIZED (
    SELECT p.id, p.created_at,
           -- Hours, not days: N days of 24 hours, whatever the session's time zone says about a clock change.
           p.created_at + make_interval(hours => 24 * greatest(coalesce(p_window_days, 0), 0)) AS until
    FROM public.profiles p
    WHERE p.created_at >= p_from AND p.created_at < p_to
      AND p.id <> ALL (coalesce(p_internal, '{}'))
  ),
  ran AS (
    SELECT DISTINCT c.id AS user_id, j.input_data ->> 'origin' AS service
    FROM cohort c
    JOIN public.jobs j
      ON j.user_id = c.id AND j.created_at >= c.created_at AND j.created_at < c.until
    WHERE coalesce(j.input_data ->> 'origin', '') <> ''
      AND coalesce((SELECT r.asked FROM public.analytics_counted_runs() r WHERE r.run = j.id LIMIT 1), false)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('service', s.service, 'accounts', s.accounts) ORDER BY s.accounts DESC, s.service), '[]'::jsonb)
  FROM (SELECT ran.service, count(*) AS accounts FROM ran GROUP BY ran.service) s;
$$;

COMMENT ON FUNCTION public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[]) IS
  'Per service (a run''s origin), how many accounts that signed up in a range (internal ones left out) asked for a run of it within N days of signing up. Service role only. Migration 892.';

REVOKE EXECUTE ON FUNCTION public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[]) TO service_role;

-- ── 4. The admin funnel's reads ─────────────────────────────────────────────
-- An environment's counts over a range of UTC days (both included), summed:
-- `totals`, the every-site rows per audience, mark, service and reason, each
-- with the first day of the range it was counted on; `signin_reasons`, the
-- signed-out sign-in offers per reason, summed over the sites (the only
-- reasons with no every-site row). One jsonb value: a set returned through
-- PostgREST would be cut at its row cap.
CREATE OR REPLACE FUNCTION public.site_step_sums(
  p_env text,
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'totals', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'audience', t.audience, 'mark', t.mark, 'service', t.service, 'reason', t.reason, 'count', t.count, 'first_day', t.first_day
      ) ORDER BY t.audience, t.mark, t.service, t.reason), '[]'::jsonb)
      FROM (
        SELECT c.audience, c.mark, c.service, c.reason, sum(c.count) AS count, min(c.day) AS first_day
        FROM public.site_step_counts c
        WHERE c.env = p_env AND c.site = '*' AND c.day >= p_from AND c.day <= p_to AND c.count > 0
        GROUP BY c.audience, c.mark, c.service, c.reason
      ) t
    ),
    'signin_reasons', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('reason', r.reason, 'count', r.count) ORDER BY r.count DESC, r.reason), '[]'::jsonb)
      FROM (
        SELECT c.reason, sum(c.count) AS count
        FROM public.site_step_counts c
        WHERE c.env = p_env AND c.site <> '*' AND c.audience = 'out' AND c.mark = 'signin_shown'
          AND c.reason NOT IN ('', '*') AND c.day >= p_from AND c.day <= p_to AND c.count > 0
        GROUP BY c.reason
      ) r
    )
  );
$$;

COMMENT ON FUNCTION public.site_step_sums(text, date, date) IS
  'An environment''s site-step counts over a range of UTC days, summed: every-site totals per audience, mark, service and reason (with their first day), and the sign-in reasons summed over the sites. Service role only. Migration 892.';

REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.site_step_sums(text, date, date) TO service_role;

-- The first day each mark was counted under an environment ({mark: day}; a
-- mark never counted is absent), read through (env, mark, day).
CREATE OR REPLACE FUNCTION public.site_step_first_days(p_env text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_object_agg(f.mark, f.first_day), '{}'::jsonb)
  FROM (
    SELECT c.mark, min(c.day) AS first_day
    FROM public.site_step_counts c
    WHERE c.env = p_env
    GROUP BY c.mark
  ) f;
$$;

COMMENT ON FUNCTION public.site_step_first_days(text) IS
  'The first UTC day each site-step mark was counted under an environment. Service role only. Migration 892.';

REVOKE EXECUTE ON FUNCTION public.site_step_first_days(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.site_step_first_days(text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.site_step_first_days(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.site_step_first_days(text) TO service_role;

-- Distinct (visitor, UTC day) of the visits on production's sites (a staging
-- copy's host starts `next.`) that started in [p_from, p_to): the visitors
-- who allowed tracking, signed in or not. Read through the visits' start.
CREATE OR REPLACE FUNCTION public.funnel_consented_visitor_days(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(DISTINCT (s.visitor_id, (s.started_at AT TIME ZONE 'UTC')::date))
  FROM public.visitor_sessions s
  WHERE s.started_at >= p_from AND s.started_at < p_to
    AND s.site NOT LIKE 'next.%';
$$;

COMMENT ON FUNCTION public.funnel_consented_visitor_days(timestamptz, timestamptz) IS
  'Distinct visitor and UTC day of the production sites'' visits that started in a range, recorded for visitors who allowed tracking. Service role only. Migration 892.';

REVOKE EXECUTE ON FUNCTION public.funnel_consented_visitor_days(timestamptz, timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.funnel_consented_visitor_days(timestamptz, timestamptz) FROM anon;
REVOKE EXECUTE ON FUNCTION public.funnel_consented_visitor_days(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_consented_visitor_days(timestamptz, timestamptz) TO service_role;
