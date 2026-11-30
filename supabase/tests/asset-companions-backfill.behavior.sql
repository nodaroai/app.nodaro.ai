-- ============================================================================
-- Behavioral proof: migration 868 moves the companions every Library row
-- recorded in `metadata` into its private `companions` column (864 to 866),
-- and touches nothing else.
--
-- WHY THIS PROOF EXISTS. A data migration over stored JSON, run once over
-- every row. Ways it could be silently wrong, none visible in the SQL text:
--   B0. The fixture holds what a database before 866's trigger holds: rows
--       with their companions in `metadata` (written with the trigger off).
--   B1. A list is not moved, or another metadata key goes with it.
--   B2. An empty list, or a value that is not one, is left in `metadata`.
--   B3. A row with no companions changes.
--   B4. A row of the database still holds them in `metadata`.
--   B5. It stamps every row as edited (`assets_updated_at`), or leaves that
--       trigger off.
--   B6. A second run changes something.
--
-- HOW IT RUNS. Fixtures, then `\ir` of the REAL migration file (never a copy),
-- then assertions, then the file again. Rolls back. IF THE MIGRATION IS
-- RENUMBERED, both `\ir` lines must follow it.
--
-- This proof runs the file inside a transaction. The production push runs a
-- file's statements outside one, which is why the migration is one `DO`
-- statement: applied with autocommit psql it must leave `assets_updated_at`
-- on (tgenabled 'O') and warn of nothing.
--
-- Own uuid range ...-0000000868xx.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/asset-companions-backfill.behavior.sql
-- Expect the last line: NOTICE:  ALL BEHAVIOR ASSERTIONS PASSED
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, actual text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: got % expected %', label, coalesce(actual, '<null>'), coalesce(expected, '<null>');
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000086802', 'companions-backfill@test.invalid', '{}', 'authenticated', 'authenticated');

-- Rows written before 866's trigger: with it off, as on a database before it.
ALTER TABLE public.assets DISABLE TRIGGER assets_keep_companions_private;
INSERT INTO public.assets (id, user_id, type, filename, mime_type, size_bytes, r2_key, r2_url, upload_source, metadata) VALUES
  ('00000000-0000-4000-8000-000000086841', '00000000-0000-4000-8000-000000086802', 'video', 'b1.mp4', 'video/mp4', 10,
   'videos/00000000-0000-4000-8000-000000086851.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086851.mp4', 'generated',
   '{"thumbnail_url": "https://cdn.test/thumbnails/b1.png", "updated_at": "2026-01-02T00:00:00Z", "companions": [{"key": "videos/00000000-0000-4000-8000-000000086851-engine.mp4", "sizeBytes": 40}]}'),
  ('00000000-0000-4000-8000-000000086842', '00000000-0000-4000-8000-000000086802', 'image', 'b2.png', 'image/png', 0,
   'images/00000000-0000-4000-8000-000000086852.png', 'https://cdn.test/images/00000000-0000-4000-8000-000000086852.png', 'generated',
   '{"updated_at": "2026-01-02T00:00:00Z", "companions": []}'),
  ('00000000-0000-4000-8000-000000086843', '00000000-0000-4000-8000-000000086802', 'image', 'b3.png', 'image/png', 0,
   'images/00000000-0000-4000-8000-000000086853.png', 'https://cdn.test/images/00000000-0000-4000-8000-000000086853.png', 'generated',
   '{"updated_at": "2026-01-02T00:00:00Z", "companions": {"key": "x"}}'),
  ('00000000-0000-4000-8000-000000086844', '00000000-0000-4000-8000-000000086802', 'image', 'b4.png', 'image/png', 0,
   'images/00000000-0000-4000-8000-000000086854.png', 'https://cdn.test/images/00000000-0000-4000-8000-000000086854.png', 'generated',
   '{"updated_at": "2026-01-02T00:00:00Z", "name": "untouched"}');
ALTER TABLE public.assets ENABLE TRIGGER assets_keep_companions_private;
SELECT pg_temp.assert_eq('B0 the legacy rows hold their companions in metadata',
  (SELECT count(*)::text FROM public.assets WHERE id::text LIKE '00000000-0000-4000-8000-00000008684_' AND metadata ? 'companions'), '3');

\ir ../migrations/868_assets_companions_backfill.sql

SELECT pg_temp.assert_eq('B1 a list is moved into the column, every other key kept as it was',
  (SELECT companions::text || ' ' || metadata::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086841'),
  '[{"key": "videos/00000000-0000-4000-8000-000000086851-engine.mp4", "sizeBytes": 40}] {"updated_at": "2026-01-02T00:00:00Z", "thumbnail_url": "https://cdn.test/thumbnails/b1.png"}');
SELECT pg_temp.assert_eq('B2 an empty list and a value that is not one leave the column empty and the key gone',
  (SELECT string_agg(coalesce(companions::text, '<none>') || ' ' || metadata::text, '; ' ORDER BY id) FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086842', '00000000-0000-4000-8000-000000086843')),
  '<none> {"updated_at": "2026-01-02T00:00:00Z"}; <none> {"updated_at": "2026-01-02T00:00:00Z"}');
SELECT pg_temp.assert_eq('B3 a row with no companions is left alone',
  (SELECT coalesce(companions::text, '<none>') || ' ' || metadata::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086844'),
  '<none> {"name": "untouched", "updated_at": "2026-01-02T00:00:00Z"}');
SELECT pg_temp.assert_eq('B4 no row of the database keeps companions in metadata',
  (SELECT count(*)::text FROM public.assets WHERE metadata ? 'companions'), '0');
SELECT pg_temp.assert_eq('B5 the updated_at trigger is on again',
  (SELECT tgenabled::text FROM pg_trigger WHERE tgname = 'assets_updated_at' AND tgrelid = 'public.assets'::regclass), 'O');

CREATE TEMP TABLE before_rerun AS SELECT id, companions, metadata FROM public.assets WHERE id::text LIKE '00000000-0000-4000-8000-0000000868__';
\ir ../migrations/868_assets_companions_backfill.sql
SELECT pg_temp.assert_eq('B6 a second run changes nothing',
  (SELECT count(*)::text FROM public.assets a JOIN before_rerun b USING (id)
    WHERE a.metadata IS DISTINCT FROM b.metadata OR a.companions IS DISTINCT FROM b.companions), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
