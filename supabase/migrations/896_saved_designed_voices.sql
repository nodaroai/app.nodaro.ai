-- 896: a designed voice can be saved (decided 2026-12-01).
--
-- Voice Design returns an audio sample and a PREVIEW id at the speech provider.
-- Saving turns that preview into a voice and records it in the account's
-- custom-voice list, `voice_clones`, beside the voices cloned before cloning was
-- retired (migration 425). The list itself is not a new table: every reader of
-- it (the voice pickers, the voice lock, text to speech, the voice changer)
-- reads a saved voice the day it is written.
--
-- 1. Two columns. `source` says what a row is: a voice cloned from a recording
--    (every row until now) or a designed voice that was saved. `source_job_id`
--    is the Voice Design job a designed voice was saved from. Saving the same
--    job again answers the voice already saved, and the unique index keeps that
--    true for two requests at once. Not a foreign key: a job that is deleted
--    leaves its saved voice in place.
-- 2. The list is written through the API only: the service role writes it, and
--    the client roles read their own rows. A row names a voice of the speech
--    provider account, so the API is what decides which voice a row may name.
-- 3. `designed_voice_saves`: one row for each time the API asked the provider
--    to make a voice for an account. Every saved voice takes one of the provider
--    account's voice places, and the account also has a ceiling on how many
--    voices it may add in a billing period; both are shared by every user of the
--    deployment. Deleting a saved voice frees its place but gives no addition
--    back, so the per-account allowance of saves is counted here, where a
--    delete cannot reset it.
-- 4. `reserve_designed_voice_save`: asked BEFORE the provider is. Checks, as
--    one step per account, the already-saved case, the account's limit of kept
--    voices, its allowance of saves in the period and the deployment's own
--    ceiling, and records the save it lets through.
-- 5. `save_designed_voice`: records the voice the provider made. The limit is
--    checked again with the insert, so it holds for requests that arrive together.
-- supabase/tests/saved-designed-voices.behavior.sql proves 2 to 5 as the roles.

ALTER TABLE public.voice_clones
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'clone',
  ADD COLUMN IF NOT EXISTS source_job_id uuid;

ALTER TABLE public.voice_clones DROP CONSTRAINT IF EXISTS voice_clones_source_check;
ALTER TABLE public.voice_clones
  ADD CONSTRAINT voice_clones_source_check CHECK (source IN ('clone', 'design'));

COMMENT ON COLUMN public.voice_clones.source IS
  'What the voice is: clone (cloned from a recording, before cloning was retired) or design (a Voice Design result that was saved).';
COMMENT ON COLUMN public.voice_clones.source_job_id IS
  'The Voice Design job a designed voice was saved from. One saved voice per account per job. Not a foreign key: the job may be deleted.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_voice_clones_user_source_job
  ON public.voice_clones (user_id, source_job_id)
  WHERE source_job_id IS NOT NULL;

-- 2. Written through the API only (the service role). The client roles keep a
--    read of their own rows.
DROP POLICY IF EXISTS "Users can CRUD own voice clones" ON public.voice_clones;
DROP POLICY IF EXISTS "Users can read own voice clones" ON public.voice_clones;
CREATE POLICY "Users can read own voice clones" ON public.voice_clones
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.voice_clones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.voice_clones TO authenticated;
GRANT ALL ON public.voice_clones TO service_role;

-- 3. The saves an account has spent. Read and written by the API only: no
--    client role holds a privilege, and no policy lets one in.
CREATE TABLE IF NOT EXISTS public.designed_voice_saves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_job_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.designed_voice_saves IS
  'One row for each time the API asked the speech provider to make a voice from a Voice Design result. Counted per account over a rolling period: deleting a saved voice gives no save back. Service role only.';

CREATE INDEX IF NOT EXISTS idx_designed_voice_saves_user_created
  ON public.designed_voice_saves (user_id, created_at);

ALTER TABLE public.designed_voice_saves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.designed_voice_saves FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.designed_voice_saves TO service_role;

-- 4. May this account save the job now? Asked before the provider is.
--    Answers `outcome`:
--      existing             this job is already saved (`voice` is the saved row)
--      limit_reached        the account keeps `p_limit` designed voices already
--      period_limit_reached the account used its `p_period_limit` saves of the
--                           last `p_period_days` days (`next_at`: when one is
--                           free again)
--      deployment_full      the deployment keeps `p_total_limit` designed
--                           voices already (NULL: no ceiling of its own)
--      reserved             the save may go on (`reservation`: the row that
--                           records it; the caller removes it when the provider
--                           made nothing)
CREATE OR REPLACE FUNCTION public.reserve_designed_voice_save(
  p_user_id uuid,
  p_job_id uuid,
  p_limit integer,
  p_period_limit integer,
  p_period_days integer,
  p_total_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_row public.voice_clones%ROWTYPE;
  v_count integer;
  v_saves integer;
  v_oldest timestamptz;
  v_reservation uuid;
BEGIN
  IF p_user_id IS NULL OR p_job_id IS NULL OR p_limit IS NULL OR p_period_limit IS NULL OR p_period_days IS NULL THEN
    RAISE EXCEPTION 'reserve_designed_voice_save: the account, the job, the limit and the period are required';
  END IF;

  -- The deployment's ceiling is one count for every account, so every reserve
  -- that has one waits its turn here first; then one save at a time per account.
  IF p_total_limit IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('voice_clones.design', 0));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('voice_clones.design:' || p_user_id::text, 0));

  SELECT * INTO v_row
    FROM public.voice_clones
   WHERE user_id = p_user_id AND source_job_id = p_job_id;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', 'existing', 'voice', to_jsonb(v_row));
  END IF;

  SELECT count(*) INTO v_count
    FROM public.voice_clones
   WHERE user_id = p_user_id AND source = 'design';
  IF v_count >= p_limit THEN
    RETURN jsonb_build_object('outcome', 'limit_reached', 'count', v_count);
  END IF;

  SELECT count(*), min(created_at) INTO v_saves, v_oldest
    FROM public.designed_voice_saves
   WHERE user_id = p_user_id AND created_at > now() - make_interval(days => p_period_days);
  IF v_saves >= p_period_limit THEN
    RETURN jsonb_build_object(
      'outcome', 'period_limit_reached',
      'count', v_saves,
      'next_at', v_oldest + make_interval(days => p_period_days)
    );
  END IF;

  IF p_total_limit IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.voice_clones WHERE source = 'design';
    IF v_count >= p_total_limit THEN
      RETURN jsonb_build_object('outcome', 'deployment_full', 'count', v_count);
    END IF;
  END IF;

  INSERT INTO public.designed_voice_saves (user_id, source_job_id)
  VALUES (p_user_id, p_job_id)
  RETURNING id INTO v_reservation;

  RETURN jsonb_build_object('outcome', 'reserved', 'reservation', v_reservation);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer) TO service_role;

COMMENT ON FUNCTION public.reserve_designed_voice_save(uuid, uuid, integer, integer, integer, integer) IS
  'Asked before the speech provider makes a voice from a Voice Design result: the already-saved case, the account''s limit of kept voices, its allowance of saves in the period and the deployment''s ceiling, checked as one step, and the save it lets through recorded. Service role only.';

-- 5. Record a designed voice that the speech provider has made.
--    Answers `outcome`:
--      created       the row was written (`voice` is it)
--      existing      this job was already saved, or the account's list already
--                    names this provider voice (`voice` is that row): one row
--                    per account per provider voice
--      limit_reached the account already keeps `p_limit` designed voices;
--                    nothing was written
--    On the last two the caller removes the provider voice it holds, unless it
--    is the very voice the saved row names.
CREATE OR REPLACE FUNCTION public.save_designed_voice(
  p_user_id uuid,
  p_job_id uuid,
  p_name text,
  p_description text,
  p_voice_id text,
  p_sample_audio_url text,
  p_preview_url text,
  p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_row public.voice_clones%ROWTYPE;
  v_count integer;
BEGIN
  IF p_user_id IS NULL OR p_job_id IS NULL OR p_voice_id IS NULL OR p_name IS NULL OR p_limit IS NULL THEN
    RAISE EXCEPTION 'save_designed_voice: the account, the job, the voice id, the name and the limit are required';
  END IF;

  -- One save at a time per account: the count and the insert below are one step.
  PERFORM pg_advisory_xact_lock(hashtextextended('voice_clones.design:' || p_user_id::text, 0));

  SELECT * INTO v_row
    FROM public.voice_clones
   WHERE user_id = p_user_id AND source_job_id = p_job_id;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', 'existing', 'voice', to_jsonb(v_row));
  END IF;

  -- The account's list already names this provider voice (a row written
  -- another way): it is the saved voice, and no second row is made for it.
  SELECT * INTO v_row
    FROM public.voice_clones
   WHERE user_id = p_user_id AND elevenlabs_voice_id = p_voice_id
   ORDER BY created_at
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', 'existing', 'voice', to_jsonb(v_row));
  END IF;

  SELECT count(*) INTO v_count
    FROM public.voice_clones
   WHERE user_id = p_user_id AND source = 'design';
  IF v_count >= p_limit THEN
    RETURN jsonb_build_object('outcome', 'limit_reached', 'count', v_count);
  END IF;

  INSERT INTO public.voice_clones (user_id, name, description, elevenlabs_voice_id, sample_audio_url, preview_url, source, source_job_id)
  VALUES (p_user_id, p_name, p_description, p_voice_id, p_sample_audio_url, p_preview_url, 'design', p_job_id)
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('outcome', 'created', 'voice', to_jsonb(v_row));
END;
$$;

REVOKE ALL ON FUNCTION public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer) TO service_role;

COMMENT ON FUNCTION public.save_designed_voice(uuid, uuid, text, text, text, text, text, integer) IS
  'Records a designed voice the speech provider has made, in the account''s custom-voice list. One step: the account''s limit of designed voices, the already-saved check and the insert. Service role only.';
