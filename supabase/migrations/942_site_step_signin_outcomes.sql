-- ============================================================================
-- 942: what happens after the sign-in window opens.
--
-- Three more marks of the visitor-step counter (migration 892), each counted
-- once a day per browser like the others, with no identifier:
--
--   signin_tried    the visitor pressed a way to sign in (reason: the way)
--   signin_error    a try came back with an error (reason: the kind of error)
--   signin_closed   the window was closed, or the page left, with no try
--                   (reason: why the window had been offered)
--
-- 1. The counts table accepts them.
-- 2. site_step_sums() also answers `signin_outcome_reasons`: those three
--    marks per reason, signed out, summed over the sites (like the sign-in
--    reasons, they have no every-site row per reason).
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── 1. The marks ────────────────────────────────────────────────────────────
-- Dropped, added NOT VALID and validated in this one migration transaction:
-- every row already there carries one of the older marks.
ALTER TABLE public.site_step_counts DROP CONSTRAINT IF EXISTS site_step_counts_mark_check;
ALTER TABLE public.site_step_counts ADD CONSTRAINT site_step_counts_mark_check
  CHECK (mark IN ('visit', 'signin_shown', 'signin_tried', 'signin_error', 'signin_closed', 'pricing_open', 'service_open', 'service_touch', 'generate_blocked', 'resumed_run', 'signup', 'held_back')) NOT VALID;
ALTER TABLE public.site_step_counts VALIDATE CONSTRAINT site_step_counts_mark_check;

-- ── 2. The admin funnel's read ──────────────────────────────────────────────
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
    ),
    'signin_outcome_reasons', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('mark', r.mark, 'reason', r.reason, 'count', r.count) ORDER BY r.mark, r.count DESC, r.reason), '[]'::jsonb)
      FROM (
        SELECT c.mark, c.reason, sum(c.count) AS count
        FROM public.site_step_counts c
        WHERE c.env = p_env AND c.site <> '*' AND c.audience = 'out' AND c.mark IN ('signin_tried', 'signin_error', 'signin_closed')
          AND c.reason NOT IN ('', '*') AND c.day >= p_from AND c.day <= p_to AND c.count > 0
        GROUP BY c.mark, c.reason
      ) r
    )
  );
$$;

COMMENT ON FUNCTION public.site_step_sums(text, date, date) IS
  'An environment''s site-step counts over a range of UTC days, summed: every-site totals per audience, mark, service and reason (with their first day), the sign-in reasons summed over the sites, and the sign-in outcomes (tried, error, closed) per reason summed over the sites. Service role only. Migrations 892, 942.';

REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.site_step_sums(text, date, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.site_step_sums(text, date, date) TO service_role;
