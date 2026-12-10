-- 943 — the content check's fourth supplier: the default provider, `kie`
-- (decided 2026-12-10).
--
-- A deployment's content check may now be asked about the requests sent to
-- the default provider, at the request hook only: its results are never
-- checked. The check's record (`content_checks`, 916) names the supplier of
-- every row, so its CHECK takes `kie` beside the other three, and the admin
-- list of checks (`admin_content_check_list`, 929) takes it as a filter.
--
-- Nothing else changes: the default provider's own request mode lives in the
-- settings row (`content_check_settings:<env>`), and a row saved before it
-- existed reads it as off. Set it only once this migration is live: until then
-- a `kie` row cannot be written, so its check is not recorded (the send goes
-- on, logged), and the admin page refuses any mode but off.
--
-- The constraint is replaced with no scan and no rewrite: dropped and added
-- NOT VALID in this one transaction, whose ACCESS EXCLUSIVE lock on the table
-- is held only for those two catalog changes (bounded by `lock_timeout`).
-- It is deliberately left NOT VALID: a VALIDATE here would scan the whole
-- table while that lock is still held (a migration is one transaction), and
-- nothing needs it. Postgres enforces a NOT VALID CHECK on every row written
-- or updated from now on, exactly as a validated one; only rows written before
-- it are not re-read, and every one of those names one of the other three
-- suppliers, which the old constraint already required. (Validating it later,
-- in a transaction of its own, takes only SHARE UPDATE EXCLUSIVE and is not
-- needed for anything this platform does.)

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The record's supplier
-- ---------------------------------------------------------------------------

DO $do$
DECLARE
  v_name TEXT;
BEGIN
  -- 916 declared the CHECK inline, so its name is the one Postgres gave it: found by what it holds.
  FOR v_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.content_checks'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%supplier%'
  LOOP
    EXECUTE format('ALTER TABLE public.content_checks DROP CONSTRAINT %I', v_name);
  END LOOP;
END
$do$;

ALTER TABLE public.content_checks
  ADD CONSTRAINT content_checks_supplier_check
  CHECK (supplier IN ('alternate-route', 'fal', 'replicate', 'kie')) NOT VALID;

-- ---------------------------------------------------------------------------
-- The list of checks: the supplier filter takes `kie` (929's body otherwise unchanged)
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
  IF p_supplier IS NOT NULL AND p_supplier NOT IN ('alternate-route', 'fal', 'replicate', 'kie') THEN
    RAISE EXCEPTION 'admin_content_check_list: p_supplier must be alternate-route, fal, replicate or kie, not %', p_supplier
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

REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM anon;
REVOKE ALL ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content_check_list(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, INT, INT) TO service_role;
