-- ============================================================================
-- 933 — The texts a content check sent in place of a request's own.
--
-- In the content check's `enforce` mode a request may be sent with its text
-- adjusted (decision `rewritten`, migration 916). The job keeps what its owner
-- wrote; the texts that were sent are kept here, for admins alone (the admin
-- job page shows them beside the job's own). This is the one place the content
-- check keeps a text: `content_checks` never holds one.
--
-- One row per rewritten request check, keyed by its `content_checks` row:
--
--   check_id     the request check that rewrote (916's row); its row deleted,
--                this one goes with it.
--   job_id       the job the request was for; a job deleted for good takes
--                these texts with it (an account's deletion deletes its jobs).
--   runtime_env  the install that sent them: staging and production share
--                this database.
--   texts        what was sent, in the request's order: an array of 1 to 8
--                objects { role, text, replaced, cut } (`role` the request
--                field, `replaced` whether the check changed it, `cut`
--                whether it was cut to fit before it was stored).
--
-- Not on `jobs`: every column there is one read away from its owner (a job
-- row is read, copied and shaped in many places), and staging runs ahead of
-- this database, so a jobs read naming a new column would fail there until the
-- release. A table of its own is never part of a job read.
--
-- Server only: RLS on, no policy, no privilege for the client roles.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.content_check_sent_texts (
  check_id    uuid        PRIMARY KEY REFERENCES public.content_checks(id) ON DELETE CASCADE,
  job_id      uuid        NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  runtime_env text        NOT NULL CHECK (length(runtime_env) BETWEEN 1 AND 64),
  texts       jsonb       NOT NULL CHECK (jsonb_typeof(texts) = 'array' AND jsonb_array_length(texts) BETWEEN 1 AND 8)
);

-- The admin job page's read, and what a job's deletion reads.
CREATE INDEX IF NOT EXISTS content_check_sent_texts_job
  ON public.content_check_sent_texts (job_id);

ALTER TABLE public.content_check_sent_texts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.content_check_sent_texts FROM PUBLIC;
REVOKE ALL ON TABLE public.content_check_sent_texts FROM anon;
REVOKE ALL ON TABLE public.content_check_sent_texts FROM authenticated;
GRANT ALL ON TABLE public.content_check_sent_texts TO service_role;

COMMENT ON TABLE public.content_check_sent_texts IS
  'Server-only: the texts a content check sent in place of a request''s own (enforce mode), for the admin job page. Never granted to anon/authenticated.';
