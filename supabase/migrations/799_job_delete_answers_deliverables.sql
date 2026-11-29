-- 799 — A delete for good answers the files its jobs' outputs name too
-- (decided 2026-11-23).
--
-- Migration 736 made each delete function answer, from exactly the rows it
-- deletes and in the same transaction, the files each deleted job's
-- server-only record held (`recordedFilesByJob`) beside the bytes those
-- records were charged (`storedBytesByOwner`, 708). A job's deliverables —
-- its preview, its images, thumbnails, audio, a set's pictures, any other file
-- its output names — were left out, and with the job's row gone nothing could
-- find them again.
--
-- So the answer now also carries, per deleted job whose output names a file of
-- its own, its owner, the urls of those files and what decides which of them
-- a Library row was charged for (`deliverablesByJob`: { <job id>: { owner:
-- <user id>, files: [<url>], filing: { completed, child, cleaned, output } } }). The urls are the ones
-- its output, its held output (a completion a hold set aside) and its
-- restricted output name that carry its own id (495's `job_output_urls`; a
-- superset of the job's own key family, which the caller applies), each
-- without its `originalVideoUrl` field, as 736's `named`: that field only
-- points at the kept original, which stays a recorded file under 736's rules
-- unless another field delivers it as the result. The caller
-- removes such a file only when `deleted` is true and nothing still names it
-- (backend/src/lib/deleted-job-deliverables.ts): every place that can still
-- name it is indexed (the `*_named_file_tokens_index` migrations) and asked
-- (`file_tokens_named_anywhere`).
--
-- `filing` is what the Library's filing rule reads (backend/src/lib/
-- library-filing.ts): whether the job completed, whether it is a child job,
-- whether a retention pass already processed its output (`_cleaned`), and the
-- output fields the rule reads (`LIBRARY_FILING_OUTPUT_FIELDS`, which a test
-- holds equal to the list below). A file a Library row was charged for is
-- given back by that row's delete, so the caller gives back only the others
-- (that file's BYTES note); a cleaned job's files, none.
--
-- Only the two helpers change, each its 736 definition plus this field:
--   - `deleting_jobs_records` now answers a row whose output names a file of
--     its own as well as a row whose record holds anything, with that row's
--     urls under `delivered`. A row's `stored` is read only when it is an
--     object (736 read only such rows); any other row answers no bytes and no
--     recorded files, exactly as 736 left it out.
--   - `deleted_jobs_answer` adds `deliverablesByJob` for the rows that no
--     longer exist (the ones the delete took), and leaves `storedBytesByOwner`
--     and `recordedFilesByJob` as 736 built them.
-- The delete functions are not touched: their bodies stay 736's, and each
-- already answers whatever `deleted_jobs_answer` builds. Same signatures, so
-- the grants stand; they are stated again for the record. Code that predates
-- this migration reads the answer as before (an extra field). Safe to re-run.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.deleting_jobs_records(p_job_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM 1 FROM public.jobs WHERE id = ANY(p_job_ids) ORDER BY id FOR UPDATE;
  SELECT coalesce(jsonb_object_agg(j.id::text, jsonb_build_object(
    'owner', j.user_id,
    'bytes', (
      SELECT coalesce(sum(greatest(coalesce((e.value #>> '{}')::numeric, 0), 0)), 0)::bigint
      FROM jsonb_each(CASE WHEN jsonb_typeof(j.server_output -> 'stored') = 'object' THEN j.server_output -> 'stored' ELSE '{}'::jsonb END) AS e
      WHERE jsonb_typeof(e.value) = 'number'
    ),
    'recorded', (
      SELECT coalesce(jsonb_agg(k.key ORDER BY k.key), '[]'::jsonb)
      FROM jsonb_object_keys(CASE WHEN jsonb_typeof(j.server_output -> 'stored') = 'object' THEN j.server_output -> 'stored' ELSE '{}'::jsonb END) AS k(key)
    ),
    'named', (
      SELECT coalesce(jsonb_agg(u.url ORDER BY u.url), '[]'::jsonb)
      FROM unnest(public.job_output_urls(
        CASE WHEN jsonb_typeof(j.output_data) = 'object' THEN j.output_data - 'originalVideoUrl' ELSE j.output_data END
      )) AS u(url)
      WHERE strpos(lower(u.url), j.id::text) > 0
    ),
    'delivered', d.urls,
    'filing', jsonb_build_object(
      'completed', j.status = 'completed',
      'child', j.parent_job_id IS NOT NULL,
      'cleaned', coalesce(jsonb_typeof(j.output_data) = 'object' AND (j.output_data ->> '_cleaned') = 'true', false),
      'output', CASE WHEN jsonb_typeof(j.output_data) = 'object' THEN (
        SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
        FROM jsonb_each(j.output_data) AS e
        WHERE e.key IN ('imageUrl', 'videoUrl', 'audioUrl', 'libraryMedia', 'libraryImages',
                        'engineVideoUrl', '__castSwapEngineVideoUrl', 'unassembledClips', 'assemblyClips')
      ) ELSE '{}'::jsonb END
    )
  )), '{}'::jsonb)
  INTO v_result
  FROM public.jobs AS j
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(DISTINCT u.url ORDER BY u.url), '[]'::jsonb)
    FROM unnest(
      public.job_output_urls(CASE WHEN jsonb_typeof(j.output_data) = 'object' THEN j.output_data - 'originalVideoUrl' ELSE j.output_data END)
      || public.job_output_urls(CASE WHEN jsonb_typeof(j.held_output_data) = 'object' THEN j.held_output_data - 'originalVideoUrl' ELSE j.held_output_data END)
      || public.job_output_urls(CASE WHEN jsonb_typeof(j.restricted_output_data) = 'object' THEN j.restricted_output_data - 'originalVideoUrl' ELSE j.restricted_output_data END)
    ) AS u(url)
    WHERE strpos(lower(u.url), j.id::text) > 0
  ) AS d(urls)
  WHERE j.id = ANY(p_job_ids)
    AND (
      (jsonb_typeof(j.server_output -> 'stored') = 'object' AND j.server_output -> 'stored' <> '{}'::jsonb)
      OR jsonb_array_length(d.urls) > 0
    );
  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.deleted_jobs_answer(p_records jsonb)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH gone AS (
    SELECT r.key AS id, r.value AS rec
    FROM jsonb_each(coalesce(p_records, '{}'::jsonb)) AS r
    WHERE NOT EXISTS (SELECT 1 FROM public.jobs AS j WHERE j.id = r.key::uuid)
  ), per_owner AS (
    SELECT g.rec ->> 'owner' AS owner_id, sum((g.rec ->> 'bytes')::bigint)::bigint AS bytes
    FROM gone AS g
    WHERE g.rec ->> 'owner' IS NOT NULL
    GROUP BY g.rec ->> 'owner'
  )
  SELECT jsonb_build_object(
    'storedBytesByOwner', coalesce((SELECT jsonb_object_agg(p.owner_id, p.bytes) FROM per_owner AS p WHERE p.bytes > 0), '{}'::jsonb),
    'recordedFilesByJob', coalesce((
      SELECT jsonb_object_agg(g.id, jsonb_build_object('recorded', g.rec -> 'recorded', 'named', g.rec -> 'named'))
      FROM gone AS g
      WHERE jsonb_array_length(g.rec -> 'recorded') > 0
    ), '{}'::jsonb),
    'deliverablesByJob', coalesce((
      SELECT jsonb_object_agg(g.id, jsonb_build_object('owner', g.rec -> 'owner', 'files', g.rec -> 'delivered', 'filing', g.rec -> 'filing'))
      FROM gone AS g
      WHERE jsonb_typeof(g.rec -> 'delivered') = 'array'
        AND jsonb_array_length(g.rec -> 'delivered') > 0
    ), '{}'::jsonb)
  )
$$;

REVOKE EXECUTE ON FUNCTION public.deleted_jobs_answer(jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleted_jobs_answer(jsonb) FROM anon;
REVOKE EXECUTE ON FUNCTION public.deleted_jobs_answer(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deleted_jobs_answer(jsonb) TO service_role;
