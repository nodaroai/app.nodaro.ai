-- ============================================================================
-- 873 — customer analytics: what the admin screens and the admin's assistant
-- read (ee/analytics/read.ts, ee/analytics/orgs/).
--
-- 1. analytics_at_risk(): a page of the customers at risk of leaving, the ones
--    worth most first, with who they are; by when they signed up and where they
--    came from where asked.
-- 2. analytics_organization(): one organization: its members with what each did
--    in the last 30 days, its workspaces and budgets, what it spent in the last
--    30 days and in the 30 before, and its credits.
-- 3. analytics_organizations(): the same in one line per organization.
-- 4. analytics_person_money(): what the payment provider says of one account's
--    money, in a period and in all: paid, returned, fees, what was left; and when
--    it was last read.
--
-- A seat is in use when its member ran something or visited in the last 30 days
-- (customer_days): what a schedule, a webhook or a bot ran for them is not their
-- doing. What an organization spent is what its own runs were charged
-- (usage_logs.org_id), by anybody who was a member then.
--
-- Read by the admin panel and the admin's assistant through the backend only:
-- service role.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.analytics_at_risk(
  p_risks text[],
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_source text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH matched AS (
    SELECT h.user_id, h.score, h.stage, h.risk, h.reasons, h.next_action, h.last_active_on, h.reached_aha, h.value_usd, h.net_usd, h.source, h.as_of,
           p.email::text AS email, p.full_name::text AS full_name, coalesce(p.tier, p.subscription_tier)::text AS tier, p.created_at
    FROM public.customer_health h
    JOIN public.profiles p ON p.id = h.user_id
    WHERE h.risk = ANY (p_risks)
      AND h.stage <> 'left'
      AND (p_from IS NULL OR p.created_at >= p_from)
      AND (p_to IS NULL OR p.created_at < p_to)
      AND (p_source IS NULL OR h.source = p_source)
      AND (
        p_search IS NULL
        OR position(lower(p_search) IN lower(coalesce(p.email, ''))) > 0
        OR position(lower(p_search) IN lower(coalesce(p.full_name, ''))) > 0
      )
  ),
  page AS (
    SELECT m.* FROM matched m
    ORDER BY m.value_usd DESC NULLS LAST, m.score, m.user_id
    LIMIT least(greatest(p_limit, 0), 200) OFFSET greatest(p_offset, 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.value_usd DESC NULLS LAST, g.score, g.user_id) FROM page g), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text) IS
  'A page of the customers at risk of leaving, the ones worth most first. Service role only. Migration 873.';

REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text) TO service_role;

-- ── Organizations ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_organization(p_org uuid, p_today date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH org AS (
    SELECT o.id, o.name, o.slug, o.kind, o.status, o.created_at, o.owner_user_id
    FROM public.organizations o WHERE o.id = p_org
  ),
  spent AS (
    SELECT u.user_id, u.workspace_id,
           sum(coalesce(u.credits_charged, u.credits_used, 0)) FILTER (WHERE u.created_at >= (p_today - 29)::timestamp AT TIME ZONE 'UTC') AS last_30,
           sum(coalesce(u.credits_charged, u.credits_used, 0)) FILTER (WHERE u.created_at < (p_today - 29)::timestamp AT TIME ZONE 'UTC') AS before_30
    FROM public.usage_logs u
    WHERE u.org_id = p_org AND u.status = 'committed'
      AND u.created_at >= (p_today - 59)::timestamp AT TIME ZONE 'UTC'
      AND u.created_at < (p_today + 1)::timestamp AT TIME ZONE 'UTC'
    GROUP BY u.user_id, u.workspace_id
  ),
  activity AS (
    SELECT d.user_id, max(d.day) AS last_active_on,
           sum(d.asked) FILTER (WHERE d.day > p_today - 30) AS runs_30,
           sum(d.visits) FILTER (WHERE d.day > p_today - 30) AS visits_30
    FROM public.customer_days d
    JOIN public.organization_members m ON m.user_id = d.user_id AND m.org_id = p_org
    WHERE d.asked > 0 OR d.visits > 0
    GROUP BY d.user_id
  ),
  members AS (
    SELECT m.user_id, m.role, m.status, m.joined_at, p.email::text AS email, p.full_name::text AS full_name,
           a.last_active_on, coalesce(a.runs_30, 0) AS runs_30, coalesce(a.visits_30, 0) AS visits_30,
           coalesce((SELECT sum(s.last_30) FROM spent s WHERE s.user_id = m.user_id), 0) AS credits_30,
           h.score, h.risk, h.stage
    FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN activity a ON a.user_id = m.user_id
    LEFT JOIN public.customer_health h ON h.user_id = m.user_id
    WHERE m.org_id = p_org
  ),
  spaces AS (
    SELECT w.id, w.name, w.archived_at,
           (SELECT count(*) FROM public.workspace_members wm WHERE wm.workspace_id = w.id AND wm.status = 'active') AS members,
           b.allocated_credits, b.reserved_credits, b.spent_credits,
           coalesce((SELECT sum(s.last_30) FROM spent s WHERE s.workspace_id = w.id), 0) AS credits_30
    FROM public.workspaces w
    LEFT JOIN public.workspace_budgets b ON b.workspace_id = w.id
    WHERE w.org_id = p_org
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM org) THEN jsonb_build_object(
    'organization', (SELECT jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'kind', o.kind, 'status', o.status, 'created_at', o.created_at,
        'owner', (SELECT jsonb_build_object('user_id', p.id, 'email', p.email, 'full_name', p.full_name) FROM public.profiles p WHERE p.id = o.owner_user_id)) FROM org o),
    -- What is left to spend is what no workspace was given yet and what the workspaces' budgets still hold: a run is paid from a budget only.
    'credits', (SELECT jsonb_build_object(
        'left', c.available_credits + coalesce((SELECT sum(s.allocated_credits - s.reserved_credits - s.spent_credits) FROM spaces s), 0),
        'unallocated', c.available_credits, 'purchased', c.lifetime_purchased_credits, 'allocated', c.lifetime_allocated_credits)
        FROM public.organization_credit_accounts c WHERE c.org_id = p_org),
    'invited', (SELECT count(*) FROM public.invitations i WHERE i.org_id = p_org AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()),
    'spent', jsonb_build_object('last_30', coalesce((SELECT sum(s.last_30) FROM spent s), 0), 'before_30', coalesce((SELECT sum(s.before_30) FROM spent s), 0)),
    'members', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.credits_30 DESC, m.last_active_on DESC NULLS LAST, m.email) FROM members m), '[]'::jsonb),
    'workspaces', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.archived_at IS NOT NULL, s.credits_30 DESC, s.name) FROM spaces s), '[]'::jsonb)
  ) END;
$$;

COMMENT ON FUNCTION public.analytics_organization(uuid, date) IS
  'One organization for the admin: members with their last 30 days, workspaces, budgets, spend and credits. Service role only. Migration 873.';

REVOKE ALL ON FUNCTION public.analytics_organization(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_organization(uuid, date) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_organization(uuid, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_organization(uuid, date) TO service_role;

CREATE OR REPLACE FUNCTION public.analytics_organizations(p_today date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH seats AS (
    SELECT m.org_id,
           count(*) FILTER (WHERE m.status = 'active') AS members,
           count(*) FILTER (WHERE m.status = 'active' AND EXISTS (
             SELECT 1 FROM public.customer_days d
             WHERE d.user_id = m.user_id AND d.day > p_today - 30 AND (d.asked > 0 OR d.visits > 0)
           )) AS in_use
    FROM public.organization_members m
    GROUP BY m.org_id
  ),
  spent AS (
    SELECT u.org_id, sum(coalesce(u.credits_charged, u.credits_used, 0)) AS last_30
    FROM public.usage_logs u
    WHERE u.org_id IS NOT NULL AND u.status = 'committed' AND u.created_at >= (p_today - 29)::timestamp AT TIME ZONE 'UTC'
    GROUP BY u.org_id
  ),
  budgets AS (
    SELECT w.org_id, sum(b.allocated_credits - b.reserved_credits - b.spent_credits) AS credits_left
    FROM public.workspace_budgets b
    JOIN public.workspaces w ON w.id = b.workspace_id
    GROUP BY w.org_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name, 'kind', o.kind, 'status', o.status, 'created_at', o.created_at,
    'members', coalesce(s.members, 0), 'in_use', coalesce(s.in_use, 0), 'spent_30', coalesce(x.last_30, 0), 'credits_left', c.available_credits + coalesce(b.credits_left, 0)
  ) ORDER BY coalesce(x.last_30, 0) DESC, o.created_at DESC), '[]'::jsonb)
  FROM public.organizations o
  LEFT JOIN seats s ON s.org_id = o.id
  LEFT JOIN spent x ON x.org_id = o.id
  LEFT JOIN budgets b ON b.org_id = o.id
  LEFT JOIN public.organization_credit_accounts c ON c.org_id = o.id
  WHERE o.status <> 'deleted';
$$;

COMMENT ON FUNCTION public.analytics_organizations(date) IS
  'Every organization for the admin in one line: seats, seats in use, spend and credits. Service role only. Migration 873.';

REVOKE ALL ON FUNCTION public.analytics_organizations(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_organizations(date) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_organizations(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_organizations(date) TO service_role;

CREATE OR REPLACE FUNCTION public.analytics_person_money(p_user uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- By these four it is this account's money: as of what of them was read longest ago, once each was read whole.
  WITH read AS (
    SELECT CASE WHEN count(*) = 4 THEN min(a.last_at) END AS until FROM public.analytics_sync_state a
    WHERE a.name IN ('stripe:balance', 'stripe:charges', 'stripe:refunds', 'stripe:disputes') AND a.full_at IS NOT NULL AND a.last_at IS NOT NULL
  ),
  charges AS (
    SELECT c.id
    FROM public.stripe_customers s
    JOIN public.stripe_charges c ON c.customer_id = s.stripe_customer_id
    WHERE s.user_id = p_user
  ),
  sources AS (
    SELECT c.id FROM charges c
    UNION
    SELECT r.id FROM public.stripe_refunds r JOIN charges c ON c.id = r.charge_id
    UNION
    SELECT d.id FROM public.stripe_disputes d JOIN charges c ON c.id = d.charge_id
  ),
  -- Money moved, not earned, is left out as in ee/analytics/facts/money.ts. So is what came since: a payment that is
  -- there and its refund that is not would be told as one that was kept.
  entries AS (
    SELECT b.currency, b.reporting_category, b.amount_minor, b.fee_minor, b.net_minor,
           (p_from IS NULL OR b.created_at >= p_from) AND b.created_at < p_to AS in_period
    FROM public.stripe_balance_entries b
    JOIN sources x ON x.id = b.source_id
    JOIN read r ON b.created_at < r.until
    WHERE b.reporting_category !~ '^(payout|topup|transfer|advance|financing|anticipation|connect_collection|contribution|issuing)'
  ),
  sums AS (
    SELECT e.currency, e.in_period,
           coalesce(sum(e.amount_minor) FILTER (WHERE e.reporting_category = 'charge'), 0) AS paid_minor,
           -coalesce(sum(e.amount_minor) FILTER (WHERE e.reporting_category IN ('refund', 'refund_failure', 'partial_capture_reversal', 'dispute', 'dispute_reversal')), 0) AS returned_minor,
           coalesce(sum(e.fee_minor), 0) AS fees_minor,
           coalesce(sum(e.net_minor), 0) AS net_minor
    FROM entries e
    GROUP BY e.currency, e.in_period
  ),
  whole AS (
    SELECT s.currency, sum(s.paid_minor) AS paid_minor, sum(s.returned_minor) AS returned_minor, sum(s.fees_minor) AS fees_minor, sum(s.net_minor) AS net_minor
    FROM sums s
    GROUP BY s.currency
  )
  SELECT jsonb_build_object(
    'until', (SELECT r.until FROM read r),
    'period', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', s.currency, 'paid_minor', s.paid_minor, 'returned_minor', s.returned_minor, 'fees_minor', s.fees_minor, 'net_minor', s.net_minor) ORDER BY s.currency) FROM sums s WHERE s.in_period), '[]'::jsonb),
    'all', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', w.currency, 'paid_minor', w.paid_minor, 'returned_minor', w.returned_minor, 'fees_minor', w.fees_minor, 'net_minor', w.net_minor) ORDER BY w.currency) FROM whole w), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.analytics_person_money(uuid, timestamptz, timestamptz) IS
  'What the payment provider says of one account''s money in a period and in all, and when it was last read. Service role only. Migration 873.';

REVOKE ALL ON FUNCTION public.analytics_person_money(uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_person_money(uuid, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_person_money(uuid, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_person_money(uuid, timestamptz, timestamptz) TO service_role;
