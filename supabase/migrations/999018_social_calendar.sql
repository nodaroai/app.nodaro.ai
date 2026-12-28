-- 999018: the social calendar's rows outlive the account, and may be drafts.
--
-- 1. A disconnected account no longer takes its scheduled posts with it.
--    scheduled_posts.connection_id was ON DELETE CASCADE, so disconnecting an
--    account erased every post waiting for it AND the record of every post it
--    had published. It is now ON DELETE SET NULL, and just before the account
--    goes (social_connection_keep_posts):
--      - each of its posts keeps the account's public name, picture and id at
--        the network (account_*), so history still says where a post went;
--      - each post still waiting ('queued') becomes a draft: it has nowhere to
--        go, and must never go out through another account.
--    Connecting the same account again gives its posts back to it
--    (social_connection_relink_posts). They stay drafts: the owner decides.
-- 2. A draft may have no date. Everything else still needs one.
-- 3. group_id ties together the posts made in one go, one per account.
-- 4. social_connections.posting_hours: the owner's usual hours for an account,
--    [{"days":[0..6],"time":"HH:MM"}], in the owner's own local time. NULL =
--    none chosen.
-- 5. The browser roles read scheduled_posts and no longer write it. Every
--    write is the API's, which checks the account and the files; a direct
--    write could skip both. No client writes the table directly.
-- 6. source_*: the workflow step and the run that made a post. The step's next
--    run replaces the posts nobody has touched since.
--    source_run_at is when that run started, so an older run that finishes late
--    never replaces a newer one. All of it happens in social_calendar_place,
--    one run at a time per person: two runs, or two attempts of one job, never
--    save a post twice or give two posts of an account the same hour.
-- 7. The Calendar step's price row: 0 credits. A post is charged when it is
--    published, as any other.
--
-- Nothing the running code does stops working before or after this: it always
-- writes a connection and a date, with the service role.
--
-- Locks: ACCESS EXCLUSIVE for a moment on two small tables, bounded by the
-- lock_timeout. Safe to re-run.
--
-- Proof: supabase/tests/social-calendar.behavior.sql.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.scheduled_posts
  ADD COLUMN IF NOT EXISTS group_id UUID,
  ADD COLUMN IF NOT EXISTS account_name TEXT,
  ADD COLUMN IF NOT EXISTS account_avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS account_platform_user_id TEXT,
  ADD COLUMN IF NOT EXISTS source_workflow_id UUID,
  ADD COLUMN IF NOT EXISTS source_node_id TEXT,
  ADD COLUMN IF NOT EXISTS source_run_id UUID,
  ADD COLUMN IF NOT EXISTS source_run_at TIMESTAMPTZ,
  ALTER COLUMN connection_id DROP NOT NULL,
  ALTER COLUMN scheduled_at DROP NOT NULL;

ALTER TABLE public.scheduled_posts DROP CONSTRAINT IF EXISTS scheduled_posts_connection_id_fkey;
ALTER TABLE public.scheduled_posts
  ADD CONSTRAINT scheduled_posts_connection_id_fkey
  FOREIGN KEY (connection_id) REFERENCES public.social_connections(id) ON DELETE SET NULL;

ALTER TABLE public.scheduled_posts DROP CONSTRAINT IF EXISTS scheduled_posts_date_unless_draft;
ALTER TABLE public.scheduled_posts
  ADD CONSTRAINT scheduled_posts_date_unless_draft
  CHECK (scheduled_at IS NOT NULL OR status IN ('draft', 'canceled'));

CREATE INDEX IF NOT EXISTS idx_sched_source ON public.scheduled_posts (source_workflow_id, source_node_id)
  WHERE source_workflow_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sched_connection ON public.scheduled_posts (connection_id);

ALTER TABLE public.social_connections
  ADD COLUMN IF NOT EXISTS posting_hours JSONB;

CREATE OR REPLACE FUNCTION public.social_connection_keep_posts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- The person is being deleted: their posts go too. Keeping one here would
  -- make the foreign key to the person fail, and with it the whole deletion.
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.user_id) THEN
    DELETE FROM public.scheduled_posts WHERE connection_id = OLD.id;
    RETURN OLD;
  END IF;
  UPDATE public.scheduled_posts
     SET account_name = COALESCE(OLD.display_name, OLD.platform_username),
         account_avatar_url = OLD.platform_avatar_url,
         account_platform_user_id = OLD.platform_user_id,
         last_error = CASE WHEN status = 'queued' THEN 'account_disconnected' ELSE last_error END,
         status = CASE WHEN status = 'queued' THEN 'draft' ELSE status END,
         updated_at = now()
   WHERE connection_id = OLD.id;
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION public.social_connection_relink_posts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.scheduled_posts
     SET connection_id = NEW.id,
         last_error = CASE WHEN last_error = 'account_disconnected' THEN NULL ELSE last_error END,
         updated_at = now()
   WHERE connection_id IS NULL
     AND user_id = NEW.user_id
     AND platform = NEW.platform
     AND account_platform_user_id = NEW.platform_user_id;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.social_connection_keep_posts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.social_connection_relink_posts() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS social_connection_keep_posts ON public.social_connections;
CREATE TRIGGER social_connection_keep_posts
  BEFORE DELETE ON public.social_connections
  FOR EACH ROW EXECUTE FUNCTION public.social_connection_keep_posts();

DROP TRIGGER IF EXISTS social_connection_relink_posts ON public.social_connections;
CREATE TRIGGER social_connection_relink_posts
  AFTER INSERT ON public.social_connections
  FOR EACH ROW EXECUTE FUNCTION public.social_connection_relink_posts();

-- One job of a Calendar run: put its posts on the calendar. Each post brings
-- its possible moments, soonest first ("slots"; null = no date), and takes the
-- first at which its account has no post. Answers {"outcome", "posts"}:
--   saved       its posts (a job run again gets the ones it already made)
--   stopped     the job was cancelled: nothing is saved
--   superseded  a newer run of the step is already on the calendar
CREATE OR REPLACE FUNCTION public.social_calendar_place(
  p_user_id UUID, p_job_id UUID, p_workflow_id UUID, p_node_id TEXT, p_run_id UUID, p_run_at TIMESTAMPTZ, p_posts JSONB
) RETURNS JSONB
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_post JSONB;
  v_at TIMESTAMPTZ;
  v_job_status TEXT;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-calendar:' || p_user_id::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.scheduled_posts WHERE user_id = p_user_id AND group_id = p_job_id) THEN
    SELECT status INTO v_job_status FROM public.jobs WHERE id = p_job_id AND user_id = p_user_id FOR SHARE;
    IF v_job_status IS NULL OR v_job_status = 'cancelled' THEN
      RETURN jsonb_build_object('outcome', 'stopped', 'posts', '[]'::jsonb);
    END IF;

    IF p_workflow_id IS NOT NULL AND p_node_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.scheduled_posts
         WHERE user_id = p_user_id AND source_workflow_id = p_workflow_id AND source_node_id = p_node_id
           AND source_run_id <> p_run_id AND source_run_at > p_run_at
      ) THEN
        RETURN jsonb_build_object('outcome', 'superseded', 'posts', '[]'::jsonb);
      END IF;
      -- Untouched = never updated. A post claimed or edited meanwhile stays.
      DELETE FROM public.scheduled_posts
       WHERE user_id = p_user_id AND source_workflow_id = p_workflow_id AND source_node_id = p_node_id
         AND source_run_id <> p_run_id AND status IN ('draft', 'queued') AND created_at = updated_at;
    END IF;

    FOR v_post IN SELECT value FROM jsonb_array_elements(p_posts) LOOP
      v_at := NULL;
      IF jsonb_typeof(v_post->'slots') = 'array' THEN
        SELECT slot.value::timestamptz INTO v_at
          FROM jsonb_array_elements_text(v_post->'slots') WITH ORDINALITY AS slot(value, position)
         WHERE NOT EXISTS (
           SELECT 1 FROM public.scheduled_posts held
            WHERE held.connection_id = (v_post->>'connection_id')::uuid
              AND held.status IN ('draft', 'queued', 'publishing')
              AND held.scheduled_at = slot.value::timestamptz)
         ORDER BY slot.position LIMIT 1;
      END IF;
      INSERT INTO public.scheduled_posts (
        user_id, connection_id, platform, action, payload, media, scheduled_at, status,
        group_id, source_workflow_id, source_node_id, source_run_id, source_run_at)
      SELECT p_user_id, account.id, account.platform, v_post->>'action', v_post->'payload', v_post->'media', v_at,
             CASE WHEN v_at IS NULL THEN 'draft' ELSE v_post->>'status' END,
             p_job_id, p_workflow_id, p_node_id, p_run_id, p_run_at
        FROM public.social_connections account
       WHERE account.id = (v_post->>'connection_id')::uuid AND account.user_id = p_user_id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('outcome', 'saved', 'posts', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('connection_id', connection_id, 'scheduled_at', scheduled_at, 'status', status)), '[]'::jsonb)
      FROM public.scheduled_posts WHERE user_id = p_user_id AND group_id = p_job_id));
END $$;

REVOKE ALL ON FUNCTION public.social_calendar_place(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.social_calendar_place(UUID, UUID, UUID, TEXT, UUID, TIMESTAMPTZ, JSONB) TO service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.scheduled_posts FROM anon, authenticated;

INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category)
VALUES
  ('social-calendar', 0, true, 'processing')
ON CONFLICT (model_identifier) DO NOTHING;
