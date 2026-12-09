-- ============================================================================
-- 929 — Admin → Content Check: the reports over `content_checks` (916).
--
-- Seven reports, each scoped to one install (`p_env`, the server's runtime
-- environment: staging and production share this database) and, for the
-- reports, to a range of at most 31 days (plus the hour a daylight-saving
-- change adds to a range of local days):
--
--   admin_content_check_summary(env, from, to)
--     one JSON value: `total`; `counts`, the rows per hook and decision;
--     `median_latency_ms` per hook; `provider_credits`, the sum the checker
--     recorded; `reviewed_correct`, `reviewed_wrong`; `severe`;
--     `skipped_with_error`, the skipped rows whose check could not answer.
--
--   admin_content_check_daily(env, from, to, tz)
--     per day of the range, in the time zone `tz` (an IANA name), the rows
--     of each decision; every day of the range is listed, zero or not.
--
--   admin_content_check_list(env, from, to, decisions, hook, supplier, model,
--                            user_id, severe, disagree, unreviewed, errored,
--                            offset, limit)
--     one JSON value: `total` (the rows matching every filter, before
--     paging) and `rows`, the page, newest first, each with its account's
--     address. `decisions` NULL is the four that flag a run (would_block,
--     would_rewrite, rewritten, blocked); every other filter NULL is none
--     (`errored`: only rows whose check could not answer).
--     One query on the table with every filter applied in it; the default
--     decisions are written out in it with the predicate text of the partial
--     indexes content_checks_env_created_flagged and
--     content_checks_user_created_flagged (916), so they serve the default
--     list. Every value is a bound parameter; only fixed text is joined into
--     the statement. A row never carries a text, an address of media or a
--     picture: the table holds none, and the checker's signals stay off the
--     list (the job's rows carry them).
--
--   admin_content_check_models(env, from, to)
--     the range's distinct models, sorted (the page's model filter, read once
--     per range rather than per page of rows).
--
--   admin_content_check_accounts(env, from, to, limit)
--     the accounts with the most flagged rows in the range: the flagged
--     rows, the runs they flagged, the runs checked in all (a row with no job
--     counts as one run, so the flagged runs are never more than the runs),
--     and the last flagged row's time. The flagged accounts are found first
--     (through the flagged rows alone), then only their runs are counted.
--
--   admin_content_check_review(env, id, review, admin)
--     sets an admin's call on one row ('correct', 'wrong', or NULL to clear
--     it); answers the row's new review fields, or NULL when no row of that
--     install has the id.
--
--   admin_content_check_job(env, job_id)
--     one job's rows, oldest first, each with the checker's signals (the
--     admin job page).
--
-- "The checker's verdict and our decision disagree" (the list's `disagree`)
-- is read in ONE place, `content_check_disagrees` below:
--   would_block, blocked              the verdict is 'pass';
--   pass, would_rewrite, rewritten    there is a verdict, and it is not 'pass';
--   skipped                           never.
--
-- Server-only: the admin routes call them with the service role (SECURITY
-- INVOKER, like 694's: the service role reads the table itself). Anything
-- outside the documented values is refused (SQLSTATE 22023). No table or
-- data changes beyond the review fields the review function writes.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.content_check_disagrees(p_decision TEXT, p_verdict TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_decision IN ('would_block', 'blocked') THEN coalesce(p_verdict = 'pass', false)
    WHEN p_decision IN ('pass', 'would_rewrite', 'rewritten') THEN p_verdict IS NOT NULL AND p_verdict <> 'pass'
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION public.content_check_range_check(p_fn TEXT, p_env TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_env IS NULL OR length(p_env) < 1 OR length(p_env) > 64 THEN
    RAISE EXCEPTION '%: p_env must be 1 to 64 characters', p_fn USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RAISE EXCEPTION '%: p_from must be before p_to, not % – %',
      p_fn, coalesce(p_from::TEXT, 'null'), coalesce(p_to::TEXT, 'null') USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_to - p_from > INTERVAL '31 days 1 hour' THEN
    RAISE EXCEPTION '%: the range may span at most 31 days', p_fn USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Summary
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_summary(
  p_env  TEXT,
  p_from TIMESTAMPTZ,
  p_to   TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_out JSONB;
BEGIN
  PERFORM public.content_check_range_check('admin_content_check_summary', p_env, p_from, p_to);

  WITH ranged AS MATERIALIZED (
    SELECT c.hook, c.decision, c.severe, c.check_error, c.latency_ms, c.provider_credits, c.review
      FROM public.content_checks c
     WHERE c.runtime_env = p_env
       AND c.created_at >= p_from AND c.created_at < p_to
  )
  SELECT jsonb_build_object(
           'total', (SELECT count(*) FROM ranged),
           'counts', coalesce((
             SELECT jsonb_agg(jsonb_build_object('hook', g.hook, 'decision', g.decision, 'count', g.n)
                              ORDER BY g.hook, g.decision)
               FROM (SELECT r.hook, r.decision, count(*) AS n FROM ranged r GROUP BY r.hook, r.decision) AS g
           ), '[]'::JSONB),
           'median_latency_ms', jsonb_build_object(
             'request', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms)
                           FROM ranged r WHERE r.hook = 'request' AND r.latency_ms IS NOT NULL),
             'result', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms)
                          FROM ranged r WHERE r.hook = 'result' AND r.latency_ms IS NOT NULL)),
           'provider_credits', coalesce((SELECT sum(r.provider_credits) FROM ranged r), 0),
           'reviewed_correct', (SELECT count(*) FROM ranged r WHERE r.review = 'correct'),
           'reviewed_wrong', (SELECT count(*) FROM ranged r WHERE r.review = 'wrong'),
           'severe', (SELECT count(*) FROM ranged r WHERE r.severe),
           'skipped_with_error', (SELECT count(*) FROM ranged r WHERE r.decision = 'skipped' AND r.check_error IS NOT NULL))
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- Per day
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_daily(
  p_env  TEXT,
  p_from TIMESTAMPTZ,
  p_to   TIMESTAMPTZ,
  p_tz   TEXT
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_first DATE;
  v_last  DATE;
  v_out   JSONB;
BEGIN
  PERFORM public.content_check_range_check('admin_content_check_daily', p_env, p_from, p_to);
  IF p_tz IS NULL OR length(p_tz) < 1 OR length(p_tz) > 64 THEN
    RAISE EXCEPTION 'admin_content_check_daily: p_tz must be 1 to 64 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  BEGIN
    v_first := (p_from AT TIME ZONE p_tz)::DATE;
    -- The range ends before p_to: its last day is the day of the instant just before it.
    v_last := ((p_to - INTERVAL '1 microsecond') AT TIME ZONE p_tz)::DATE;
  EXCEPTION
    WHEN invalid_parameter_value OR invalid_time_zone_displacement_value THEN
      RAISE EXCEPTION 'admin_content_check_daily: % is not a known time zone', p_tz USING ERRCODE = 'invalid_parameter_value';
  END;

  WITH days AS (
    SELECT d::DATE AS day FROM generate_series(v_first::TIMESTAMP, v_last::TIMESTAMP, INTERVAL '1 day') AS d
  ),
  counted AS (
    SELECT (c.created_at AT TIME ZONE p_tz)::DATE AS day, c.decision, count(*) AS n
      FROM public.content_checks c
     WHERE c.runtime_env = p_env
       AND c.created_at >= p_from AND c.created_at < p_to
     GROUP BY 1, 2
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'day', to_char(d.day, 'YYYY-MM-DD'),
           'pass', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'pass'), 0),
           'would_block', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'would_block'), 0),
           'would_rewrite', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'would_rewrite'), 0),
           'rewritten', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'rewritten'), 0),
           'blocked', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'blocked'), 0),
           'skipped', coalesce((SELECT k.n FROM counted k WHERE k.day = d.day AND k.decision = 'skipped'), 0))
           ORDER BY d.day), '[]'::JSONB)
    FROM days d
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- The list of checks
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_list(
  p_env        TEXT,
  p_from       TIMESTAMPTZ,
  p_to         TIMESTAMPTZ,
  p_decisions  TEXT[],
  p_hook       TEXT,
  p_supplier   TEXT,
  p_model      TEXT,
  p_user_id    UUID,
  p_severe     BOOLEAN,
  p_disagree   BOOLEAN,
  p_unreviewed BOOLEAN,
  p_errored    BOOLEAN,
  p_offset     INT,
  p_limit      INT
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_where TEXT;
  v_total BIGINT;
  v_rows  JSONB;
BEGIN
  PERFORM public.content_check_range_check('admin_content_check_list', p_env, p_from, p_to);
  IF p_decisions IS NOT NULL AND (cardinality(p_decisions) < 1 OR EXISTS (
       SELECT 1 FROM unnest(p_decisions) AS d(v)
        WHERE d.v IS NULL OR d.v NOT IN ('pass', 'would_block', 'would_rewrite', 'rewritten', 'blocked', 'skipped'))) THEN
    RAISE EXCEPTION 'admin_content_check_list: p_decisions must name one or more of pass, would_block, would_rewrite, rewritten, blocked, skipped'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_hook IS NOT NULL AND p_hook NOT IN ('request', 'result') THEN
    RAISE EXCEPTION 'admin_content_check_list: p_hook must be request or result, not %', p_hook USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_supplier IS NOT NULL AND p_supplier NOT IN ('alternate-route', 'fal', 'replicate') THEN
    RAISE EXCEPTION 'admin_content_check_list: p_supplier must be alternate-route, fal or replicate, not %', p_supplier
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_model IS NOT NULL AND (btrim(p_model) = '' OR length(p_model) > 200) THEN
    RAISE EXCEPTION 'admin_content_check_list: p_model must be 1 to 200 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'admin_content_check_list: p_limit must be 1 to 200, not %', coalesce(p_limit::TEXT, 'null')
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'admin_content_check_list: p_offset must be 0 or more, not %', coalesce(p_offset::TEXT, 'null')
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Each clause names its value by position in the USING lists below; none
  -- is ever formatted into the SQL text: v_where is joined from fixed text
  -- alone. The default decisions are written out, never a parameter, in the
  -- predicate text of the flagged partial indexes (916), so they serve the
  -- default list; a filter left out is no clause at all.
  v_where := 'c.runtime_env = $1 AND c.created_at >= $2 AND c.created_at < $3 AND '
    || CASE WHEN p_decisions IS NULL
            THEN $w$c.decision IN ('would_block', 'would_rewrite', 'rewritten', 'blocked')$w$
            ELSE 'c.decision = ANY ($4)' END;
  IF p_hook IS NOT NULL THEN
    v_where := v_where || ' AND c.hook = $5';
  END IF;
  IF p_supplier IS NOT NULL THEN
    v_where := v_where || ' AND c.supplier = $6';
  END IF;
  IF p_model IS NOT NULL THEN
    v_where := v_where || ' AND c.model = $7';
  END IF;
  IF p_user_id IS NOT NULL THEN
    v_where := v_where || ' AND c.user_id = $8';
  END IF;
  IF p_severe THEN
    v_where := v_where || ' AND c.severe';
  END IF;
  IF p_disagree THEN
    v_where := v_where || ' AND public.content_check_disagrees(c.decision, c.checker_verdict)';
  END IF;
  IF p_unreviewed THEN
    v_where := v_where || ' AND c.review IS NULL';
  END IF;
  IF p_errored THEN
    v_where := v_where || ' AND c.check_error IS NOT NULL';
  END IF;

  EXECUTE 'SELECT count(*) FROM public.content_checks c WHERE ' || v_where
     INTO v_total
    USING p_env, p_from, p_to, p_decisions, p_hook, p_supplier, p_model, p_user_id;

  EXECUTE $q$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', pg.id,
             'created_at', pg.created_at,
             'hook', pg.hook,
             'supplier', pg.supplier,
             'model', pg.model,
             'job_type', pg.job_type,
             'job_id', pg.job_id,
             'user_id', pg.user_id,
             'email', p.email,
             'mode', pg.mode,
             'decision', pg.decision,
             'severe', pg.severe,
             'check_error', pg.check_error,
             'text_replaced', pg.text_replaced,
             'level', pg.level,
             'checker_verdict', pg.checker_verdict,
             'items_checked', pg.items_checked,
             'latency_ms', pg.latency_ms,
             'skip_reason', pg.skip_reason,
             'charge_kept', pg.charge_kept,
             'review', pg.review,
             'reviewed_at', pg.reviewed_at)
             ORDER BY pg.created_at DESC, pg.id DESC), '[]'::JSONB)
      FROM (SELECT c.id, c.created_at, c.hook, c.supplier, c.model, c.job_type, c.job_id, c.user_id, c.mode,
                   c.decision, c.severe, c.check_error, c.text_replaced, c.level, c.checker_verdict,
                   c.items_checked, c.latency_ms, c.skip_reason, c.charge_kept, c.review, c.reviewed_at
              FROM public.content_checks c
             WHERE $q$ || v_where || $q$
             ORDER BY c.created_at DESC, c.id DESC
            OFFSET $9
             LIMIT $10) AS pg
      LEFT JOIN public.profiles p ON p.id = pg.user_id
  $q$
     INTO v_rows
    USING p_env, p_from, p_to, p_decisions, p_hook, p_supplier, p_model, p_user_id, p_offset, p_limit;

  RETURN jsonb_build_object('total', v_total, 'rows', v_rows);
END
$$;

-- ---------------------------------------------------------------------------
-- The range's models
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_models(
  p_env  TEXT,
  p_from TIMESTAMPTZ,
  p_to   TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_out JSONB;
BEGIN
  PERFORM public.content_check_range_check('admin_content_check_models', p_env, p_from, p_to);

  SELECT coalesce(jsonb_agg(m.model ORDER BY m.model), '[]'::JSONB)
    FROM (SELECT DISTINCT c.model
            FROM public.content_checks c
           WHERE c.runtime_env = p_env
             AND c.created_at >= p_from AND c.created_at < p_to
             AND c.model IS NOT NULL) AS m
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_accounts(
  p_env   TEXT,
  p_from  TIMESTAMPTZ,
  p_to    TIMESTAMPTZ,
  p_limit INT
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_out JSONB;
BEGIN
  PERFORM public.content_check_range_check('admin_content_check_accounts', p_env, p_from, p_to);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'admin_content_check_accounts: p_limit must be 1 to 200, not %', coalesce(p_limit::TEXT, 'null')
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- The flagged accounts first, through the flagged rows alone (the partial
  -- index on the flagged decisions serves it); then only their runs.
  WITH flagged AS (
    SELECT c.user_id, count(*) AS flagged, count(DISTINCT coalesce(c.job_id, c.id)) AS flagged_runs, max(c.created_at) AS last_at
      FROM public.content_checks c
     WHERE c.runtime_env = p_env
       AND c.created_at >= p_from AND c.created_at < p_to
       AND c.decision IN ('would_block', 'would_rewrite', 'rewritten', 'blocked')
       AND c.user_id IS NOT NULL
     GROUP BY c.user_id
     ORDER BY count(*) DESC, max(c.created_at) DESC, c.user_id
     LIMIT p_limit
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'user_id', f.user_id,
           'email', p.email,
           'flagged', f.flagged,
           'flagged_runs', f.flagged_runs,
           'runs', (SELECT count(DISTINCT coalesce(c.job_id, c.id))
                      FROM public.content_checks c
                     WHERE c.user_id = f.user_id
                       AND c.runtime_env = p_env
                       AND c.created_at >= p_from AND c.created_at < p_to),
           'last_at', f.last_at)
           ORDER BY f.flagged DESC, f.last_at DESC, f.user_id), '[]'::JSONB)
    FROM flagged f
    LEFT JOIN public.profiles p ON p.id = f.user_id
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- An admin's review of one row
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_review(
  p_env    TEXT,
  p_id     UUID,
  p_review TEXT,
  p_admin  UUID
)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_out JSONB;
BEGIN
  IF p_env IS NULL OR length(p_env) < 1 OR length(p_env) > 64 THEN
    RAISE EXCEPTION 'admin_content_check_review: p_env must be 1 to 64 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'admin_content_check_review: p_id is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_review IS NOT NULL AND p_review NOT IN ('correct', 'wrong') THEN
    RAISE EXCEPTION 'admin_content_check_review: p_review must be correct, wrong or null, not %', p_review
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_review IS NOT NULL AND p_admin IS NULL THEN
    RAISE EXCEPTION 'admin_content_check_review: p_admin is required with a review' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- A review names who made it and when; clearing one clears all three.
  UPDATE public.content_checks c
     SET review      = p_review,
         reviewed_by = CASE WHEN p_review IS NULL THEN NULL ELSE p_admin END,
         reviewed_at = CASE WHEN p_review IS NULL THEN NULL ELSE now() END
   WHERE c.id = p_id
     AND c.runtime_env = p_env
  RETURNING jsonb_build_object('id', c.id, 'review', c.review, 'reviewed_by', c.reviewed_by, 'reviewed_at', c.reviewed_at)
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- One job's rows
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_content_check_job(
  p_env    TEXT,
  p_job_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_out JSONB;
BEGIN
  IF p_env IS NULL OR length(p_env) < 1 OR length(p_env) > 64 THEN
    RAISE EXCEPTION 'admin_content_check_job: p_env must be 1 to 64 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'admin_content_check_job: p_job_id is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Through content_checks_job (916). A job has a handful of rows; 100 is a backstop.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', j.id,
           'created_at', j.created_at,
           'hook', j.hook,
           'supplier', j.supplier,
           'model', j.model,
           'mode', j.mode,
           'decision', j.decision,
           'severe', j.severe,
           'check_error', j.check_error,
           'level', j.level,
           'checker_verdict', j.checker_verdict,
           'items_checked', j.items_checked,
           'latency_ms', j.latency_ms,
           'skip_reason', j.skip_reason,
           'signals', j.signals,
           'review', j.review)
           ORDER BY j.created_at, j.id), '[]'::JSONB)
    FROM (
      SELECT c.id, c.created_at, c.hook, c.supplier, c.model, c.mode, c.decision, c.severe, c.check_error,
             c.level, c.checker_verdict, c.items_checked, c.latency_ms, c.skip_reason, c.signals, c.review
        FROM public.content_checks c
       WHERE c.job_id = p_job_id
         AND c.runtime_env = p_env
       ORDER BY c.created_at, c.id
       LIMIT 100
    ) AS j
    INTO v_out;
  RETURN v_out;
END
$$;

-- ---------------------------------------------------------------------------
-- The service role's alone
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.content_check_disagrees(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.content_check_disagrees(TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.content_check_disagrees(TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.content_check_disagrees(TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.content_check_range_check(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.content_check_range_check(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION public.content_check_range_check(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.content_check_range_check(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_daily(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_daily(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_daily(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_daily(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_models(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_models(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_models(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_models(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_accounts(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_accounts(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_accounts(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_accounts(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_review(TEXT, UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_review(TEXT, UUID, TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_review(TEXT, UUID, TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_review(TEXT, UUID, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_content_check_job(TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_job(TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_job(TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_job(TEXT, UUID) TO service_role;
