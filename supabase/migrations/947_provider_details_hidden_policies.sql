-- 947 — the database side of HIDE_PROVIDER_DETAILS.
--
-- A deployment can keep its provider details away from everyone who uses it,
-- its own admins included (HIDE_PROVIDER_DETAILS, backend/src/lib/
-- provider-details.ts): which provider served a generation, what it cost the
-- platform, and the prices and figures that can be read back from. The API
-- leaves them out of every answer. But an admin's browser session can also
-- read some tables straight from the database (the public key plus their own
-- sign-in), through policies that ask only public.is_admin(). This migration
-- makes those policies ask the setting too.
--
-- THE DATABASE'S COPY. A policy cannot read the server's environment, so the
-- setting is copied into a one-row table, public.provider_details_setting. The
-- API writes it at start, only where the variable is set and only on an
-- install whose runtime environment is production, so a staging or local
-- backend that shares the database never changes it
-- (backend/src/lib/provider-details-db.ts); unset, nothing is written and the
-- copy stays as it was. No row reads as not hidden, so a deployment that never
-- sets the variable reads exactly as before. Only the service role reads or
-- writes the table: row security is on with no policy, and the browser roles
-- hold no privilege on it, so no admin can turn it off from a browser.
--
-- THE READER. public.provider_details_hidden() answers from that row. It is
-- SECURITY DEFINER (the browser roles cannot read the table) and is granted as
-- public.is_admin() is, anon included: several of the policies below apply to
-- every role, and anon holds privileges on those tables, so without EXECUTE an
-- anon read of them would fail instead of returning nothing. It takes no input
-- and answers only whether the details are hidden. Each policy asks it as
-- (SELECT ...), once per statement.
--
-- THE POLICIES. Each one below lets an admin (for copilot_turns, the owner)
-- read rows that hold provider names, platform costs or a provider's own
-- words. Each keeps its name, command and roles, and gains
-- `AND NOT (SELECT public.provider_details_hidden())`; while the details are
-- shown, each admits exactly the rows it admitted before.
--   app_settings           "Admins can read settings"           the price levers and the provider settings
--   model_pricing          "Admins read model pricing"          what each model costs the platform
--   model_pricing_changes  "Admins read model pricing changes"  the history of those prices
--   credit_anomalies       its four admin policies              each anomaly's provider and platform cost
--   credit_cost_audit      "admin_read"                         a provider's expected and actual charge, its raw answer
--   app_reports            "admin_read"                         error reports, a provider's raw error text among them
--   admin_alerts           "Admins can manage alerts"           the alerts that watch what generations cost the platform
--   copilot_turns          copilot_turns_owner_select           a turn's platform cost and the route it ran on
-- The writes of credit_anomalies and admin_alerts close with their reads, so
-- a hidden row cannot be found by what an update or a delete matches either.
-- The site reads none of these tables from the browser: it reads them through
-- the API, whose service role is not subject to row security.
--
-- LEFT ALONE, on purpose:
--   workflow_executions  The admin jobs table reads other people's runs from
--                        the browser (to name each job's workflow), so the
--                        admin branch stays. An admin can still read a run's
--                        node states, which can hold a provider's own error
--                        words.
--   workflows, and the other tables of people's own work
--                        What an admin reads there is the owner's content.
--                        An owner still reads their own runs' node states and
--                        saved nodes, which can hold the same words.
--   usage_logs, jobs     The browser roles cannot read usage_logs at all, and
--                        read only the id, owner and status of a job.
--
-- get_admin_usage_logs, the admin Usage page's read (SECURITY DEFINER, so row
-- security does not reach it), answers each row's provider as NULL while the
-- details are hidden; the grouped answers carry none either way. A price id
-- named for the lane a call ran on (`:premium-direct`) reads as its model's
-- rung then, alone and grouped. Its signature, return type, security and
-- grants are those 511 set, and its body is 511's but for those two columns,
-- each chosen once per call.
--
-- analytics_at_risk, the read of the customers at risk (873), pages them by
-- their value: what they paid less what their runs cost the platform. The API
-- serves no value while the details are hidden, but the order and the pages
-- would still tell it. The function gains p_order: 'value', the default, is
-- 873's order, byte for byte; any other word orders and pages by what they paid
-- (net_usd), then score, then user id. The API sends it only while the details
-- are hidden (backend/src/ee/analytics/read.ts), so every other call is the one
-- 873's function took. Body, security and grants are 873's, on the new
-- signature; the old signature is dropped first.
--
-- Locks: ALTER POLICY takes ACCESS EXCLUSIVE on its table for a moment,
-- bounded by the lock_timeout; no row is read or written. Everything runs in
-- the migration's one transaction, so no table is seen half changed.
--
-- Re-runnable: CI re-applies the newest migration to prove idempotency.
--
-- Proof: supabase/tests/provider-details-hidden.behavior.sql, and for
-- analytics_at_risk supabase/tests/analytics-reads.behavior.sql.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The database's copy of the setting
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.provider_details_setting (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  hidden BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_details_setting ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.provider_details_setting FROM PUBLIC;
REVOKE ALL ON TABLE public.provider_details_setting FROM anon;
REVOKE ALL ON TABLE public.provider_details_setting FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.provider_details_setting TO service_role;

COMMENT ON TABLE public.provider_details_setting IS
  'One row: the database''s copy of HIDE_PROVIDER_DETAILS, written at start by an API whose runtime environment is production, where the variable is set. '
  'Read through public.provider_details_hidden(); no row reads as not hidden. Service role only.';
COMMENT ON COLUMN public.provider_details_setting.hidden IS
  'Whether the deployment hides its provider details: the admin policies of the tables that hold them admit no row while true.';
COMMENT ON COLUMN public.provider_details_setting.updated_at IS
  'When an API start last wrote the row.';

-- ---------------------------------------------------------------------------
-- The reader
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.provider_details_hidden()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.hidden FROM public.provider_details_setting s WHERE s.id = 1), false)
$$;

-- As public.is_admin() is granted: every role that can be asked one of the
-- policies below must be able to run it, or its read fails.
GRANT EXECUTE ON FUNCTION public.provider_details_hidden() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.provider_details_hidden() TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.provider_details_hidden() IS
  'Whether this deployment hides its provider details (public.provider_details_setting; no row = false). '
  'Asked by the admin policies of the tables that hold those details. Takes no input.';

-- ---------------------------------------------------------------------------
-- The policies
-- ---------------------------------------------------------------------------

ALTER POLICY "Admins can read settings" ON public.app_settings
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY "Admins read model pricing" ON public.model_pricing
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY "Admins read model pricing changes" ON public.model_pricing_changes
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY "Admins can view credit anomalies" ON public.credit_anomalies
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));
ALTER POLICY "Admins can insert credit anomalies" ON public.credit_anomalies
  WITH CHECK (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));
ALTER POLICY "Admins can update credit anomalies" ON public.credit_anomalies
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));
ALTER POLICY "Admins can delete credit anomalies" ON public.credit_anomalies
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY "admin_read" ON public.credit_cost_audit
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY "admin_read" ON public.app_reports
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

-- FOR ALL with no WITH CHECK: the same condition checks the rows it writes.
ALTER POLICY "Admins can manage alerts" ON public.admin_alerts
  USING (public.is_admin() AND NOT (SELECT public.provider_details_hidden()));

ALTER POLICY copilot_turns_owner_select ON public.copilot_turns
  USING (user_id = (SELECT auth.uid()) AND NOT (SELECT public.provider_details_hidden()));

-- ---------------------------------------------------------------------------
-- get_admin_usage_logs: 511's body, the per-row provider NULL and no lane in a price id while hidden
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_admin_usage_logs(
  p_group_by TEXT DEFAULT 'none',
  p_sort_by  TEXT DEFAULT 'created_at',
  p_sort_dir TEXT DEFAULT 'desc',
  p_limit    INT  DEFAULT 50,
  p_offset   INT  DEFAULT 0
)
RETURNS TABLE (
  id              TEXT,
  user_id         UUID,
  user_email      TEXT,
  action          TEXT,
  provider        TEXT,
  day             DATE,
  credits_used    BIGINT,
  credits_charged BIGINT,
  log_count       BIGINT,
  created_at      TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dir      TEXT;
  v_lim      INT;
  v_off      INT;
  v_order    TEXT;
  v_sql      TEXT;
  v_provider TEXT;
  v_action   TEXT;
BEGIN
  -- Admin gate: same as get_admin_stats
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  -- Where the deployment hides its provider details (947), no row names the
  -- lane a call ran on either: a price id named for one (`<feature>:premium-direct`,
  -- PROVIDER_LANE_RUNGS in backend/src/ee/billing/model-pricing-served.ts) reads
  -- as its model's rung, and groups with it. Asked once per call, not per row.
  v_action := CASE WHEN public.provider_details_hidden()
    THEN 'regexp_replace(u.action, '':premium-direct$'', '':premium'')'
    ELSE 'u.action'
  END;

  v_dir := CASE WHEN lower(coalesce(p_sort_dir, 'desc')) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_lim := LEAST(GREATEST(coalesce(p_limit, 50), 1), 200);
  v_off := GREATEST(coalesce(p_offset, 0), 0);

  IF coalesce(p_group_by, 'none') = 'none' THEN
    v_order := CASE coalesce(p_sort_by, 'created_at')
      WHEN 'credits_used'    THEN 'u.credits_used'
      WHEN 'credits_charged' THEN 'public.usage_log_charge(u.status, u.credits_used, u.credits_charged)'
      ELSE 'u.created_at'
    END;
    -- Where the deployment hides its provider details (947), no row names
    -- its provider. Asked once per call, not per row.
    v_provider := CASE WHEN public.provider_details_hidden() THEN 'NULL::text' ELSE 'u.provider' END;
    -- Tie-break on id ASC (UUIDs are random — direction doesn't matter for
    -- ordering, but stable across pages requires a fixed direction).
    v_sql := format(
      'SELECT u.id::text,
              u.user_id,
              p.email::text,
              %1$s,
              %2$s,
              NULL::date,
              u.credits_used::bigint,
              public.usage_log_charge(u.status, u.credits_used, u.credits_charged)::bigint,
              1::bigint,
              u.created_at
         FROM usage_logs u
         LEFT JOIN profiles p ON p.id = u.user_id
        ORDER BY %3$s %4$s, u.id ASC
        LIMIT %5$s OFFSET %6$s',
      v_action, v_provider, v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'user' THEN
    v_order := CASE coalesce(p_sort_by, 'credits_charged')
      WHEN 'log_count'    THEN 'COUNT(*)'
      WHEN 'created_at'   THEN 'MAX(u.created_at)'
      WHEN 'credits_used' THEN 'SUM(u.credits_used)'
      ELSE 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
    END;
    v_sql := format(
      'SELECT (''user:'' || u.user_id::text)::text,
              u.user_id,
              p.email::text,
              NULL::text,
              NULL::text,
              NULL::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
         LEFT JOIN profiles p ON p.id = u.user_id
        GROUP BY u.user_id, p.email
        ORDER BY %s %s NULLS LAST
        LIMIT %s OFFSET %s',
      v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'action' THEN
    v_order := CASE coalesce(p_sort_by, 'credits_charged')
      WHEN 'log_count'    THEN 'COUNT(*)'
      WHEN 'created_at'   THEN 'MAX(u.created_at)'
      WHEN 'credits_used' THEN 'SUM(u.credits_used)'
      ELSE 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
    END;
    v_sql := format(
      'SELECT (''action:'' || %1$s)::text,
              NULL::uuid,
              NULL::text,
              %1$s,
              NULL::text,
              NULL::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
        GROUP BY %1$s
        ORDER BY %2$s %3$s NULLS LAST
        LIMIT %4$s OFFSET %5$s',
      v_action, v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'day' THEN
    v_order := CASE coalesce(p_sort_by, 'created_at')
      WHEN 'log_count'       THEN 'COUNT(*)'
      WHEN 'credits_used'    THEN 'SUM(u.credits_used)'
      WHEN 'credits_charged' THEN 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
      ELSE 'date_trunc(''day'', u.created_at)'
    END;
    v_sql := format(
      'SELECT (''day:'' || to_char(date_trunc(''day'', u.created_at), ''YYYY-MM-DD''))::text,
              NULL::uuid,
              NULL::text,
              NULL::text,
              NULL::text,
              date_trunc(''day'', u.created_at)::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
        GROUP BY date_trunc(''day'', u.created_at)
        ORDER BY %s %s NULLS LAST
        LIMIT %s OFFSET %s',
      v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'user-action' THEN
    v_order := CASE coalesce(p_sort_by, 'credits_charged')
      WHEN 'log_count'    THEN 'COUNT(*)'
      WHEN 'created_at'   THEN 'MAX(u.created_at)'
      WHEN 'credits_used' THEN 'SUM(u.credits_used)'
      ELSE 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
    END;
    v_sql := format(
      'SELECT (''ua:'' || u.user_id::text || '':'' || %1$s)::text,
              u.user_id,
              p.email::text,
              %1$s,
              NULL::text,
              NULL::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
         LEFT JOIN profiles p ON p.id = u.user_id
        GROUP BY u.user_id, %1$s, p.email
        ORDER BY %2$s %3$s NULLS LAST
        LIMIT %4$s OFFSET %5$s',
      v_action, v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'user-day' THEN
    v_order := CASE coalesce(p_sort_by, 'credits_charged')
      WHEN 'log_count'    THEN 'COUNT(*)'
      WHEN 'created_at'   THEN 'MAX(u.created_at)'
      WHEN 'credits_used' THEN 'SUM(u.credits_used)'
      ELSE 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
    END;
    v_sql := format(
      'SELECT (''ud:'' || u.user_id::text || '':'' || to_char(date_trunc(''day'', u.created_at), ''YYYY-MM-DD''))::text,
              u.user_id,
              p.email::text,
              NULL::text,
              NULL::text,
              date_trunc(''day'', u.created_at)::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
         LEFT JOIN profiles p ON p.id = u.user_id
        GROUP BY u.user_id, p.email, date_trunc(''day'', u.created_at)
        ORDER BY %s %s NULLS LAST
        LIMIT %s OFFSET %s',
      v_order, v_dir, v_lim, v_off
    );

  ELSIF p_group_by = 'action-day' THEN
    v_order := CASE coalesce(p_sort_by, 'credits_charged')
      WHEN 'log_count'    THEN 'COUNT(*)'
      WHEN 'created_at'   THEN 'MAX(u.created_at)'
      WHEN 'credits_used' THEN 'SUM(u.credits_used)'
      ELSE 'SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))'
    END;
    v_sql := format(
      'SELECT (''ad:'' || %1$s || '':'' || to_char(date_trunc(''day'', u.created_at), ''YYYY-MM-DD''))::text,
              NULL::uuid,
              NULL::text,
              %1$s,
              NULL::text,
              date_trunc(''day'', u.created_at)::date,
              SUM(u.credits_used)::bigint,
              SUM(public.usage_log_charge(u.status, u.credits_used, u.credits_charged))::bigint,
              COUNT(*)::bigint,
              MAX(u.created_at)
         FROM usage_logs u
        GROUP BY %1$s, date_trunc(''day'', u.created_at)
        ORDER BY %2$s %3$s NULLS LAST
        LIMIT %4$s OFFSET %5$s',
      v_action, v_order, v_dir, v_lim, v_off
    );

  ELSE
    RAISE EXCEPTION 'Invalid group_by: %', p_group_by;
  END IF;

  RETURN QUERY EXECUTE v_sql;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_usage_logs(TEXT, TEXT, TEXT, INT, INT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_admin_usage_logs(TEXT, TEXT, TEXT, INT, INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_admin_usage_logs(TEXT, TEXT, TEXT, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_usage_logs(TEXT, TEXT, TEXT, INT, INT) TO service_role;

-- ---------------------------------------------------------------------------
-- The customers at risk, in an order that tells no cost
-- ---------------------------------------------------------------------------

-- One more argument with a default beside the old signature would make every
-- call without it ambiguous, so the old one goes first.
DROP FUNCTION IF EXISTS public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text);

CREATE OR REPLACE FUNCTION public.analytics_at_risk(
  p_risks text[],
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_order text DEFAULT 'value'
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
    ORDER BY CASE WHEN p_order = 'value' THEN m.value_usd ELSE m.net_usd END DESC NULLS LAST, m.score, m.user_id
    LIMIT least(greatest(p_limit, 0), 200) OFFSET greatest(p_offset, 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY CASE WHEN p_order = 'value' THEN g.value_usd ELSE g.net_usd END DESC NULLS LAST, g.score, g.user_id) FROM page g), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text, text) IS
  'A page of the customers at risk of leaving: the ones worth most first, or with any p_order but value the ones who paid most first. Service role only. Migrations 873, 947.';

REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_at_risk(text[], text, integer, integer, timestamptz, timestamptz, text, text) TO service_role;
