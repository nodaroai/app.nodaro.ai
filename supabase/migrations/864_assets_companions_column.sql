-- 864 — `assets.companions`: a Library row's companion files, in a column no
-- browser role can read (decided 2026-11-29). The first of three files
-- (864 to 866).
--
-- A Library row's companions are its job's secondary files that go with it
-- (backend/src/lib/asset-companions.ts): Video Remake's engine version beside
-- an upscaled result, a video's separate clips. Each is recorded as
-- `{ key, sizeBytes, uncounted? }`, the file's storage key and what its owner
-- was charged for it, so that a permanent delete of the row removes the files
-- too and gives their bytes back. They were recorded in `metadata.companions`.
-- The API stopped answering them, but the `assets` SELECT policy (032: own
-- rows, and every shared or library row) still let any signed-in user read
-- `metadata` straight through the database's REST API, with the keys of other
-- people's hidden files in it.
--
-- This file adds the column and makes it private:
--   - `companions jsonb`, NULL or an array. Added bare (nullable, no default:
--     no rewrite), its CHECK NOT VALID: new and changed rows are checked, the
--     existing ones (all NULL in a column added just above) are not read.
--   - SELECT on the table is taken from `anon` and `authenticated` and given
--     back on every column but this one. A column-level REVOKE alone does
--     nothing while a table-level grant exists (347's finding), so the table
--     grant goes and the columns are listed: the 25 columns the table has
--     today, each still readable exactly as before (the 032 policy decides
--     which rows). A column added later is private until a migration grants
--     it. Browser roles write nothing on `assets` (480, 598). The REST API
--     answers a `select=*` that would include an unreadable column with a
--     permission error for the whole request; no client reads `assets`
--     directly (the platform's browser code, the SDK and the products read
--     files through the API, which runs as the service role).
--
-- 865 states the file-name index over the column, built later by a method
-- that does not block writes, and 866 moves every writer onto the column (the
-- database routes a `metadata.companions` written by any writer into it).
-- The rows that hold them in `metadata` today are moved by a migration of
-- their own, in a later release: the release before this one reads them from
-- `metadata` only, and it keeps serving until this release is deployed, so
-- its permanent deletes must still find them there.
--
-- Locks: ACCESS EXCLUSIVE on `assets` from the first statement until the file
-- commits. Every statement is metadata-only (a nullable column with no
-- default, a constraint added NOT VALID, privileges, a comment), so nothing
-- reads or rewrites the table; the lock_timeout bounds the wait for that lock
-- behind a long transaction. Safe to re-run.
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.assets ADD COLUMN IF NOT EXISTS companions jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_companions_array' AND conrelid = 'public.assets'::regclass) THEN
    ALTER TABLE public.assets ADD CONSTRAINT assets_companions_array
      CHECK (companions IS NULL OR jsonb_typeof(companions) = 'array') NOT VALID;
  END IF;
END;
$$;

COMMENT ON COLUMN public.assets.companions IS
  'Server-only: the row''s companion files [{ key, sizeBytes, uncounted? }], released and given back with the row (backend/src/lib/asset-companions.ts). Never granted to anon or authenticated.';

-- A table-level REVOKE also removes the column-level grants of that privilege,
-- so the REVOKE comes first and the GRANT restates every readable column.
REVOKE SELECT ON TABLE public.assets FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, job_id, type, filename, mime_type, size_bytes, r2_key, r2_url, metadata, expires_at, created_at,
  is_library_item, upload_source, is_shared, in_library, pipeline_id, pipeline_entity_id, source, source_detail,
  relay_job_id, recorded_reference, rights_confirmation_id, content_hash, restricted_at)
  ON TABLE public.assets TO anon, authenticated;
REVOKE SELECT (companions), INSERT (companions), UPDATE (companions) ON TABLE public.assets FROM PUBLIC, anon, authenticated;
