-- Content checks: one row per check the platform ran on a generation's request
-- (before it is sent to a supplier) or its result (before the job completes).
-- What a check looks for is the deployment's own checker's, loaded at boot;
-- nothing here names a rule. The row points at the job: it never holds a text,
-- an address or a picture.
--
-- mode          the hook's mode when the check ran. 'enforce' is admitted
--               here ahead of the setting that turns it on, so that change
--               needs no change to this table.
-- decision      what the platform made of the checker's answer.
-- check_error   set when the check gave no usable answer (it threw, gave none
--               in time, or answered in a shape the platform does not read);
--               such a check is 'blocked' or 'skipped', as the checker
--               declared.
-- text_replaced true: the text sent differs from the request's; false: a
--               replacement was proposed and not applied; NULL: none proposed.
--               The text itself is never stored here.
-- level .. skip_reason   the checker's own record: short words (a slug of
--               a-z, 0-9 and _ . : -) and figures, cleaned by the platform
--               before they are written; checker_verdict is 'pass' or
--               'block'; signals is an object of at most 16 such named words
--               or figures.
-- charge_kept, held_keys, held_until   written when a result is blocked:
--               whether the charge was kept, and the keys and expiry of the
--               copies kept for review under a private prefix of their own.
-- review        an admin's call on the decision.
--
-- Staging and production share this database, so every row says which install
-- wrote it (runtime_env).
--
-- Server only: RLS on, no policy, no privilege for the client roles.

CREATE TABLE IF NOT EXISTS public.content_checks (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  runtime_env      text        NOT NULL,
  -- SET NULL keeps the record when a job is deleted.
  job_id           uuid        REFERENCES public.jobs(id) ON DELETE SET NULL,
  user_id          uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  hook             text        NOT NULL CHECK (hook IN ('request', 'result')),
  supplier         text        NOT NULL CHECK (supplier IN ('alternate-route', 'fal', 'replicate')),
  model            text,
  job_type         text,
  mode             text        NOT NULL CHECK (mode IN ('record', 'enforce')),
  decision         text        NOT NULL CHECK (decision IN ('pass', 'would_block', 'would_rewrite', 'rewritten', 'blocked', 'skipped')),
  check_error      text        CHECK (check_error IN ('threw', 'timed_out', 'malformed')),
  severe           boolean     NOT NULL DEFAULT false,
  text_replaced    boolean,
  level            text,
  checker_verdict  text        CHECK (checker_verdict IN ('pass', 'block')),
  categories       text[],
  signals          jsonb       CHECK (signals IS NULL OR jsonb_typeof(signals) = 'object'),
  items_checked    integer     CHECK (items_checked IS NULL OR items_checked >= 0),
  worst_item       integer     CHECK (worst_item IS NULL OR worst_item >= 0),
  checker_version  text,
  latency_ms       integer     CHECK (latency_ms IS NULL OR latency_ms >= 0),
  provider_credits numeric     CHECK (provider_credits IS NULL OR provider_credits >= 0),
  skip_reason      text,
  charge_kept      boolean,
  held_keys        text[],
  held_until       timestamptz,
  review           text        CHECK (review IN ('correct', 'wrong')),
  reviewed_by      uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at      timestamptz,
  CONSTRAINT content_checks_error_decision CHECK (check_error IS NULL OR decision IN ('blocked', 'skipped'))
);

CREATE INDEX IF NOT EXISTS content_checks_job
  ON public.content_checks (job_id);

CREATE INDEX IF NOT EXISTS content_checks_env_created
  ON public.content_checks (runtime_env, created_at DESC);

-- The flagged rows the reports read: every decision that is not a plain pass
-- or a skip.
CREATE INDEX IF NOT EXISTS content_checks_env_created_flagged
  ON public.content_checks (runtime_env, created_at DESC)
  WHERE decision IN ('would_block', 'would_rewrite', 'rewritten', 'blocked');

CREATE INDEX IF NOT EXISTS content_checks_user_created_flagged
  ON public.content_checks (user_id, created_at DESC)
  WHERE decision IN ('would_block', 'would_rewrite', 'rewritten', 'blocked');

-- What a deleted account's SET NULL reads (the partial index above holds only
-- the flagged rows), and the reviewed rows an admin's deletion clears.
CREATE INDEX IF NOT EXISTS content_checks_user
  ON public.content_checks (user_id);

CREATE INDEX IF NOT EXISTS content_checks_reviewed_by
  ON public.content_checks (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

ALTER TABLE public.content_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.content_checks FROM PUBLIC;
REVOKE ALL ON TABLE public.content_checks FROM anon;
REVOKE ALL ON TABLE public.content_checks FROM authenticated;
GRANT ALL ON TABLE public.content_checks TO service_role;
