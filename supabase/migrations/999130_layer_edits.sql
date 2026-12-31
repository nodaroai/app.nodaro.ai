-- Saved edits of a split (decided 2026-12-30): a picture composed by hand from
-- the layers of a Split into Layers job, kept under a name in the account.
-- Which layers, bottom to top, each one's box and turn, whether the background
-- is shown and which split's background it is. One split holds several (at
-- most 50, held by the insert trigger below); an edit may also name layers of the owner's other
-- splits of the same picture.
--
-- An edit belongs to one split job, its home (`job_id`): a job deleted for
-- good takes its edits with it (ON DELETE CASCADE, as job_ratings 520). The
-- other splits an edit names live inside `edit` (jsonb) with no foreign key on
-- purpose: deleting one of them must not delete or break the edit, which then
-- reads that layer back as missing.
--
-- `edit` is { background: { split }, backgroundHidden, layers: [{ split, key,
-- visible, box?, rotation? }] }; the API validates it on every write (the
-- splits are the owner's completed splits, each key a layer that split has).
--
-- Personal data, reached only through the API, which scopes every query to the
-- owner: RLS on, no policies, no client grants (the 520 posture). The owner
-- guard below holds "only the job's owner keeps an edit of it" in the database
-- too, so a route that forgets the check still cannot write one.

CREATE TABLE IF NOT EXISTS public.layer_edits (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id      UUID NOT NULL,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  edit        JSONB NOT NULL CHECK (jsonb_typeof(edit) = 'object'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT layer_edits_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE
);

-- A split's edits are read by job, oldest first; a job delete's CASCADE looks them up the same way.
CREATE INDEX IF NOT EXISTS idx_layer_edits_job ON public.layer_edits (job_id, created_at);
-- An account delete's CASCADE.
CREATE INDEX IF NOT EXISTS idx_layer_edits_user ON public.layer_edits (user_id);

ALTER TABLE public.layer_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.layer_edits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.layer_edits TO service_role;

-- Only the job's owner keeps an edit of it.
CREATE OR REPLACE FUNCTION public.layer_edits_owner_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = NEW.job_id AND j.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'an edit of a split is kept by the split''s owner only'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_layer_edits_owner_guard ON public.layer_edits;
CREATE TRIGGER trg_layer_edits_owner_guard
  BEFORE INSERT OR UPDATE OF user_id, job_id ON public.layer_edits
  FOR EACH ROW EXECUTE FUNCTION public.layer_edits_owner_guard();

-- At most 50 edits per split. Enforced here so two saves at once cannot both
-- pass a count read in the API: the insert takes a per-split transaction lock,
-- then counts. Over the cap the insert fails with check_violation and the
-- message `layer_edits_per_split_cap`, which the API answers as its
-- `limit_reached`. The number is LAYER_EDITS_PER_SPLIT in
-- backend/src/lib/layer-edits.ts.
CREATE OR REPLACE FUNCTION public.layer_edits_enforce_cap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- Two-key form: its own lock space, apart from single-key advisory locks.
  PERFORM pg_catalog.pg_advisory_xact_lock(999130, pg_catalog.hashtext(NEW.job_id::text));
  IF (SELECT count(*) FROM public.layer_edits e WHERE e.job_id = NEW.job_id) >= 50 THEN
    RAISE EXCEPTION 'layer_edits_per_split_cap'
      USING ERRCODE = 'check_violation',
            HINT = 'A split keeps at most 50 edits.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.layer_edits_enforce_cap() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_layer_edits_cap ON public.layer_edits;
CREATE TRIGGER trg_layer_edits_cap
  BEFORE INSERT ON public.layer_edits
  FOR EACH ROW EXECUTE FUNCTION public.layer_edits_enforce_cap();

DROP TRIGGER IF EXISTS trg_layer_edits_updated_at ON public.layer_edits;
CREATE TRIGGER trg_layer_edits_updated_at
  BEFORE UPDATE ON public.layer_edits
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.layer_edits IS
  'A saved edit of a Split into Layers job: a picture composed by hand from its layers (and layers of the owner''s other splits), under a name. Owner only; deleted with its job.';
