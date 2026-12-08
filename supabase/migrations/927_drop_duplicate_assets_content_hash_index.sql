-- 927 — one of two identical indexes on public.assets, dropped.
--
-- 577 built `assets_content_hash_idx` and 581 built `idx_assets_content_hash`,
-- under different names, with the same definition:
--   btree (content_hash) WHERE content_hash IS NOT NULL
-- Postgres keeps both up on every write of a row with a hash, and a reader can
-- use only one of them. 577's is kept: it still does what 577 and 581 built
-- theirs for, which is finding the same file imported again (577) and the
-- assets rows that hold the same bytes when a file is restricted (581; the
-- `a.content_hash = p_content_hash` match in 582's restrict_content).
--
-- Not dropped here: the indexes the database advisor lists as "unused". It
-- counts scans since the statistics were last reset, and when it was read they
-- had been collecting for hours, not weeks. An index a daily check or a
-- nightly sweep reads looks unused in that window, so none of those findings
-- shows an index is safe to drop.
--
-- The lock: a DROP INDEX that is not CONCURRENTLY (each migration file runs in
-- one transaction, so CONCURRENTLY cannot run) takes ACCESS EXCLUSIVE on
-- assets, which blocks reads too, until this file commits. Waiting for that
-- lock behind a long query would queue every assets read and write behind the
-- drop. So the drop waits at most 2 s per try (lock_timeout), up to five
-- tries half a second apart. If assets stays busy, the index is left in place
-- with a notice and this file commits anyway: a 16 KB duplicate left behind
-- costs less than a failed migration. Drop it later with
-- DROP INDEX CONCURRENTLY IF EXISTS public.idx_assets_content_hash.
--
-- Safe to re-run: DROP INDEX IF EXISTS.
DO $$
DECLARE
  v_try integer;
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  FOR v_try IN 1 .. 5 LOOP
    BEGIN
      -- assets: btree (content_hash) WHERE content_hash IS NOT NULL, the same
      -- as 577's assets_content_hash_idx (kept); 16 KB in production.
      DROP INDEX IF EXISTS public.idx_assets_content_hash;
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      -- The try is undone and its lock released, so a waiting session goes on.
      PERFORM pg_sleep(0.5);
    END;
  END LOOP;
  RAISE NOTICE 'public.idx_assets_content_hash is left in place: assets stayed busy. It duplicates public.assets_content_hash_idx; drop it later with DROP INDEX CONCURRENTLY IF EXISTS public.idx_assets_content_hash';
END;
$$;
