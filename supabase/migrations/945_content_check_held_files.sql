-- 945 — a blocked result's files held privately for an admin's review
-- (decided 2026-12-09).
--
-- With `CONTENT_CHECK_HOLD_FILES=on` (off by default on every deployment), a
-- result the content check blocks keeps its files for 7 days instead of
-- losing them at once: each is copied under the `held/` prefix of the media
-- bucket, at a key with a random part, and deleted from its public address as
-- before (`lib/content-check-hold.ts`). A block the checker marked severe is
-- never held. The check's own record (`content_checks`, 916) says what was
-- held, until when, and where it stands:
--
--   held_keys      (916)  the held copies' keys, one per file;
--   held_until     (916)  when they are deleted;
--   held_sources   (new)  one entry per key, in the same order: the public key
--                         the file came from, whether it came from the job's
--                         output or its own store record, and once copied
--                         whether the copy exists, its size and its type;
--   held_state     (new)  'none' (nothing held, every record before this one
--                         and every record while the switch is off),
--                         'pending' (the record is written and the copies may
--                         not all be done: written BEFORE any copy, so no held
--                         file ever exists without a record naming it; the
--                         reconcile cron finishes one left ten minutes),
--                         'held' (the copies are done and the public files
--                         deleted), 'purged' (the held files are deleted);
--   held_purged_at (new)  when they were;
--   held_attempt_at (new) the record's claim: when a finisher last took it.
--                         The hold takes it with its 'pending' write; the
--                         reconcile cron takes a record only by a
--                         compare-and-set on it, and only once it is ten
--                         minutes old, so a record is never finished twice at
--                         once and a failing one waits instead of blocking the
--                         others.
--
-- The reconcile cron reads 'pending' and 'held' records by install and expiry
-- through a partial index that holds only those (migration 946, built in its
-- own transaction). The admin page reads one record by id, never the keys: it
-- serves the files through the API to admins alone, an admin_actions row
-- written before each.
--
-- `content_checks` is server only (916: RLS on, no policy, every privilege
-- revoked from the client roles); the column revokes below state it for the
-- new columns, as 940 does for its own.
--
-- Nothing here reads the table's rows. The ALTERs take an ACCESS EXCLUSIVE
-- lock on `content_checks` for catalog changes only: the columns are added
-- bare (a constant default and nullable columns: no table rewrite), and the
-- CHECKs are added NOT VALID and left so, as 943 leaves its own (validating
-- would scan the table under that lock, and live checks write to it).
-- Postgres enforces a NOT VALID CHECK on every row written or updated from now
-- on; the rows before it are all 'none' with no held sources, which every
-- CHECK below admits. The sweep's index, which must read the table, is
-- migration 946, in a transaction of its own, under its SHARE lock alone.
-- `lock_timeout` bounds the wait for the lock (each migration file is one
-- transaction, so SET LOCAL holds for the whole file).
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS held_state text NOT NULL DEFAULT 'none';
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS held_sources jsonb;
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS held_purged_at timestamptz;
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS held_attempt_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_held_state') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_held_state
      CHECK (held_state IN ('none', 'pending', 'held', 'purged')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_held_sources_array') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_held_sources_array
      CHECK (held_sources IS NULL OR jsonb_typeof(held_sources) = 'array') NOT VALID;
  END IF;
  -- A record holding something names its files and when they go: never a hold with no expiry. The
  -- length is compared only on a list (CASE: never asked of a value that is not one, whatever order the
  -- other conditions are read in).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_held_named') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_held_named
      CHECK (held_state = 'none' OR (held_keys IS NOT NULL AND held_until IS NOT NULL
             AND CASE WHEN jsonb_typeof(held_sources) = 'array' THEN cardinality(held_keys) = jsonb_array_length(held_sources) ELSE false END)) NOT VALID;
  END IF;
END $$;

REVOKE SELECT (held_state, held_sources, held_purged_at, held_attempt_at), INSERT (held_state, held_sources, held_purged_at, held_attempt_at),
  UPDATE (held_state, held_sources, held_purged_at, held_attempt_at) ON public.content_checks FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.content_checks.held_state IS
  'Server-only (945): none | pending (record written, copies may not be done) | held | purged. Written by the server alone (lib/content-check-hold.ts).';
COMMENT ON COLUMN public.content_checks.held_sources IS
  'Server-only (945): one entry per held_keys key, in the same order: the source key, where it came from, and once copied whether the copy exists.';
COMMENT ON COLUMN public.content_checks.held_purged_at IS
  'Server-only (945): when the held files were deleted.';
COMMENT ON COLUMN public.content_checks.held_attempt_at IS
  'Server-only (945): the hold''s claim, when a finisher last took the record (a compare-and-set).';
