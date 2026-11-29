-- 858 — The names of our stored files a video-editor project's content holds
-- (decided 2026-11-23).
--
-- A video-editor project's content is a file in its own bucket, which no
-- database index can read, and it can hold the address of any of the
-- platform's files (a clip, a still, a voice-over). A job deleted for good
-- removes its files only when nothing still names them
-- (`file_tokens_named_anywhere`), so a project must say which files it names.
-- The backend writes every project file and every version file itself, from
-- text it has just built (backend/src/ee/lib/editor-projects/), and now also
-- records the file names that text holds (`named_files`, read the way
-- `named_file_tokens` reads them: backend/src/lib/named-file-tokens.ts):
--   - `editor_projects.named_files`: the names the current content holds,
--     written by `editor_project_save` with the content;
--   - `editor_project_versions.named_files`: the names the version's content
--     holds, written with the version row.
-- NULL means "not read yet": a row saved by code from before this migration,
-- or one the backend has not filled in yet (an existing project, until the
-- backend's one-off pass reads its files: ee/lib/editor-projects/
-- named-files-backfill.ts). The lookup keeps EVERY file while any row is NULL,
-- so a name is never missed. A project never saved names nothing: filled in
-- here.
--
-- `editor_project_save` gains `p_named_files` (DEFAULT NULL, so a call
-- without it, from code that predates this migration, still resolves): stored
-- with new content; a save of the content already saved fills it in when the
-- row has none. The earlier seven-argument form is dropped so only this one
-- exists; its body is 703's apart from the names.
--
-- Safe to re-run. ADD COLUMN on a column with no default rewrites nothing; it
-- takes ACCESS EXCLUSIVE on the two tables for a moment, bounded by the
-- lock_timeout.
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.editor_projects ADD COLUMN IF NOT EXISTS named_files TEXT[];
ALTER TABLE public.editor_project_versions ADD COLUMN IF NOT EXISTS named_files TEXT[];

COMMENT ON COLUMN public.editor_projects.named_files IS
  'The names of our stored files the current content holds (named_file_tokens), written by the backend with the content; null until read.';
COMMENT ON COLUMN public.editor_project_versions.named_files IS
  'The names of our stored files this version''s content holds (named_file_tokens), written by the backend with the version; null until read.';

-- A project never saved holds no content.
UPDATE public.editor_projects
SET named_files = '{}'
WHERE blob_key IS NULL AND named_files IS NULL;

DROP FUNCTION IF EXISTS public.editor_project_save(UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.editor_project_save(
  p_id          UUID,
  p_user        UUID,
  p_holder      TEXT,
  p_hash        TEXT,
  p_size        INTEGER,
  p_blob_key    TEXT,
  p_base        TEXT DEFAULT NULL,
  p_named_files TEXT[] DEFAULT NULL
)
RETURNS TABLE (revision BIGINT, saved BOOLEAN, previous_blob_key TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_row public.editor_projects%ROWTYPE;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
     OR p_size IS NULL OR p_size < 0
     OR p_blob_key IS NULL OR char_length(p_blob_key) NOT BETWEEN 1 AND 512
  THEN
    RAISE EXCEPTION 'invalid_content';
  END IF;

  SELECT * INTO v_row
  FROM public.editor_projects ep
  WHERE ep.id = p_id AND ep.user_id = p_user AND ep.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found';
  END IF;

  IF v_row.holder_id IS DISTINCT FROM p_holder OR p_holder IS NULL THEN
    RAISE EXCEPTION 'not_holder';
  END IF;

  -- A null saved hash is distinct from any base.
  IF p_base IS NOT NULL AND v_row.content_hash IS DISTINCT FROM p_base THEN
    RAISE EXCEPTION 'base_mismatch';
  END IF;

  IF v_row.content_hash IS NOT DISTINCT FROM p_hash THEN
    -- The same content: its names, when the row has none yet.
    UPDATE public.editor_projects ep
    SET holder_seen_at = NOW(),
        named_files    = coalesce(ep.named_files, p_named_files)
    WHERE ep.id = p_id;
    RETURN QUERY SELECT v_row.revision, FALSE, NULL::TEXT;
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.editor_projects ep
  SET content_hash   = p_hash,
      size_bytes     = p_size,
      blob_key       = p_blob_key,
      named_files    = p_named_files,
      revision       = ep.revision + 1,
      updated_at     = NOW(),
      holder_seen_at = NOW()
  WHERE ep.id = p_id
  -- v_row was read under the row lock, so its key is the one this replaced.
  RETURNING ep.revision, TRUE, v_row.blob_key;
END;
$$;

REVOKE ALL ON FUNCTION public.editor_project_save(UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.editor_project_save(UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT[]) FROM anon;
REVOKE ALL ON FUNCTION public.editor_project_save(UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.editor_project_save(UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT[]) TO service_role;
