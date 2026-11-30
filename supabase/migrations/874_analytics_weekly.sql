-- ============================================================================
-- 874 — customer analytics: what the weekly summary reads (ee/analytics/weekly/).
--
-- 1. analytics_week_visits(): per account, its visits that started in a range:
--    how long they lasted, how much of it was in the editor, the page most of
--    it went to, and the last page seen. A page lasts until the next one of the
--    visit, and the last one until the last activity of the visit (migration
--    795); no visit is longer than 12 hours.
-- 2. analytics_week_streaks(): the accounts whose attempts failed several times
--    in a row in a range (the longest such streak), and whether they ran or
--    visited anything after it. An attempt is one run, or all the runs of a
--    workflow or a film; it worked when anything came out of it (as in migration
--    871, which says what a run was).
-- 3. analytics_week_checkouts(): the accounts that opened a checkout in a range
--    and have not paid since, up to a moment.
-- 4. analytics_failed_runs(): the failed runs of a range, of some accounts or
--    of everyone a finding is about, newest first, as what they were: the run's
--    id, when, whose, the kind and the model, and the stored error (which the
--    server turns into a kind of failure and never passes on).
-- 5. analytics_person_timeline(): what one account did in a range, in order, a
--    page at a time: its steps, its pages, its runs and what it saved or shared.
-- 6. analytics_last_things(): the last thing each of some accounts did in a
--    range.
-- 7. analytics_save_week(): keeps a week's summary and the accounts of its
--    findings together, in place of what was there.
-- 8. analytics_week_people(): the accounts of a finding, a page at a time, and
--    whether each may be written to now (the marketing consent);
--    analytics_week_examples(): the first few of every finding of a week.
--
-- Only what a thing was and when: no prompt, no file, no title, no text a
-- person wrote. Visits to non-production hosts (next.*) are left out, as in
-- every count of visits.
--
-- Read by the server only (service role).
-- ============================================================================
SET LOCAL lock_timeout = '2s';

-- ── A page's name ───────────────────────────────────────────────────────────
-- Host and path, with every id in it as one: the same page of everyone. An
-- organization's and an app's address is a name somebody gave it: left out, and
-- so is a part that holds an address or is too long to be a page's own.
CREATE OR REPLACE FUNCTION public.analytics_page_key(p_site text, p_path text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT left(p_site || regexp_replace(regexp_replace(regexp_replace(p_path, '^/(org|app)/[^/]+', '/\1/:name', 'i'), '/([0-9]+|[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}|…|[^/]*(?:@|%40)[^/]*|[^/]{61,})(?=/|$)', '/:id', 'g'), '(?<=.)/+$', ''), 300);
$$;

CREATE OR REPLACE FUNCTION public.analytics_is_editor(p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_path ~ '^/(projects/[^/]+/workflows|editor)/';
$$;

-- ── Visits of a range ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_week_visits(
  p_from timestamptz,
  p_to timestamptz,
  p_after uuid DEFAULT NULL,
  p_limit integer DEFAULT 1000
)
RETURNS TABLE (
  user_id uuid,
  visits integer,
  seconds integer,
  editor_seconds integer,
  opened_editor boolean,
  top_page text,
  top_page_seconds integer,
  last_page text,
  last_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
AS $$
  WITH visit AS (
    SELECT s.id, s.user_id, s.started_at,
           least(greatest(s.last_seen_at, s.started_at), s.started_at + interval '12 hours') AS ended_at
    FROM public.visitor_sessions s
    WHERE s.started_at >= p_from AND s.started_at < p_to AND s.user_id IS NOT NULL AND s.site NOT LIKE 'next.%'
      AND (p_after IS NULL OR s.user_id > p_after)
  ),
  person AS (
    SELECT v.user_id, count(*)::integer AS visits,
           -- A sum holds no more than it can: whoever sends visits says how many there are.
           least(sum(extract(epoch FROM v.ended_at - v.started_at)), 2147483647)::integer AS seconds,
           max(v.ended_at) AS last_at
    FROM visit v
    GROUP BY v.user_id
    ORDER BY v.user_id
    LIMIT least(greatest(p_limit, 1), 1000)
  ),
  page AS (
    SELECT v.user_id, p.at, p.id,
           public.analytics_page_key(p.site, p.path) AS page,
           public.analytics_is_editor(p.path) AS editor,
           least(coalesce(lead(p.at) OVER (PARTITION BY p.session_id ORDER BY p.at, p.id), v.ended_at), v.ended_at) AS until
    FROM visit v
    JOIN person ON person.user_id = v.user_id
    JOIN public.pageviews p ON p.session_id = v.id
  ),
  page_time AS (
    SELECT g.user_id, g.page, g.editor, least(sum(greatest(extract(epoch FROM g.until - g.at), 0)), 2147483647)::integer AS seconds
    FROM page g
    GROUP BY g.user_id, g.page, g.editor
  ),
  editor_time AS (
    SELECT t.user_id, least(sum(t.seconds), 2147483647)::integer AS seconds FROM page_time t WHERE t.editor GROUP BY t.user_id
  ),
  top AS (
    SELECT DISTINCT ON (t.user_id) t.user_id, t.page, t.seconds FROM page_time t ORDER BY t.user_id, t.seconds DESC, t.page
  ),
  last_page AS (
    SELECT DISTINCT ON (g.user_id) g.user_id, g.page FROM page g ORDER BY g.user_id, g.at DESC, g.id DESC
  )
  SELECT person.user_id, person.visits, person.seconds, coalesce(e.seconds, 0), e.user_id IS NOT NULL,
         t.page, coalesce(t.seconds, 0), l.page, person.last_at
  FROM person
  LEFT JOIN editor_time e ON e.user_id = person.user_id
  LEFT JOIN top t ON t.user_id = person.user_id
  LEFT JOIN last_page l ON l.user_id = person.user_id
  ORDER BY person.user_id;
$$;

-- ── Failed several times in a row ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_week_streaks(p_from timestamptz, p_to timestamptz, p_min integer DEFAULT 3)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
AS $$
  WITH attempt AS (
    SELECT r.user_id, r.attempt, bool_or(r.status = 'completed') AS worked, max(r.created_at) AS at
    FROM public.analytics_counted_runs() r
    WHERE r.created_at >= p_from AND r.created_at < p_to AND r.user_id IS NOT NULL AND r.is_result AND r.attempt IS NOT NULL
      AND r.status IN ('completed', 'failed')
    GROUP BY 1, 2
  ),
  ended AS (
    SELECT a.user_id, a.at, a.worked,
           row_number() OVER (PARTITION BY a.user_id ORDER BY a.at, a.attempt)
             - row_number() OVER (PARTITION BY a.user_id, a.worked ORDER BY a.at, a.attempt) AS run
    FROM attempt a
  ),
  streak AS (
    SELECT e.user_id, count(*)::integer AS failures, min(e.at) AS failed_from, max(e.at) AS failed_to
    FROM ended e
    WHERE NOT e.worked
    GROUP BY e.user_id, e.run
    HAVING count(*) >= p_min
  ),
  worst AS (
    SELECT DISTINCT ON (s.user_id) s.* FROM streak s ORDER BY s.user_id, s.failures DESC, s.failed_to DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', w.user_id,
    'failures', w.failures,
    'failed_from', w.failed_from,
    'failed_to', w.failed_to,
    -- By their own doing: what a schedule runs goes on without them.
    'ran_again', EXISTS (SELECT 1 FROM public.analytics_counted_runs() r WHERE r.user_id = w.user_id AND r.created_at > w.failed_to AND r.asked AND r.is_result)
      OR EXISTS (SELECT 1 FROM public.workflow_executions e WHERE e.user_id = w.user_id AND e.created_at > w.failed_to AND public.analytics_is_asked(e.is_component_execution, e.trigger_type))
      OR EXISTS (SELECT 1 FROM public.pipelines f WHERE f.user_id = w.user_id AND f.created_at > w.failed_to AND f.workflow_execution_id IS NULL)
      OR EXISTS (SELECT 1 FROM public.analytics_deleted_asks a WHERE a.user_id = w.user_id AND a.asked_at > w.failed_to),
    'came_back', EXISTS (SELECT 1 FROM public.visitor_sessions v WHERE v.user_id = w.user_id AND v.started_at > w.failed_to AND v.site NOT LIKE 'next.%')
  ) ORDER BY w.failures DESC, w.user_id), '[]'::jsonb)
  FROM worst w;
$$;

-- ── Opened a checkout and did not pay ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_week_checkouts(p_from timestamptz, p_to timestamptz, p_until timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH opened AS (
    SELECT DISTINCT ON (e.user_id) e.user_id, e.at
    FROM public.journey_events e
    WHERE e.name = 'checkout_started' AND e.at >= p_from AND e.at < p_to AND e.user_id IS NOT NULL
    ORDER BY e.user_id, e.at DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', o.user_id, 'at', o.at) ORDER BY o.at DESC), '[]'::jsonb)
  FROM opened o
  -- Paid at any time from the start of the range: a second checkout after a payment is not one that failed.
  WHERE NOT EXISTS (
    SELECT 1 FROM public.journey_events p
    WHERE p.user_id = o.user_id AND p.name = 'paid' AND p.at >= p_from AND p.at < p_until
  );
$$;

-- ── The failed runs of a range ──────────────────────────────────────────────
-- p_users: these accounts. Without it: everyone the finding p_finding of the
-- week p_week is about.
CREATE OR REPLACE FUNCTION public.analytics_failed_runs(
  p_from timestamptz,
  p_to timestamptz,
  p_users uuid[] DEFAULT NULL,
  p_week date DEFAULT NULL,
  p_finding text DEFAULT NULL,
  p_limit integer DEFAULT 5000
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '55s'
AS $$
  -- Two queries, each of which finds the runs by whose they are.
  WITH failed AS (
    SELECT r.run AS id, r.user_id, r.created_at, r.kind, r.model, r.error
    FROM public.analytics_counted_runs() r
    WHERE p_users IS NOT NULL AND r.user_id = ANY (p_users)
      AND r.created_at >= p_from AND r.created_at < p_to AND r.status = 'failed' AND r.run IS NOT NULL
    UNION ALL
    SELECT r.run, r.user_id, r.created_at, r.kind, r.model, r.error
    FROM public.weekly_people w
    JOIN public.analytics_counted_runs() r ON r.user_id = w.user_id
    WHERE p_users IS NULL AND w.week = p_week AND w.finding = p_finding
      AND r.created_at >= p_from AND r.created_at < p_to AND r.status = 'failed' AND r.run IS NOT NULL
  ),
  shown AS (
    SELECT * FROM failed ORDER BY created_at DESC, id LIMIT least(greatest(p_limit, 1), 5000)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM failed),
    'runs', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'user_id', s.user_id, 'at', s.created_at, 'kind', s.kind, 'model', s.model, 'error', s.error
    ) ORDER BY s.created_at DESC, s.id) FROM shown s), '[]'::jsonb)
  );
$$;

-- ── What one account did ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_person_timeline(p_user uuid, p_from timestamptz, p_to timestamptz, p_limit integer DEFAULT 500, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH thing AS (
    SELECT e.at, 'step' AS what, e.name AS name, NULL::uuid AS run, NULL::text AS kind, NULL::text AS model, NULL::text AS status, NULL::text AS error
    FROM public.journey_events e
    WHERE e.user_id = p_user AND e.at >= p_from AND e.at < p_to
    UNION ALL
    SELECT p.at, 'page', public.analytics_page_key(p.site, p.path), NULL, CASE WHEN public.analytics_is_editor(p.path) THEN 'editor' END, NULL, NULL, NULL
    FROM public.pageviews p
    WHERE p.user_id = p_user AND p.at >= p_from AND p.at < p_to AND p.site NOT LIKE 'next.%'
    UNION ALL
    SELECT r.created_at, 'run', NULL, r.run, r.kind, r.model, r.status, r.error
    FROM public.analytics_counted_runs() r
    WHERE r.user_id = p_user AND r.created_at >= p_from AND r.created_at < p_to AND r.is_result AND r.run IS NOT NULL
    UNION ALL
    SELECT c.started_at, 'run', NULL, c.job_id, 'copilot-turn', left(c.model_id, 120), CASE WHEN c.status = 'failed' THEN 'failed' ELSE 'completed' END, NULL
    FROM public.copilot_turns c
    WHERE c.user_id = p_user AND c.started_at >= p_from AND c.started_at < p_to
    UNION ALL
    SELECT w.created_at, 'workflow', NULL, NULL, CASE WHEN w.template_id IS NULL THEN NULL ELSE 'template' END, NULL, NULL, NULL
    FROM public.workflows w
    WHERE w.user_id = p_user AND w.created_at >= p_from AND w.created_at < p_to AND public.analytics_is_own_workflow(w.settings)
      -- As a day counts it (871): not one the assistant was opened with, and nothing was written to.
      AND NOT EXISTS (SELECT 1 FROM public.copilot_threads t WHERE t.workflow_id = w.id AND t.created_workflow AND t.user_turn_count = 0)
    UNION ALL
    SELECT s.created_at, 'share', NULL, NULL, NULL, NULL, NULL, NULL
    FROM public.share_links s
    WHERE s.owner_id = p_user AND s.created_at >= p_from AND s.created_at < p_to
  ),
  shown AS (
    SELECT * FROM thing ORDER BY at, what, run, name LIMIT least(greatest(p_limit, 1), 1000) OFFSET greatest(p_offset, 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM thing),
    'things', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'at', s.at, 'what', s.what, 'name', s.name, 'run', s.run, 'kind', s.kind, 'model', s.model, 'status', s.status, 'error', s.error
    ) ORDER BY s.at, s.what, s.run, s.name) FROM shown s), '[]'::jsonb)
  );
$$;

-- ── The last thing each did ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_last_things(p_users uuid[], p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH person AS (
    SELECT u.id FROM unnest(p_users[1:200]) AS u(id)
  )
  SELECT coalesce(jsonb_object_agg(person.id, l.thing), '{}'::jsonb)
  FROM person
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object('at', t.at, 'what', t.what, 'name', t.name, 'run', t.run, 'kind', t.kind, 'model', t.model, 'status', t.status, 'error', t.error) AS thing
    FROM (
      (SELECT r.created_at AS at, 'run' AS what, NULL::text AS name, r.run AS run, r.kind AS kind, r.model AS model, r.status, r.error AS error
       FROM public.analytics_counted_runs() r
       WHERE r.user_id = person.id AND r.created_at >= p_from AND r.created_at < p_to AND r.is_result AND r.run IS NOT NULL
       ORDER BY r.created_at DESC LIMIT 1)
      UNION ALL
      (SELECT c.started_at, 'run', NULL, c.job_id, 'copilot-turn', left(c.model_id, 120), CASE WHEN c.status = 'failed' THEN 'failed' ELSE 'completed' END, NULL
       FROM public.copilot_turns c
       WHERE c.user_id = person.id AND c.started_at >= p_from AND c.started_at < p_to
       ORDER BY c.started_at DESC LIMIT 1)
      UNION ALL
      (SELECT e.at, 'step', e.name, NULL, NULL, NULL, NULL, NULL
       FROM public.journey_events e
       WHERE e.user_id = person.id AND e.at >= p_from AND e.at < p_to
       ORDER BY e.at DESC LIMIT 1)
      UNION ALL
      (SELECT p.at, 'page', public.analytics_page_key(p.site, p.path), NULL, CASE WHEN public.analytics_is_editor(p.path) THEN 'editor' END, NULL, NULL, NULL
       FROM public.pageviews p
       WHERE p.user_id = person.id AND p.at >= p_from AND p.at < p_to AND p.site NOT LIKE 'next.%'
       ORDER BY p.at DESC LIMIT 1)
    ) t
    ORDER BY t.at DESC
    LIMIT 1
  ) l;
$$;

-- ── Keeping a week ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_save_week(p_week date, p_data jsonb, p_words jsonb, p_written_by text, p_people jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_people integer;
BEGIN
  INSERT INTO public.weekly_summaries AS w (week, data, words, written_by, created_at)
  VALUES (p_week, p_data, p_words, p_written_by, now())
  ON CONFLICT (week) DO UPDATE SET data = EXCLUDED.data, words = EXCLUDED.words, written_by = EXCLUDED.written_by, created_at = now();

  DELETE FROM public.weekly_people WHERE week = p_week;
  INSERT INTO public.weekly_people (week, finding, user_id, position, pattern, detail)
  SELECT p_week, x.finding, x.user_id, x.position, x.pattern, coalesce(x.detail, '{}'::jsonb)
  FROM jsonb_to_recordset(p_people) AS x(finding text, user_id uuid, position integer, pattern text, detail jsonb)
  -- An account deleted meanwhile is not kept.
  JOIN public.profiles a ON a.id = x.user_id
  ON CONFLICT (week, finding, user_id) DO NOTHING;
  GET DIAGNOSTICS v_people = ROW_COUNT;
  RETURN v_people;
END;
$$;

-- ── The people of a finding ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.analytics_week_people(
  p_week date,
  p_finding text,
  p_pattern text DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH matching AS (
    SELECT p.user_id, p.position, p.pattern, p.detail
    FROM public.weekly_people p
    WHERE p.week = p_week AND p.finding = p_finding
      AND (p_pattern IS NULL OR p.pattern = p_pattern)
      AND (p_source IS NULL OR p.detail ->> 'source' = p_source)
  ),
  shown AS (
    SELECT * FROM matching ORDER BY position, user_id LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matching),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('source', s.source, 'people', s.people) ORDER BY s.people DESC, s.source)
      FROM (SELECT p.detail ->> 'source' AS source, count(*) AS people FROM public.weekly_people p
            WHERE p.week = p_week AND p.finding = p_finding AND p.detail ->> 'source' IS NOT NULL GROUP BY 1) s), '[]'::jsonb),
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id', s.user_id, 'email', a.email, 'full_name', a.full_name, 'created_at', a.created_at, 'pattern', s.pattern, 'detail', s.detail,
      -- As it stands now: an answer can be taken back any day.
      'may_write', EXISTS (SELECT 1 FROM public.user_consents c WHERE c.user_id = s.user_id AND c.kind = 'marketing_email' AND c.status = 'granted')
    ) ORDER BY s.position, s.user_id) FROM shown s JOIN public.profiles a ON a.id = s.user_id), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION public.analytics_week_examples(p_week date, p_per_finding integer DEFAULT 5)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('finding', e.finding, 'user_id', e.user_id, 'email', a.email) ORDER BY e.finding, e.nth), '[]'::jsonb)
  FROM (
    SELECT p.finding, p.user_id, row_number() OVER (PARTITION BY p.finding ORDER BY p.position, p.user_id) AS nth
    FROM public.weekly_people p
    WHERE p.week = p_week
  ) e
  JOIN public.profiles a ON a.id = e.user_id
  WHERE e.nth <= least(greatest(p_per_finding, 1), 20);
$$;

COMMENT ON FUNCTION public.analytics_save_week(date, jsonb, jsonb, text, jsonb) IS 'Keeps a week''s summary and the accounts of its findings, in place of what was there. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_week_people(date, text, text, text, integer, integer) IS 'The accounts of a finding of a week, a page at a time. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_week_examples(date, integer) IS 'The first few accounts of every finding of a week. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_page_key(text, text) IS 'A page as host and path, its ids as one. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_is_editor(text) IS 'Whether a path is the editor''s. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_week_visits(timestamptz, timestamptz, uuid, integer) IS 'Per account, its visits of a range: how long, where most of it went, the last page. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_week_streaks(timestamptz, timestamptz, integer) IS 'The accounts whose attempts failed several times in a row in a range. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_week_checkouts(timestamptz, timestamptz, timestamptz) IS 'The accounts that opened a checkout in a range and have not paid. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_failed_runs(timestamptz, timestamptz, uuid[], date, text, integer) IS 'The failed runs of some accounts, or of a finding''s, in a range, newest first. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_person_timeline(uuid, timestamptz, timestamptz, integer, integer) IS 'What one account did in a range, in order, a page at a time. Service role only. Migration 874.';
COMMENT ON FUNCTION public.analytics_last_things(uuid[], timestamptz, timestamptz) IS 'The last thing each of some accounts did in a range. Service role only. Migration 874.';

REVOKE ALL ON FUNCTION public.analytics_page_key(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_page_key(text, text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_page_key(text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_page_key(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_is_editor(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_is_editor(text) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_is_editor(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_is_editor(text) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_week_visits(timestamptz, timestamptz, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_week_visits(timestamptz, timestamptz, uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_week_visits(timestamptz, timestamptz, uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_week_visits(timestamptz, timestamptz, uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_week_streaks(timestamptz, timestamptz, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_week_streaks(timestamptz, timestamptz, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_week_streaks(timestamptz, timestamptz, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_week_streaks(timestamptz, timestamptz, integer) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_week_checkouts(timestamptz, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_week_checkouts(timestamptz, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_week_checkouts(timestamptz, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_week_checkouts(timestamptz, timestamptz, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_failed_runs(timestamptz, timestamptz, uuid[], date, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_failed_runs(timestamptz, timestamptz, uuid[], date, text, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_failed_runs(timestamptz, timestamptz, uuid[], date, text, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_failed_runs(timestamptz, timestamptz, uuid[], date, text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_person_timeline(uuid, timestamptz, timestamptz, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_person_timeline(uuid, timestamptz, timestamptz, integer, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_person_timeline(uuid, timestamptz, timestamptz, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_person_timeline(uuid, timestamptz, timestamptz, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_last_things(uuid[], timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_last_things(uuid[], timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_last_things(uuid[], timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_last_things(uuid[], timestamptz, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_save_week(date, jsonb, jsonb, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_save_week(date, jsonb, jsonb, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_save_week(date, jsonb, jsonb, text, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_save_week(date, jsonb, jsonb, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_week_people(date, text, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_week_people(date, text, text, text, integer, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_week_people(date, text, text, text, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_week_people(date, text, text, text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.analytics_week_examples(date, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_week_examples(date, integer) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_week_examples(date, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_week_examples(date, integer) TO service_role;
