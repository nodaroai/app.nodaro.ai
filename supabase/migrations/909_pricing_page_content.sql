-- 909: The pricing page's content (Admin -> Pricing page) and its history.
--
-- 1. pricing_page_content: one row per environment (runtime_env, the key the
--    backend reads from lib/runtime-env.ts `getRuntimeEnv`), holding what an
--    admin saved there for the pricing block: which models its cards list, in
--    what order and how each is worded, the models hidden from its full table,
--    the recommended plan, the struck prices and their labels, and the fixed
--    start of "What do you make?". Who saved it last, and when. No price lives
--    here: every figure the page shows is read from the price list and the
--    plans.
--    One row per environment, decided on 6 December 2026: staging and
--    production share this database, so a save on staging must never show on
--    production. To go back to one content for every environment, change this
--    table's key and backend/src/ee/billing/pricing-page/content.ts.
-- 2. pricing_page_content_changes: one row per save, written by a trigger
--    whoever writes: the environment, the content before and after, who saved
--    it and when. Admins read it (RLS, is_admin()) and the service reads it;
--    no role the app uses may write it, so only the trigger does (the
--    database owner aside).
-- 3. pricing_page_usage_medians(...): over a window, the median count of
--    finished top-level images and videos made by the customers whose
--    subscription is in one of the given statuses and on one of the given
--    prices, and how many such customers there are. The page's starting
--    values read it (cached for an hour by the backend); the backend names the
--    job types, the statuses and the prices (its own environment's payment
--    catalog, which leaves out the other mode's test subscriptions), so the
--    classification stays in one place in code.
--
-- Nothing here changes an existing table. Re-runnable: CI re-applies the
-- newest migration.

SET LOCAL lock_timeout = '2s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pricing_page_content (
  runtime_env TEXT PRIMARY KEY CHECK (runtime_env <> ''),
  content JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- No foreign key: who saved must never be the reason a save fails.
  updated_by UUID
);

ALTER TABLE public.pricing_page_content ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pricing_page_content FROM PUBLIC;
REVOKE ALL ON public.pricing_page_content FROM anon;
REVOKE ALL ON public.pricing_page_content FROM authenticated;
REVOKE ALL ON public.pricing_page_content FROM service_role;
-- An admin's session reads it through the policy below; the backend reads and writes it as the service.
GRANT SELECT ON public.pricing_page_content TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pricing_page_content TO service_role;

DROP POLICY IF EXISTS "Admins read the pricing page content" ON public.pricing_page_content;
CREATE POLICY "Admins read the pricing page content" ON public.pricing_page_content
  FOR SELECT USING (public.is_admin());

COMMENT ON TABLE public.pricing_page_content IS
  'One row per environment: the pricing page content an admin saved there (Admin -> Pricing page). Written by the '
  'backend only; every write is recorded in pricing_page_content_changes by a trigger.';

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pricing_page_content_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  runtime_env TEXT NOT NULL,
  old_content JSONB,
  new_content JSONB NOT NULL,
  -- No foreign key: history must never be the reason a save fails.
  changed_by UUID,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pricing_page_content_changes_env_at
  ON public.pricing_page_content_changes (runtime_env, changed_at DESC);

ALTER TABLE public.pricing_page_content_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pricing_page_content_changes FROM PUBLIC;
REVOKE ALL ON public.pricing_page_content_changes FROM anon;
REVOKE ALL ON public.pricing_page_content_changes FROM authenticated;
REVOKE ALL ON public.pricing_page_content_changes FROM service_role;
GRANT SELECT ON public.pricing_page_content_changes TO authenticated;
GRANT SELECT ON public.pricing_page_content_changes TO service_role;

DROP POLICY IF EXISTS "Admins read the pricing page changes" ON public.pricing_page_content_changes;
CREATE POLICY "Admins read the pricing page changes" ON public.pricing_page_content_changes
  FOR SELECT USING (public.is_admin());

COMMENT ON TABLE public.pricing_page_content_changes IS
  'One row per write of pricing_page_content (trigger pricing_page_record_change): the environment, the content '
  'before and after, who and when. Read by admins and the service; written only by the trigger.';

-- Every write is a save: even one that sends the same content again is recorded.
CREATE OR REPLACE FUNCTION public.pricing_page_record_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.pricing_page_content_changes (runtime_env, old_content, new_content, changed_by, changed_at)
  VALUES (
    NEW.runtime_env,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.content ELSE NULL END,
    NEW.content,
    NEW.updated_by,
    COALESCE(NEW.updated_at, now())
  );
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.pricing_page_record_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pricing_page_record_change() FROM anon;
REVOKE ALL ON FUNCTION public.pricing_page_record_change() FROM authenticated;

DROP TRIGGER IF EXISTS pricing_page_record_change ON public.pricing_page_content;
CREATE TRIGGER pricing_page_record_change
  AFTER INSERT OR UPDATE ON public.pricing_page_content
  FOR EACH ROW
  EXECUTE FUNCTION public.pricing_page_record_change();

-- 3 ---------------------------------------------------------------------------
-- A customer counts once, however many subscription rows they have; one who
-- made nothing in the window counts with 0. Only finished jobs count, and only
-- a top-level one (a job with a parent is a step of another).
CREATE OR REPLACE FUNCTION public.pricing_page_usage_medians(
  p_since TIMESTAMPTZ,
  p_statuses TEXT[],
  p_price_ids TEXT[],
  p_image_types TEXT[],
  p_video_types TEXT[]
)
RETURNS TABLE (customers INTEGER, median_images DOUBLE PRECISION, median_videos DOUBLE PRECISION)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH subscribed AS (
    SELECT DISTINCT s.user_id
      FROM public.subscriptions AS s
     WHERE s.status = ANY (p_statuses)
       AND s.stripe_price_id = ANY (p_price_ids)
  ),
  made AS (
    SELECT sub.user_id,
           count(j.id) FILTER (WHERE j.job_type = ANY (p_image_types)) AS images,
           count(j.id) FILTER (WHERE j.job_type = ANY (p_video_types)) AS videos
      FROM subscribed AS sub
      LEFT JOIN public.jobs AS j
        ON j.user_id = sub.user_id
       AND j.status = 'completed'
       AND j.parent_job_id IS NULL
       AND j.created_at >= p_since
     GROUP BY sub.user_id
  )
  SELECT count(*)::integer,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY made.images),
         percentile_cont(0.5) WITHIN GROUP (ORDER BY made.videos)
    FROM made
$$;

REVOKE ALL ON FUNCTION public.pricing_page_usage_medians(TIMESTAMPTZ, TEXT[], TEXT[], TEXT[], TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pricing_page_usage_medians(TIMESTAMPTZ, TEXT[], TEXT[], TEXT[], TEXT[]) FROM anon;
REVOKE ALL ON FUNCTION public.pricing_page_usage_medians(TIMESTAMPTZ, TEXT[], TEXT[], TEXT[], TEXT[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.pricing_page_usage_medians(TIMESTAMPTZ, TEXT[], TEXT[], TEXT[], TEXT[]) TO service_role;
