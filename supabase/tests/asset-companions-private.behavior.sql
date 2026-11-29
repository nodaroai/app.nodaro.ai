-- ============================================================================
-- Behavioral proof: a Library row's companion files (`assets.companions`,
-- migrations 864 to 866) are the server's alone.
--
-- A row's companions are its job's secondary files, `{ key, sizeBytes,
-- uncounted? }` (backend/src/lib/asset-companions.ts): the storage keys of
-- files a person cannot otherwise reach, kept so the row's permanent delete
-- removes them and gives their bytes back. They lived in `metadata`, which the
-- 032 policy lets a signed-in user read on their own rows and on every shared
-- or library row, straight through the database's REST API.
--
--   P. Privileges: no browser role reads, inserts or updates the column; they
--      read exactly the table's other 25 columns, by column grant (a
--      table-level SELECT would read this one too); the service role reads it.
--      The job's own copy (`jobs.video_assembly_recovery`) is closed too.
--   R. As a signed-in user with their own JWT claims, the way the REST API
--      runs a request: their own row and other people's shared and library
--      rows read with no companions in `metadata`, another person's private
--      row stays hidden, and naming the column, `*` or the whole row is
--      refused. Their own job's recovery copy is refused, its output is not.
--   N. The same as the anonymous role, for the shared and library rows.
--   S. The service role reads the column, and a job deleted for good still
--      finds a file a row records there (the lookup's `assets` place, 866),
--      with no index on the file names of `assets` (865 builds none).
--   T. Every write of `metadata.companions` lands in the column (866's
--      trigger): on insert and on an update of `metadata`, after what the
--      column holds; anything but an array is dropped; other updates leave
--      it alone.
--   A. The clip assembly (722, 866): publication records the companions in
--      the column, and a late Library row filed with the worker's own list
--      in `metadata` ends with exactly the recovered list.
--   I. 866 needs no index: run again (`\ir` of the REAL file, never a copy)
--      with none, it leaves none; on a database holding an earlier shape it
--      leaves exactly the shape 865 states for the later build (the probe's
--      expression under 810's name), or none, never 810's metadata-only one;
--      and the lookup still answers.
--
-- Own uuid range ...-0000000864xx. Runs AFTER the whole migration chain, as
-- `postgres`, in a transaction that rolls back. IF 866 IS RENUMBERED, the
-- `\ir` lines of section I must follow it.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/asset-companions-private.behavior.sql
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

-- Whether `sql` is refused for lack of a privilege, run as the current role.
CREATE FUNCTION pg_temp.refused(sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RETURN 'answered';
EXCEPTION WHEN insufficient_privilege THEN
  RETURN 'refused';
END $$;
-- Every index on `assets` whose expression reads `named_file_tokens`, as
-- `name=expression` (the schema left out), or NULL when there is none.
CREATE FUNCTION pg_temp.assets_file_name_indexes() RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(ic.relname || '=' || replace(pg_get_expr(i.indexprs, i.indrelid), 'public.', ''), '; ' ORDER BY ic.relname)
    FROM pg_index AS i
    JOIN pg_class AS ic ON ic.oid = i.indexrelid
   WHERE i.indrelid = 'public.assets'::regclass
     AND pg_get_expr(i.indexprs, i.indrelid) LIKE '%named_file_tokens(%'
$$;
GRANT EXECUTE ON FUNCTION pg_temp.assert_eq(text, text, text), pg_temp.refused(text), pg_temp.assets_file_name_indexes() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- P. Privileges.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('P1 no browser role reads, inserts or updates assets.companions',
  (SELECT string_agg(r || ' ' || p, ', ' ORDER BY r, p)
     FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) p
    WHERE has_column_privilege(r, 'public.assets', 'companions', p)), NULL);
SELECT pg_temp.assert_eq('P2 browser roles hold no table-level SELECT on assets (it would read the column)',
  (SELECT string_agg(r, ', ') FROM unnest(ARRAY['anon', 'authenticated']) r WHERE has_table_privilege(r, 'public.assets', 'SELECT')), NULL);
SELECT pg_temp.assert_eq('P3 browser roles read exactly the other columns of assets, as before',
  (SELECT string_agg(r || ':' || a.attname, ', ' ORDER BY r, a.attname)
     FROM pg_attribute a, unnest(ARRAY['anon', 'authenticated']) r
    WHERE a.attrelid = 'public.assets'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND has_column_privilege(r, a.attrelid, a.attnum, 'SELECT') IS DISTINCT FROM (a.attname = ANY (ARRAY[
        'id', 'user_id', 'job_id', 'type', 'filename', 'mime_type', 'size_bytes', 'r2_key', 'r2_url', 'metadata',
        'expires_at', 'created_at', 'is_library_item', 'upload_source', 'is_shared', 'in_library', 'pipeline_id',
        'pipeline_entity_id', 'source', 'source_detail', 'relay_job_id', 'recorded_reference', 'rights_confirmation_id',
        'content_hash', 'restricted_at']))), NULL);
SELECT pg_temp.assert_eq('P4 the service role reads and writes assets.companions',
  (has_column_privilege('service_role', 'public.assets', 'companions', 'SELECT')
   AND has_column_privilege('service_role', 'public.assets', 'companions', 'UPDATE'))::text, 'true');
SELECT pg_temp.assert_eq('P5 no browser role reads the job''s own copy (jobs.video_assembly_recovery)',
  (SELECT string_agg(r, ', ') FROM unnest(ARRAY['anon', 'authenticated']) r
    WHERE has_column_privilege(r, 'public.jobs', 'video_assembly_recovery', 'SELECT')), NULL);

-- ---------------------------------------------------------------------------
-- Fixtures. U signs in; V owns the others' rows. Every row is written with its
-- companions in `metadata`, the shape the platform's worker writes.
-- ---------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000086401', 'companions-u@test.invalid', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000086402', 'companions-v@test.invalid', '{}', 'authenticated', 'authenticated');

INSERT INTO public.jobs (id, user_id, status, job_type, output_data, video_assembly_recovery) VALUES
  ('00000000-0000-4000-8000-000000086411', '00000000-0000-4000-8000-000000086401', 'completed', 'cast-swap',
   '{"videoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-000000086411.mp4"}',
   '{"state": "done", "companions": [{"key": "videos/00000000-0000-4000-8000-000000086411-engine.mp4", "sizeBytes": 100}]}');

INSERT INTO public.assets (id, user_id, job_id, type, filename, mime_type, size_bytes, r2_key, r2_url, upload_source, is_shared, is_library_item, metadata) VALUES
  -- A1: U's own row.
  ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086401', '00000000-0000-4000-8000-000000086411', 'video', 'a1.mp4', 'video/mp4', 10,
   'videos/00000000-0000-4000-8000-000000086411.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086411.mp4', 'generated', false, false,
   '{"thumbnail_url": "https://cdn.test/thumbnails/a1.png", "companions": [{"key": "videos/00000000-0000-4000-8000-000000086411-engine.mp4", "sizeBytes": 100}]}'),
  -- A2: V's shared row.
  ('00000000-0000-4000-8000-000000086422', '00000000-0000-4000-8000-000000086402', NULL, 'video', 'a2.mp4', 'video/mp4', 10,
   'videos/00000000-0000-4000-8000-000000086412.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086412.mp4', 'generated', true, false,
   '{"companions": [{"key": "videos/00000000-0000-4000-8000-000000086412-engine.mp4", "sizeBytes": 7}]}'),
  -- A3: V's library row.
  ('00000000-0000-4000-8000-000000086423', '00000000-0000-4000-8000-000000086402', NULL, 'video', 'a3.mp4', 'video/mp4', 10,
   'videos/00000000-0000-4000-8000-000000086413.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086413.mp4', 'generated', false, true,
   '{"companions": [{"key": "videos/00000000-0000-4000-8000-000000086413-part-1.mp4", "sizeBytes": 0, "uncounted": true}]}'),
  -- A4: V's private row.
  ('00000000-0000-4000-8000-000000086424', '00000000-0000-4000-8000-000000086402', NULL, 'video', 'a4.mp4', 'video/mp4', 10,
   'videos/00000000-0000-4000-8000-000000086414.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086414.mp4', 'generated', false, false,
   '{"companions": [{"key": "videos/00000000-0000-4000-8000-000000086414-engine.mp4", "sizeBytes": 9}]}');

-- ---------------------------------------------------------------------------
-- T. Every write of metadata.companions lands in the column.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('T1 an insert''s metadata.companions is moved into the column',
  (SELECT companions::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'),
  '[{"key": "videos/00000000-0000-4000-8000-000000086411-engine.mp4", "sizeBytes": 100}]');
SELECT pg_temp.assert_eq('T1 no inserted row keeps a companions key in metadata, every other key kept',
  (SELECT string_agg(id::text || '=' || metadata::text, '; ' ORDER BY id) FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086422')),
  '00000000-0000-4000-8000-000000086421={"thumbnail_url": "https://cdn.test/thumbnails/a1.png"}; 00000000-0000-4000-8000-000000086422={}');

INSERT INTO public.assets (id, user_id, type, filename, mime_type, size_bytes, r2_key, r2_url, upload_source, companions, metadata) VALUES
  ('00000000-0000-4000-8000-000000086425', '00000000-0000-4000-8000-000000086401', 'video', 'a5.mp4', 'video/mp4', 0,
   'videos/00000000-0000-4000-8000-000000086415.mp4', 'https://cdn.test/videos/00000000-0000-4000-8000-000000086415.mp4', 'generated',
   '[{"key": "videos/00000000-0000-4000-8000-000000086415-a.mp4", "sizeBytes": 1}]',
   '{"companions": [{"key": "videos/00000000-0000-4000-8000-000000086415-b.mp4", "sizeBytes": 2}]}'),
  ('00000000-0000-4000-8000-000000086426', '00000000-0000-4000-8000-000000086401', 'image', 'a6.png', 'image/png', 0,
   'images/00000000-0000-4000-8000-000000086416.png', 'https://cdn.test/images/00000000-0000-4000-8000-000000086416.png', 'generated',
   NULL, '{"name": "kept", "companions": "not a list"}');
SELECT pg_temp.assert_eq('T2 metadata''s entries follow what the column already holds',
  (SELECT companions::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086425'),
  '[{"key": "videos/00000000-0000-4000-8000-000000086415-a.mp4", "sizeBytes": 1}, {"key": "videos/00000000-0000-4000-8000-000000086415-b.mp4", "sizeBytes": 2}]');
SELECT pg_temp.assert_eq('T3 a value that is not a list is dropped, the rest of metadata kept',
  (SELECT coalesce(companions::text, '<none>') || ' ' || metadata::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086426'),
  '<none> {"name": "kept"}');

UPDATE public.assets SET metadata = metadata || '{"companions": [{"key": "videos/00000000-0000-4000-8000-000000086411-v2.mp4", "sizeBytes": 5}]}'
 WHERE id = '00000000-0000-4000-8000-000000086421';
SELECT pg_temp.assert_eq('T4 an update of metadata naming companions appends them to the column',
  (SELECT jsonb_path_query_array(companions, '$[*].key')::text || ' ' || (metadata ? 'companions')::text
     FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'),
  '["videos/00000000-0000-4000-8000-000000086411-engine.mp4", "videos/00000000-0000-4000-8000-000000086411-v2.mp4"] false');
UPDATE public.assets SET companions = '[{"key": "videos/00000000-0000-4000-8000-000000086411-engine.mp4", "sizeBytes": 100}]'
 WHERE id = '00000000-0000-4000-8000-000000086421';
UPDATE public.assets SET filename = 'renamed.mp4' WHERE id = '00000000-0000-4000-8000-000000086421';
SELECT pg_temp.assert_eq('T5 an update that does not name companions leaves the column as it is',
  (SELECT jsonb_array_length(companions)::text FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'), '1');
DO $$
BEGIN
  UPDATE public.assets SET companions = '{"key": "x"}' WHERE id = '00000000-0000-4000-8000-000000086421';
  RAISE EXCEPTION 'ASSERT FAIL [T6 the column took a value that is not a list]';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok  T6 the column holds a list or nothing';
END $$;

-- ---------------------------------------------------------------------------
-- R. A signed-in user, with their own JWT claims (the REST API's request).
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000086401","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000086401';
SELECT pg_temp.assert_eq('R1 the user reads their own row and the shared and library rows, not another''s private one',
  (SELECT string_agg(right(id::text, 2), ',' ORDER BY id) FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086422',
                 '00000000-0000-4000-8000-000000086423', '00000000-0000-4000-8000-000000086424')), '21,22,23');
SELECT pg_temp.assert_eq('R2 none of them answers companions in its metadata',
  (SELECT count(*)::text FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086422', '00000000-0000-4000-8000-000000086423')
      AND (metadata ? 'companions' OR metadata::text LIKE '%engine%' OR metadata::text LIKE '%part-1%')), '0');
SELECT pg_temp.assert_eq('R2 the rest of the metadata still reads',
  (SELECT metadata->>'thumbnail_url' FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'), 'https://cdn.test/thumbnails/a1.png');
SELECT pg_temp.assert_eq('R3 naming the column is refused, on the user''s own row too',
  pg_temp.refused($q$SELECT companions FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'$q$), 'refused');
SELECT pg_temp.assert_eq('R3 on a shared row',
  pg_temp.refused($q$SELECT companions FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086422'$q$), 'refused');
SELECT pg_temp.assert_eq('R3 on a library row',
  pg_temp.refused($q$SELECT companions FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086423'$q$), 'refused');
SELECT pg_temp.assert_eq('R4 every column (the REST API''s select=*) is refused',
  pg_temp.refused($q$SELECT * FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086421'$q$), 'refused');
SELECT pg_temp.assert_eq('R5 the whole row is refused',
  pg_temp.refused($q$SELECT to_jsonb(a) FROM public.assets AS a WHERE a.id = '00000000-0000-4000-8000-000000086422'$q$), 'refused');
SELECT pg_temp.assert_eq('R5 a filter on the column is refused',
  pg_temp.refused($q$SELECT id FROM public.assets WHERE companions IS NOT NULL$q$), 'refused');
SELECT pg_temp.assert_eq('R6 the user''s own job: its id and status read',
  (SELECT id::text || '/' || status FROM public.jobs WHERE id = '00000000-0000-4000-8000-000000086411'),
  '00000000-0000-4000-8000-000000086411/completed');
SELECT pg_temp.assert_eq('R6 its output is refused too (a job''s result comes through the API: 867)',
  pg_temp.refused($q$SELECT output_data FROM public.jobs WHERE id = '00000000-0000-4000-8000-000000086411'$q$), 'refused');
SELECT pg_temp.assert_eq('R6 its recovery copy of the companions is refused',
  pg_temp.refused($q$SELECT video_assembly_recovery FROM public.jobs WHERE id = '00000000-0000-4000-8000-000000086411'$q$), 'refused');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- N. The anonymous role.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert_eq('N1 anon reads the shared and library rows with no companions in their metadata',
  (SELECT string_agg(right(id::text, 2) || '=' || (metadata ? 'companions')::text, ',' ORDER BY id) FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086422',
                 '00000000-0000-4000-8000-000000086423', '00000000-0000-4000-8000-000000086424')), '22=false,23=false');
SELECT pg_temp.assert_eq('N2 anon naming the column is refused',
  pg_temp.refused($q$SELECT companions FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086422'$q$), 'refused');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- S. The service role.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_eq('S1 the service role reads every row''s companions',
  (SELECT string_agg(right(id::text, 2) || '=' || (companions -> 0 ->> 'key'), ', ' ORDER BY id) FROM public.assets
    WHERE id IN ('00000000-0000-4000-8000-000000086421', '00000000-0000-4000-8000-000000086422',
                 '00000000-0000-4000-8000-000000086423', '00000000-0000-4000-8000-000000086424')),
  '21=videos/00000000-0000-4000-8000-000000086411-engine.mp4, 22=videos/00000000-0000-4000-8000-000000086412-engine.mp4, '
  '23=videos/00000000-0000-4000-8000-000000086413-part-1.mp4, 24=videos/00000000-0000-4000-8000-000000086414-engine.mp4');
SELECT pg_temp.assert_eq('S1 an uncounted companion keeps its mark',
  (SELECT (companions -> 0 ->> 'uncounted') FROM public.assets WHERE id = '00000000-0000-4000-8000-000000086423'), 'true');
SELECT pg_temp.assert_eq('S2 no index reads the file names of assets (865 builds none): the lookup below answers without one',
  pg_temp.assets_file_name_indexes(), NULL);
SELECT pg_temp.assert_eq('S2 a job deleted for good still finds a file a row records in the column',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
     '00000000-0000-4000-8000-000000086412-engine.mp4', '00000000-0000-4000-8000-000000086499-engine.mp4']) AS x),
  '00000000-0000-4000-8000-000000086412-engine.mp4');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- A. The clip assembly, as the server calls it.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE service_role;
DO $$
DECLARE
  uid uuid := '00000000-0000-4000-8000-000000086401';
  jid uuid := '00000000-0000-4000-8000-000000086431';
  clip text := 'https://files.example.test/videos/00000000-0000-4000-8000-000000086431-delivery-1.mp4';
  outp jsonb := jsonb_build_object('deliveryMode','separate_clips','videoUrl',clip,'unassembledClips',jsonb_build_array(jsonb_build_object('segment',1,'url',clip)));
  m jsonb := jsonb_build_object('env','companions-fixture','owner',uid,'watermark',false,'jobType','generate-video-pro','primary',clip,'delivered',outp->'unassembledClips','attempts',0,'state','pending','due',0);
  recovered jsonb := '[{"key": "videos/00000000-0000-4000-8000-000000086431-delivery-1.mp4", "sizeBytes": 12}]';
  c jsonb;
  aid uuid;
  k text;
  candidate text;
BEGIN
  INSERT INTO public.jobs(id,user_id,status,job_type,output_data,should_watermark,video_assembly_recovery)
    VALUES(jid,uid,'completed','generate-video-pro',outp,false,m);
  INSERT INTO public.assets(user_id,job_id,type,filename,mime_type,size_bytes,r2_key,r2_url,metadata)
    VALUES(uid,jid,'video','clip.mp4','video/mp4',12,'videos/'||jid||'-delivery-1.mp4',clip,'{"separateClipCount":1}');
  c := public.claim_video_assembly('companions-fixture');
  aid := (c->'manifest'->>'attemptId')::uuid;
  IF aid IS NULL THEN RAISE EXCEPTION 'ASSERT FAIL [A0 the fixture job was not claimed]'; END IF;
  k := 'videos/'||jid||'-assembly-'||aid||'.mp4';
  candidate := 'https://files.example.test/'||k;
  IF NOT public.finish_video_assembly(jid,aid,'publish',outp,candidate,k,25,ARRAY[k],recovered) THEN
    RAISE EXCEPTION 'ASSERT FAIL [A0 the publication was refused]';
  END IF;
  PERFORM pg_temp.assert_eq('A1 publication records the companions in the column, none in metadata',
    (SELECT companions::text || ' ' || (metadata ? 'companions')::text FROM public.assets WHERE job_id = jid),
    recovered::text || ' false');
  -- Another filing of the original began before the repair and reaches INSERT
  -- only now, with the worker's own list in metadata: the recovered list wins.
  DELETE FROM public.assets WHERE job_id = jid;
  INSERT INTO public.assets(user_id,job_id,type,filename,mime_type,size_bytes,r2_key,r2_url,metadata)
    VALUES(uid,jid,'video','clip.mp4','video/mp4',12,'videos/'||jid||'-delivery-1.mp4',clip,
           '{"separateClipCount":1,"companions":[{"key":"videos/00000000-0000-4000-8000-000000086431-worker.mp4","sizeBytes":3}]}');
  PERFORM pg_temp.assert_eq('A2 a late filing ends with exactly the recovered list, in the column',
    (SELECT r2_url || ' ' || companions::text || ' ' || (metadata ? 'companions')::text FROM public.assets WHERE job_id = jid),
    candidate || ' ' || recovered::text || ' false');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------------------
-- I. 866 needs no index on `assets`, and settles an earlier shape of it.
-- ---------------------------------------------------------------------------
-- The one index 865 states for the later build.
\set later_build 'idx_assets_named_file_tokens=named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url])'

\ir ../migrations/866_assets_companions_private.sql
SELECT pg_temp.assert_eq('I1 run again with no index, 866 builds none and fails on none',
  pg_temp.assets_file_name_indexes(), NULL);

-- A database that built 810's index (metadata only) before it was deferred.
CREATE INDEX idx_assets_named_file_tokens ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata], ARRAY[r2_key, r2_url]));
\ir ../migrations/866_assets_companions_private.sql
SELECT pg_temp.assert_eq('I2 810''s metadata-only index is dropped, so the later build does not find its name taken',
  pg_temp.assets_file_name_indexes(), NULL);

-- One that built 865's index under its own name, beside 810's.
CREATE INDEX idx_assets_named_file_tokens ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata], ARRAY[r2_key, r2_url]));
CREATE INDEX idx_assets_named_file_tokens_with_companions ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url]));
\ir ../migrations/866_assets_companions_private.sql
SELECT pg_temp.assert_eq('I3 865''s index takes 810''s name, 810''s dropped: the later build''s shape',
  pg_temp.assets_file_name_indexes(), :'later_build');

\ir ../migrations/866_assets_companions_private.sql
SELECT pg_temp.assert_eq('I4 run again with that shape in place, the index is kept as it is',
  pg_temp.assets_file_name_indexes(), :'later_build');

-- One that built 865's index alone.
DROP INDEX public.idx_assets_named_file_tokens;
CREATE INDEX idx_assets_named_file_tokens_with_companions ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url]));
\ir ../migrations/866_assets_companions_private.sql
SELECT pg_temp.assert_eq('I5 865''s index alone takes 810''s name',
  pg_temp.assets_file_name_indexes(), :'later_build');

SET LOCAL ROLE service_role;
SELECT pg_temp.assert_eq('I6 after every run the lookup still finds the file a row records in the column',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
     '00000000-0000-4000-8000-000000086412-engine.mp4', '00000000-0000-4000-8000-000000086499-engine.mp4']) AS x),
  '00000000-0000-4000-8000-000000086412-engine.mp4');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
