-- 962: the MCP upload lanes' keys are upload keys.
--
-- The MCP upload tools store a person's file under a key minted in that
-- person's own folder:
--   uploads/<image|video|audio>/<userId>/<uuid>.<ext>      (prepare_*_upload)
--   uploads/handoff/<image|video|audio>/<userId>/<uuid>    (request_*_upload, widgets)
--
-- Migration 528's classifier (`asset_recorded_reference_by_shape`) knows only
-- `POST /v1/upload`'s key shape (`uploads/<kind>s/<uuid>.<ext>`) for a
-- `manual_upload` row; any other key makes the row a recorded reference, and
-- a recorded reference's size is never refunded when the file is deleted.
-- This teaches it the two shapes above, so a `manual_upload` row that a
-- storing path writes for such a key is classified as the storing row it is:
-- its size is refunded when the file is deleted. Nothing else changes.
-- Ownership is unaffected: a key in another person's folder is never theirs to
-- delete or be refunded for, whatever the row says
-- (backend/src/lib/key-ownership.ts reads the folder).
--
-- No existing row changes: no writer inserts `manual_upload` rows with these
-- key shapes today, and the flag is written once, at insert, so there is
-- nothing to backfill.
-- The backend's twin (`recordedReferenceByShape`) is held to this text by
-- backend/src/__tests__/assets-recorded-reference-mcp-uploads-migration.test.ts.

CREATE OR REPLACE FUNCTION public.asset_recorded_reference_by_shape(
  p_r2_key text,
  p_job_id uuid,
  p_size_bytes bigint,
  p_pipeline_id uuid,
  p_pipeline_entity_id uuid,
  p_relay_job_id text,
  p_upload_source text
) RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base text;
  v_stem text;
  v_job text;
BEGIN
  IF p_r2_key IS NULL OR p_r2_key = '' THEN
    RETURN false;
  END IF;
  IF coalesce(p_relay_job_id, '') <> '' THEN
    RETURN true;
  END IF;
  IF coalesce(p_upload_source, '') NOT IN
     ('manual_upload', 'generated', 'url_import', 'social_download', 'media_process', 'job') THEN
    RETURN true;
  END IF;
  IF p_job_id IS NULL AND coalesce(p_size_bytes, 0) <= 0 THEN
    RETURN true;
  END IF;
  IF p_upload_source = 'manual_upload' THEN
    RETURN p_pipeline_entity_id IS NOT NULL
        OR p_pipeline_id IS NOT NULL
        OR (p_r2_key !~* '^uploads/(image|video|audio|data)s/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9]+$'
            AND p_r2_key !~* '^uploads/(handoff/)?(image|video|audio)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[A-Za-z0-9]+)?$');
  END IF;
  IF p_upload_source = 'generated' THEN
    IF p_job_id IS NULL THEN
      RETURN p_r2_key !~* '^(images|videos|audios|audio)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[^/]*)?(\.[^./]*)?$';
    END IF;
    -- The job's key family (lib/job-policy-outputs.ts isOwnedObjectKey): the
    -- key's stem — its last segment, less the extension after its last dot —
    -- is the job id or starts with the job id and a dash. Case-sensitive on
    -- the stem, as there.
    v_base := regexp_replace(p_r2_key, '^.*/', '');
    v_stem := regexp_replace(v_base, '^(.+)\.[^.]*$', '\1');
    v_job := p_job_id::text;
    RETURN NOT (v_stem = v_job OR left(v_stem, length(v_job) + 1) = v_job || '-');
  END IF;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.asset_recorded_reference_by_shape(text, uuid, bigint, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.asset_recorded_reference_by_shape(text, uuid, bigint, uuid, uuid, text, text) TO service_role;
