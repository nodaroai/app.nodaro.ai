-- ============================================================================
-- 910 — unique visitors per week and month for the admin funnel (Cloud only;
-- ee/funnel/ writes them, ee/routes/admin-funnel.ts reads them).
--
-- The visitor counts of 892 are of visitor-days: a person who comes on three
-- days counts three times. This adds how many different people came in a week
-- and in a month, from two sources that need no cookie:
--
-- 1. account_active_days: one row per account, UTC day and environment the
--    account used a Nodaro site signed in (a browser session's request). An
--    account is known by its own id, so its count is exact. Staging shares
--    this database with production, so each row says which backend wrote it.
--    Written by note_account_active (insert, or nothing).
--
-- 2. site_unique_counts: how many different signed-out browsers were counted
--    in a UTC week (from its Monday) or a UTC month, per environment. A count
--    only: nobody is in it. That a browser was counted in the period is kept
--    in Redis alone, under a key made with a random salt that lives for that
--    period and in nothing else. `first_day` is the day the period's first
--    browser was counted: a period that began before the counter did says so.
--    Written by bump_site_unique (insert at 1, or add one).
--
-- 3. funnel_unique_periods(): for a range of UTC days, the accounts active in
--    it (and how many of them signed up before it, and their account-days),
--    and each week and month the range touches: its signed-out browsers, its
--    active accounts and how many of those signed up before the period. The
--    company's own accounts (p_internal) are left out.
--
-- RLS on, no policies; the server alone reads and writes, with the service role.
-- supabase/tests/funnel-unique-visitors.behavior.sql proves it on a real Postgres.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── 1. The days an account was active ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.account_active_days (
  day date NOT NULL,
  env text NOT NULL CHECK (env IN ('production', 'staging')),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  PRIMARY KEY (day, env, user_id)
);

COMMENT ON TABLE public.account_active_days IS
  'The UTC days each account used a Nodaro site signed in, per environment. Service role only. Migration 910.';

-- An account's own days (its deletion, and any read of one account).
CREATE INDEX IF NOT EXISTS idx_account_active_days_user ON public.account_active_days (user_id);

ALTER TABLE public.account_active_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_active_days FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.note_account_active(
  p_day date,
  p_env text,
  p_user uuid
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.account_active_days (day, env, user_id)
  VALUES (p_day, p_env, p_user)
  ON CONFLICT (day, env, user_id) DO NOTHING;
$$;

REVOKE EXECUTE ON FUNCTION public.note_account_active(date, text, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.note_account_active(date, text, uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.note_account_active(date, text, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.note_account_active(date, text, uuid) TO service_role;

-- ── 2. The signed-out browsers of a week and of a month ─────────────────────
CREATE TABLE IF NOT EXISTS public.site_unique_counts (
  period text NOT NULL CHECK (period IN ('week', 'month')),
  start_day date NOT NULL,
  env text NOT NULL CHECK (env IN ('production', 'staging')),
  first_day date NOT NULL,
  count bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (period, start_day, env),
  CHECK (first_day >= start_day)
);

COMMENT ON TABLE public.site_unique_counts IS
  'How many different signed-out browsers were counted in a UTC week (from its Monday) or month, per environment, and the day the first was counted. Counts only: nobody is in it. Service role only. Migration 910.';

ALTER TABLE public.site_unique_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_unique_counts FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.bump_site_unique(
  p_period text,
  p_start_day date,
  p_env text,
  p_day date
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.site_unique_counts AS c (period, start_day, env, first_day, count)
  VALUES (p_period, p_start_day, p_env, p_day, 1)
  ON CONFLICT (period, start_day, env)
  DO UPDATE SET count = c.count + 1;
$$;

REVOKE EXECUTE ON FUNCTION public.bump_site_unique(text, date, text, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bump_site_unique(text, date, text, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.bump_site_unique(text, date, text, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.bump_site_unique(text, date, text, date) TO service_role;

-- ── 3. The admin funnel's read ──────────────────────────────────────────────
-- One jsonb value: a set returned through PostgREST would be cut at its row cap.
-- An account "signed up before" a span when its profile was made before the
-- span's first UTC day began.
CREATE OR REPLACE FUNCTION public.funnel_unique_periods(
  p_env text,
  p_from date,
  p_to date,
  p_internal uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH active AS (
    SELECT a.day, a.user_id, p.created_at
    FROM public.account_active_days a
    JOIN public.profiles p ON p.id = a.user_id
    WHERE a.env = p_env AND NOT (a.user_id = ANY (p_internal))
  ),
  spans AS (
    SELECT 'week'::text AS period, w::date AS start_day, (w + interval '7 days')::date AS end_day
    FROM generate_series(date_trunc('week', p_from::timestamp), p_to::timestamp, interval '7 days') w
    UNION ALL
    SELECT 'month'::text, m::date, (m + interval '1 month')::date
    FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') m
  )
  SELECT jsonb_build_object(
    'range', (
      SELECT jsonb_build_object(
        'accounts', count(DISTINCT a.user_id),
        'returning', count(DISTINCT a.user_id) FILTER (WHERE a.created_at < p_from::timestamp AT TIME ZONE 'UTC'),
        'account_days', count(*)
      )
      FROM active a
      WHERE a.day >= p_from AND a.day <= p_to
    ),
    'accounts_first_day', (
      SELECT to_char(min(d.day), 'YYYY-MM-DD') FROM public.account_active_days d WHERE d.env = p_env
    ),
    'periods', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'period', s.period,
        'start', to_char(s.start_day, 'YYYY-MM-DD'),
        'visitors', u.count,
        'visitors_first_day', to_char(u.first_day, 'YYYY-MM-DD'),
        'accounts', x.accounts,
        'returning', x.returning
      ) ORDER BY s.period DESC, s.start_day), '[]'::jsonb)
      FROM spans s
      LEFT JOIN public.site_unique_counts u
        ON u.period = s.period AND u.start_day = s.start_day AND u.env = p_env
      LEFT JOIN LATERAL (
        SELECT count(DISTINCT a.user_id) AS accounts,
               count(DISTINCT a.user_id) FILTER (WHERE a.created_at < s.start_day::timestamp AT TIME ZONE 'UTC') AS returning
        FROM active a
        WHERE a.day >= s.start_day AND a.day < s.end_day
      ) x ON true
    )
  );
$$;

COMMENT ON FUNCTION public.funnel_unique_periods(text, date, date, uuid[]) IS
  'For a range of UTC days: the accounts active in it, how many signed up before it and their account-days; and per UTC week and month the range touches, the signed-out browsers counted, the active accounts and how many of them signed up before the period. Service role only. Migration 910.';

REVOKE EXECUTE ON FUNCTION public.funnel_unique_periods(text, date, date, uuid[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.funnel_unique_periods(text, date, date, uuid[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.funnel_unique_periods(text, date, date, uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_unique_periods(text, date, date, uuid[]) TO service_role;
