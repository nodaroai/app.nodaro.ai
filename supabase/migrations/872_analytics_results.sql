-- ============================================================================
-- 872 — customer analytics: what the nightly run worked out, and what an admin
-- enters for it (ee/analytics/).
--
-- 1. customer_health: how each account is doing as of the last run: the score,
--    the risk of leaving, why (our own sentences, in two languages) and the
--    next thing to do. Goes with the account.
-- 2. customer_health_days: the score of a day, for "a week ago" and for charts.
--    Goes with the account, and after 400 days.
-- 3. analytics_results: the company's numbers of a night, one row per model
--    (activation, value per source, retention, recurring revenue). Counts and
--    sums; nobody is in them.
-- 4. analytics_checks: each number held to a source outside this database, and
--    by how much it differed.
-- 5. ad_spend, provider_invoices: what an admin enters once a month, since
--    nothing else here knows it.
-- 6. analytics_settings: the few switches of it.
-- 7. experiment_members: who is in an experiment and in which half. Goes with
--    the account.
-- 8. customer_segments: what the mailing tool was last told of an account that
--    said yes to marketing messages, so only changes are sent. Goes with the
--    account; its address then waits in segment_clears until the tool was told
--    to forget what it was told, the next night.
-- 9. clarity_days: the recording tool's own totals per day, page, source,
--    channel and device: never a person.
-- 10. weekly_summaries: the week as numbers and as words; weekly_people: the
--    accounts each finding is about, the first few its examples. A person goes
--    with the account.
-- 11. customer_old_days: what an account's days that are no longer kept came to:
--    how many results, and what its runs cost. Goes with the account.
-- 12. numbers_keys: the keys an admin made for their assistant, each as its hash.
--    A key opens the numbers and nothing else. Goes with the account, and when its
--    owner is an admin no more.
--
-- Locks: of the live tables profiles alone, by foreign keys and two triggers, which take
-- SHARE ROW EXCLUSIVE alike (see 870): writes to it wait for this file, reads do not.
--
-- Written and read by the server only (service role). RLS on, no policies.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.customer_health (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  stage text NOT NULL CHECK (stage IN ('new', 'active', 'left')),
  risk text CHECK (risk IS NULL OR risk IN ('low', 'medium', 'high')),
  -- [{ rule, points, text: { en, he } }], the one that counts most first.
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_action text NOT NULL DEFAULT 'none',
  last_active_on date,
  reached_aha boolean,
  value_usd numeric(14, 2),
  -- What it paid, after fees and what was returned.
  net_usd numeric(14, 2),
  -- Where it first came from (journey/touch-source.ts).
  source text,
  computed_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.customer_health IS
  'How each account is doing as of the last nightly run. Service role only. Migration 872.';

CREATE INDEX IF NOT EXISTS idx_customer_health_risk ON public.customer_health (risk, score) WHERE risk IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.customer_health_days (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day date NOT NULL,
  score smallint NOT NULL,
  stage text NOT NULL,
  risk text,
  next_action text NOT NULL,
  PRIMARY KEY (user_id, day)
);

COMMENT ON TABLE public.customer_health_days IS
  'The health score of an account on a day. Service role only. Migration 872.';

CREATE INDEX IF NOT EXISTS idx_customer_health_days_day ON public.customer_health_days (day);

CREATE TABLE IF NOT EXISTS public.analytics_results (
  name text NOT NULL,
  as_of date NOT NULL,
  data jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, as_of)
);

COMMENT ON TABLE public.analytics_results IS
  'The company''s numbers of a night, one row per model: counts and sums. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.analytics_checks (
  name text NOT NULL,
  -- What it is about: '2026-11', 'now'.
  period text NOT NULL,
  -- Null: it could not be told (nothing to compare with yet).
  ok boolean,
  ours numeric,
  theirs numeric,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, period)
);

COMMENT ON TABLE public.analytics_checks IS
  'Each number held to a source outside this database. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.ad_spend (
  -- The first of the month.
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 80),
  usd numeric(12, 2) NOT NULL CHECK (usd >= 0 AND usd < 100000000),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, source)
);

COMMENT ON TABLE public.ad_spend IS
  'What was spent on a source in a month, entered by an admin. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.provider_invoices (
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  lane text NOT NULL CHECK (length(lane) BETWEEN 1 AND 80),
  usd numeric(12, 2) NOT NULL CHECK (usd >= 0 AND usd < 100000000),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, lane)
);

COMMENT ON TABLE public.provider_invoices IS
  'What a model provider invoiced for a month, entered by an admin. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.analytics_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.analytics_settings IS
  'The few switches of the customer analytics. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.experiment_members (
  experiment text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  arm text NOT NULL CHECK (arm IN ('message', 'control')),
  entered_on date NOT NULL,
  -- The next action the message would be about.
  action text NOT NULL,
  -- May be written to: the marketing consent on the day they entered.
  reachable boolean NOT NULL DEFAULT false,
  PRIMARY KEY (experiment, user_id)
);

COMMENT ON TABLE public.experiment_members IS
  'Who is in an experiment and in which half. Service role only. Migration 872.';

CREATE INDEX IF NOT EXISTS idx_experiment_members_user ON public.experiment_members (user_id);

CREATE TABLE IF NOT EXISTS public.customer_segments (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  sent jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.customer_segments IS
  'What the mailing tool was last told of an account that said yes to marketing messages. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.segment_clears (
  email text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.segment_clears IS
  'The addresses of deleted accounts the mailing tool still holds a segment of, until it is cleared there. Service role only. Migration 872.';

-- A deleted account the mailing tool was told something of.
CREATE OR REPLACE FUNCTION public.analytics_clear_segment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.segment_clears (email)
  SELECT lower(btrim(OLD.email))
  WHERE btrim(coalesce(OLD.email, '')) <> '' AND EXISTS (SELECT 1 FROM public.customer_segments s WHERE s.user_id = OLD.id)
  ON CONFLICT (email) DO NOTHING;
  RETURN OLD;
END;
$$;

COMMENT ON FUNCTION public.analytics_clear_segment() IS
  'Keeps the address of a deleted account until the mailing tool forgot its segment. Trigger only. Migration 872.';

REVOKE ALL ON FUNCTION public.analytics_clear_segment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_clear_segment() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_clear_segment() FROM authenticated;

-- Before: the segment goes with the account.
CREATE OR REPLACE TRIGGER trg_analytics_clear_segment
  BEFORE DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.analytics_clear_segment();

CREATE TABLE IF NOT EXISTS public.clarity_days (
  day date NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('page', 'source', 'channel', 'device')),
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 300),
  sessions integer NOT NULL DEFAULT 0,
  bot_sessions integer NOT NULL DEFAULT 0,
  users integer NOT NULL DEFAULT 0,
  dead_click_sessions integer NOT NULL DEFAULT 0,
  rage_click_sessions integer NOT NULL DEFAULT 0,
  quick_back_sessions integer NOT NULL DEFAULT 0,
  error_sessions integer NOT NULL DEFAULT 0,
  scroll_depth numeric(6, 2),
  active_seconds integer NOT NULL DEFAULT 0,
  pulled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, dimension, key)
);

COMMENT ON TABLE public.clarity_days IS
  'The recording tool''s own totals per day, page, source, channel and device. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.weekly_summaries (
  -- The Monday the week began.
  week date PRIMARY KEY CHECK (extract(isodow FROM week) = 1),
  -- The numbers and the findings, all ours.
  data jsonb NOT NULL,
  -- { en, he }: what was written from them.
  words jsonb,
  -- Which model wrote the words; null when they were written without one.
  written_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz
);

COMMENT ON TABLE public.weekly_summaries IS
  'What users did in a week, as numbers and as words. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.weekly_people (
  week date NOT NULL REFERENCES public.weekly_summaries(week) ON DELETE CASCADE,
  finding text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- In the order they are shown; the first few are the examples.
  position integer NOT NULL DEFAULT 0,
  -- What this one has in common with others of the finding.
  pattern text,
  -- Counts of its week (seconds on the site, steps reached, failures in a row).
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (week, finding, user_id)
);

COMMENT ON TABLE public.weekly_people IS
  'The accounts each finding of a week is about. Service role only. Migration 872.';

CREATE INDEX IF NOT EXISTS idx_weekly_people_user ON public.weekly_people (user_id);
CREATE INDEX IF NOT EXISTS idx_weekly_people_order ON public.weekly_people (week, finding, position);

CREATE TABLE IF NOT EXISTS public.customer_old_days (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- The newest day that is in it: an older one that is counted again is not added again.
  last_day date NOT NULL,
  runs bigint NOT NULL DEFAULT 0,
  succeeded bigint NOT NULL DEFAULT 0,
  cost_usd numeric(16, 6) NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.customer_old_days IS
  'What an account''s days that are no longer kept came to: one sum, without which what it cost would shrink as they go. Service role only. Migration 872.';

CREATE TABLE IF NOT EXISTS public.numbers_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- SHA-256 of the key, which is shown once and kept nowhere.
  key_hash text NOT NULL UNIQUE CHECK (length(key_hash) = 64),
  -- Its last letters, to tell one from another.
  ends_with text NOT NULL CHECK (length(ends_with) = 4),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

COMMENT ON TABLE public.numbers_keys IS
  'The keys an admin made for their assistant: each opens the customer numbers over MCP and nothing else. Service role only. Migration 872.';

CREATE INDEX IF NOT EXISTS idx_numbers_keys_owner ON public.numbers_keys (owner_id);

-- Somebody who is an admin no more: their keys go, and do not come back with the role. And somebody who becomes one
-- begins with none: one that was just being made when the role went is not there after it.
CREATE OR REPLACE FUNCTION public.analytics_drop_numbers_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.numbers_keys WHERE owner_id = NEW.id;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.analytics_drop_numbers_keys() IS
  'Takes away the numbers keys of an account that is an admin''s no more. Trigger only. Migration 872.';

REVOKE ALL ON FUNCTION public.analytics_drop_numbers_keys() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_drop_numbers_keys() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_drop_numbers_keys() FROM authenticated;

CREATE OR REPLACE TRIGGER trg_analytics_drop_numbers_keys
  AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW
  WHEN ((OLD.role IN ('admin', 'super_admin')) <> (NEW.role IN ('admin', 'super_admin')))
  EXECUTE FUNCTION public.analytics_drop_numbers_keys();

ALTER TABLE public.customer_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_health_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiment_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.segment_clears ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clarity_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_old_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.numbers_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.customer_health FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.customer_health_days FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.analytics_results FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.analytics_checks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ad_spend FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.provider_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.analytics_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.experiment_members FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.customer_segments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.segment_clears FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.clarity_days FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.weekly_summaries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.weekly_people FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.customer_old_days FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.numbers_keys FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.customer_health TO service_role;
GRANT ALL ON public.customer_health_days TO service_role;
GRANT ALL ON public.analytics_results TO service_role;
GRANT ALL ON public.analytics_checks TO service_role;
GRANT ALL ON public.ad_spend TO service_role;
GRANT ALL ON public.provider_invoices TO service_role;
GRANT ALL ON public.analytics_settings TO service_role;
GRANT ALL ON public.experiment_members TO service_role;
GRANT ALL ON public.customer_segments TO service_role;
GRANT ALL ON public.segment_clears TO service_role;
GRANT ALL ON public.clarity_days TO service_role;
GRANT ALL ON public.weekly_summaries TO service_role;
GRANT ALL ON public.weekly_people TO service_role;
GRANT ALL ON public.customer_old_days TO service_role;
GRANT ALL ON public.numbers_keys TO service_role;

-- ── Old credits ─────────────────────────────────────────────────────────────
-- The credit unit changed once (migration 289) and the ledger kept its old rows
-- as they were, while the holds of the same runs were rewritten. Both sums from
-- before it, so the copy that rewrites them can be checked.
CREATE OR REPLACE FUNCTION public.analytics_credit_unit_sums()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'changed_at', s.applied_at,
    'ledger_used', coalesce((SELECT -sum(c.amount) FROM public.credit_transactions c WHERE c.created_at < s.applied_at AND c.source = 'usage'), 0),
    'held', coalesce((SELECT sum(u.credits_used) FROM public.usage_logs u WHERE u.created_at < s.applied_at), 0)
  )
  FROM (SELECT (SELECT r.applied_at FROM public.credit_redenomination_state r WHERE r.id = 1) AS applied_at) s;
$$;

COMMENT ON FUNCTION public.analytics_credit_unit_sums() IS
  'What the ledger and the holds say was used before the credit unit changed. Service role only. Migration 872.';

REVOKE ALL ON FUNCTION public.analytics_credit_unit_sums() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_credit_unit_sums() FROM anon;
REVOKE ALL ON FUNCTION public.analytics_credit_unit_sums() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_credit_unit_sums() TO service_role;

-- ── How long it is kept ─────────────────────────────────────────────────────
-- What people did is kept for 25 months and the daily scores for 400 days;
-- money stays for bookkeeping, without naming anyone once the account is gone.
CREATE OR REPLACE FUNCTION public.analytics_forget_old(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_behavior date := p_today - 762;
  v_scores date := p_today - 400;
  v_days integer;
  v_health integer;
  v_results integer;
  v_runs integer;
  v_clarity integer;
  v_visits integer;
  v_events integer;
  v_people integer;
  v_deleted integer;
BEGIN
  -- The accounts first: one that is being deleted is waited for, and one that would be after this waits.
  PERFORM 1 FROM public.profiles p
  WHERE p.id IN (SELECT d.user_id FROM public.customer_days d WHERE d.day < v_behavior)
  ORDER BY p.id FOR KEY SHARE;
  WITH gone AS (
    DELETE FROM public.customer_days WHERE day < v_behavior RETURNING user_id, day, runs, succeeded, cost_usd
  ), kept AS (
    INSERT INTO public.customer_old_days AS o (user_id, last_day, runs, succeeded, cost_usd)
    SELECT g.user_id, max(g.day), sum(g.runs), sum(g.succeeded), sum(g.cost_usd)
    FROM gone g
    LEFT JOIN public.customer_old_days was ON was.user_id = g.user_id
    WHERE was.last_day IS NULL OR g.day > was.last_day
    GROUP BY g.user_id
    ON CONFLICT (user_id) DO UPDATE SET
      last_day = EXCLUDED.last_day, runs = o.runs + EXCLUDED.runs, succeeded = o.succeeded + EXCLUDED.succeeded, cost_usd = o.cost_usd + EXCLUDED.cost_usd
    RETURNING 1
  )
  SELECT count(*) INTO v_days FROM gone;
  -- What a deleted run was counted as: once its day is counted no more. And one whose account went at the same
  -- moment as the run did, so neither saw the other: without its account and its moment, like the others (migration 870).
  DELETE FROM public.analytics_deleted_runs WHERE created_at < (p_today - 40)::timestamp AT TIME ZONE 'UTC';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  -- What a run was part of, as long as what people did: a week is looked at again long after it. And one that was kept at
  -- the same moment as its account went, as above.
  DELETE FROM public.analytics_run_places r
  WHERE r.kept_at < v_behavior::timestamp AT TIME ZONE 'UTC' OR (r.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = r.user_id));
  UPDATE public.analytics_deleted_runs d
  SET user_id = NULL, created_at = date_trunc('day', d.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', started_at = NULL, attempt = NULL,
      kind = public.analytics_kept_kind(d.kind), model = public.analytics_kept_model(d.model)
  WHERE d.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = d.user_id);
  DELETE FROM public.analytics_deleted_asks a
  WHERE a.asked_at < (p_today - 40)::timestamp AT TIME ZONE 'UTC' OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.user_id);
  DELETE FROM public.customer_health_days WHERE day < v_scores;
  GET DIAGNOSTICS v_health = ROW_COUNT;
  -- The numbers of a night stay once a month after 400 days.
  DELETE FROM public.analytics_results WHERE as_of < v_scores AND extract(day FROM as_of) <> 1;
  GET DIAGNOSTICS v_results = ROW_COUNT;
  DELETE FROM public.analytics_runs WHERE started_at < v_scores;
  GET DIAGNOSTICS v_runs = ROW_COUNT;
  DELETE FROM public.clarity_days WHERE day < v_behavior;
  GET DIAGNOSTICS v_clarity = ROW_COUNT;
  -- The visits (migration 795) and their pages, which go with them.
  DELETE FROM public.journey_events WHERE at < v_behavior;
  GET DIAGNOSTICS v_events = ROW_COUNT;
  DELETE FROM public.visitor_sessions WHERE started_at < v_behavior;
  GET DIAGNOSTICS v_visits = ROW_COUNT;
  -- An address the mailing tool could not be asked about for a month (it is off here).
  DELETE FROM public.segment_clears WHERE created_at < (p_today - 30)::timestamp AT TIME ZONE 'UTC';
  -- A week's numbers stay; who it was about does not.
  DELETE FROM public.weekly_people WHERE week < v_behavior;
  GET DIAGNOSTICS v_people = ROW_COUNT;
  RETURN jsonb_build_object(
    'customer_days', v_days, 'customer_health_days', v_health, 'analytics_results', v_results, 'analytics_runs', v_runs,
    'clarity_days', v_clarity, 'journey_events', v_events, 'visitor_sessions', v_visits, 'weekly_people', v_people, 'deleted_runs', v_deleted
  );
END;
$$;

COMMENT ON FUNCTION public.analytics_forget_old(date) IS
  'Removes what is older than it is kept: behavior after 25 months (of an account''s days one sum stays), daily scores after 400 days. Service role only. Migration 872.';

REVOKE ALL ON FUNCTION public.analytics_forget_old(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.analytics_forget_old(date) FROM anon;
REVOKE ALL ON FUNCTION public.analytics_forget_old(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_forget_old(date) TO service_role;
