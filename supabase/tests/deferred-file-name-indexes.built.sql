-- ============================================================================
-- Proof AFTER the deferred file-name indexes are built: the 53 indexes of
-- supabase/deferred-indexes/file-name-indexes.sql, built by
-- backend/scripts/build-deferred-indexes.mjs (the runner the "Build Deferred
-- Indexes" workflow runs on the cloud database), make every place the lookup
-- asks indexed, and the lookup reads them.
--
-- Not a `*.behavior.sql` proof: those run on the migration chain alone, where
-- job-delete-deliverables.behavior.sql holds that only 800 to 806 build their
-- index. The Migration Behavior job runs this one last, after it has run the
-- runner on the same database. In a transaction that rolls back; its own uuid
-- range (...-000000075101 upward).
--
-- Run locally after the chain (see job-delete-deliverables.behavior.sql):
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/build-deferred-indexes.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
--     -f supabase/tests/deferred-file-name-indexes.built.sql
-- Expect the last line: NOTICE:  ALL DEFERRED INDEX ASSERTIONS PASSED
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

-- ---------------------------------------------------------------------------
-- 1. Every place the lookup asks has its index, valid.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE lookup_places AS
SELECT m[1] AS tbl
  FROM pg_proc AS p,
       regexp_matches(p.prosrc,
         E'-- ([a-z0-9_]+)\n  IF cardinality\\(v_left\\) > 0\n     AND EXISTS \\(SELECT 1 FROM public\\.([a-z0-9_]+) AS ([a-z0-9_]+) WHERE public\\.named_file_tokens\\(',
         'g') AS m
 WHERE p.oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure;

CREATE TEMP TABLE token_indexes AS
SELECT ic.relname::text AS index_name, tc.relname::text AS table_name,
       pg_get_expr(i.indexprs, i.indrelid) AS expr, pg_get_expr(i.indpred, i.indrelid) AS pred,
       i.indisvalid AND i.indisready AS usable, am.amname
  FROM pg_index AS i
  JOIN pg_class AS ic ON ic.oid = i.indexrelid
  JOIN pg_class AS tc ON tc.oid = i.indrelid
  JOIN pg_am AS am ON am.oid = ic.relam
 WHERE ic.relname LIKE 'idx\_%\_named\_file\_tokens' AND ic.relnamespace = 'public'::regnamespace;

SELECT pg_temp.assert_eq('the lookup asks 60 places', (SELECT count(DISTINCT tbl)::text FROM lookup_places), '60');
SELECT pg_temp.assert_eq('one index per place, 60, each named after its table',
  (SELECT count(*)::text FROM token_indexes AS t WHERE t.index_name = 'idx_' || t.table_name || '_named_file_tokens'), '60');
SELECT pg_temp.assert_eq('every place the lookup asks has its index',
  (SELECT string_agg(p.tbl, ',') FROM lookup_places AS p WHERE NOT EXISTS (SELECT 1 FROM token_indexes AS t WHERE t.table_name = p.tbl)),
  NULL);
SELECT pg_temp.assert_eq('every one is valid and ready (no INVALID leftover)',
  (SELECT string_agg(index_name, ',') FROM token_indexes WHERE NOT usable), NULL);
SELECT pg_temp.assert_eq('every one is a GIN index on named_file_tokens',
  (SELECT string_agg(index_name, ',') FROM token_indexes WHERE amname <> 'gin' OR expr NOT LIKE 'named_file_tokens(%'), NULL);
SELECT pg_temp.assert_eq('no other index reads named_file_tokens',
  (SELECT count(*)::text FROM pg_index AS i JOIN pg_class AS ic ON ic.oid = i.indexrelid
    WHERE ic.relnamespace = 'public'::regnamespace AND pg_get_indexdef(i.indexrelid) LIKE '%named_file_tokens(%'),
  '60');
SELECT pg_temp.assert_eq('only jobs and runs are partial',
  (SELECT string_agg(table_name, ',' ORDER BY table_name) FROM token_indexes WHERE pred IS NOT NULL), 'jobs,workflow_executions');
SELECT pg_temp.assert_eq('the jobs index leaves out exactly the in-flight statuses',
  (SELECT pred FROM token_indexes WHERE table_name = 'jobs'),
  '(status <> ALL (ARRAY[''pending''::text, ''queued''::text, ''processing''::text, ''pending_review''::text]))');
SELECT pg_temp.assert_eq('the runs index leaves out exactly the active statuses',
  (SELECT pred FROM token_indexes WHERE table_name = 'workflow_executions'),
  '(status <> ALL (ARRAY[''pending''::text, ''running''::text, ''stopping''::text]))');
SELECT pg_temp.assert_eq('the assets index reads the companions column, as 866 asks',
  (SELECT expr FROM token_indexes WHERE table_name = 'assets'),
  'named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url])');

-- ---------------------------------------------------------------------------
-- 2. The lookup reads them. The largest places are filled, so an index is
-- chosen over a scan the way it is on a real database; each probe in its
-- generic plan (the plan a cached call uses), scans allowed.
-- ---------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000075101', 'deferred-indexes@di.test', '{}', 'authenticated', 'authenticated');
INSERT INTO projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000751f1', '00000000-0000-4000-8000-000000075101', 'p');
INSERT INTO workflows (id, project_id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000751e1', '00000000-0000-4000-8000-0000000751f1', '00000000-0000-4000-8000-000000075101', 'w');
INSERT INTO workflows (id, project_id, user_id, name, nodes)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000751f1', '00000000-0000-4000-8000-000000075101', 'bulk',
       jsonb_build_array(jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png'))
  FROM generate_series(1, 3000);
INSERT INTO workflow_history (workflow_id, version, nodes, edges)
SELECT '00000000-0000-4000-8000-0000000751e1', g, jsonb_build_array(jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png')), '[]'
  FROM generate_series(2, 3001) AS g;
INSERT INTO jobs (id, user_id, status, input_data, output_data)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000075101', 'completed', '{}',
       jsonb_build_object('imageUrl', 'https://cdn.test/images/' || gen_random_uuid() || '.png')
  FROM generate_series(1, 3000);
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000751e1', '00000000-0000-4000-8000-000000075101', 'completed',
       jsonb_build_object('n', jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png'))
  FROM generate_series(1, 3000);
INSERT INTO assets (id, user_id, type, filename, mime_type, size_bytes, r2_key)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000075101', 'image', 'i.png', 'image/png', 0, 'images/' || gen_random_uuid() || '.png'
  FROM generate_series(1, 3000);
INSERT INTO characters (id, project_id, name, reference_image_url)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000751f1', 'bulk', 'https://cdn.test/images/' || gen_random_uuid() || '.png'
  FROM generate_series(1, 3000);
INSERT INTO editor_projects (id, user_id, name, named_files)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000075101', 'bulk', ARRAY[gen_random_uuid()::text || '.mp4']
  FROM generate_series(1, 3000);
INSERT INTO editor_projects (id, user_id, name, named_files) VALUES
  ('00000000-0000-4000-8000-0000000751cd', '00000000-0000-4000-8000-000000075101', 'bulk versions', '{}');
INSERT INTO editor_project_versions (project_id, number, label, author, kind, content_hash, size_bytes, blob_key, named_files)
SELECT '00000000-0000-4000-8000-0000000751cd', g, 'v', 'me', 'full', repeat('a', 64), 1, 'editor-projects/x/v-' || g || '.json.gz', ARRAY[gen_random_uuid()::text || '.mp4']
  FROM generate_series(1, 3000) AS g;
ANALYZE public.workflows;
ANALYZE public.workflow_history;
ANALYZE public.jobs;
ANALYZE public.workflow_executions;
ANALYZE public.assets;
ANALYZE public.characters;
ANALYZE public.editor_projects;
ANALYZE public.editor_project_versions;

-- A place's two probes, as the lookup asks them, taken from its own body:
-- `batch` (all the names left, as an EXISTS) and `name` (one name).
CREATE FUNCTION pg_temp.probe_plan(p_table text, p_kind text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE body text;
DECLARE probe text;
DECLARE plan text := '';
DECLARE line text;
BEGIN
  SELECT prosrc INTO body FROM pg_proc WHERE oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure;
  IF p_kind = 'batch' THEN
    probe := substring(body FROM '-- ' || p_table || E'\n  IF cardinality\\(v_left\\) > 0\n     AND EXISTS \\((SELECT 1 FROM [^\n]*)\\) THEN\n');
    probe := replace(probe, 'v_left', '$1');
  ELSE
    probe := substring(body FROM '-- ' || p_table || E'\n  IF [^\n]*\n[^\n]*\n[^\n]*\n +WHERE EXISTS \\((SELECT 1 FROM [^\n]*)\\)\\);\n');
    probe := replace(probe, 'ARRAY[n.token]', 'ARRAY[$1[1]]');
  END IF;
  IF probe IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'PREPARE pg_temp_probe(text[]) AS ' || probe;
  SET LOCAL plan_cache_mode = force_generic_plan;
  FOR line IN EXECUTE 'EXPLAIN EXECUTE pg_temp_probe(ARRAY[''x.png''])' LOOP
    plan := plan || line || E'\n';
  END LOOP;
  DEALLOCATE pg_temp_probe;
  RETURN plan;
END $$;

DO $$
DECLARE plan text;
DECLARE src text;
DECLARE r record;
DECLARE kind text;
DECLARE missing text := '';
DECLARE probed text := '';
BEGIN
  IF current_setting('enable_seqscan') <> 'on' THEN RAISE EXCEPTION 'ASSERT FAIL [sequential scans must be allowed]'; END IF;
  FOR r IN SELECT index_name, table_name FROM token_indexes
            WHERE table_name IN ('workflows', 'workflow_history', 'jobs', 'workflow_executions', 'assets', 'characters', 'editor_projects', 'editor_project_versions')
            ORDER BY table_name LOOP
    FOR kind IN SELECT unnest(ARRAY['batch', 'name']) LOOP
      plan := pg_temp.probe_plan(r.table_name, kind);
      IF plan IS NULL OR position(r.index_name IN plan) = 0 OR position('Seq Scan' IN plan) > 0 THEN
        RAISE EXCEPTION 'ASSERT FAIL [the lookup''s % probe of % does not read its index]: %', kind, r.table_name, coalesce(plan, '<no probe>');
      END IF;
    END LOOP;
    probed := probed || r.table_name || ' ';
  END LOOP;
  IF probed <> 'assets characters editor_project_versions editor_projects jobs workflow_executions workflow_history workflows ' THEN
    RAISE EXCEPTION 'ASSERT FAIL [the filled places are the eight above, each with its index]: %', probed;
  END IF;
  RAISE NOTICE 'ok  the lookup probes the filled places through their indexes, jobs and runs included, both probes, in generic plans (scans allowed)';
  -- Word for word: the lookup's body, without its schema and aliases, holds
  -- each index's expression followed by the overlap and the containment it
  -- asks, for its place.
  SELECT regexp_replace(replace(prosrc, 'public.', ''), '\m[a-z0-9_]+\.', '', 'g') INTO src
    FROM pg_proc WHERE oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure;
  FOR r IN SELECT index_name, table_name, expr FROM token_indexes LOOP
    IF position('FROM ' || r.table_name || ' AS ' IN src) = 0
       OR position(r.expr || ' && v_left' IN src) = 0 OR position(r.expr || ' @> ARRAY[token]' IN src) = 0
       OR pg_temp.probe_plan(r.table_name, 'batch') IS NULL OR pg_temp.probe_plan(r.table_name, 'name') IS NULL THEN
      missing := missing || r.index_name || ' ';
    END IF;
  END LOOP;
  IF missing <> '' THEN RAISE EXCEPTION 'ASSERT FAIL [the lookup''s probes differ from these indexes: %]', missing; END IF;
  RAISE NOTICE 'ok  every index''s expression is the lookup''s probe for its place, word for word';
END $$;
RESET plan_cache_mode;

DO $$ BEGIN RAISE NOTICE 'ALL DEFERRED INDEX ASSERTIONS PASSED'; END $$;
ROLLBACK;
