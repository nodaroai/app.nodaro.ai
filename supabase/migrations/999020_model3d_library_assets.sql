-- 999020 — 3D models as a kind of result: the Library keeps them (decided
-- 2026-12-27).
--
-- A job can now deliver a 3D model file (GLB, USDZ, 3MF, STL) or, for a format
-- that is several files (OBJ, FBX, USD), its ZIP package. Its output names it
-- as `modelUrl` or `modelArchiveUrl`, and the Library files it as a row of a
-- new type, `model3d`. Two things change:
--
-- 1. `assets.type` takes `model3d` beside the four it had. The constraint is
--    replaced with no scan and no rewrite: dropped and added NOT VALID in this
--    one transaction, whose ACCESS EXCLUSIVE lock on the table is held only
--    for those two catalog changes (bounded by `lock_timeout`: the migration
--    fails and is retried rather than queueing behind a long reader). It is
--    deliberately left NOT VALID: a VALIDATE here would scan the whole table
--    while that lock is still held (a migration is one transaction), and
--    nothing needs it. Postgres enforces a NOT VALID CHECK on every row
--    written or updated from now on, exactly as a validated one; only rows
--    written before it are not re-read, and every one of those holds one of
--    the four earlier types, which the old constraint already required.
--
-- 2. A deleted job's answer (`deleting_jobs_records`, 799) reads the two new
--    output fields with the ones it read, so the delete knows a model the
--    Library filed is given back by its Library row and not a second time
--    (`LIBRARY_FILING_OUTPUT_FIELDS`, held equal to the list below by a
--    test). The function is 799's body with those two names added; same
--    signature, so the grants stand, and they are stated again for the record.
--    `deleted_jobs_answer` is not touched.
--
-- Code that predates this migration never writes a `model3d` row or either
-- field. Safe to re-run.

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- The Library row's type
-- ---------------------------------------------------------------------------

DO $do$
DECLARE
  v_name TEXT;
BEGIN
  -- 001 declared the CHECK inline, so its name is the one Postgres gave it:
  -- found by what it holds (the `type` column's list, which names 'document').
  FOR v_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.assets'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%type%'
       AND pg_get_constraintdef(c.oid) ILIKE '%''document''%'
  LOOP
    EXECUTE format('ALTER TABLE public.assets DROP CONSTRAINT %I', v_name);
  END LOOP;
END
$do$;

ALTER TABLE public.assets
  ADD CONSTRAINT assets_type_check
  CHECK (type IN ('image', 'video', 'audio', 'document', 'model3d')) NOT VALID;

-- ---------------------------------------------------------------------------
-- A deleted job's answer: the filing fields (799's body, two names added)
-- ---------------------------------------------------------------------------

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
        WHERE e.key IN ('imageUrl', 'videoUrl', 'audioUrl', 'modelUrl', 'modelArchiveUrl', 'libraryMedia', 'libraryImages',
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

REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deleting_jobs_records(uuid[]) TO service_role;
