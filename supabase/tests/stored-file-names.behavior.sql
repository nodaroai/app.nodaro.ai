-- ============================================================================
-- Behavioral proof: the stored file names of jobs, runs and app runs (884):
-- the side tables, the registry of the columns they are read from, the
-- triggers that keep them exact, and the functions the backend filler calls.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000088301 upward).
--
-- WHY THIS PROOF EXISTS. A job deleted for good removes a stored file only
-- when nothing names it, and a storage delete cannot be undone. For these
-- three tables the names live outside the row (`stored_file_names`), written
-- by a backend filler. A name stored for a row that has since changed, or a
-- row that changed without being queued again, is a file removed while
-- something still shows it. So this proof holds:
--   1. the shapes: the registry, the two tables (RLS on, no policies, in no
--      publication), their indexes, and each function's volatility;
--   2. the triggers: on exactly the registry's columns (and `status` on jobs
--      and runs), and every BEFORE trigger that can change one of those
--      columns fires only on columns the mark trigger fires on;
--   3. what a write does: a settled row is queued, an unfinished one is not,
--      any write of a listed column drops the stored names in the writer's
--      own transaction, other columns leave them, an app run is queued
--      whatever its status, a browser role's write queues it too;
--   4. the texts the filler reads, which name exactly what 798's reading of
--      the row names, whole or in slices; their caps; and the work budget of
--      the walk that reads them, which bounds a call by the value's size
--      whatever its shape (each shape read, or refused, in bounded time);
--   5. the record: stored, stale (a row written since it was read, the
--      version alone or the queue entry), in flight, gone, too large;
--   6. the queue: a page claims rows once, returns each row's version, hands
--      out one large row at a time across every place, a failure backs off
--      without ever being called too large (and says how many it backed off),
--      a read that outlasts its lease renews it (judged by the clock), a row a
--      whole read did not read takes that one large slot before it is read in
--      slices (or, refused, is let go to be handed out only as large), and
--      each acts on the caller's own claim alone;
--   6b. a stopping process hands its claims back at once (890): its own
--      claims, a large one included, unclaimed with their attempts as they
--      were, the large slot free for the next page; another's claim, a stale
--      one, one queued again by a write and one too large left as they are;
--   7. a delete forgets both entries, a workflow's cascade included;
--   8. the queueing of every settled row (885) and the lookup (886): one call,
--      one snapshot; stored names, rows not read yet searched by file name
--      (never a bare job id), unfinished rows by job id, too large keeps all
--      (and is never read), the stored-names probe through its index, the
--      three old indexes gone;
--   9. the grants: no browser role calls a function or touches a table.
--
-- One transaction: an insert and a later update of the same row in it carry
-- the same `xmin`. Every update whose new version matters runs inside its own
-- SAVEPOINT (a subtransaction writes with an id of its own), and the proof
-- checks the version did change. `now()` is frozen too, so a lease is expired
-- by writing `claimed_until`, never by waiting.
--
-- Run locally (throwaway container; CI runs the image named below), from the
-- repository root with the host's psql (section 8 includes
-- ../migrations/885_stored_file_names_enqueue.sql relative to this file):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
--     -f supabase/tests/stored-file-names.behavior.sql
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

-- A row's two entries, in words: its stored names, and its queue entry.
CREATE FUNCTION pg_temp.state(p_place text, p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT 'stored ' || n.names::text FROM public.stored_file_names AS n WHERE n.place = p_place AND n.row_id = p_id), 'no stored')
         || ', ' ||
         coalesce((SELECT 'unread' || CASE WHEN u.too_large THEN ' too_large' ELSE '' END
                     FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = p_id), 'no unread')
$$;

-- One record entry, its outcome.
CREATE FUNCTION pg_temp.record1(p_place text, p_id uuid, p_version text, p_queued timestamptz, p_names jsonb, p_too_large boolean)
RETURNS text LANGUAGE sql AS $$
  SELECT r.outcome FROM public.file_names_record(p_place, jsonb_build_array(jsonb_build_object(
    'row_id', p_id, 'version', p_version, 'queued_at', p_queued, 'names', p_names, 'too_large', p_too_large))) AS r
$$;

-- What the filler does for one row: read its texts, take their names (798's
-- reading, which the backend's is held equal to), record them.
CREATE FUNCTION pg_temp.fill(p_place text, p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE t record;
DECLARE q timestamptz;
BEGIN
  SELECT * INTO t FROM public.file_names_texts(p_place, ARRAY[p_id], 1048576);
  SELECT u.queued_at INTO q FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = p_id;
  RETURN pg_temp.record1(p_place, p_id, t.version, q, to_jsonb(public.named_file_tokens('{}'::jsonb[], t.texts)), false);
END $$;

CREATE FUNCTION pg_temp.queued_at(p_place text, p_id uuid) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT u.queued_at FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = p_id
$$;

-- Backs one row off as the process holding its claim would: with the queue
-- time and the attempts of its claim, read off the entry.
CREATE FUNCTION pg_temp.defer1(p_place text, p_id uuid) RETURNS void LANGUAGE sql AS $$
  SELECT public.file_names_defer(p_place, ARRAY[p_id], ARRAY[u.queued_at], ARRAY[u.attempts])
    FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = p_id
$$;

-- Leaves in the queue only the rows a page test is about.
CREATE FUNCTION pg_temp.only_unread(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.file_names_unread AS u WHERE u.row_id <> ALL (p_ids)
$$;

-- Content no compression shrinks much: n md5 hex strings, 32 bytes each.
CREATE FUNCTION pg_temp.noise(n int, salt text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(md5(salt || g::text), '') FROM generate_series(1, n) AS g
$$;

-- ---------------------------------------------------------------------------
-- 1. The shapes.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the registry: each place, its jsonb columns, then its text columns',
  (SELECT string_agg(s.place || ' ' || s.json_columns::text || ' ' || s.text_columns::text, '; ' ORDER BY s.place)
     FROM public.stored_file_name_sources() AS s),
  'app_runs {node_states,input_values} {}; '
  'jobs {input_data,output_data,held_output_data,held_completion_fields,held_objects,restricted_output_data,metadata,server_output,video_assembly_recovery,submission_context} {cover_url,title}; '
  'workflow_executions {node_states,inline_graph,input_overrides,trigger_data,video_link_files} {}');
SELECT pg_temp.assert_eq('every registry column exists on its table, jsonb or text as listed',
  (SELECT string_agg(s.place || '.' || c.col || ' ' || coalesce(format_type(a.atttypid, a.atttypmod), '<missing>'), ', ')
     FROM public.stored_file_name_sources() AS s
    CROSS JOIN LATERAL (SELECT j AS col, 'jsonb' AS want FROM unnest(s.json_columns) AS j
                        UNION ALL SELECT t, 'text' FROM unnest(s.text_columns) AS t) AS c
     LEFT JOIN pg_attribute AS a ON a.attrelid = ('public.' || s.place)::regclass AND a.attname = c.col AND NOT a.attisdropped
    WHERE a.attname IS NULL OR format_type(a.atttypid, a.atttypmod) <> c.want),
  NULL);
SELECT pg_temp.assert_eq('the registry is IMMUTABLE',
  (SELECT provolatile::text FROM pg_proc WHERE oid = 'public.stored_file_name_sources()'::regprocedure), 'i');

SELECT pg_temp.assert_eq('the two tables, their columns',
  (SELECT string_agg(c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                     || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
                     || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), ', ' ORDER BY c.relname, a.attnum)
     FROM pg_class AS c
     JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     LEFT JOIN pg_attrdef AS d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('stored_file_names', 'file_names_unread')),
  'file_names_unread.place text not null, file_names_unread.row_id uuid not null, '
  'file_names_unread.queued_at timestamp with time zone not null default now(), '
  'file_names_unread.too_large boolean not null default false, '
  'file_names_unread.claimed_until timestamp with time zone, '
  'file_names_unread.claimed_large boolean not null default false, '
  'file_names_unread.attempts integer not null default 0, '
  'file_names_unread.large_text boolean not null default false, '
  'stored_file_names.place text not null, stored_file_names.row_id uuid not null, stored_file_names.names text[] not null');
SELECT pg_temp.assert_eq('each keyed by (place, row_id), its place one of the three',
  (SELECT string_agg(conrelid::regclass::text || ' ' || pg_get_constraintdef(oid), '; ' ORDER BY conrelid::regclass::text, contype)
     FROM pg_constraint WHERE conrelid IN ('public.stored_file_names'::regclass, 'public.file_names_unread'::regclass)),
  'file_names_unread CHECK ((place = ANY (ARRAY[''jobs''::text, ''workflow_executions''::text, ''app_runs''::text]))); '
  'file_names_unread PRIMARY KEY (place, row_id); '
  'stored_file_names CHECK ((place = ANY (ARRAY[''jobs''::text, ''workflow_executions''::text, ''app_runs''::text]))); '
  'stored_file_names PRIMARY KEY (place, row_id)');
SELECT pg_temp.assert_eq('their indexes: the key, a GIN index on the names (no pending list), the queue in order, the large claim',
  (SELECT string_agg(indexdef, '; ' ORDER BY indexname) FROM pg_indexes
    WHERE schemaname = 'public' AND tablename IN ('stored_file_names', 'file_names_unread')),
  'CREATE UNIQUE INDEX file_names_unread_pkey ON public.file_names_unread USING btree (place, row_id); '
  'CREATE INDEX idx_file_names_unread_large_claim ON public.file_names_unread USING btree (claimed_until) WHERE claimed_large; '
  'CREATE INDEX idx_file_names_unread_queue ON public.file_names_unread USING btree (place, queued_at); '
  'CREATE INDEX idx_stored_file_names_names ON public.stored_file_names USING gin (names) WITH (fastupdate=off); '
  'CREATE UNIQUE INDEX stored_file_names_pkey ON public.stored_file_names USING btree (place, row_id)');
SELECT pg_temp.assert_eq('RLS on, no policies, in no publication (a write of names emits nothing)',
  (SELECT string_agg(c.relname || ' rls=' || c.relrowsecurity::text
                     || ' policies=' || (SELECT count(*) FROM pg_policy AS p WHERE p.polrelid = c.oid)::text
                     || ' published=' || (SELECT count(*) FROM pg_publication_tables AS t
                                           WHERE t.schemaname = 'public' AND t.tablename = c.relname)::text, '; ' ORDER BY c.relname)
     FROM pg_class AS c WHERE c.oid IN ('public.stored_file_names'::regclass, 'public.file_names_unread'::regclass)),
  'file_names_unread rls=true policies=0 published=0; '
  'stored_file_names rls=true policies=0 published=0');
SELECT pg_temp.assert_eq('each function: volatility, security definer, an empty search_path (one_snapshot: the lookup''s are STABLE)',
  (SELECT string_agg(p.proname || ' ' || p.provolatile::text || ' ' || CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END
                     || ' ' || coalesce(array_to_string(p.proconfig, ','), '<none>'), '; ' ORDER BY p.proname)
     FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'file\_names\_%' OR p.proname LIKE 'stored\_file\_name%')),
  'file_names_claim_large v definer search_path=""; '
  'file_names_defer v definer search_path=""; '
  'file_names_json_string_bytes i invoker search_path=""; '
  'file_names_json_texts i invoker search_path="",plan_cache_mode=force_generic_plan; '
  'file_names_kept s invoker search_path=""; '
  'file_names_record v definer search_path=""; '
  'file_names_release v definer search_path=""; '
  'file_names_renew_claim v definer search_path=""; '
  'file_names_row_in_flight i invoker search_path=""; '
  'file_names_texts s definer search_path=""; '
  'file_names_unread_keeps_all s invoker search_path=""; '
  'file_names_unread_load s invoker search_path=""; '
  'file_names_unread_naming s invoker search_path=""; '
  'file_names_unread_page v definer search_path=""; '
  'stored_file_name_sources i invoker search_path=""; '
  'stored_file_names_forget v definer search_path=""; '
  'stored_file_names_mark v definer search_path=""');
SELECT pg_temp.assert_eq('a row in flight: jobs pending, queued, processing, pending_review; runs pending, running, stopping; an app run never',
  (SELECT string_agg(x.place || ':' || x.status, ',' ORDER BY x.place, x.status)
     FROM (VALUES ('jobs'), ('workflow_executions'), ('app_runs')) AS p(place),
          LATERAL (SELECT p.place, s.status FROM unnest(ARRAY['pending', 'queued', 'processing', 'pending_review', 'running', 'stopping',
                   'completed', 'failed', 'cancelled', 'timed_out', 'discarded', 'draft']) AS s(status)) AS x
    WHERE public.file_names_row_in_flight(x.place, x.status)),
  'jobs:pending,jobs:pending_review,jobs:processing,jobs:queued,'
  'workflow_executions:pending,workflow_executions:running,workflow_executions:stopping');

-- ---------------------------------------------------------------------------
-- 2. The triggers.
-- ---------------------------------------------------------------------------
-- trigger_columns_equal_registry: a mark trigger per table, AFTER INSERT OR
-- UPDATE OF exactly the registry's columns, and `status` where a row can be
-- in flight (an app run cannot, so its trigger lists no status); a forget
-- trigger AFTER DELETE. Both per row.
CREATE TEMP TABLE sfn_triggers AS
SELECT c.relname::text AS tbl, t.tgname::text AS tgname, t.tgtype::int AS tgtype, p.proname::text AS fn,
       ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(n)
               JOIN pg_attribute AS a ON a.attrelid = t.tgrelid AND a.attnum = k.n ORDER BY 1) AS cols
  FROM pg_trigger AS t
  JOIN pg_class AS c ON c.oid = t.tgrelid
  JOIN pg_proc AS p ON p.oid = t.tgfoid
 WHERE NOT t.tgisinternal AND p.proname IN ('stored_file_names_mark', 'stored_file_names_forget');
SELECT pg_temp.assert_eq('the triggers: a mark and a forget on each of the three tables, named for it',
  (SELECT string_agg(tbl || '.' || tgname || ' ' || fn, ', ' ORDER BY tbl, tgname) FROM sfn_triggers),
  'app_runs.trg_app_runs_stored_file_names_forget stored_file_names_forget, '
  'app_runs.trg_app_runs_stored_file_names_mark stored_file_names_mark, '
  'jobs.trg_jobs_stored_file_names_forget stored_file_names_forget, '
  'jobs.trg_jobs_stored_file_names_mark stored_file_names_mark, '
  'workflow_executions.trg_workflow_executions_stored_file_names_forget stored_file_names_forget, '
  'workflow_executions.trg_workflow_executions_stored_file_names_mark stored_file_names_mark');
SELECT pg_temp.assert_eq('mark: AFTER INSERT OR UPDATE, per row; forget: AFTER DELETE, per row; forget lists no column',
  (SELECT string_agg(DISTINCT fn || '=' || tgtype::text || CASE WHEN fn = 'stored_file_names_forget' THEN ' cols=' || cardinality(cols)::text ELSE '' END, ', ')
     FROM sfn_triggers),
  'stored_file_names_forget=9 cols=0, stored_file_names_mark=21');
SELECT pg_temp.assert_eq('trigger_columns_equal_registry: each mark trigger fires on exactly its registry columns, plus status where a row can be in flight',
  (SELECT string_agg(s.place, ', ') FROM public.stored_file_name_sources() AS s
     JOIN sfn_triggers AS t ON t.tbl = s.place AND t.fn = 'stored_file_names_mark'
    WHERE t.cols IS DISTINCT FROM ARRAY(SELECT x FROM unnest(s.json_columns || s.text_columns
            || CASE WHEN s.place = 'app_runs' THEN '{}'::text[] ELSE ARRAY['status'] END) AS x ORDER BY 1)),
  NULL);

-- before_triggers_covered. `UPDATE OF` fires on a column named in the SET list,
-- and a change a BEFORE trigger makes to another column is not seen by it. So
-- a BEFORE UPDATE trigger on these tables that assigns a column the mark
-- trigger watches (the registry's, and `status` on jobs and runs) must itself
-- fire only on columns the mark trigger fires on: then whenever it can change
-- one, the mark trigger fires as well. One with no column list fails. (An
-- insert always fires the mark trigger, so a BEFORE INSERT-only trigger can
-- change what it likes.) An assignment is `NEW.<column> :=` (an element of
-- it included, `NEW.<column>[…] :=`), `NEW.<column> =` opening a statement,
-- `NEW.<column>` anywhere in an INTO list, or the whole row (`NEW :=`,
-- `NEW` in an INTO list, `…populate_record(NEW, …)`). The ones that do assign
-- one are listed here, so a new one is looked at.
DO $$
DECLARE r record;
DECLARE v_watch text[];
DECLARE v_hit text[];
DECLARE v_mark text[];
DECLARE v_found text := '';
DECLARE v_bad text := '';
DECLARE v_start text := '(^|;|\n|\mthen|\melse|\mloop|\mbegin)\s*';
DECLARE v_sub text := '"?\s*(\[[^]]*\]\s*)*';
DECLARE v_into text := '\minto\s+(strict\s+)?([a-z_][a-z0-9_."]*\s*,\s*)*';
BEGIN
  FOR r IN SELECT c.relname::text AS tbl, t.tgname::text AS tgname, lower(p.prosrc) AS src,
                  ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(n)
                          JOIN pg_attribute AS a ON a.attrelid = t.tgrelid AND a.attnum = k.n) AS cols
             FROM pg_trigger AS t
             JOIN pg_class AS c ON c.oid = t.tgrelid
             JOIN pg_proc AS p ON p.oid = t.tgfoid
            WHERE c.relnamespace = 'public'::regnamespace
              AND c.relname IN (SELECT s.place FROM public.stored_file_name_sources() AS s)
              AND NOT t.tgisinternal
              AND (t.tgtype & 1) <> 0          -- per row
              AND (t.tgtype & 2) <> 0          -- BEFORE
              AND (t.tgtype & 16) <> 0         -- UPDATE
            ORDER BY 1, 2 LOOP
    SELECT s.json_columns || s.text_columns || CASE WHEN s.place = 'app_runs' THEN '{}'::text[] ELSE ARRAY['status'] END
      INTO v_watch FROM public.stored_file_name_sources() AS s WHERE s.place = r.tbl;
    SELECT t.cols INTO v_mark FROM sfn_triggers AS t WHERE t.tbl = r.tbl AND t.fn = 'stored_file_names_mark';
    v_hit := ARRAY(SELECT w FROM unnest(v_watch) AS w
                    WHERE r.src ~ ('\mnew\."?' || w || v_sub || ':=')
                       OR r.src ~ (v_start || 'new\."?' || w || v_sub || '=')
                       OR r.src ~ (v_into || 'new\."?' || w || '"?\M'));
    IF r.src ~ '\mnew\s*:=' OR r.src ~ (v_start || 'new\s*=') OR r.src ~ (v_into || 'new\M(?!\.)')
       OR r.src ~ 'populate_record(set)?\s*\(\s*new\M' THEN
      v_hit := v_watch;
    END IF;
    IF cardinality(v_hit) > 0 THEN
      v_found := v_found || r.tbl || '.' || r.tgname || '(' || array_to_string(v_hit, ',') || ') ';
      IF cardinality(r.cols) = 0 OR NOT (r.cols <@ v_mark) THEN
        v_bad := v_bad || r.tbl || '.' || r.tgname || ' fires on ' || coalesce(nullif(array_to_string(r.cols, ','), ''), 'any column') || '; ';
      END IF;
    END IF;
  END LOOP;
  IF v_bad <> '' THEN
    RAISE EXCEPTION 'ASSERT FAIL [a BEFORE trigger can change a watched column without the mark trigger firing]: %', v_bad;
  END IF;
  RAISE NOTICE 'ok  every BEFORE UPDATE trigger that assigns a watched column fires only on columns the mark trigger fires on';
  IF v_found <> 'workflow_executions.file_recovered_execution_videos(node_states) ' THEN
    RAISE EXCEPTION 'ASSERT FAIL [the BEFORE triggers that assign a watched column are the listed ones]: %', v_found;
  END IF;
  RAISE NOTICE 'ok  the BEFORE triggers that assign a watched column: file_recovered_execution_videos (node_states), as listed';
END $$;

-- The triggers find a row's entries by its key, never by a scan: with both
-- tables filled, each statement they run reads the key (both columns), and a
-- write, an insert and a delete of a source row scan neither table. (A place
-- compared as TG_TABLE_NAME, a `name` of collation "C", would not use the key
-- and would scan the whole table on every write.)
CREATE TEMP TABLE filler AS
SELECT (ARRAY['jobs', 'workflow_executions', 'app_runs'])[1 + g % 3] AS place, gen_random_uuid() AS row_id FROM generate_series(1, 6000) AS g;
INSERT INTO public.stored_file_names (place, row_id, names) SELECT f.place, f.row_id, ARRAY[f.row_id::text || '.png'] FROM filler AS f;
INSERT INTO public.file_names_unread (place, row_id) SELECT f.place, f.row_id FROM filler AS f;
ANALYZE public.stored_file_names;
ANALYZE public.file_names_unread;
CREATE FUNCTION pg_temp.key_plan(p_statement text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE plan text := '';
DECLARE line text;
BEGIN
  EXECUTE 'PREPARE pg_temp_key(text, uuid) AS ' || p_statement;
  SET LOCAL plan_cache_mode = force_generic_plan;
  FOR line IN EXECUTE 'EXPLAIN EXECUTE pg_temp_key(''jobs'', gen_random_uuid())' LOOP
    plan := plan || line || E'\n';
  END LOOP;
  DEALLOCATE pg_temp_key;
  RESET plan_cache_mode;
  RETURN plan;
END $$;
SELECT pg_temp.assert_eq('each statement the triggers run reads the key, both columns, in its generic plan',
  (SELECT string_agg(q, ' | ') FROM unnest(ARRAY[
     'DELETE FROM public.stored_file_names AS n WHERE n.place = $1 AND n.row_id = $2',
     'DELETE FROM public.file_names_unread AS u WHERE u.place = $1 AND u.row_id = $2']) AS q
    WHERE pg_temp.key_plan(q) !~ 'Index Cond: \(\(place = \$1\) AND \(row_id = \$2\)\)'),
  NULL);
SELECT pg_temp.assert_eq('the trigger functions compare place as text, never as TG_TABLE_NAME itself',
  (SELECT string_agg(proname, ',') FROM pg_proc
    WHERE oid IN ('public.stored_file_names_mark()'::regprocedure, 'public.stored_file_names_forget()'::regprocedure)
      AND (prosrc ~* 'place\s*=\s*tg_table_name' OR prosrc !~* 'v_place text := TG_TABLE_NAME')),
  NULL);
-- ---------------------------------------------------------------------------
-- Fixtures.
-- ---------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000088301', 'sfn-owner@sfn.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088302', 'sfn-runner@sfn.test', '{}', 'authenticated', 'authenticated');
INSERT INTO projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000883f1', '00000000-0000-4000-8000-000000088301', 'p');
INSERT INTO workflows (id, project_id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-0000000883f1', '00000000-0000-4000-8000-000000088301', 'w'),
  ('00000000-0000-4000-8000-0000000883e2', '00000000-0000-4000-8000-0000000883f1', '00000000-0000-4000-8000-000000088301', 'w-deleted');
INSERT INTO published_apps (id, workflow_id, creator_id, slug, name, snapshot_nodes, snapshot_edges) VALUES
  ('00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088301', 'sfn-app', 'app', '[]', '[]');

-- With both tables filled (above), a source row's insert, a write of a
-- watched column, a status write and a delete scan neither table.
CREATE TEMP TABLE scans_before AS
SELECT relname::text, seq_scan, idx_scan FROM pg_stat_xact_user_tables WHERE relname IN ('stored_file_names', 'file_names_unread');
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883fa', '00000000-0000-4000-8000-000000088301', 'completed', '{"a": 1}');
UPDATE jobs SET output_data = '{"a": 2}' WHERE id = '00000000-0000-4000-8000-0000000883fa';
UPDATE jobs SET status = 'processing' WHERE id = '00000000-0000-4000-8000-0000000883fa';
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-0000000883fa';
INSERT INTO app_runs (id, app_id, runner_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883df', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'draft', '{}');
DELETE FROM app_runs WHERE id = '00000000-0000-4000-8000-0000000883df';
SELECT pg_temp.assert_eq('the triggers'' writes read the key: no scan of either table, an index probe each',
  (SELECT string_agg(a.relname || ' seq+' || (a.seq_scan - b.seq_scan)::text || ' idx+' || ((a.idx_scan - b.idx_scan) > 0)::text, ', ' ORDER BY a.relname)
     FROM pg_stat_xact_user_tables AS a JOIN scans_before AS b USING (relname)),
  'file_names_unread seq+0 idx+true, stored_file_names seq+0 idx+true');
DELETE FROM public.stored_file_names AS n USING filler AS f WHERE n.place = f.place AND n.row_id = f.row_id;
DELETE FROM public.file_names_unread AS u USING filler AS f WHERE u.place = f.place AND u.row_id = f.row_id;

-- ---------------------------------------------------------------------------
-- 3. What a write does.
-- ---------------------------------------------------------------------------
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883a1', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a1.png"}');
SELECT pg_temp.assert_eq('insert_settled_job_queues_unread: a completed job is queued, not too large, unclaimed, never tried',
  (SELECT pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a1')
          || ' claimed=' || coalesce(u.claimed_until::text, 'none') || ' large=' || u.claimed_large::text || ' attempts=' || u.attempts::text
     FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-0000000883a1'),
  'no stored, unread claimed=none large=false attempts=0');

INSERT INTO jobs (id, user_id, status, input_data) VALUES
  ('00000000-0000-4000-8000-0000000883a2', '00000000-0000-4000-8000-000000088301', 'processing',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883b9.png"}');
SELECT pg_temp.assert_eq('in_flight_job_not_queued: a processing job has neither entry',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a2'), 'no stored, no unread');

SELECT pg_temp.assert_eq('the filler stores a settled job''s names',
  pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a1'), 'stored');
SELECT pg_temp.assert_eq('stored: its names, and its queue entry gone',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a1'),
  'stored {00000000-0000-4000-8000-0000000883a1.png}, no unread');
UPDATE jobs SET output_data = '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a1-v2.png"}'
 WHERE id = '00000000-0000-4000-8000-0000000883a1';
SELECT pg_temp.assert_eq('source_write_invalidates_in_same_txn: the write of output_data drops the names and queues the row, in the writer''s transaction',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a1'), 'no stored, unread');

INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883a3', '00000000-0000-4000-8000-000000088301', 'failed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a3.png"}');
SELECT pg_temp.assert_eq('a failed job is settled too: filled', pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a3'), 'stored');
UPDATE jobs SET status = 'queued' WHERE id = '00000000-0000-4000-8000-0000000883a3';
SELECT pg_temp.assert_eq('status_back_in_flight_drops_both: a retried job keeps neither entry',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a3'), 'no stored, no unread');
UPDATE jobs SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000883a3';
SELECT pg_temp.assert_eq('settling again queues it again',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a3'), 'no stored, unread');
SELECT pg_temp.assert_eq('and it fills again', pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a3'), 'stored');
UPDATE jobs SET status = 'failed' WHERE id = '00000000-0000-4000-8000-0000000883a3';
SELECT pg_temp.assert_eq('a status write that stays settled queues the row again (it is re-read, never trusted)',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a3'), 'no stored, unread');

INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883a4', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a4.png"}');
SELECT pg_temp.assert_eq('filled', pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a4'), 'stored');
UPDATE jobs SET provider_kind = 'pre-task', progress = 100, error_message = 'x' WHERE id = '00000000-0000-4000-8000-0000000883a4';
SELECT pg_temp.assert_eq('update_of_other_column_does_not_requeue: a write of no listed column keeps the stored names',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a4'),
  'stored {00000000-0000-4000-8000-0000000883a4.png}, no unread');
-- Each listed column, written alone (a value equal to the old one included:
-- `UPDATE OF` does not compare values), drops the names.
DO $$
DECLARE c text;
DECLARE v_missed text := '';
BEGIN
  FOR c IN SELECT unnest(s.json_columns || s.text_columns || ARRAY['status']) FROM public.stored_file_name_sources() AS s WHERE s.place = 'jobs' LOOP
    PERFORM pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a4');
    IF pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a4') NOT LIKE 'stored %' THEN
      RAISE EXCEPTION 'ASSERT FAIL [refill before %]: %', c, pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a4');
    END IF;
    EXECUTE format('UPDATE public.jobs SET %I = %I WHERE id = %L', c, c, '00000000-0000-4000-8000-0000000883a4');
    IF pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a4') <> 'no stored, unread' THEN
      v_missed := v_missed || c || ' ';
    END IF;
  END LOOP;
  IF v_missed <> '' THEN RAISE EXCEPTION 'ASSERT FAIL [a write of each listed jobs column requeues]: missed %', v_missed; END IF;
  RAISE NOTICE 'ok  a write of each listed jobs column, its value unchanged, drops the names and queues the row';
END $$;

-- Runs: settled ones queued, running ones not, back in flight drops both.
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883b1', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'completed',
   '{"n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883b1.png"}}}'),
  ('00000000-0000-4000-8000-0000000883b2', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'running',
   '{"n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883b2.png"}}}');
SELECT pg_temp.assert_eq('a completed run is queued, a running one is not',
  pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b1') || ' / '
  || pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b2'),
  'no stored, unread / no stored, no unread');
SELECT pg_temp.assert_eq('a run fills', pg_temp.fill('workflow_executions', '00000000-0000-4000-8000-0000000883b1'), 'stored');
UPDATE workflow_executions SET status = 'stopping' WHERE id = '00000000-0000-4000-8000-0000000883b1';
SELECT pg_temp.assert_eq('a run back in flight (stopping) keeps neither entry',
  pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b1'), 'no stored, no unread');
UPDATE workflow_executions SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000883b1';
SELECT pg_temp.assert_eq('a run fills again', pg_temp.fill('workflow_executions', '00000000-0000-4000-8000-0000000883b1'), 'stored');
UPDATE workflow_executions SET completed_nodes = 3, error_message = 'x' WHERE id = '00000000-0000-4000-8000-0000000883b1';
SELECT pg_temp.assert_eq('a write of no listed run column (updated_at moves with it) keeps the names',
  pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b1'),
  'stored {00000000-0000-4000-8000-0000000883b1.png}, no unread');
UPDATE workflow_executions SET video_link_files = '{}' WHERE id = '00000000-0000-4000-8000-0000000883b1';
SELECT pg_temp.assert_eq('a write of video_link_files drops them',
  pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b1'), 'no stored, unread');

-- app_run_any_status_queues.
INSERT INTO app_runs (id, app_id, runner_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883d1', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'draft',
   '{"n1": {"output": {"audioUrl": "https://cdn.test/audios/00000000-0000-4000-8000-0000000883d1.mp3"}}}'),
  ('00000000-0000-4000-8000-0000000883d2', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'running', '{}');
SELECT pg_temp.assert_eq('app_run_any_status_queues: a draft and a running app run are both queued',
  pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d1') || ' / ' || pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d2'),
  'no stored, unread / no stored, unread');
SELECT pg_temp.assert_eq('a running app run fills (no in-flight split)',
  pg_temp.fill('app_runs', '00000000-0000-4000-8000-0000000883d2'), 'stored');
UPDATE app_runs SET status = 'completed', credits_used = 5 WHERE id = '00000000-0000-4000-8000-0000000883d2';
SELECT pg_temp.assert_eq('its status is not watched: a status write keeps the names',
  pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d2'), 'stored {}, no unread');
SELECT pg_temp.assert_eq('the draft fills', pg_temp.fill('app_runs', '00000000-0000-4000-8000-0000000883d1'), 'stored');

-- A browser role's own write (the runner, with its column grant on
-- node_states) fires the trigger: it runs as its owner, whatever the writer
-- may execute, and the writer still cannot read either table.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000088302","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000088302', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE n bigint;
BEGIN
  UPDATE app_runs SET node_states = '{"n1": {"output": {"audioUrl": "https://cdn.test/audios/00000000-0000-4000-8000-0000000883d1-v2.mp3"}}}'
   WHERE id = '00000000-0000-4000-8000-0000000883d1';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'ASSERT FAIL [the runner updates their own app run]: % rows', n; END IF;
  RAISE NOTICE 'ok  the runner, as a browser role, updates their own app run''s node_states';
END $$;
DO $$ BEGIN
  PERFORM 1 FROM public.file_names_unread;
  RAISE EXCEPTION 'ASSERT FAIL [authenticated read the queue]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the writing browser role cannot read the queue';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
SELECT pg_temp.assert_eq('the runner''s own write of node_states dropped the names and queued the run',
  pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d1'), 'no stored, unread');

-- ---------------------------------------------------------------------------
-- 4. The texts.
-- ---------------------------------------------------------------------------
-- texts_match_named_file_tokens: for each place, the names the filler takes
-- from the texts are exactly 798's reading of the row (its jsonb columns,
-- read as `::text`, and its text columns).
INSERT INTO jobs (id, user_id, status, input_data, output_data, held_output_data, held_completion_fields, held_objects,
                  restricted_output_data, metadata, server_output, video_assembly_recovery, submission_context, cover_url, title) VALUES
  ('00000000-0000-4000-8000-0000000883a5', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088361.png"}',
   '{"videoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-000000088362.mp4", "k": {"00000000-0000-4000-8000-000000088363.mp3": 1}}',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088364.png"}',
   '{"thumbnailUrl": "https://cdn.test/thumbnails/00000000-0000-4000-8000-000000088365.png"}',
   '[{"key": "videos/00000000-0000-4000-8000-000000088366.mp4"}]',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088367.png"}',
   '{"t": "one\nhttps://cdn.test/images/00000000-0000-4000-8000-000000088368.png\ttwo"}',
   '{"stored": {"url": "https://cdn.test/images/00000000-0000-4000-8000-000000088369.png"}}',
   '{"clips": ["videos/00000000-0000-4000-8000-00000008836a-master.mov"]}',
   '{"src": "https://api.test/v1/image-proxy?url=https%3A%2F%2Fcdn.test%2Fimages%2F00000000-0000-4000-8000-00000008836b.png"}',
   'https://cdn.test/thumbnails/00000000-0000-4000-8000-00000008836c.png',
   'Cut of 00000000-0000-4000-8000-00000008836d.mp4');
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states, inline_graph, input_overrides, trigger_data, video_link_files) VALUES
  ('00000000-0000-4000-8000-0000000883b3', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'failed',
   '{"n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088371.png"}}}',
   '{"nodes": [{"data": {"url": "https://cdn.test/videos/00000000-0000-4000-8000-000000088372.mp4"}}]}',
   '{"n1": {"url": "https://cdn.test/images/00000000-0000-4000-8000-000000088373.png"}}',
   '{"file": "https://cdn.test/audios/00000000-0000-4000-8000-000000088374.mp3"}',
   NULL);
INSERT INTO app_runs (id, app_id, runner_id, status, node_states, input_values) VALUES
  ('00000000-0000-4000-8000-0000000883d3', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'completed',
   '{"n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088381.png"}}}',
   '{"photo": "https://cdn.test/images/00000000-0000-4000-8000-000000088382.png"}');
SELECT pg_temp.assert_eq('texts_match_named_file_tokens: jobs',
  (SELECT public.named_file_tokens('{}'::jsonb[], t.texts)::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a5'::uuid], 1048576) AS t),
  (SELECT public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.held_output_data, j.held_completion_fields, j.held_objects,
            j.restricted_output_data, j.metadata, j.server_output, j.video_assembly_recovery, j.submission_context], ARRAY[j.cover_url, j.title])::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883a5'));
SELECT pg_temp.assert_eq('the jobs fixture names files in each of its twelve columns (13 in all)',
  (SELECT cardinality(public.named_file_tokens('{}'::jsonb[], t.texts))::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a5'::uuid], 1048576) AS t),
  '13');
SELECT pg_temp.assert_eq('texts_match_named_file_tokens: workflow_executions',
  (SELECT public.named_file_tokens('{}'::jsonb[], t.texts)::text FROM public.file_names_texts('workflow_executions', ARRAY['00000000-0000-4000-8000-0000000883b3'::uuid], 1048576) AS t),
  (SELECT public.named_file_tokens(ARRAY[we.node_states, we.inline_graph, we.input_overrides, we.trigger_data, we.video_link_files], ARRAY[]::text[])::text
     FROM workflow_executions AS we WHERE we.id = '00000000-0000-4000-8000-0000000883b3'));
SELECT pg_temp.assert_eq('texts_match_named_file_tokens: app_runs',
  (SELECT public.named_file_tokens('{}'::jsonb[], t.texts)::text FROM public.file_names_texts('app_runs', ARRAY['00000000-0000-4000-8000-0000000883d3'::uuid], 1048576) AS t),
  (SELECT public.named_file_tokens(ARRAY[ar.node_states, ar.input_values], ARRAY[]::text[])::text
     FROM app_runs AS ar WHERE ar.id = '00000000-0000-4000-8000-0000000883d3'));
-- A jsonb column is never cast whole: it is walked, and comes back as pieces
-- of its text, each rendered as `value::text` renders it, joined into chunks
-- (a column with none gives no chunk): a member with its key in front, an
-- array's strings together and each of its containers (its numbers, booleans
-- and nulls are passed over). A text column comes back as it is.
SELECT pg_temp.assert_eq('the texts: each jsonb column walked into chunks of pieces of its text, rendered as its text renders them',
  (SELECT cardinality(t.texts)::text || ' ' || (t.version = we.xmin::text)::text || ' ' || t.too_large::text || ' | ' || t.texts[1]
     FROM public.file_names_texts('workflow_executions', ARRAY['00000000-0000-4000-8000-0000000883b3'::uuid], 1048576) AS t,
          workflow_executions AS we WHERE we.id = '00000000-0000-4000-8000-0000000883b3'),
  '4 true false | "n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088371.png"}}');
SELECT pg_temp.assert_eq('an object''s members: a string or a small container with its key, escapes rendered as the text renders them; of a number, the key alone',
  (SELECT array_to_string(t.texts, ' | ') FROM public.file_names_json_texts('{"a": [1, true, null, "x\"y\\z"], "b": 2.5, "q\"k": "v"}'::jsonb, 1000) AS t),
  E'"a": [1, true, null, "x\\"y\\\\z"]\n"b"\n"q\\"k": "v"');
SELECT pg_temp.assert_eq('an array''s strings together, as an array of them, then each of its containers; its numbers, booleans and nulls passed over',
  (SELECT array_to_string(t.texts, ' | ') || ' ' || t.used::text
     FROM public.file_names_json_texts('[1, "s", true, [2, "t"], null, {"k": "v"}, 2.5, "u\"v"]'::jsonb, 1000) AS t),
  E'["s", "u\\"v"]\n[2, "t"]\n{"k": "v"} 34');
SELECT pg_temp.assert_eq('an empty array, an empty object, a number, a boolean, a null: no text; empty containers as members: their text',
  (SELECT string_agg(t.too_large::text || ' ' || t.used::text || ' ' || replace(array_to_string(t.texts, '|'), E'\n', '|'), ', ' ORDER BY d.n)
     FROM (VALUES (1, '[]'::jsonb), (2, '{}'), (3, '7'), (4, 'true'), (5, 'null'), (6, '{"a": [], "b": {}}'), (7, '[[], {}, ""]')) AS d(n, doc),
          public.file_names_json_texts(d.doc, 1000) AS t),
  'false 0 , false 0 , false 0 , false 0 , false 0 , false 16 "a": []|"b": {}, false 11 [""]|[]|{}');
SELECT pg_temp.assert_eq('an array read in runs, one of them cut short by the megabyte of containers it copied: each string once, every container once',
  (SELECT (SELECT count(*) FROM regexp_matches(array_to_string(t.texts, E'\n'), 'marker-[0-9]+', 'g'))::text
          || ' ' || (SELECT count(DISTINCT m[1]) FROM regexp_matches(array_to_string(t.texts, E'\n'), '(marker-[0-9]+)', 'g') AS m)::text
          || ' ' || (SELECT count(*) FROM regexp_matches(array_to_string(t.texts, E'\n'), '"pad": "', 'g'))::text
          || ' ' || (pg_column_size(d.doc) > 3 * 1048576)::text
     FROM (SELECT jsonb_agg(CASE WHEN g % 2 = 0 THEN to_jsonb('marker-' || g) ELSE jsonb_build_object('pad', repeat('p', 60000), 'n', g) END ORDER BY g) #> '{}' AS doc
             FROM generate_series(1, 120) AS g OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 100000000) AS t),
  '60 60 60 true');
SELECT pg_temp.assert_eq('every piece is a fragment of the value''s own text',
  (SELECT bool_and(strpos(d.doc::text, piece) > 0)::text || ' ' || count(*)::text
     FROM (SELECT '{"a": [1, true, null, "x\"y\\z"], "b": 2.5, "deep": {"k": [{"u": "\u0001v"}]}}'::jsonb AS doc) AS d,
          public.file_names_json_texts(d.doc, 1000) AS t, unnest(string_to_array(t.texts[1], E'\n')) AS piece),
  'true 3');
SELECT pg_temp.assert_eq('several rows at once, each once, a missing row not answered',
  (SELECT string_agg(t.row_id::text, ',' ORDER BY t.row_id) FROM public.file_names_texts('jobs', ARRAY[
     '00000000-0000-4000-8000-0000000883a5'::uuid, '00000000-0000-4000-8000-0000000883a4', '00000000-0000-4000-8000-0000000883a5',
     '00000000-0000-4000-8000-0000000883ff'], 1048576) AS t),
  '00000000-0000-4000-8000-0000000883a4,00000000-0000-4000-8000-0000000883a5');

-- texts_cap: past the cap the texts stop and the row is too large.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883a6', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('text', repeat('x', 5000)));
SELECT pg_temp.assert_eq('texts_cap: over the cap, too_large and no texts (the version still answered)',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>') || ' ' || (t.version = j.xmin::text)::text
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a6'::uuid], 1000) AS t, jobs AS j
    WHERE j.id = '00000000-0000-4000-8000-0000000883a6'),
  'true <none> true');
SELECT pg_temp.assert_eq('under the cap, its texts: one chunk for output_data, then cover_url and title as they are',
  (SELECT t.too_large::text || ' ' || cardinality(t.texts)::text || ' ' || (t.texts[2] IS NULL AND t.texts[3] IS NULL)::text
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a6'::uuid], 6000) AS t),
  'false 3 true');
-- (That cap of 1000 is passed by the value decompressed, not stored: a value
-- bigger, decompressed, than the cap left is not walked at all.)
SELECT pg_temp.assert_eq('(its value is stored in under 1000 bytes, and is 5000 decompressed)',
  (SELECT (pg_column_size(j.output_data) < 1000)::text || ' ' || (pg_column_size(j.output_data #> '{}') > 5000)::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883a6'),
  'true true');
SELECT pg_temp.assert_eq('a value bigger, decompressed, than the cap left is not walked, even one with no string in it',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_json_texts((SELECT jsonb_agg(g) FROM generate_series(1, 1000) AS g), 1000) AS t),
  'true <none>');
-- Escapes inflate a string past what its bytes said: the walk still stops
-- at the cap, past the check made on the value's decompressed size.
SELECT pg_temp.assert_eq('a value that passes the size check but renders past the cap (1000 control characters, six bytes each): too large',
  (SELECT (pg_column_size(jsonb_build_array(repeat(chr(1), 1000))) < 3000)::text || ' ' || t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_json_texts(jsonb_build_array(repeat(chr(1), 1000)), 3000) AS t),
  'true true <none>');
-- The walk reads its value in place, many times over: one handed over still
-- compressed (straight off a row) would be decompressed by every read, so it
-- is refused. Both callers hand it `column #> '{}'`.
DO $$ BEGIN
  PERFORM t.too_large FROM jobs AS j, public.file_names_json_texts(j.output_data, 1048576) AS t
    WHERE j.id = '00000000-0000-4000-8000-0000000883a6';
  RAISE EXCEPTION 'ASSERT FAIL [a compressed value was walked]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  the walk refuses a value handed over compressed';
END $$;
SELECT pg_temp.assert_eq('(that value is stored compressed; its one caller, the texts, decompresses the column once, in its own query, and lists an object''s keys there, where the value is not a parameter and listing them copies nothing; the lookup reads a row only through the texts)',
  (SELECT pg_column_compression(j.output_data) FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883a6')
  || ' ' || (SELECT bool_and(pg_get_functiondef(f::regprocedure) ~ 's\.%I #> ''''\{\}'''' AS doc FROM public\.%I AS s WHERE s\.id = \$1 OFFSET 0\) AS d''\s+'' CROSS JOIN LATERAL public\.file_names_json_texts\(d\.doc,')::text
               FROM unnest(ARRAY['public.file_names_texts(text, uuid[], bigint, bigint, bigint)']) AS f)
  || ' ' || (SELECT bool_and(pg_get_functiondef(f::regprocedure)
                             ~ 'CASE WHEN jsonb_typeof\(d\.doc\) = ''''object'''' AND pg_column_size\(d\.doc\) <= [^'']+''\s+''\s+THEN ARRAY\(SELECT jsonb_agg\(k\.key ORDER BY k\.o\)''\s+''\s+FROM jsonb_object_keys\(d\.doc\) WITH ORDINALITY AS k\(key, o\)''\s+''\s+GROUP BY \(k\.o - 1\) / 65536 ORDER BY \(k\.o - 1\) / 65536\) END, \$6\) AS t')::text
               FROM unnest(ARRAY['public.file_names_texts(text, uuid[], bigint, bigint, bigint)']) AS f)
  || ' ' || (SELECT bool_and(p.prosrc !~ 'file_names_json_texts')::text FROM pg_proc AS p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('file_names_kept', 'file_tokens_named_anywhere', 'file_names_unread_naming')),
  'pglz true true true');
-- THE WORK BUDGET. What a call costs is bounded by the value's size, whatever
-- its shape: every copy and every member is charged before it is made or
-- read, and past the budget the value is too large. Each shape below is read,
-- or refused, in bounded time.
CREATE FUNCTION pg_temp.walked(p_label text, p_doc jsonb, p_budget bigint, p_expect_too_large boolean) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t0 timestamptz := clock_timestamp();
DECLARE r record;
DECLARE took interval;
BEGIN
  SELECT t.too_large, t.used INTO r FROM (SELECT p_doc #> '{}' AS doc OFFSET 0) AS d, public.file_names_json_texts(d.doc, p_budget) AS t;
  took := clock_timestamp() - t0;
  IF r.too_large IS DISTINCT FROM p_expect_too_large THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: too_large % expected %', p_label, r.too_large, p_expect_too_large;
  END IF;
  IF took > interval '10 seconds' THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: took %', p_label, took;
  END IF;
  RAISE NOTICE 'ok  %: % in % (% bytes of value)', p_label, CASE WHEN r.too_large THEN 'too large' ELSE 'read' END,
    date_trunc('milliseconds', took), pg_column_size(p_doc #> '{}');
END $$;
-- What a call charges, to the unit, on top of what the call charged before
-- this value: 24 a byte of the text it renders, 4 a byte of each container
-- read member by member (its copies) with its path and 4096 a level, 65536
-- when one is found, 2 a byte of an object whose keys the walk lists itself,
-- 12288 an object's member; 16384 an array's run and 512 an element, 512 more
-- in a run that holds strings, 512 more in one whose elements are looked at,
-- 5120 for one copied on its own, and of a run cut short only the 512 of each
-- element not looked at given back; 2048 and 384 a node for a container
-- whose nodes are counted, 384 a node more and 1536 a number when its numbers
-- are looked at; 24 a byte of the text of a string measured first, and of a
-- container's text rendered and not used.
SELECT pg_temp.assert_eq('work_charged: an array of numbers and strings; of containers; an object with its keys handed over, and without; a container read member by member under a key, its run cut short by a big string; a counted container; one whose numbers are looked at; one of them too long, read member by member; a string measured first; a run cut short at its first element, the next runs 1, 2, 4 … elements long; a small container whose text is not used; a counted one with 32 long numbers (rendered, not used) and with 33 (looked at, never rendered), as an array''s element and as an object''s member',
  (SELECT string_agg((t.work - 24 * t.used - d.expected)::text, ' ' ORDER BY d.n)
     FROM (SELECT 1 AS n, x.doc, NULL::jsonb[] AS keys, 10000000 AS budget, 4 * pg_column_size(x.doc) + 16384 + 3 * 1024 AS expected FROM (SELECT '[1, 2, "s"]'::jsonb AS doc) AS x
           UNION ALL SELECT 2, x.doc, NULL, 10000000, 4 * pg_column_size(x.doc) + 16384 + 3 * 1024 + 3 * 5120 FROM (SELECT '[[], {}, [1]]'::jsonb AS doc) AS x
           UNION ALL SELECT 3, x.doc, ARRAY['["a", "b"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 2 * 12288 FROM (SELECT '{"a": 1, "b": "x"}'::jsonb AS doc) AS x
           UNION ALL SELECT 4, x.doc, NULL, 10000000, 6 * pg_column_size(x.doc) + 2 * 12288 FROM (SELECT '{"a": 1, "b": "x"}'::jsonb AS doc) AS x
           UNION ALL SELECT 5, x.doc, NULL, 10000000, 6 * pg_column_size(x.doc) + 12288 + 65536
                              + 4 * pg_column_size(x.doc -> 'key') + 3 + 4096
                              + (16384 + 3 * 1536 - 512 + 5120) + (16384 + 1024)
                       FROM (SELECT jsonb_build_object('key', jsonb_build_array(1, repeat('x', 300000), 'y')) AS doc) AS x
           UNION ALL SELECT 6, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 2048 + 4 * 384
                       FROM (SELECT jsonb_build_object('k', jsonb_build_array(repeat('x', 300), 1, 2)) AS doc) AS x
           UNION ALL SELECT 7, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 2048 + 2 * 42 * 384 + 40 * 1536
                       FROM (SELECT jsonb_build_object('k', (SELECT jsonb_object_agg('n' || g, g * 1.5) FROM generate_series(1, 40) AS g) || '{"name": "x"}') AS doc) AS x
           UNION ALL SELECT 8, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 2048 + 2 * 42 * 384 + 40 * 1536
                              + 65536 + 6 * pg_column_size(x.doc -> 'k') + 1 + 4096 + 41 * 12288
                       FROM (SELECT jsonb_build_object('k', (SELECT jsonb_object_agg('n' || g, CASE WHEN g = 40 THEN '1e-1000'::numeric ELSE g * 1.5 END)
                                                               FROM generate_series(1, 40) AS g) || '{"name": "x"}') AS doc) AS x
           UNION ALL SELECT 9, to_jsonb(repeat(chr(1), 1000)), NULL, 6050, 24 * 6002
           UNION ALL SELECT 10, x.doc, NULL, 10000000, 4 * pg_column_size(x.doc) + (16384 + 101 * 1536 - 100 * 512 + 5120) + 7 * 16384 + 100 * 512
                       FROM (SELECT jsonb_build_array(repeat('x', 300000)) || (SELECT jsonb_agg('null'::jsonb) FROM generate_series(1, 100)) AS doc) AS x
           UNION ALL SELECT 11, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 24 * (14 * 131072 + 13 * 2 + 2)
                              + 65536 + 4 * pg_column_size(x.doc -> 'k') + 1 + 4096 + 16384 + 14 * 512
                       FROM (SELECT jsonb_build_object('k', (SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 14))) AS doc) AS x
           UNION ALL SELECT 12, x.doc, NULL, 10000000, 4 * pg_column_size(x.doc) + 16384 + 2 * 512 + 5120 + 2048 + 34 * 384 + 24 * (32 * 131072 + 32 * 2 + 5)
                              + 65536 + 4 * pg_column_size(x.doc -> 0) + 1 + 4096 + 16384 + 33 * 1024
                       FROM (SELECT jsonb_build_array((SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 32)) || '["s"]'::jsonb) AS doc) AS x
           UNION ALL SELECT 13, x.doc, NULL, 10000000, 4 * pg_column_size(x.doc) + 16384 + 2 * 512 + 5120 + 2048 + 2 * 35 * 384 + 33 * 1536
                              + 65536 + 4 * pg_column_size(x.doc -> 0) + 1 + 4096 + 16384 + 34 * 1024
                       FROM (SELECT jsonb_build_array((SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 33)) || '["s"]'::jsonb) AS doc) AS x
           UNION ALL SELECT 14, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 2048 + 2 * 35 * 384 + 33 * 1536
                              + 65536 + 4 * pg_column_size(x.doc -> 'k') + 1 + 4096 + 16384 + 34 * 1024
                       FROM (SELECT jsonb_build_object('k', (SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 33)) || '["s"]'::jsonb) AS doc) AS x
           UNION ALL SELECT 15, x.doc, ARRAY['["k"]'::jsonb], 10000000, 4 * pg_column_size(x.doc) + 12288 + 2048 + 34 * 384 + 24 * (32 * 131072 + 32 * 2 + 5)
                              + 65536 + 4 * pg_column_size(x.doc -> 'k') + 1 + 4096 + 16384 + 33 * 1024
                       FROM (SELECT jsonb_build_object('k', (SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 32)) || '["s"]'::jsonb) AS doc) AS x) AS d,
          public.file_names_json_texts(d.doc, d.budget, 0, 0, NULL, d.keys) AS t),
  '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0');
SELECT pg_temp.assert_eq('(of those: the counted container and the one with 40 short numbers are rendered whole under their key; the one with a number of 1000 decimals gives its keys, and that number''s text is never made)',
  (SELECT string_agg(left(replace(array_to_string(t.texts, '|'), E'\n', '|'), 34) || '~' || t.used::text, ' ; ' ORDER BY d.n)
     FROM (SELECT 6 AS n, jsonb_build_object('k', jsonb_build_array(repeat('x', 300), 1, 2)) AS doc
           UNION ALL SELECT 7, jsonb_build_object('k', (SELECT jsonb_object_agg('n' || g, g * 1.5) FROM generate_series(1, 40) AS g) || '{"name": "x"}')
           UNION ALL SELECT 8, jsonb_build_object('k', (SELECT jsonb_object_agg('n' || g, CASE WHEN g = 40 THEN '1e-1000'::numeric ELSE g * 1.5 END)
                                                         FROM generate_series(1, 40) AS g) || '{"name": "x"}')) AS d,
          public.file_names_json_texts(d.doc, 10000000) AS t),
  '"k": ["xxxxxxxxxxxxxxxxxxxxxxxxxxx~316 ; "k": {"n1": 1.5, "n2": 3.0, "n3": ~' || (octet_length((SELECT jsonb_object_agg('n' || g, g * 1.5) FROM generate_series(1, 40) AS g)::text) + 13 + 6)::text
  || ' ; "k"|"n1"|"n2"|"n3"|"n4"|"n5"|"n6"|~' || (4 + (SELECT sum(octet_length(to_jsonb('n' || g)::text) + 1) FROM generate_series(1, 40) AS g) + 12)::text);
SELECT pg_temp.assert_eq('the budget is 2 GiB and 512 a byte: a value is refused at the first charge that passes it (one container''s, here), before the work that charge pays for',
  (SELECT (t.work > 2147483648 + 512::bigint * pg_column_size(d.doc)
           AND t.work <= 2147483648 + 512::bigint * pg_column_size(d.doc) + 5::bigint * pg_column_size(d.doc))::text || ' ' || t.too_large::text
     FROM (SELECT (repeat('[', 2000) || (SELECT jsonb_agg(g)::text FROM generate_series(1, 300000) AS g) || repeat(']', 2000))::jsonb #> '{}' AS doc OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 67108864) AS t),
  'true true');
-- A call's budget is 8 GiB over all the values it reads: what the values
-- before this one charged counts against this one's.
SELECT pg_temp.assert_eq('work_of_a_call: a value starts from what the call has charged; past the call''s 8 GiB nothing more is read',
  (SELECT (a.work = 4 * pg_column_size(d.doc) + 16384 + 3 * 1024 + 24 * a.used)::text || ' ' || (b.work - a.work)::text || ' ' || b.too_large::text
          || ' ' || c.too_large::text || ' ' || (c.work > 8589934592)::text || ' ' || coalesce(c.texts::text, '<none>')
     FROM (SELECT '[1, 2, "s"]'::jsonb AS doc) AS d,
          public.file_names_json_texts(d.doc, 1000) AS a,
          public.file_names_json_texts(d.doc, 1000, 0, 0, NULL, NULL, 5000000) AS b,
          public.file_names_json_texts(d.doc, 1000, 0, 0, NULL, NULL, 8589934592) AS c),
  'true 5000000 false true true <none>');
SELECT pg_temp.assert_eq('(a row''s values are read one after another on one budget: the texts hand each value what the ones before it charged)',
  (SELECT (pg_get_functiondef('public.file_names_texts(text, uuid[], bigint, bigint, bigint)'::regprocedure)
           ~ 'ORDER BY \(k\.o - 1\) / 65536\) END, \$6\) AS t'', v_columns\[v_i\], p_place\)\s+INTO v_chunks, v_used, v_big, v_next, v_got, v_work\s+USING [^;]+, v_work;')::text),
  'true');
-- A long key above many small members is paid for once, when its container
-- is copied: never once a member.
SELECT pg_temp.walked('a 100 KB key over 20,000 empty arrays',
  jsonb_build_object(repeat('k', 100000), (SELECT jsonb_agg('[]'::jsonb) FROM generate_series(1, 20000))), 10000000, false);
SELECT pg_temp.walked('a 500 KB key over 8 objects of 4,096 empty strings each',
  jsonb_build_object(repeat('k', 500000),
    (SELECT jsonb_agg(o.obj) FROM generate_series(1, 8) AS n,
       LATERAL (SELECT jsonb_object_agg('m' || g || '-' || n, '') AS obj FROM generate_series(1, 4096) AS g) AS o)), 10000000, false);
SELECT pg_temp.walked('the same under a 500 KB key at each of three levels, the objects 300 KB each',
  jsonb_build_object(repeat('a', 500000), jsonb_build_object(repeat('b', 500000), jsonb_build_object(repeat('c', 500000),
    (SELECT jsonb_agg(o.obj) FROM generate_series(1, 8) AS n,
       LATERAL (SELECT jsonb_object_agg('m' || g || '-' || n, repeat('x', 60)) AS obj FROM generate_series(1, 4096) AS g) AS o)))), 20000000, false);
-- A chain of containers that each hold nearly all of the value is paid for at
-- every level: it ends too large, fast, whatever the text budget.
CREATE TEMP TABLE deep_doc AS
SELECT (SELECT string_agg('{"' || repeat('d', 1000) || '": ', '' ) || '"0f8b2c4d-1111-4222-8333-00000008832c.png"' || repeat('}', 5000)
          FROM generate_series(1, 5000))::jsonb AS doc;
SELECT pg_temp.walked('5,000 levels of objects under 1 KB keys', d.doc, 10000000, true) FROM deep_doc AS d;
SELECT pg_temp.walked('the same with all the text budget there is (the work budget alone refuses it)', d.doc, 1000000000000, true) FROM deep_doc AS d;
CREATE TEMP TABLE chain_doc AS
SELECT (repeat('{"a": ', 2000) || (SELECT jsonb_agg(g)::text FROM generate_series(1, 300000) AS g) || repeat('}', 2000))::jsonb AS doc;
SELECT pg_temp.walked('a chain of 2,000 one-key objects over an array of 300,000 elements', c.doc, 67108864, true) FROM chain_doc AS c;
SELECT pg_temp.walked('a chain of 2,000 one-element arrays over an array of 300,000 elements (no key is read: the copies alone are paid for)',
  (repeat('[', 2000) || (SELECT jsonb_agg(g)::text FROM generate_series(1, 300000) AS g) || repeat(']', 2000))::jsonb, 67108864, true);
SELECT pg_temp.assert_eq('(each level of both chains is bigger than 262144 bytes almost to its end, so each is copied to be read)',
  (SELECT (pg_column_size(d.doc #> array_fill(repeat('d', 1000), ARRAY[4000])) > 262144)::text FROM deep_doc AS d)
  || ' ' || (SELECT (pg_column_size(c.doc #> array_fill('a'::text, ARRAY[2000])) > 262144)::text FROM chain_doc AS c),
  'true true');
-- RUNS. An array's run costs the same whatever its length (its paths are
-- built and read), so each is charged; and a run with no string to read makes
-- the next one twice as long. After strings bigger than one piece, which
-- shorten the runs to one element, a million nulls are read in runs of 4096
-- again: between 245 runs and 400 in all, never one for each element.
SELECT pg_temp.assert_eq('runs_grow_back: seven strings of 300 KB, then 1,000,000 nulls: read, in 245 to 400 runs, each charged',
  (SELECT t.too_large::text || ' ' || t.used::text
          || ' ' || ((t.work - 24 * t.used - 4 * pg_column_size(d.doc) - 512 * 1000007::bigint) BETWEEN 245 * 16384 AND 400 * 16384)::text
     FROM (SELECT (SELECT jsonb_agg(x.v) FROM (SELECT to_jsonb(repeat('s', 300000)) AS v FROM generate_series(1, 7)
                                               UNION ALL SELECT 'null'::jsonb FROM generate_series(1, 1000000)) AS x) #> '{}' AS doc OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 67108864) AS t),
  'false 2100021 true');
SELECT pg_temp.walked('seven strings of 300 KB, then 4,000,000 nulls',
  (SELECT jsonb_agg(x.v) FROM (SELECT to_jsonb(repeat('s', 300000)) AS v FROM generate_series(1, 7)
                               UNION ALL SELECT 'null'::jsonb FROM generate_series(1, 4000000)) AS x), 67108864, false);
SELECT pg_temp.walked('4,000,000 nulls with an empty array in every 4,096 (each element of a run that holds a container is looked at)',
  (SELECT jsonb_agg(CASE WHEN g % 4096 = 0 THEN '[]'::jsonb ELSE 'null'::jsonb END) FROM generate_series(1, 4000000) AS g), 67108864, false);
-- The last of the text budget: a string whose text takes all but half a
-- megabyte of it, then small arrays to its end and past it.
SELECT pg_temp.walked('66.6 MB of text, then 100,000 one-number arrays in what is left of the budget',
  jsonb_build_object('a', repeat(chr(1), 11100000), 'b', (SELECT jsonb_agg('[0]'::jsonb) FROM generate_series(1, 100000))), 67108864, false);
SELECT pg_temp.walked('the same with 200,000 of them: past the budget, too large',
  jsonb_build_object('a', repeat(chr(1), 11100000), 'b', (SELECT jsonb_agg('[0]'::jsonb) FROM generate_series(1, 200000))), 67108864, true);
-- NUMBERS. A number's text is not bounded by its bytes, so a container is
-- rendered whole only at up to 256 bytes (20 numbers at most), or at up to
-- 262144 bytes once its nodes are counted and it holds at most 32 numbers, or
-- only numbers of at most 40 digits on either side of the point; and one
-- rendered without its numbers looked at is not used when its text shows a
-- longer number (more than six times its bytes and 84 a number). Everything
-- else is read member by member, where a number is passed over and a member
-- that is one gives its key alone. So a value's texts are at most 13 times
-- its bytes, whatever its numbers.
SELECT pg_temp.assert_eq('(a number of 22 bytes or less in its array renders as 131072 digits, as 16385 characters, as 326)',
  octet_length(('1e131071'::numeric)::text)::text || ' ' || octet_length(('0e-16383'::numeric)::text)::text || ' ' || octet_length(('5e-324'::numeric)::text)::text
  || ' ' || (pg_column_size('[1e131071]'::jsonb) <= 22 AND pg_column_size('[0e-16383]'::jsonb) <= 22 AND pg_column_size('[5e-324]'::jsonb) <= 22)::text,
  '131072 16385 326 true');
CREATE TEMP TABLE number_docs AS
SELECT 1 AS n, (SELECT jsonb_agg('5e-324'::numeric) FROM generate_series(1, 16000)) AS doc
UNION ALL SELECT 2, (SELECT jsonb_object_agg('m' || k, n.a) FROM generate_series(1, 9) AS k, (SELECT jsonb_agg('5e-324'::numeric) AS a FROM generate_series(1, 16000)) AS n)
UNION ALL SELECT 3, (SELECT jsonb_object_agg('k' || lpad(g::text, 5, '0'), '1e131071'::numeric) FROM generate_series(1, 20000) AS g)
UNION ALL SELECT 4, (SELECT jsonb_agg(r.rec || jsonb_build_object('name', '0f8b2c4d-1111-4222-8333-' || lpad(to_hex(8900000 + i), 12, '0') || '.png'))
                       FROM generate_series(1, 1000) AS i, (SELECT jsonb_object_agg('n' || g, '1e131071'::numeric) AS rec FROM generate_series(1, 40) AS g) AS r)
UNION ALL SELECT 5, (SELECT jsonb_agg(r.rec || jsonb_build_object('name', '0f8b2c4d-1111-4222-8333-' || lpad(to_hex(8910000 + i), 12, '0') || '.png'))
                       FROM generate_series(1, 1000) AS i, (SELECT jsonb_object_agg('n' || g, '0e-16383'::numeric) AS rec FROM generate_series(1, 40) AS g) AS r)
UNION ALL SELECT 6, (SELECT jsonb_agg(n.a) FROM generate_series(1, 20), (SELECT jsonb_agg('1e131071'::numeric) AS a FROM generate_series(1, 14)) AS n)
UNION ALL SELECT 7, jsonb_build_object('k', (SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 32)) || '["0f8b2c4d-1111-4222-8333-000000089200.png"]')
UNION ALL SELECT 8, jsonb_build_object('k', (SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 33)) || '["0f8b2c4d-1111-4222-8333-000000089201.png"]')
UNION ALL SELECT 9, jsonb_build_object('k', (SELECT jsonb_agg('-1234567890123456789012345678901234567890.1234567890123456789012345678901234567890'::numeric) FROM generate_series(1, 33))
                                            || '["0f8b2c4d-1111-4222-8333-000000089202.png"]')
UNION ALL SELECT 10, jsonb_build_object('k', (SELECT jsonb_agg(CASE g WHEN 33 THEN '1e40'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g)
                                             || '["0f8b2c4d-1111-4222-8333-000000089203.png"]')
UNION ALL SELECT 11, jsonb_build_object('k', (SELECT jsonb_agg(CASE g WHEN 33 THEN '1e-41'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g)
                                             || '["0f8b2c4d-1111-4222-8333-000000089204.png"]')
UNION ALL SELECT 12, jsonb_build_object('k', (SELECT jsonb_agg(CASE g WHEN 33 THEN '-1e40'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g)
                                             || '["0f8b2c4d-1111-4222-8333-000000089205.png"]')
UNION ALL SELECT 13, jsonb_build_object('k', (SELECT jsonb_agg(g * 1000001) FROM generate_series(1, 30) AS g), 'l', (SELECT jsonb_agg(jsonb_build_array(g, true, null)) FROM generate_series(1, 30) AS g))
-- The same containers as an array's elements (7 to 13 are an object's members).
UNION ALL SELECT 14, jsonb_build_array((SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 32)) || '["0f8b2c4d-1111-4222-8333-000000089210.png"]')
UNION ALL SELECT 15, jsonb_build_array((SELECT jsonb_agg('1e131071'::numeric) FROM generate_series(1, 33)) || '["0f8b2c4d-1111-4222-8333-000000089211.png"]')
UNION ALL SELECT 16, jsonb_build_array((SELECT jsonb_agg('-1234567890123456789012345678901234567890.1234567890123456789012345678901234567890'::numeric) FROM generate_series(1, 33))
                                       || '["0f8b2c4d-1111-4222-8333-000000089212.png"]')
UNION ALL SELECT 17, jsonb_build_array((SELECT jsonb_agg(CASE g WHEN 33 THEN '1e40'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g) || '["0f8b2c4d-1111-4222-8333-000000089213.png"]')
UNION ALL SELECT 18, jsonb_build_array((SELECT jsonb_agg(CASE g WHEN 33 THEN '1e-41'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g) || '["0f8b2c4d-1111-4222-8333-000000089214.png"]')
UNION ALL SELECT 19, jsonb_build_array((SELECT jsonb_agg(CASE g WHEN 33 THEN '-1e40'::numeric ELSE 1 END ORDER BY g) FROM generate_series(1, 33) AS g) || '["0f8b2c4d-1111-4222-8333-000000089215.png"]')
UNION ALL SELECT 20, jsonb_build_array((SELECT jsonb_agg(g * 1000001) FROM generate_series(1, 30) AS g), (SELECT jsonb_agg(jsonb_build_array(g, true, null)) FROM generate_series(1, 30) AS g), 'x')
-- Numbers a small or a counted container is rendered with: the smallest
-- double (326 characters) beside a name; 30 numbers of 40 digits either side.
UNION ALL SELECT 21, jsonb_build_object('k', jsonb_build_array('5e-324'::numeric, '0f8b2c4d-1111-4222-8333-000000089220.png'),
                                        'l', jsonb_build_array(jsonb_build_array('5e-324'::numeric, '0f8b2c4d-1111-4222-8333-000000089221.png')))
UNION ALL SELECT 22, jsonb_build_object('k', (SELECT jsonb_agg('-1234567890123456789012345678901234567890.1234567890123456789012345678901234567890'::numeric) FROM generate_series(1, 30))
                                             || '["0f8b2c4d-1111-4222-8333-000000089222.png"]')
-- A small container whose text is one byte over six times its bytes and 84
-- for each number it can hold, and one whose text is exactly that: 13 numbers
-- of 208 characters but one, of 207 and of 206.
UNION ALL SELECT 23, jsonb_build_array((SELECT jsonb_agg(('1e-' || CASE g WHEN 13 THEN 205 ELSE 206 END)::numeric ORDER BY g) FROM generate_series(1, 13) AS g))
UNION ALL SELECT 24, jsonb_build_array((SELECT jsonb_agg(('1e-' || CASE g WHEN 13 THEN 204 ELSE 206 END)::numeric ORDER BY g) FROM generate_series(1, 13) AS g))
-- (The same two as an object's members.)
UNION ALL SELECT 25, jsonb_build_object('k', (SELECT jsonb_agg(('1e-' || CASE g WHEN 13 THEN 205 ELSE 206 END)::numeric ORDER BY g) FROM generate_series(1, 13) AS g))
UNION ALL SELECT 26, jsonb_build_object('k', (SELECT jsonb_agg(('1e-' || CASE g WHEN 13 THEN 204 ELSE 206 END)::numeric ORDER BY g) FROM generate_series(1, 13) AS g));
CREATE TEMP TABLE number_reads AS
SELECT d.n, t.too_large, t.used, t.texts, clock_timestamp() AS at
  FROM (SELECT x.n, x.doc #> '{}' AS doc FROM number_docs AS x ORDER BY x.n OFFSET 0) AS d, public.file_names_json_texts(d.doc, 67108864) AS t;
SELECT pg_temp.assert_eq('numbers_bounded: 16,000 numbers of 326 characters in an array: no text; nine members each such an array: their keys; 20,000 members each a number of 131072 digits: their keys (2.6 GB of text never made)',
  (SELECT string_agg(r.too_large::text || '/' || r.used::text || '/' || coalesce((SELECT max(octet_length(p)) FROM unnest(r.texts) AS c, unnest(string_to_array(c, E'\n')) AS p), 0)::text, ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n <= 3),
  'false/0/0 false/45/4 false/180000/8');
SELECT pg_temp.assert_eq('records of 40 numbers of 131072 digits, or of 16385 characters, and a name: each number is seen too long, the record is read member by member, and every name is read without one such number rendered',
  (SELECT string_agg(r.too_large::text || '/' || cardinality(public.named_file_tokens('{}'::jsonb[], r.texts))::text
                     || '/' || (r.used < 1000000)::text || '/' || (strpos(array_to_string(r.texts, ''), '00000000000000000000000000000000000000000') = 0)::text, ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n IN (4, 5)),
  'false/1000/true/true false/1000/true/true');
SELECT pg_temp.assert_eq('small arrays of 14 such numbers (232 bytes each, 1,835,036 of text): the text of each is seen too long and not used; read member by member, they give nothing',
  (SELECT r.too_large::text || ' ' || r.used::text || ' ' || cardinality(r.texts)::text FROM number_reads AS r WHERE r.n = 6),
  'false 0 0');
SELECT pg_temp.assert_eq('a counted container with 32 such numbers and a name, or 33: its name is read, and no number',
  (SELECT string_agg(r.too_large::text || '/' || (SELECT max(octet_length(p)) FROM unnest(r.texts) AS c, unnest(string_to_array(c, E'\n')) AS p)::text
                     || '/' || array_to_string(public.named_file_tokens('{}'::jsonb[], r.texts), ','), ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n IN (7, 8)),
  'false/44/0f8b2c4d-1111-4222-8333-000000089200.png false/44/0f8b2c4d-1111-4222-8333-000000089201.png');
SELECT pg_temp.assert_eq('with 33 numbers of 40 digits on either side of the point it is rendered whole; one of 41 digits before the point (of either sign), or 41 after, and it is not',
  (SELECT string_agg((SELECT max(octet_length(p)) FROM unnest(r.texts) AS c, unnest(string_to_array(c, E'\n')) AS p)::text
                     || '/' || array_to_string(public.named_file_tokens('{}'::jsonb[], r.texts), ','), ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n IN (9, 10, 11, 12)),
  (5 + 33 * 82 + 33 * 2 + 44)::text || '/0f8b2c4d-1111-4222-8333-000000089202.png 44/0f8b2c4d-1111-4222-8333-000000089203.png 44/0f8b2c4d-1111-4222-8333-000000089204.png'
  || ' 44/0f8b2c4d-1111-4222-8333-000000089205.png');
SELECT pg_temp.assert_eq('an array of more than 256 bytes that holds no string and no object (30 numbers; 30 arrays of a number, a boolean and a null) gives no piece: its key alone',
  (SELECT replace(array_to_string(r.texts, '|'), E'\n', '|') || ' ' || r.used::text FROM number_reads AS r WHERE r.n = 13), '"k"|"l" 8');
SELECT pg_temp.assert_eq('the same as an array''s elements: 32 long numbers, or 33: the name alone; 33 of 40 digits either side rendered whole; one of 41 before the point (of either sign) or after, not; no string and no object, no piece',
  (SELECT string_agg((SELECT max(octet_length(p)) FROM unnest(r.texts) AS c, unnest(string_to_array(c, E'\n')) AS p)::text
                     || '/' || array_to_string(public.named_file_tokens('{}'::jsonb[], r.texts), ','), ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n BETWEEN 14 AND 19)
  || ' ' || (SELECT replace(array_to_string(r.texts, '|'), E'\n', '|') || ' ' || r.used::text FROM number_reads AS r WHERE r.n = 20),
  '44/0f8b2c4d-1111-4222-8333-000000089210.png 44/0f8b2c4d-1111-4222-8333-000000089211.png '
  || (33 * 82 + 33 * 2 + 44)::text || '/0f8b2c4d-1111-4222-8333-000000089212.png 44/0f8b2c4d-1111-4222-8333-000000089213.png 44/0f8b2c4d-1111-4222-8333-000000089214.png'
  || ' 44/0f8b2c4d-1111-4222-8333-000000089215.png ["x"] 6');
SELECT pg_temp.assert_eq('a number of 326 characters beside a name in a small container, 30 of 82 in a counted one: rendered, the name with them',
  (SELECT string_agg((SELECT max(octet_length(p)) FROM unnest(r.texts) AS c, unnest(string_to_array(c, E'\n')) AS p)::text
                     || '/' || array_to_string(public.named_file_tokens('{}'::jsonb[], r.texts), ','), ' ' ORDER BY r.n)
     FROM number_reads AS r WHERE r.n IN (21, 22)),
  (5 + 2 + 326 + 2 + 42 + 2)::text || '/0f8b2c4d-1111-4222-8333-000000089220.png,0f8b2c4d-1111-4222-8333-000000089221.png '
  || (5 + 30 * 82 + 30 * 2 + 44)::text || '/0f8b2c4d-1111-4222-8333-000000089222.png');
SELECT pg_temp.assert_eq('rendered_text_checked: a small array of 13 numbers whose text is one byte over six times its bytes and 84 for each number it can hold is not used; at exactly that, it is (as an array''s element, and as an object''s member: there its key is left)',
  (SELECT string_agg((pg_column_size(x.small))::text || '/' || (octet_length(x.small::text) - (6 * pg_column_size(x.small) + 16 + 84 * (pg_column_size(x.small) / 12)))::text
                     || '/' || r.used::text, ' ' ORDER BY r.n)
     FROM number_reads AS r JOIN number_docs AS d ON d.n = r.n AND r.n IN (23, 24, 25, 26),
          LATERAL (SELECT CASE WHEN r.n <= 24 THEN d.doc -> 0 ELSE d.doc -> 'k' END AS small) AS x),
  '214/1/0 214/0/2729 214/1/4 214/0/2734');
SELECT pg_temp.assert_eq('texts_within_13_times: whatever its numbers, a value''s texts are at most 13 times its bytes',
  (SELECT bool_and(r.used <= 13 * pg_column_size(d.doc #> '{}'))::text || ' ' || count(*)::text FROM number_reads AS r JOIN number_docs AS d ON d.n = r.n), 'true 26');
SELECT pg_temp.assert_eq('(all twenty-six read in seconds: the numbers'' 2.6 GB of text would not be)',
  (SELECT (max(r.at) - min(r.at) < interval '10 seconds')::text FROM number_reads AS r), 'true');
DROP TABLE number_docs, number_reads;
-- No name lies in a number (a name needs four hyphens inside it, a number's
-- text has one at most, in front), nor spans one and its neighbour (JSON
-- punctuation stands between): passing numbers over loses no name. Digits
-- that would read as a name were they one string, as numbers side by side;
-- the same digits as a key, where they are one; numbers rendered in a small
-- container, counted in a larger one, looked at one by one, and passed over.
SELECT pg_temp.assert_eq('numbers_hold_no_name: the names of the texts are the names of the value''s text, with numbers that look like parts of names all over it',
  (SELECT (public.named_file_tokens('{}'::jsonb[], t.texts) = public.named_file_tokens(ARRAY[d.doc], '{}'::text[]))::text
          || ' ' || array_to_string(public.named_file_tokens('{}'::jsonb[], t.texts), ',')
     FROM (SELECT jsonb_build_object(
             'small', '[12345678, -1234, -1234, -1234, -123456789012.5, "0f8b2c4d-1111-4222-8333-00000008930a.png"]'::jsonb,
             '12345678-1234-1234-1234-123456789012.5', 12345678,
             'n', '-12345678123412341234123456789012.25'::numeric,
             'long', '1e-400'::numeric,
             'counted', (SELECT jsonb_agg(g) FROM generate_series(1, 30) AS g) || '[12345678, -1234, -1234, -1234, -123456789012.5]'::jsonb
                        || jsonb_build_array(repeat('x', 300) || ' 0f8b2c4d-1111-4222-8333-00000008930b.png'),
             'looked at', (SELECT jsonb_object_agg('12345678-1234-1234-1234-' || lpad(g::text, 12, '0'), g * 0.5) FROM generate_series(1, 40) AS g)
                          || '{"u": "0f8b2c4d-1111-4222-8333-00000008930c.png"}',
             'too long', (SELECT jsonb_agg(CASE g WHEN 7 THEN '1e-400'::numeric ELSE g END ORDER BY g) FROM generate_series(1, 40) AS g)
                         || '["0f8b2c4d-1111-4222-8333-00000008930d.png", 12345678, -1234, -1234, -1234, -123456789012.5]'::jsonb) #> '{}' AS doc OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 67108864) AS t),
  'true 0f8b2c4d-1111-4222-8333-00000008930a.png,0f8b2c4d-1111-4222-8333-00000008930b.png,0f8b2c4d-1111-4222-8333-00000008930c.png,0f8b2c4d-1111-4222-8333-00000008930d.png,'
  '12345678-1234-1234-1234-123456789012.5');
-- A STRING THAT MIGHT NOT FIT is measured before it is rendered, 1 MiB at a
-- time, each part cut between two characters and rendered alone.
SELECT pg_temp.assert_eq('string_bytes: the length measured is the length of the string''s text: characters of two, three and four bytes across the megabyte, every escape, the megabyte itself and one byte more, nothing',
  (SELECT string_agg((public.file_names_json_string_bytes(x.s, 1000000000, 1000000000000) = octet_length(to_jsonb(x.s)::text))::text, ' ' ORDER BY x.n)
     FROM (VALUES (1, ''), (2, repeat('é', 700000)), (3, repeat('€', 400000) || 'x'), (4, 'ab' || repeat('😀', 300000)),
                  (5, repeat(E'\n"\\\t' || chr(1) || chr(31) || 'é€😀', 150000)), (6, repeat('x', 1048576)), (7, repeat('x', 1048577))) AS x(n, s)),
  'true true true true true true true');
SELECT pg_temp.assert_eq('at exactly its length it answers; one byte under, nothing; nor when the work left does not pay for its next part (24 a byte of that part''s longest text); nor has the empty string room in one byte',
  (SELECT concat_ws(' ', public.file_names_json_string_bytes(x.s, 6000002, 1000000000000)::text,
                    coalesce(public.file_names_json_string_bytes(x.s, 6000001, 1000000000000)::text, '<none>'),
                    public.file_names_json_string_bytes(x.s, 6000002, 24 * 6000002)::text,
                    coalesce(public.file_names_json_string_bytes(x.s, 6000002, 24 * 6000002 - 1)::text, '<none>'),
                    public.file_names_json_string_bytes('', 2, 0)::text, coalesce(public.file_names_json_string_bytes('', 1, 1000)::text, '<none>'))
     FROM (SELECT repeat(chr(1), 1000000) AS s) AS x),
  '6000002 <none> 6000002 <none> 2 <none>');
-- A string or a key that does not fit is refused by its measure, before it is
-- rendered: what the refusal charges is the measure's (24 a byte of what it
-- may have rendered before it stopped), on top of what led to it.
SELECT pg_temp.assert_eq('measured_first: a string that does not fit (the value itself, an array''s element, an object''s member) and a key: refused, and charged for the measure, not for a rendering',
  (SELECT string_agg(t.too_large::text || '/' || (t.work - d.expected)::text, ' ' ORDER BY d.n)
     FROM (SELECT 1 AS n, x.doc, 24 * (6 * pg_column_size(x.doc) + 16) AS expected FROM (SELECT to_jsonb(repeat(chr(1), 300000)) AS doc) AS x
           UNION ALL SELECT 2, x.doc, 4 * pg_column_size(x.doc) + 16384 + 3 * 512 + 5120 + 24 * (6 * pg_column_size(x.doc -> 0) + 16)
                       FROM (SELECT jsonb_build_array(repeat(chr(1), 300000)) AS doc) AS x
           UNION ALL SELECT 3, x.doc, 6 * pg_column_size(x.doc) + 12288 + 24 * (6 * pg_column_size(x.doc -> 'k') + 16)
                       FROM (SELECT jsonb_build_object('k', repeat(chr(1), 300000)) AS doc) AS x
           UNION ALL SELECT 4, x.doc, 6 * pg_column_size(x.doc) + 12288 + 24 * (6 * 300000 + 16)
                       FROM (SELECT jsonb_build_object(repeat(chr(1), 300000), 7) AS doc) AS x) AS d,
          public.file_names_json_texts(d.doc, 1000000) AS t),
  'true/0 true/0 true/0 true/0');
-- A string of control characters and quotes that might not fit is measured
-- in the time rendering it takes, never a search for each escape: 11 MB of
-- them after a megabyte of text, read or refused in bounded time.
SELECT pg_temp.walked('a megabyte of text, then 11.0 MB of control characters (66 MB of text: it fits)',
  jsonb_build_object('a', repeat('x', 1000000), 'b', repeat(chr(1), 11000000)), 67108864, false);
SELECT pg_temp.walked('a megabyte of text, then 11.1 MB of control characters (it does not fit)',
  jsonb_build_object('a', repeat('x', 1000000), 'b', repeat(chr(1), 11100000)), 67108864, true);
SELECT pg_temp.walked('a megabyte of text, then 32 MB of quotes (64 MB of text: it fits)',
  jsonb_build_object('a', repeat('x', 1000000), 'b', repeat('"', 32000000)), 67108864, false);
-- THE TEXT BUDGET, to the byte. A string bigger than one piece is measured
-- before it is rendered when six times its bytes might not fit: at exactly
-- its text's length it is read, one byte under it is too large. So is a key
-- (its number is not rendered: the key alone is the piece).
CREATE TEMP TABLE exact_doc AS
SELECT jsonb_build_array(repeat(E'\n"\\\t' || chr(1) || chr(31) || 'é', 40000)) AS in_array,
       jsonb_build_object('k', repeat(E'\n"\\\t' || chr(1) || chr(31) || 'é', 40000)) AS in_object,
       jsonb_build_object(repeat(E'\n"\\\t' || chr(1) || chr(31) || 'é', 40000), 7) AS as_key;
SELECT pg_temp.assert_eq('(the string is 320,000 bytes, bigger than one piece; its text is 880,002: two bytes for each of four characters, six for each of two)',
  (SELECT pg_column_size(e.in_array -> 0)::text || ' ' || octet_length((e.in_array -> 0)::text)::text FROM exact_doc AS e), '320012 880002');
SELECT pg_temp.assert_eq('a big string at exactly its text''s length is read; one byte under, too large (in an array, in an object, and as a key)',
  (SELECT concat_ws(' ',
     (SELECT t.too_large::text || '/' || t.used::text FROM public.file_names_json_texts(e.in_array, 880003) AS t),
     (SELECT t.too_large::text FROM public.file_names_json_texts(e.in_array, 880002) AS t),
     (SELECT t.too_large::text || '/' || t.used::text FROM public.file_names_json_texts(e.in_object, 880007) AS t),
     (SELECT t.too_large::text FROM public.file_names_json_texts(e.in_object, 880006) AS t),
     (SELECT t.too_large::text || '/' || t.used::text FROM public.file_names_json_texts(e.as_key, 880003) AS t),
     (SELECT t.too_large::text FROM public.file_names_json_texts(e.as_key, 880002) AS t))
     FROM (SELECT x.in_array #> '{}' AS in_array, x.in_object #> '{}' AS in_object, x.as_key #> '{}' AS as_key FROM exact_doc AS x OFFSET 0) AS e),
  'false/880003 true false/880007 true false/880003 true');
SELECT pg_temp.assert_eq('(read, each is the value''s own text)',
  (SELECT concat_ws(' ',
     (SELECT (t.texts[1] = (e.in_array -> 0)::text)::text FROM public.file_names_json_texts(e.in_array, 880003) AS t),
     (SELECT (array_to_string(t.texts, E'\n') = E'"k"\n' || (e.in_object -> 'k')::text)::text FROM public.file_names_json_texts(e.in_object, 880007) AS t),
     (SELECT ('{' || t.texts[1] || ': 7}' = e.as_key::text)::text FROM public.file_names_json_texts(e.as_key, 880003) AS t))
     FROM (SELECT x.in_array #> '{}' AS in_array, x.in_object #> '{}' AS in_object, x.as_key #> '{}' AS as_key FROM exact_doc AS x OFFSET 0) AS e),
  'true true true');
DROP TABLE exact_doc;
SELECT pg_temp.assert_eq('a key that makes its member bigger than one piece comes alone, then its value (a string, a container): each as the value''s text renders it',
  (SELECT string_agg(cardinality(string_to_array(array_to_string(t.texts, E'\n'), E'\n'))::text
                     || ' ' || ('{' || replace(array_to_string(t.texts, E'\n'), E'\n', ': ') || '}' = d.doc::text)::text
                     || ' ' || cardinality(public.named_file_tokens('{}'::jsonb[], t.texts))::text, ', ' ORDER BY d.n)
     FROM (VALUES (1, jsonb_build_object(repeat('k', 300000) || ' 0f8b2c4d-1111-4222-8333-00000008842a.png', 'v 0f8b2c4d-1111-4222-8333-00000008842b.png')),
                  (2, jsonb_build_object(repeat('k', 300000) || ' 0f8b2c4d-1111-4222-8333-00000008842a.png', jsonb_build_object('n', '0f8b2c4d-1111-4222-8333-00000008842b.png')))) AS d(n, doc),
          public.file_names_json_texts(d.doc, 10000000) AS t),
  '2 true 2, 2 true 2');
-- The value's keys, when its caller hands them over, must be its own.
DO $$ BEGIN
  PERFORM t.too_large FROM public.file_names_json_texts('{"a": 1}'::jsonb, 1000, 0, 0, NULL, ARRAY['["b"]'::jsonb]) AS t;
  RAISE EXCEPTION 'ASSERT FAIL [keys of another value were read]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  keys that are not the value''s are refused';
END $$;
SELECT pg_temp.assert_eq('with its own first keys handed over, a value is read as without them',
  (SELECT (a.texts = b.texts AND a.used = b.used)::text
     FROM public.file_names_json_texts('{"b": "x", "a": [1, "y"], "long key": {"z": null}}'::jsonb, 1000) AS a,
          public.file_names_json_texts('{"b": "x", "a": [1, "y"], "long key": {"z": null}}'::jsonb, 1000, 0, 0, NULL, ARRAY['["a", "b", "long key"]'::jsonb]) AS b),
  'true');
-- What the budget pays for is read to its end: a chain as deep, over a value
-- small enough to be one piece; and 20 levels over a big one.
SELECT pg_temp.walked('5,000 levels of one-key objects over one name (the chain is one piece)',
  (repeat('{"a": ', 5000) || '"0f8b2c4d-1111-4222-8333-00000008832d.png"' || repeat('}', 5000))::jsonb, 10000000, false);
SELECT pg_temp.walked('20 levels of 1 KB keys over a 2 MB array of strings',
  ((SELECT string_agg('{"' || repeat(chr(96 + g), 1000) || '": ', '' ORDER BY g) FROM generate_series(1, 20) AS g)
   || (SELECT jsonb_agg(repeat('y', 200))::text FROM generate_series(1, 10000)) || repeat('}', 20))::jsonb, 67108864, false);
-- Documents as they are written are never refused for their shape: deep and
-- small, a wide object of short strings (more keys than one page), a tree of
-- nodes with large outputs. Each is read to its end, exactly.
SELECT pg_temp.walked('1,500 levels of an object holding an array, 40 KB', (repeat('{"level": [', 1500) || '"x"' || repeat(']}', 1500))::jsonb, 67108864, false);
CREATE TEMP TABLE wide_doc AS
SELECT jsonb_object_agg('key-' || lpad(g::text, 7, '0'), 'https://cdn.test/a/' || md5(g::text)) AS doc FROM generate_series(1, 200000) AS g;
SELECT pg_temp.walked('an object of 200,000 short strings', w.doc, 67108864, false) FROM wide_doc AS w;
CREATE TEMP TABLE wide_read AS SELECT t.texts, t.used FROM (SELECT w.doc #> '{}' AS doc FROM wide_doc AS w OFFSET 0) AS d, public.file_names_json_texts(d.doc, 67108864) AS t;
SELECT pg_temp.assert_eq('the wide object, read past one page of keys: every member once, in its own order, as the value''s text renders it',
  (SELECT ((SELECT sum(octet_length(c)) + count(*) FROM unnest(r.texts) AS c) = r.used)::text
          || ' ' || (ARRAY(SELECT piece FROM unnest(r.texts) WITH ORDINALITY AS c(chunk, i),
                                            unnest(string_to_array(c.chunk, E'\n')) WITH ORDINALITY AS x(piece, j) ORDER BY c.i, x.j)
                     = ARRAY(SELECT to_jsonb(e.key)::text || ': ' || e.value::text FROM wide_doc AS w, jsonb_each(w.doc) WITH ORDINALITY AS e(key, value, o) ORDER BY e.o))::text
          || ' ' || (SELECT (count(*) > 3 * 65536)::text FROM wide_doc AS w, jsonb_object_keys(w.doc))
     FROM wide_read AS r),
  'true true true');
CREATE TEMP TABLE tree_doc AS
SELECT jsonb_object_agg('node-' || n, jsonb_build_object('status', 'completed', 'jobId', md5(n::text),
         'output', jsonb_build_object('text', repeat('lorem ipsum ', 400),
           'items', (SELECT jsonb_agg(jsonb_build_object('id', g, 'score', g * 0.5, 'tags', jsonb_build_array('a', 'b'),
                                                         'url', 'https://cdn.test/images/0f8b2c4d-1111-4222-8333-' || lpad(to_hex(n * 100000 + g), 12, '0') || '.png'))
                       FROM generate_series(1, CASE WHEN n % 4 = 0 THEN 4000 ELSE 40 END) AS g)))) AS doc
  FROM generate_series(1, 40) AS n;
SELECT pg_temp.walked('a tree of 40 nodes, 10 of them with 4,000 records each', t.doc, 67108864, false) FROM tree_doc AS t;
SELECT pg_temp.assert_eq('the tree (its large nodes bigger than 262144 bytes, and their outputs, and their lists): the names of its texts are the names of its text, all 41,200',
  (SELECT (pg_column_size(d.doc -> 'node-4' -> 'output' -> 'items') > 262144)::text
          || ' ' || (public.named_file_tokens('{}'::jsonb[], t.texts) = public.named_file_tokens(ARRAY[d.doc], '{}'::text[]))::text
          || ' ' || cardinality(public.named_file_tokens('{}'::jsonb[], t.texts))::text
     FROM (SELECT x.doc #> '{}' AS doc FROM tree_doc AS x OFFSET 0) AS d, public.file_names_json_texts(d.doc, 67108864) AS t),
  'true true 41200');
DROP TABLE wide_doc, wide_read, tree_doc, chain_doc;
SELECT pg_temp.assert_eq('the same value walked under a cap it fits: no string, no text, not too large',
  (SELECT t.too_large::text || ' ' || t.texts::text || ' ' || t.used::text
     FROM public.file_names_json_texts((SELECT jsonb_agg(g) FROM generate_series(1, 1000) AS g), 100000) AS t),
  'false {} 0');
SELECT pg_temp.assert_eq('the walk stops at the cap: past it mid-walk, too large and no texts',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_json_texts((SELECT jsonb_agg(repeat('y', 100)) FROM generate_series(1, 100)), 5000) AS t),
  'true <none>');

-- texts_match_named_file_tokens on adversarial values: names in keys at
-- any depth, nested arrays and objects, escaped quotes and backslashes, \u
-- escapes and non-ASCII beside a name, a name split across two adjacent
-- strings, names at a string's start and end, uppercase hex, keys that need
-- escaping in a path, an object over 64 KiB, an object of more than 4096
-- members, an array of more than 4096 elements (names on both sides of a
-- slice), a top-level string, and the text columns. The names the walk's
-- texts hold are exactly 798's names of the row.
INSERT INTO jobs (id, user_id, status, input_data, output_data, metadata, server_output, cover_url, title) VALUES
  ('00000000-0000-4000-8000-000000088317', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object(
     'c', chr(1) || '234567-1111-4222-8333-444455556666.png',
     'e', 'é0f8b2c4d-1111-4222-8333-000000088317.mp4é',
     'q', 'say "0f8b2c4d-1111-4222-8333-000000088318.png" and \0f8b2c4d-1111-4222-8333-000000088319.png\',
     'split', jsonb_build_array('0f8b2c4d-1111-4222', '-8333-00000008831a.png'),
     'edges', jsonb_build_array('0F8B2C4D-1111-4222-8333-00000008831B.PNG', 'x 0f8b2c4d-1111-4222-8333-00000008831c.png'),
     'we"ird.key \ $x 0f8b2c4d-1111-4222-8333-00000008831d.png', jsonb_build_object('inner', jsonb_build_array(jsonb_build_array('0f8b2c4d-1111-4222-8333-00000008831e.png')))),
   jsonb_build_object(
     'big', jsonb_build_object('pad', pg_temp.noise(2500, 'big-object'), 'k 0f8b2c4d-1111-4222-8333-00000008831f.png', jsonb_build_object('z', '0f8b2c4d-1111-4222-8333-000000088320.png')),
     'many', (SELECT jsonb_object_agg('m' || g || CASE WHEN g = 4500 THEN ' 0f8b2c4d-1111-4222-8333-000000088321.png' ELSE '' END,
                CASE WHEN g = 4501 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088322.png'::text)
                     WHEN g = 4502 THEN jsonb_build_object('n', '0f8b2c4d-1111-4222-8333-000000088323.png') ELSE to_jsonb(g) END)
                FROM generate_series(1, 5000) AS g),
     'long', (SELECT jsonb_agg(CASE WHEN g IN (4096, 4097) THEN to_jsonb('0f8b2c4d-1111-4222-8333-0000000883' || (20 + g - 4096 + 4) || '.png')
                                    WHEN g = 9000 THEN jsonb_build_object('w', '0f8b2c4d-1111-4222-8333-000000088326.png') ELSE to_jsonb(g) END)
                FROM generate_series(1, 10000) AS g)),
   '"0f8b2c4d-1111-4222-8333-000000088327.webm"',
   '{"n": 1, "b": true, "z": null, "deep": {"a": {"b": {"c": {"d": ["0f8b2c4d-1111-4222-8333-000000088328.gif"]}}}}}',
   'https://cdn.test/thumbnails/0f8b2c4d-1111-4222-8333-000000088329.png',
   'Cut of 0F8B2C4D-1111-4222-8333-00000008832A.MP4');
SELECT pg_temp.assert_eq('(the big object is over 64 KiB; there are more than 4096 members and elements)',
  (SELECT (pg_column_size(j.output_data -> 'big') > 65536)::text || ' ' || (SELECT count(*) > 4096 FROM jsonb_object_keys(j.output_data -> 'many'))::text
          || ' ' || (jsonb_array_length(j.output_data -> 'long') > 4096)::text FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088317'),
  'true true true');
SELECT pg_temp.assert_eq('texts_match_named_file_tokens: adversarial values, every name and only those',
  (SELECT public.named_file_tokens('{}'::jsonb[], t.texts)::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid], 1048576) AS t),
  (SELECT public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.held_output_data, j.held_completion_fields, j.held_objects,
            j.restricted_output_data, j.metadata, j.server_output, j.video_assembly_recovery, j.submission_context], ARRAY[j.cover_url, j.title])::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088317'));
SELECT pg_temp.assert_eq('(and those are the 20 the fixture holds, the one an escape makes included, the split one not)',
  (SELECT cardinality(n)::text || ' ' || ('01234567-1111-4222-8333-444455556666.png' = ANY (n))::text
          || ' ' || (n && ARRAY['0f8b2c4d-1111-4222-8333-00000008831a.png'])::text
     FROM (SELECT public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.metadata, j.server_output], ARRAY[j.cover_url, j.title]) AS n
             FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088317') AS x),
  '20 true false');
DELETE FROM public.file_names_unread WHERE row_id = '00000000-0000-4000-8000-000000088317';

-- A row read in slices, over several calls: each call returns the pieces
-- starting at or after `p_from` up to the slice, and where the next starts.
CREATE FUNCTION pg_temp.slices(p_place text, p_id uuid, p_cap bigint, p_slice bigint)
RETURNS TABLE(call integer, from_offset bigint, next_from bigint, n_texts integer, texts text[], too_large boolean, version text)
LANGUAGE plpgsql AS $$
DECLARE v_from bigint := 0;
DECLARE v_call integer := 0;
DECLARE r record;
BEGIN
  LOOP
    v_call := v_call + 1;
    IF v_call > 100000 THEN RAISE EXCEPTION 'ASSERT FAIL [slices never end]'; END IF;
    SELECT * INTO r FROM public.file_names_texts(p_place, ARRAY[p_id], p_cap, v_from, p_slice) AS t;
    call := v_call; from_offset := v_from; next_from := r.next_from; n_texts := coalesce(cardinality(r.texts), 0);
    texts := r.texts; too_large := r.too_large; version := r.version;
    RETURN NEXT;
    EXIT WHEN r.next_from IS NULL;
    v_from := r.next_from;
  END LOOP;
END $$;
CREATE TEMP TABLE slice_cases (place text, row_id uuid);
INSERT INTO slice_cases VALUES
  ('jobs', '00000000-0000-4000-8000-000000088317'), ('jobs', '00000000-0000-4000-8000-0000000883a5'),
  ('workflow_executions', '00000000-0000-4000-8000-0000000883b3'), ('app_runs', '00000000-0000-4000-8000-0000000883d3');
CREATE TEMP TABLE slice_runs AS
SELECT c.place, c.row_id, z.size, s.*
  FROM slice_cases AS c CROSS JOIN (VALUES (1::bigint), (300), (1000000000000)) AS z(size)
 CROSS JOIN LATERAL pg_temp.slices(c.place, c.row_id, 1048576, z.size) AS s;
SELECT pg_temp.assert_eq('slices_equal_whole: the names of all the slices are the names of one whole call, for slices of 1 byte, 300 bytes and more than the row',
  (SELECT string_agg(x.place || ' ' || x.size, ', ') FROM (
     SELECT r.place, r.row_id, r.size,
            (SELECT array_agg(DISTINCT n ORDER BY n) FROM slice_runs AS q, unnest(public.named_file_tokens('{}'::jsonb[], q.texts)) AS n
              WHERE q.place = r.place AND q.row_id = r.row_id AND q.size = r.size) AS sliced,
            (SELECT public.named_file_tokens('{}'::jsonb[], t.texts) FROM public.file_names_texts(r.place, ARRAY[r.row_id], 1048576) AS t) AS whole
       FROM (SELECT DISTINCT place, row_id, size FROM slice_runs) AS r) AS x
    WHERE coalesce(x.sliced, '{}') IS DISTINCT FROM x.whole),
  NULL);
SELECT pg_temp.assert_eq('(none of them too large; every run ends; a run of 1-byte slices takes many calls)',
  (SELECT count(*) FILTER (WHERE too_large)::text || ' ' || bool_and(call < 100000)::text
          || ' ' || (max(call) FILTER (WHERE size = 1) > 10)::text || ' ' || max(call) FILTER (WHERE size = 1000000000000)::text FROM slice_runs),
  '0 true true 1');
SELECT pg_temp.assert_eq('next_from strictly increases, starts where the previous call said, and only the last call has none',
  (SELECT count(*)::text FROM slice_runs AS a
     LEFT JOIN slice_runs AS b ON b.place = a.place AND b.row_id = a.row_id AND b.size = a.size AND b.call = a.call + 1
    WHERE (b.call IS NOT NULL AND (a.next_from IS NULL OR b.from_offset <> a.next_from OR a.next_from <= a.from_offset))
       OR (b.call IS NULL AND a.next_from IS NOT NULL)),
  '0');
SELECT pg_temp.assert_eq('a slice of 1 byte returns one piece a call (a piece is never split), a whole call the same names',
  (SELECT max(n_texts)::text FROM slice_runs WHERE size = 1), '1');
SELECT pg_temp.assert_eq('slices answer the same pieces as a whole call, in order',
  (SELECT string_agg(x.place, ',') FROM (
     SELECT r.place, r.row_id,
            (SELECT string_agg(array_to_string(q.texts, E'\n'), E'\n' ORDER BY q.call) FROM slice_runs AS q
              WHERE q.place = r.place AND q.row_id = r.row_id AND q.size = 300 AND cardinality(q.texts) > 0) AS sliced,
            (SELECT array_to_string(t.texts, E'\n') FROM public.file_names_texts(r.place, ARRAY[r.row_id], 1048576) AS t) AS whole
       FROM slice_cases AS r WHERE r.place <> 'jobs' OR r.row_id = '00000000-0000-4000-8000-000000088317') AS x
    WHERE regexp_replace(x.sliced, E'\n+', E'\n', 'g') IS DISTINCT FROM regexp_replace(x.whole, E'\n+', E'\n', 'g')),
  NULL);
-- slice_requires_one_row.
DO $$ BEGIN
  PERFORM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid, '00000000-0000-4000-8000-0000000883a5'], 1048576, 0, 100);
  RAISE EXCEPTION 'ASSERT FAIL [two rows were sliced]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  slice_requires_one_row: two rows in a slice call are refused';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_texts('jobs', '{}'::uuid[], 1048576, 0, 100);
  RAISE EXCEPTION 'ASSERT FAIL [no row was sliced]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  and so is none';
END $$;
-- An offset without a slice would answer part of a row's names as if they
-- were all of them: refused.
DO $$ BEGIN
  PERFORM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid], 1048576, 5);
  RAISE EXCEPTION 'ASSERT FAIL [a whole read from an offset was answered]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  a whole read from an offset is refused';
END $$;
SELECT pg_temp.assert_eq('(a whole read from offset 0, given or not, is answered)',
  (SELECT count(*)::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid], 1048576, 0)), '1');
SELECT pg_temp.assert_eq('the same id twice is one row',
  (SELECT count(*)::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid, '00000000-0000-4000-8000-000000088317'], 1048576, 0, 100)),
  '1');
-- slice_too_large_at_cap: the calls before the cap return their pieces; the
-- call whose slice reaches it answers too large, with no texts and no next.
INSERT INTO jobs (id, user_id, status, input_data, output_data) VALUES
  ('00000000-0000-4000-8000-000000088318', '00000000-0000-4000-8000-000000088301', 'completed',
   (SELECT jsonb_agg(jsonb_build_object('s', md5(g::text))) FROM generate_series(1, 40) AS g),
   (SELECT jsonb_agg(jsonb_build_object('s', md5(g::text || 'b'))) FROM generate_series(1, 40) AS g));
CREATE TEMP TABLE capped AS SELECT * FROM pg_temp.slices('jobs', '00000000-0000-4000-8000-000000088318', 3000, 200);
SELECT pg_temp.assert_eq('slice_too_large_at_cap: calls with pieces, then one too large, with nothing else',
  (SELECT count(*) FILTER (WHERE NOT too_large AND n_texts > 0 AND next_from IS NOT NULL)::text
          || ' ' || (SELECT too_large::text || ' ' || coalesce(texts::text, '<none>') || ' ' || coalesce(next_from::text, '<none>')
                       FROM capped ORDER BY call DESC LIMIT 1)
          || ' ' || (SELECT count(*) FILTER (WHERE too_large) FROM capped)::text FROM capped),
  (SELECT (count(*) - 1)::text FROM capped) || ' true <none> <none> 1');
SELECT pg_temp.assert_eq('(it took several calls; whole, the row is too large too)',
  (SELECT (count(*) > 3)::text FROM capped) || ' '
  || (SELECT t.too_large::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088318'::uuid], 3000) AS t),
  'true true');
-- slice_version_each_call: every call answers the row's version, and a write
-- between two calls shows in the next one's.
SELECT pg_temp.assert_eq('slice_version_each_call: one version on every call of a run',
  (SELECT count(DISTINCT version)::text || ' ' || bool_and(version = (SELECT xmin::text FROM jobs WHERE id = '00000000-0000-4000-8000-000000088317'))::text
     FROM slice_runs WHERE row_id = '00000000-0000-4000-8000-000000088317' AND size = 300),
  '1 true');
CREATE TEMP TABLE version_calls (step text, version text, next_from bigint);
INSERT INTO version_calls SELECT 'first', t.version, t.next_from FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid], 1048576, 0, 300) AS t;
SAVEPOINT write_88317;
UPDATE jobs SET progress = 7 WHERE id = '00000000-0000-4000-8000-000000088317';
RELEASE SAVEPOINT write_88317;
INSERT INTO version_calls SELECT 'second', t.version, t.next_from
  FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088317'::uuid], 1048576, (SELECT next_from FROM version_calls WHERE step = 'first'), 300) AS t;
SELECT pg_temp.assert_eq('a write between two calls: the next call answers the new version (the caller sees the row moved)',
  (SELECT (a.version <> b.version)::text || ' ' || (b.version = (SELECT xmin::text FROM jobs WHERE id = '00000000-0000-4000-8000-000000088317'))::text
     FROM version_calls AS a, version_calls AS b WHERE a.step = 'first' AND b.step = 'second'),
  'true true');
DELETE FROM public.file_names_unread WHERE row_id IN ('00000000-0000-4000-8000-000000088317', '00000000-0000-4000-8000-000000088318');
-- texts_match_named_file_tokens on values bigger than one piece: everything
-- the walk reads member by member. An array and an object bigger than 262144
-- bytes at the root and nested (under a key that holds a name, a key of
-- quotes, backslashes, dots and brackets, and a key that reads as an index);
-- names in strings on both sides of a run, in small containers, in strings
-- bigger than 262144 bytes (in an array, in an object, and as a whole column),
-- in a string whose text is six times its bytes; an object of more keys than
-- one page, nested and at the root (three pages), with names on both sides of
-- each page and a large container found on a later page.
INSERT INTO jobs (id, user_id, status, input_data, output_data, metadata, server_output) VALUES
  ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-000000088301', 'completed',
   (SELECT jsonb_agg(CASE g
        WHEN 1 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088401.png'::text)
        WHEN 4096 THEN to_jsonb('x 0f8b2c4d-1111-4222-8333-000000088402.png'::text)
        WHEN 4097 THEN jsonb_build_object('n', '0f8b2c4d-1111-4222-8333-000000088403.png')
        WHEN 5000 THEN to_jsonb(repeat('pad ', 72000) || ' 0f8b2c4d-1111-4222-8333-000000088404.png')
        WHEN 6000 THEN jsonb_build_object('pad', repeat('fill ', 60000), 'k 0f8b2c4d-1111-4222-8333-000000088405.png',
                                          jsonb_build_array('0f8b2c4d-1111-4222-8333-000000088406.png'))
        WHEN 7000 THEN (SELECT jsonb_agg(CASE h WHEN 20000 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088407.png'::text) ELSE to_jsonb(h) END ORDER BY h)
                          FROM generate_series(1, 40000) AS h)
        WHEN 30000 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088408.png'::text)
        ELSE to_jsonb(g) END ORDER BY g) FROM generate_series(1, 30000) AS g),
   jsonb_build_object(
     'small', '0f8b2c4d-1111-4222-8333-000000088409.png',
     'num', 5, 'yes', true, 'nil', NULL,
     'big string', repeat('lorem ', 50000) || ' 0f8b2c4d-1111-4222-8333-00000008840a.png',
     'ctl', repeat(chr(1), 60000) || '234567-1111-4222-8333-00000008840b.png',
     'big ctl', repeat(E'\n' || chr(2), 150000) || ' 0f8b2c4d-1111-4222-8333-00000008840c.png',
     'k 0f8b2c4d-1111-4222-8333-00000008840d.png', jsonb_build_object(
       'we"ird.key \ $x [0] 0f8b2c4d-1111-4222-8333-00000008840e.png', jsonb_build_object(
         'pad', repeat('ipsum ', 50000), 'z', '0f8b2c4d-1111-4222-8333-00000008840f.png',
         '0', jsonb_build_array(repeat('dolor ', 50000), '0f8b2c4d-1111-4222-8333-000000088410.png')),
       'pad', repeat('sit ', 72000), 'n', 7),
     'wide', (SELECT jsonb_object_agg(x.k, x.v) FROM (
                SELECT 'w' || lpad(g::text, 6, '0') AS k,
                       CASE g WHEN 65536 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088411.png'::text)
                              WHEN 65537 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088412.png'::text)
                              WHEN 65538 THEN jsonb_build_object('n', '0f8b2c4d-1111-4222-8333-000000088413.png')
                              WHEN 69000 THEN jsonb_build_array(repeat('amet ', 60000), '0f8b2c4d-1111-4222-8333-000000088414.png')
                              ELSE 'null'::jsonb END AS v
                  FROM generate_series(1, 70000) AS g
                UNION ALL SELECT 'w 0f8b2c4d-1111-4222-8333-000000088415.png', to_jsonb(1)) AS x)),
   to_jsonb(repeat('whole ', 50000) || ' 0f8b2c4d-1111-4222-8333-00000008841b.png'),
   '{"a": "0f8b2c4d-1111-4222-8333-00000008841c.png"}');
INSERT INTO jobs (id, user_id, status, held_objects) VALUES
  ('00000000-0000-4000-8000-00000008832a', '00000000-0000-4000-8000-000000088301', 'completed',
   (SELECT jsonb_object_agg(x.k, x.v) FROM (
      SELECT 'r' || lpad(g::text, 6, '0') AS k,
             CASE g WHEN 65536 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088416.png'::text)
                    WHEN 65537 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088417.png'::text)
                    WHEN 131072 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088418.png'::text)
                    WHEN 131073 THEN to_jsonb('0f8b2c4d-1111-4222-8333-000000088419.png'::text)
                    ELSE 'null'::jsonb END AS v
        FROM generate_series(1, 140000) AS g
      UNION ALL SELECT 'r 0f8b2c4d-1111-4222-8333-00000008841a.png',
                       jsonb_build_object('pad', repeat('consectetur ', 30000), 'n', '0f8b2c4d-1111-4222-8333-00000008841d.png')) AS x));
SELECT pg_temp.assert_eq('(the fixtures: an array, a string, an object, a nested array, a key''s object and its object and that one''s array, all bigger than 262144 bytes; 70,001 and 140,001 keys; a string of 60,000 bytes whose text is six times that)',
  (SELECT concat_ws(' ', pg_column_size(j.input_data #> '{}') > 262144, pg_column_size(j.input_data -> 4999) > 262144,
            pg_column_size(j.input_data -> 5999) > 262144, pg_column_size(j.input_data -> 6999) > 262144,
            pg_column_size(j.output_data -> 'k 0f8b2c4d-1111-4222-8333-00000008840d.png') > 262144,
            pg_column_size(j.output_data #> ARRAY['k 0f8b2c4d-1111-4222-8333-00000008840d.png', 'we"ird.key \ $x [0] 0f8b2c4d-1111-4222-8333-00000008840e.png']) > 262144,
            pg_column_size(j.output_data #> ARRAY['k 0f8b2c4d-1111-4222-8333-00000008840d.png', 'we"ird.key \ $x [0] 0f8b2c4d-1111-4222-8333-00000008840e.png', '0']) > 262144,
            pg_column_size(j.output_data #> '{wide,w069000}') > 262144,
            (SELECT count(*) FROM jsonb_object_keys(j.output_data -> 'wide')),
            pg_column_size(j.output_data -> 'ctl') < 262144, octet_length((j.output_data -> 'ctl')::text) > 360000,
            pg_column_size(j.metadata #> '{}') > 262144)
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088329')
  || ' ' || (SELECT count(*)::text FROM jobs AS j, jsonb_object_keys(j.held_objects) WHERE j.id = '00000000-0000-4000-8000-00000008832a'),
  't t t t t t t t 70001 t t t 140001');
CREATE TEMP TABLE big_texts AS
SELECT j.id, t.too_large, t.texts,
       public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.held_output_data, j.held_completion_fields, j.held_objects,
         j.restricted_output_data, j.metadata, j.server_output, j.video_assembly_recovery, j.submission_context], ARRAY[j.cover_url, j.title]) AS names
  FROM jobs AS j, LATERAL public.file_names_texts('jobs', ARRAY[j.id], 67108864) AS t
 WHERE j.id IN ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-00000008832a');
SELECT pg_temp.assert_eq('texts_match_named_file_tokens: values read member by member, every name and only those (23 and 6)',
  (SELECT string_agg(right(b.id::text, 2) || ' ' || b.too_large::text || ' ' || (public.named_file_tokens('{}'::jsonb[], b.texts) = b.names)::text
                     || ' ' || cardinality(b.names)::text, ', ' ORDER BY b.id) FROM big_texts AS b),
  '29 false true 23, 2a false true 6');
SELECT pg_temp.assert_eq('(the name an escape makes is one of them; no piece but a string of its own is over 1572864 bytes)',
  (SELECT ('01234567-1111-4222-8333-00000008840b.png' = ANY (b.names))::text FROM big_texts AS b WHERE b.id = '00000000-0000-4000-8000-000000088329')
  || ' ' || (SELECT bool_and(octet_length(piece) <= 1572864 OR piece ~ '^"[^"]*"$')::text
               FROM big_texts AS b, unnest(b.texts) AS c, unnest(string_to_array(c, E'\n')) AS piece),
  'true true');
-- Read in slices, they answer the same pieces, in order.
CREATE TEMP TABLE big_slice_runs AS
SELECT c.id, z.size, s.*
  FROM big_texts AS c CROSS JOIN (VALUES (200000::bigint), (1000000000000)) AS z(size)
 CROSS JOIN LATERAL pg_temp.slices('jobs', c.id, 67108864, z.size) AS s;
SELECT pg_temp.assert_eq('slices_equal_whole, member by member: the slices of 200000 bytes, joined, are the whole read; one slice of more than the row is the whole read',
  (SELECT string_agg(right(x.id::text, 2) || ' ' || x.size, ', ') FROM (
     SELECT r.id, r.size,
            (SELECT string_agg(array_to_string(q.texts, E'\n'), E'\n' ORDER BY q.call) FROM big_slice_runs AS q
              WHERE q.id = r.id AND q.size = r.size AND cardinality(q.texts) > 0) AS sliced,
            (SELECT array_to_string(b.texts, E'\n') FROM big_texts AS b WHERE b.id = r.id) AS whole
       FROM (SELECT DISTINCT id, size FROM big_slice_runs) AS r) AS x
    WHERE x.sliced IS DISTINCT FROM x.whole),
  NULL);
SELECT pg_temp.assert_eq('(many calls at 200000 bytes, none too large, each starting where the last ended; no answer over a slice and one more piece)',
  (SELECT (min(n) FILTER (WHERE size = 200000) > 5)::text || ' ' || max(n) FILTER (WHERE size > 200000)::text
     FROM (SELECT id, size, count(*) AS n FROM big_slice_runs GROUP BY id, size) AS c)
  || ' ' || (SELECT count(*) FILTER (WHERE too_large)::text FROM big_slice_runs)
  || ' ' || (SELECT count(*)::text FROM big_slice_runs AS a
               LEFT JOIN big_slice_runs AS b ON b.id = a.id AND b.size = a.size AND b.call = a.call + 1
              WHERE (b.call IS NOT NULL AND (a.next_from IS NULL OR b.from_offset <> a.next_from OR a.next_from <= a.from_offset))
                 OR (b.call IS NULL AND a.next_from IS NOT NULL))
  || ' ' || (SELECT bool_and((SELECT coalesce(sum(octet_length(c) + 1), 0) FROM unnest(r.texts) AS c) < 200000 + 1572864 + 2)::text
               FROM big_slice_runs AS r WHERE r.size = 200000 AND r.id = '00000000-0000-4000-8000-00000008832a'),
  'true 1 0 0 true');
DELETE FROM public.file_names_unread WHERE row_id IN ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-00000008832a');
-- whole_call_bounded: a call that reads several rows whole returns under
-- 8388608 bytes of text in all. Four rows stored small: two of a few bytes,
-- one whose text is 18 MB (three megabytes of control characters, six bytes
-- of text each), one of a few bytes after it. The row that does not fit what
-- the call may still return comes back not read (no texts, not too large, to
-- be read from 0), its text never made; the row after it is read all the
-- same; and the one not read is then read on its own, in slices.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088331', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089401.png"}'),
  ('00000000-0000-4000-8000-000000088332', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089402.png"}'),
  ('00000000-0000-4000-8000-000000088333', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_array(repeat(chr(1), 1000000), repeat(chr(1), 1000000) || ' 0f8b2c4d-1111-4222-8333-000000089403.png', repeat(chr(1), 1000000))),
  ('00000000-0000-4000-8000-000000088334', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089404.png"}');
SELECT pg_temp.assert_eq('(the third row is stored in under 262144 bytes, a small row to its reader, and its text is 18 MB)',
  (SELECT (pg_column_size(j.output_data) < 262144)::text || ' ' || (octet_length(j.output_data::text) > 18000000)::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088333'),
  'true true');
SELECT pg_temp.assert_eq('whole_call_bounded: the row that does not fit under 8388608 bytes comes back not read; the rows before it and the row after it are read',
  (SELECT string_agg(right(t.row_id::text, 2) || ':' || CASE WHEN t.texts IS NULL THEN 'not read' ELSE cardinality(public.named_file_tokens('{}'::jsonb[], t.texts))::text || ' name' END
                     || ' large=' || t.too_large::text || ' from=' || coalesce(t.next_from::text, '-') || ' v=' || (t.version = j.xmin::text)::text, ', ' ORDER BY t.row_id)
          || ' | ' || sum(coalesce((SELECT sum(octet_length(c)) FROM unnest(t.texts) AS c), 0))::text
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088334', '00000000-0000-4000-8000-000000088333',
                                                 '00000000-0000-4000-8000-000000088331', '00000000-0000-4000-8000-000000088332']::uuid[], 67108864) AS t
     JOIN jobs AS j ON j.id = t.row_id),
  '31:1 name large=false from=- v=true, 32:1 name large=false from=- v=true, 33:not read large=false from=0 v=true, 34:1 name large=false from=- v=true | 141');
SELECT pg_temp.assert_eq('asked alone and whole, the row that does not fit is not read either; in slices from 0 it is (two calls: a piece is never split), its name with it',
  (SELECT CASE WHEN t.texts IS NULL THEN 'not read' ELSE 'read' END || ' large=' || t.too_large::text || ' from=' || coalesce(t.next_from::text, '-')
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088333'::uuid], 67108864) AS t)
  || ' | ' || (SELECT count(*)::text || ' ' || bool_or(x.too_large)::text || ' '
                      || array_to_string(public.named_file_tokens('{}'::jsonb[], ARRAY(SELECT c FROM pg_temp.slices('jobs', '00000000-0000-4000-8000-000000088333', 67108864, 8388608) AS y, unnest(y.texts) AS c)), ',')
                 FROM pg_temp.slices('jobs', '00000000-0000-4000-8000-000000088333', 67108864, 8388608) AS x),
  'not read large=false from=0 | 2 false 0f8b2c4d-1111-4222-8333-000000089403.png');
-- The text that does not fit is never made by the whole call: the walk is
-- handed what the call may still return as its text budget. The first of the
-- three strings fits it (6 MB of text) and is rendered; the second might not,
-- is measured, 1 MiB at a time, and refused; the third is never reached. What
-- the call charges is that: one string rendered, one measure.
SELECT pg_temp.assert_eq('whole_call_bounded: under what the whole call may still return, the first string is rendered and the second refused by its measure, never rendered',
  (SELECT t.too_large::text || ' ' || (t.work - (4 * pg_column_size(d.doc)
                                                + (16384 + 3 * 1536 + 5120 - 2 * 512) + 24 * (6 * 1000000 + 3)
                                                + (16384 + 3 * 512 + 5120) + 24 * (6 * pg_column_size(d.doc -> 1) + 16)))::text
     FROM (SELECT j.output_data #> '{}' AS doc FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088333' OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 8388607 - 94) AS t),
  'true 0');
-- A row whose text would fit, after rows that have used most of what the call
-- may return, comes back not read too; the row after it, smaller, is read.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088337', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_array(repeat('a', 5000000))),
  ('00000000-0000-4000-8000-000000088338', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_array(repeat('b', 5000000))),
  ('00000000-0000-4000-8000-000000088339', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089409.png"}');
SELECT pg_temp.assert_eq('two rows of 5 MB of text each and a small one: the first is read, the second does not fit what is left and is not read, the third is read; under 8388608 bytes in all',
  (SELECT string_agg(right(t.row_id::text, 2) || ':' || CASE WHEN t.texts IS NULL THEN 'not read from=' || t.next_from::text ELSE 'read' END, ', ' ORDER BY t.row_id)
          || ' | ' || (sum(coalesce((SELECT sum(octet_length(c) + 1) FROM unnest(t.texts) AS c WHERE c IS NOT NULL), 0)) < 8388608)::text
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088339', '00000000-0000-4000-8000-000000088338',
                                                 '00000000-0000-4000-8000-000000088337']::uuid[], 67108864) AS t),
  '37:read, 38:not read from=0, 39:read | true');
SELECT pg_temp.assert_eq('(when the budget a row does not fit is the cap itself, the row is too large, in a whole call as in any; the row after it is read)',
  (SELECT string_agg(right(t.row_id::text, 2) || ':' || t.too_large::text || '/' || coalesce(t.next_from::text, '-') || '/' || (t.texts IS NULL)::text, ' ' ORDER BY t.row_id)
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088333', '00000000-0000-4000-8000-000000088334']::uuid[], 1000) AS t),
  '33:true/-/true 34:false/-/false');
-- Nor does a whole call go on reading rows once those it has read have
-- charged 2 GiB of work between them: a row of 400,000 empty arrays (2.5 GiB
-- of work, within its own budget) is read, and the row after it is not.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088335', '00000000-0000-4000-8000-000000088301', 'completed', (SELECT jsonb_agg('[]'::jsonb) FROM generate_series(1, 400000))),
  ('00000000-0000-4000-8000-000000088336', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089406.png"}');
SELECT pg_temp.assert_eq('whole_call_bounded, its work: the row that charges more than 2 GiB is read to its end (1.2 MB of text), the row after it comes back not read; alone, that one is read',
  (SELECT string_agg(right(t.row_id::text, 2) || ':' || CASE WHEN t.texts IS NULL THEN 'not read' ELSE (SELECT sum(octet_length(c) + 1) FROM unnest(t.texts) AS c WHERE c IS NOT NULL)::text END
                     || ' large=' || t.too_large::text || ' from=' || coalesce(t.next_from::text, '-'), ', ' ORDER BY t.row_id)
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088336', '00000000-0000-4000-8000-000000088335']::uuid[], 67108864) AS t)
  || ' | ' || (SELECT array_to_string(public.named_file_tokens('{}'::jsonb[], t.texts), ',') || ' from=' || coalesce(t.next_from::text, '-')
                 FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088336'::uuid], 67108864) AS t),
  '35:1200000 large=false from=-, 36:not read large=false from=0 | 0f8b2c4d-1111-4222-8333-000000089406.png from=-');
SELECT pg_temp.assert_eq('(that row''s walk charges between 2 GiB and its own budget)',
  (SELECT (t.work > 2147483648 AND t.work < 2147483648 + 512::bigint * pg_column_size(d.doc))::text || ' ' || t.too_large::text
     FROM (SELECT j.output_data #> '{}' AS doc FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088335' OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 67108864) AS t),
  'true false');
DELETE FROM jobs WHERE id IN ('00000000-0000-4000-8000-000000088331', '00000000-0000-4000-8000-000000088332', '00000000-0000-4000-8000-000000088333',
                              '00000000-0000-4000-8000-000000088334', '00000000-0000-4000-8000-000000088335', '00000000-0000-4000-8000-000000088336',
                              '00000000-0000-4000-8000-000000088337', '00000000-0000-4000-8000-000000088338', '00000000-0000-4000-8000-000000088339');
DELETE FROM public.file_names_unread WHERE row_id IN ('00000000-0000-4000-8000-000000088331', '00000000-0000-4000-8000-000000088332', '00000000-0000-4000-8000-000000088333',
                              '00000000-0000-4000-8000-000000088334', '00000000-0000-4000-8000-000000088335', '00000000-0000-4000-8000-000000088336',
                              '00000000-0000-4000-8000-000000088337', '00000000-0000-4000-8000-000000088338', '00000000-0000-4000-8000-000000088339');
-- A row over the stored ceiling (2097152 bytes) is never cast, whatever cap
-- is asked: its text could be tens of times that.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-0000000883a7', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('blob', pg_temp.noise(100000, 'ceiling')));
SELECT pg_temp.assert_eq('(the fixture is over the ceiling, stored)',
  (SELECT (pg_column_size(j.metadata) > 2097152)::text FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883a7'), 'true');
SELECT pg_temp.assert_eq('a row stored over the ceiling: too_large, no texts, even under a cap it would fit',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a7'::uuid], 1073741824) AS t),
  'true <none>');
-- "Never cast" as the database counts it: reading the texts of a row over the
-- ceiling, or of a column whose bytes as stored pass the cap, fetches none of
-- its stored value (the TOAST table's blocks), while a cast does.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088316', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'precheck')));
SELECT pg_temp.assert_eq('(its column is stored past 64 KiB, outside the row)',
  (SELECT (pg_column_size(j.metadata) > 65536)::text FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088316'), 'true');
CREATE FUNCTION pg_temp.toast_fetched() RETURNS bigint LANGUAGE sql AS $$
  SELECT pg_stat_get_xact_blocks_fetched((SELECT reltoastrelid FROM pg_class WHERE oid = 'public.jobs'::regclass))
$$;
CREATE TEMP TABLE toast_reads (ord serial, step text, fetched bigint);
INSERT INTO toast_reads (step, fetched) VALUES ('start', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('a column stored past the cap (here 64 KiB of 128): too_large, no texts',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-000000088316'::uuid], 65536) AS t),
  'true <none>');
INSERT INTO toast_reads (step, fetched) VALUES ('precheck', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('a row over the ceiling, any cap: too_large, no texts',
  (SELECT t.too_large::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a7'::uuid], 1073741824) AS t),
  'true');
INSERT INTO toast_reads (step, fetched) VALUES ('ceiling', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('(control: casting the same columns does fetch their stored value)',
  (SELECT (sum(octet_length(j.metadata::text)) > 0)::text FROM jobs AS j
    WHERE j.id IN ('00000000-0000-4000-8000-000000088316', '00000000-0000-4000-8000-0000000883a7')),
  'true');
INSERT INTO toast_reads (step, fetched) VALUES ('control', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('neither was read: no TOAST block fetched for them; the control fetched some',
  (SELECT string_agg(r.step || '+' || r.read::text, ' ' ORDER BY r.ord)
     FROM (SELECT ord, step, fetched - lag(fetched) OVER (ORDER BY ord) > 0 AS read FROM toast_reads) AS r WHERE r.ord > 1),
  'precheck+false ceiling+false control+true');
DO $$ BEGIN
  PERFORM public.file_names_texts('assets', ARRAY[gen_random_uuid()], 1);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was read]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_texts refuses an unknown place';
END $$;

-- ---------------------------------------------------------------------------
-- 5. The record.
-- ---------------------------------------------------------------------------
-- record_skips_stale_version: read, then a write of a column the trigger does
-- not watch (the queue entry unchanged: only the version tells), then the
-- record of what was read.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883a8', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a8.png"}');
CREATE TEMP TABLE read_a8 AS
SELECT t.version, t.texts, pg_temp.queued_at('jobs', t.row_id) AS queued_at
  FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a8'::uuid], 1048576) AS t;
UPDATE public.file_names_unread SET claimed_until = now() + interval '10 minutes', claimed_large = true
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-0000000883a8';
SAVEPOINT write_a8;
UPDATE jobs SET progress = 40 WHERE id = '00000000-0000-4000-8000-0000000883a8';
RELEASE SAVEPOINT write_a8;
SELECT pg_temp.assert_eq('(the write made a new version; the queue entry is unchanged)',
  (SELECT (j.xmin::text <> r.version)::text || ' ' || (pg_temp.queued_at('jobs', j.id) = r.queued_at)::text
     FROM jobs AS j, read_a8 AS r WHERE j.id = '00000000-0000-4000-8000-0000000883a8'),
  'true true');
SELECT pg_temp.assert_eq('record_skips_stale_version: the version alone answers stale',
  (SELECT pg_temp.record1('jobs', '00000000-0000-4000-8000-0000000883a8', r.version, r.queued_at,
     to_jsonb(public.named_file_tokens('{}'::jsonb[], r.texts)), false) FROM read_a8 AS r),
  'stale');
SELECT pg_temp.assert_eq('nothing stored; still queued, and a stale record lets go of the large slot but keeps its lease',
  (SELECT pg_temp.state('jobs', u.row_id) || ' large=' || u.claimed_large::text || ' leased=' || (u.claimed_until > now())::text
     FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-0000000883a8'),
  'no stored, unread large=false leased=true');
-- A write of a watched column queues the row again, so the entry read is
-- stale too.
CREATE TEMP TABLE read_a8b AS
SELECT t.version, t.texts, pg_temp.queued_at('jobs', t.row_id) AS queued_at
  FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883a8'::uuid], 1048576) AS t;
SAVEPOINT write_a8b;
UPDATE jobs SET output_data = '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883a8-v2.png"}'
 WHERE id = '00000000-0000-4000-8000-0000000883a8';
RELEASE SAVEPOINT write_a8b;
SELECT pg_temp.assert_eq('a write of output_data since the read: stale, nothing stored',
  (SELECT pg_temp.record1('jobs', '00000000-0000-4000-8000-0000000883a8', r.version, r.queued_at,
     to_jsonb(public.named_file_tokens('{}'::jsonb[], r.texts)), false) || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a8')
     FROM read_a8b AS r),
  'stale / no stored, unread');
SELECT pg_temp.assert_eq('the entry read before the write, recorded with the new version, is stale too (the queue entry moved)',
  (SELECT pg_temp.record1('jobs', j.id, j.xmin::text, r.queued_at, '[]', false) FROM jobs AS j, read_a8b AS r
    WHERE j.id = '00000000-0000-4000-8000-0000000883a8'),
  'stale');
SELECT pg_temp.assert_eq('read again, it is stored',
  pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a8'), 'stored');

-- Names are stored lower-cased, once each, sorted.
INSERT INTO jobs (id, user_id, status) VALUES
  ('00000000-0000-4000-8000-0000000883a9', '00000000-0000-4000-8000-000000088301', 'completed');
SELECT pg_temp.assert_eq('names stored lower-cased, distinct, sorted, empty ones dropped',
  (SELECT pg_temp.record1('jobs', j.id, j.xmin::text, pg_temp.queued_at('jobs', j.id), '["B.PNG", "a.png", "b.png", ""]', false)
          || ' ' || pg_temp.state('jobs', j.id) FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883a9'),
  'stored stored {a.png,b.png}, no unread');

-- record_in_flight_outcome: an entry left on a job that is in flight (the
-- queueing of every settled row racing a retry, say).
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883aa', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883aa.png"}');
CREATE TEMP TABLE read_aa AS
SELECT t.version, t.texts, pg_temp.queued_at('jobs', t.row_id) AS queued_at
  FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-0000000883aa'::uuid], 1048576) AS t;
UPDATE jobs SET status = 'processing' WHERE id = '00000000-0000-4000-8000-0000000883aa';
INSERT INTO public.file_names_unread (place, row_id, queued_at) SELECT 'jobs', '00000000-0000-4000-8000-0000000883aa', r.queued_at FROM read_aa AS r;
SELECT pg_temp.assert_eq('record_in_flight_outcome: in_flight, the entry dropped, nothing stored',
  (SELECT pg_temp.record1('jobs', '00000000-0000-4000-8000-0000000883aa', r.version, r.queued_at,
     to_jsonb(public.named_file_tokens('{}'::jsonb[], r.texts)), false) || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883aa')
     FROM read_aa AS r),
  'in_flight / no stored, no unread');
INSERT INTO public.file_names_unread (place, row_id) VALUES ('workflow_executions', '00000000-0000-4000-8000-0000000883b2');
SELECT pg_temp.assert_eq('a running run''s entry: in_flight, dropped',
  (SELECT pg_temp.record1('workflow_executions', we.id, we.xmin::text, pg_temp.queued_at('workflow_executions', we.id), '[]', false)
          || ' / ' || pg_temp.state('workflow_executions', we.id)
     FROM workflow_executions AS we WHERE we.id = '00000000-0000-4000-8000-0000000883b2'),
  'in_flight / no stored, no unread');

-- record_gone_outcome.
INSERT INTO public.file_names_unread (place, row_id) VALUES ('jobs', '00000000-0000-4000-8000-000000088390');
SELECT pg_temp.assert_eq('record_gone_outcome: gone, the entry dropped',
  pg_temp.record1('jobs', '00000000-0000-4000-8000-000000088390', NULL, pg_temp.queued_at('jobs', '00000000-0000-4000-8000-000000088390'), '[]', false)
  || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-000000088390'),
  'gone / no stored, no unread');

-- record_too_large_keeps_entry.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883ab', '00000000-0000-4000-8000-000000088301', 'completed', '{}');
UPDATE public.file_names_unread SET claimed_until = now() + interval '10 minutes', claimed_large = true, attempts = 1
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-0000000883ab';
SELECT pg_temp.assert_eq('record_too_large_keeps_entry: too_large',
  (SELECT pg_temp.record1('jobs', j.id, j.xmin::text, pg_temp.queued_at('jobs', j.id), NULL, true)
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-0000000883ab'),
  'too_large');
SELECT pg_temp.assert_eq('the entry kept, marked, unclaimed; nothing stored',
  (SELECT pg_temp.state('jobs', u.row_id) || ' ' || coalesce(u.claimed_until::text, 'unclaimed') || ' large=' || u.claimed_large::text
     FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-0000000883ab'),
  'no stored, unread too_large unclaimed large=false');
SELECT pg_temp.assert_eq('a too-large entry is never handed out',
  (SELECT count(*)::text FROM public.file_names_unread_page('jobs', 1000, 1) AS p WHERE p.row_id = '00000000-0000-4000-8000-0000000883ab'),
  '0');
UPDATE public.file_names_unread SET claimed_until = NULL, claimed_large = false, attempts = 0 WHERE NOT too_large;

-- Several entries in one call, each answered, in id order.
INSERT INTO jobs (id, user_id, status) VALUES
  ('00000000-0000-4000-8000-0000000883ac', '00000000-0000-4000-8000-000000088301', 'completed');
SELECT pg_temp.assert_eq('one call, several entries: each answered',
  (SELECT string_agg(r.row_id::text || '=' || r.outcome, ', ' ORDER BY r.row_id)
     FROM public.file_names_record('jobs', jsonb_build_array(
       jsonb_build_object('row_id', '00000000-0000-4000-8000-0000000883ac', 'version', (SELECT xmin::text FROM jobs WHERE id = '00000000-0000-4000-8000-0000000883ac'),
                          'queued_at', pg_temp.queued_at('jobs', '00000000-0000-4000-8000-0000000883ac'), 'names', '["x.png"]'::jsonb, 'too_large', false),
       jsonb_build_object('row_id', '00000000-0000-4000-8000-000000088391', 'version', NULL, 'queued_at', now(), 'names', '[]'::jsonb, 'too_large', false),
       jsonb_build_object('row_id', '00000000-0000-4000-8000-0000000883a2', 'version', 'x', 'queued_at', now(), 'names', '[]'::jsonb, 'too_large', false)
     )) AS r),
  '00000000-0000-4000-8000-000000088391=gone, 00000000-0000-4000-8000-0000000883a2=in_flight, 00000000-0000-4000-8000-0000000883ac=stored');
-- A version may be null (a row that was gone when it was paged): with the
-- row there, that is stale. A too-large entry needs no names: omitted or
-- empty.
INSERT INTO jobs (id, user_id, status) VALUES
  ('00000000-0000-4000-8000-000000088314', '00000000-0000-4000-8000-000000088301', 'completed'),
  ('00000000-0000-4000-8000-000000088315', '00000000-0000-4000-8000-000000088301', 'completed');
SELECT pg_temp.assert_eq('a null version for a row that exists: stale, nothing stored',
  pg_temp.record1('jobs', '00000000-0000-4000-8000-000000088314', NULL, pg_temp.queued_at('jobs', '00000000-0000-4000-8000-000000088314'), '[]', false)
  || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-000000088314'),
  'stale / no stored, unread');
SELECT pg_temp.assert_eq('too large with its names omitted, and with them empty: too_large',
  (SELECT string_agg(right(r.row_id::text, 2) || '=' || r.outcome, ', ' ORDER BY r.row_id)
     FROM public.file_names_record('jobs', jsonb_build_array(
       jsonb_build_object('row_id', '00000000-0000-4000-8000-000000088314', 'version', (SELECT xmin::text FROM jobs WHERE id = '00000000-0000-4000-8000-000000088314'),
                          'queued_at', pg_temp.queued_at('jobs', '00000000-0000-4000-8000-000000088314'), 'too_large', true),
       jsonb_build_object('row_id', '00000000-0000-4000-8000-000000088315', 'version', (SELECT xmin::text FROM jobs WHERE id = '00000000-0000-4000-8000-000000088315'),
                          'queued_at', pg_temp.queued_at('jobs', '00000000-0000-4000-8000-000000088315'), 'names', '[]'::jsonb, 'too_large', true))) AS r),
  '14=too_large, 15=too_large');
DO $$ BEGIN
  PERFORM public.file_names_record('jobs', jsonb_build_array(jsonb_build_object(
    'row_id', '00000000-0000-4000-8000-0000000883ab', 'version', 'x', 'queued_at', now(), 'too_large', false)));
  RAISE EXCEPTION 'ASSERT FAIL [an entry with no names was recorded]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  an entry that is not too large must carry its names';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_record('assets', '[]');
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was recorded]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_record refuses an unknown place';
END $$;

-- ---------------------------------------------------------------------------
-- 6. The queue.
-- ---------------------------------------------------------------------------
-- page_claims_once.
INSERT INTO app_runs (id, app_id, runner_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883d4', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'completed', '{"a": 1}');
INSERT INTO app_runs (id, app_id, runner_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883d5', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'completed', '{"b": 1}');
INSERT INTO app_runs (id, app_id, runner_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883d6', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'completed', '{"c": 1}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-0000000883d4', '00000000-0000-4000-8000-0000000883d5', '00000000-0000-4000-8000-0000000883d6']::uuid[]);
CREATE TEMP TABLE pages (call int, row_id uuid, queued_at timestamptz, stored_bytes bigint, attempts int, version text, large boolean);
INSERT INTO pages SELECT 1, p.* FROM public.file_names_unread_page('app_runs', 2, 600) AS p;
INSERT INTO pages SELECT 2, p.* FROM public.file_names_unread_page('app_runs', 2, 600) AS p;
INSERT INTO pages SELECT 3, p.* FROM public.file_names_unread_page('app_runs', 2, 600) AS p;
SELECT pg_temp.assert_eq('page_claims_once: the oldest two, then the third, then none; each tried once',
  (SELECT string_agg(call::text || ':' || right(row_id::text, 2) || '@' || attempts::text, ' ' ORDER BY call, queued_at) FROM pages),
  '1:d4@1 1:d5@1 2:d6@1');
SELECT pg_temp.assert_eq('each claimed for the lease, as a small row; the queue order and stored size returned',
  (SELECT string_agg(DISTINCT (u.claimed_until = now() + interval '600 seconds')::text || ' large=' || u.claimed_large::text
                     || ' q=' || (u.queued_at = p.queued_at)::text || ' size=' || (p.stored_bytes = pg_column_size(ar.node_states) + coalesce(pg_column_size(ar.input_values), 0))::text, ',')
     FROM pages AS p JOIN public.file_names_unread AS u ON u.place = 'app_runs' AND u.row_id = p.row_id JOIN app_runs AS ar ON ar.id = p.row_id),
  'true large=false q=true size=true');
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second'
 WHERE place = 'app_runs' AND row_id = '00000000-0000-4000-8000-0000000883d5';
INSERT INTO pages SELECT 4, p.* FROM public.file_names_unread_page('app_runs', 5, 600) AS p;
SELECT pg_temp.assert_eq('a lease run out: handed out again, tried twice',
  (SELECT string_agg(right(row_id::text, 2) || '@' || attempts::text, ' ') FROM pages WHERE call = 4), 'd5@2');
DO $$ BEGIN
  PERFORM public.file_names_unread_page('assets', 1, 1);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was paged]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_unread_page refuses an unknown place';
END $$;

-- The one-large-row check reads the claims after the lock is held: the
-- lock is taken in a statement of its own, and the live-claim check comes in
-- a later one (a single statement would see a snapshot from before the lock).
SELECT pg_temp.assert_eq('the large-row lock and the live-claim check are separate statements, the lock first',
  (SELECT (prosrc ~ 'v_locked := pg_try_advisory_xact_lock\(hashtext\(''file_names_large''\)\);')::text
          || ' ' || (position('pg_try_advisory_xact_lock' IN prosrc) < position('u.claimed_large AND u.claimed_until > now()' IN prosrc))::text
          || ' ' || (substring(prosrc FROM position('pg_try_advisory_xact_lock' IN prosrc) FOR position('u.claimed_large AND u.claimed_until > now()' IN prosrc) - position('pg_try_advisory_xact_lock' IN prosrc)) ~ ';')::text
     FROM pg_proc WHERE oid = 'public.file_names_unread_page(text, integer, integer)'::regprocedure),
  'true true true');

-- page_returns_version: the version a page returns is the row's, and guards a
-- record made from it alone (a row over the ceiling is recorded too large
-- without being read).
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000883ad', '00000000-0000-4000-8000-000000088301', 'completed', '{"x": 1}');
INSERT INTO public.file_names_unread (place, row_id) VALUES ('jobs', '00000000-0000-4000-8000-000000088392');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-0000000883ad', '00000000-0000-4000-8000-000000088392']::uuid[]);
INSERT INTO pages SELECT 5, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('page_returns_version: the row''s xmin; a gone row, no version and no size',
  (SELECT string_agg(right(p.row_id::text, 2) || '=' || CASE WHEN p.version IS NULL THEN 'none' ELSE (p.version = j.xmin::text)::text END
                     || ' size0=' || (p.stored_bytes = 0)::text, ' ' ORDER BY p.row_id)
     FROM pages AS p LEFT JOIN jobs AS j ON j.id = p.row_id WHERE p.call = 5),
  '92=none size0=true ad=true size0=false');
SELECT pg_temp.assert_eq('too large recorded with the page''s version: accepted',
  (SELECT pg_temp.record1('jobs', p.row_id, p.version, p.queued_at, NULL, true) FROM pages AS p
    WHERE p.call = 5 AND p.row_id = '00000000-0000-4000-8000-0000000883ad'),
  'too_large');
SAVEPOINT write_ad;
UPDATE jobs SET progress = 5 WHERE id = '00000000-0000-4000-8000-0000000883ad';
RELEASE SAVEPOINT write_ad;
SELECT pg_temp.assert_eq('after a write since the page (a new version, the same queue entry), the same record is stale',
  (SELECT (j.xmin::text <> p.version)::text || ' ' || pg_temp.record1('jobs', p.row_id, p.version, p.queued_at, NULL, true)
     FROM pages AS p JOIN jobs AS j ON j.id = p.row_id WHERE p.call = 5 AND p.row_id = '00000000-0000-4000-8000-0000000883ad'),
  'true stale');
SELECT pg_temp.assert_eq('the gone row, recorded with no version: gone',
  (SELECT pg_temp.record1('jobs', p.row_id, p.version, p.queued_at, '[]', false) FROM pages AS p
    WHERE p.call = 5 AND p.row_id = '00000000-0000-4000-8000-000000088392'),
  'gone');

-- one_large_row_at_a_time: three large rows in two places, and a small one.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-0000000883ae', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'l1')));
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-0000000883af', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'l2')));
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883b4', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'l3')));
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088310', '00000000-0000-4000-8000-000000088301', 'completed', '{"small": true}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-0000000883ae', '00000000-0000-4000-8000-0000000883af',
                                 '00000000-0000-4000-8000-0000000883b4', '00000000-0000-4000-8000-000000088310']::uuid[]);
SELECT pg_temp.assert_eq('(the three large rows are 64 KiB or more stored, under the ceiling; the small one is not)',
  (SELECT string_agg(x, ' ') FROM (
     SELECT (pg_column_size(j.metadata) BETWEEN 65536 AND 2097152)::text AS x FROM jobs AS j
      WHERE j.id IN ('00000000-0000-4000-8000-0000000883ae', '00000000-0000-4000-8000-0000000883af')
     UNION ALL SELECT (pg_column_size(we.node_states) BETWEEN 65536 AND 2097152)::text FROM workflow_executions AS we
      WHERE we.id = '00000000-0000-4000-8000-0000000883b4'
     UNION ALL SELECT (pg_column_size(j.output_data) < 65536)::text FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088310') AS s),
  'true true true true');
INSERT INTO pages SELECT 6, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('the first page hands out the oldest large row, claimed as large, and the small one',
  (SELECT string_agg(right(p.row_id::text, 2) || ' large=' || u.claimed_large::text || ' big=' || (p.stored_bytes >= 65536)::text, ', ' ORDER BY p.row_id)
     FROM pages AS p JOIN public.file_names_unread AS u ON u.place = 'jobs' AND u.row_id = p.row_id WHERE p.call = 6),
  '10 large=false big=false, ae large=true big=true');
SELECT pg_temp.assert_eq('the page says which row it handed out large: the one claimed large, which its reader reads in slices',
  (SELECT string_agg(right(p.row_id::text, 2) || '=' || p.large::text, ', ' ORDER BY p.row_id) FROM pages AS p WHERE p.call = 6),
  '10=false, ae=true');
INSERT INTO pages SELECT 7, p.* FROM public.file_names_unread_page('workflow_executions', 10, 600) AS p;
INSERT INTO pages SELECT 8, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('while it is claimed, no other large row is handed out, in any place',
  (SELECT count(*)::text FROM pages WHERE call IN (7, 8)), '0');
SELECT pg_temp.assert_eq('it is recorded (too large, here)',
  (SELECT pg_temp.record1('jobs', p.row_id, p.version, p.queued_at, NULL, true) FROM pages AS p
    WHERE p.call = 6 AND p.row_id = '00000000-0000-4000-8000-0000000883ae'),
  'too_large');
INSERT INTO pages SELECT 9, p.* FROM public.file_names_unread_page('workflow_executions', 10, 600) AS p;
SELECT pg_temp.assert_eq('after the record, the next call hands out another',
  (SELECT string_agg(right(row_id::text, 2), ',') FROM pages WHERE call = 9), 'b4');
INSERT INTO pages SELECT 10, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('and that one holds the slot',
  (SELECT count(*)::text FROM pages WHERE call = 10), '0');
SELECT pg_temp.defer1('workflow_executions', '00000000-0000-4000-8000-0000000883b4');
INSERT INTO pages SELECT 11, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('after a defer, the next call hands out another',
  (SELECT string_agg(right(row_id::text, 2), ',') FROM pages WHERE call = 11), 'af');
-- A large claim whose lease ran out holds nothing.
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second'
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-0000000883af';
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second'
 WHERE place = 'workflow_executions' AND row_id = '00000000-0000-4000-8000-0000000883b4';
INSERT INTO pages SELECT 12, p.* FROM public.file_names_unread_page('workflow_executions', 10, 600) AS p;
SELECT pg_temp.assert_eq('a large claim whose lease ran out holds nothing: the deferred one, its wait over, is handed out',
  (SELECT string_agg(right(row_id::text, 2) || '@' || attempts::text, ',') FROM pages WHERE call = 12), 'b4@2');

-- defer_backs_off_never_too_large: 2^attempts minutes, at most 6 hours.
UPDATE public.file_names_unread SET attempts = 3, claimed_large = true WHERE place = 'workflow_executions' AND row_id = '00000000-0000-4000-8000-0000000883b4';
SELECT pg_temp.defer1('workflow_executions', '00000000-0000-4000-8000-0000000883b4');
SELECT pg_temp.assert_eq('defer_backs_off_never_too_large: attempt 3 waits 8 minutes, lets go of the large slot, is never too large',
  (SELECT (u.claimed_until - now())::text || ' large=' || u.claimed_large::text || ' too_large=' || u.too_large::text || ' attempts=' || u.attempts::text
     FROM public.file_names_unread AS u WHERE u.place = 'workflow_executions' AND u.row_id = '00000000-0000-4000-8000-0000000883b4'),
  '00:08:00 large=false too_large=false attempts=3');
UPDATE public.file_names_unread SET attempts = 20 WHERE place = 'workflow_executions' AND row_id = '00000000-0000-4000-8000-0000000883b4';
SELECT pg_temp.defer1('workflow_executions', '00000000-0000-4000-8000-0000000883b4');
SELECT pg_temp.assert_eq('attempt 20 waits 6 hours',
  (SELECT (u.claimed_until - now())::text || ' too_large=' || u.too_large::text
     FROM public.file_names_unread AS u WHERE u.place = 'workflow_executions' AND u.row_id = '00000000-0000-4000-8000-0000000883b4'),
  '06:00:00 too_large=false');
UPDATE public.file_names_unread SET attempts = 5000 WHERE place = 'workflow_executions' AND row_id = '00000000-0000-4000-8000-0000000883b4';
SELECT pg_temp.defer1('workflow_executions', '00000000-0000-4000-8000-0000000883b4');
SELECT pg_temp.assert_eq('attempt 5000 waits 6 hours (no overflow)',
  (SELECT (u.claimed_until - now())::text FROM public.file_names_unread AS u
    WHERE u.place = 'workflow_executions' AND u.row_id = '00000000-0000-4000-8000-0000000883b4'),
  '06:00:00');
SELECT pg_temp.assert_eq('a deferred row is not handed out while it waits',
  (SELECT count(*)::text FROM public.file_names_unread_page('workflow_executions', 10, 600)), '0');
SELECT pg_temp.assert_eq('defer touches only the rows of its place it names',
  (SELECT count(*)::text FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-000000088310'
      AND u.claimed_until = now() + interval '600 seconds'),
  '1');
DO $$ BEGIN
  PERFORM public.file_names_defer('assets', ARRAY[gen_random_uuid()], ARRAY[now()], ARRAY[1]);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was deferred]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_defer refuses an unknown place';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_defer('jobs', ARRAY[gen_random_uuid(), gen_random_uuid()], ARRAY[now(), now()], ARRAY[1]);
  RAISE EXCEPTION 'ASSERT FAIL [rows were deferred without their attempts]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_defer refuses rows and attempts of different lengths';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_defer('jobs', ARRAY[gen_random_uuid(), gen_random_uuid()], ARRAY[now()], ARRAY[1, 1]);
  RAISE EXCEPTION 'ASSERT FAIL [rows were deferred without their queue times]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_defer refuses rows and queue times of different lengths';
END $$;
SELECT pg_temp.assert_eq('(the earlier back-offs, by the row alone and by its attempts alone, are gone: one signature)',
  (SELECT string_agg(p.oid::regprocedure::text, ', ') FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'file_names_defer'),
  'file_names_defer(text,uuid[],timestamp with time zone[],integer[])');

-- own_claim_only: a claim is known by its queue time and the attempts it
-- counted, together. A process whose lease ran out, and whose row another
-- process has claimed since, can neither back that claim off nor renew it.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088326', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'r1')));
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088327', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'r2')));
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088328', '00000000-0000-4000-8000-000000088301', 'completed', '{"small": true}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088326', '00000000-0000-4000-8000-000000088327',
                                 '00000000-0000-4000-8000-000000088328']::uuid[]);
CREATE TEMP TABLE claims AS SELECT 'first'::text AS claim, p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('(a first process is handed the older large row and the small one, each tried once)',
  (SELECT string_agg(right(c.row_id::text, 2) || '@' || c.attempts::text || ' large=' || u.claimed_large::text, ', ' ORDER BY c.row_id)
     FROM claims AS c JOIN public.file_names_unread AS u ON u.place = 'jobs' AND u.row_id = c.row_id),
  '26@1 large=true, 28@1 large=false');
CREATE FUNCTION pg_temp.claim_of(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((u.claimed_until - now())::text, 'unclaimed') || ' large=' || u.claimed_large::text || ' attempts=' || u.attempts::text
           || CASE WHEN u.too_large THEN ' too_large' ELSE '' END
    FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = p_id
$$;
-- The claim without its lease (a lease a renewal sets runs from the clock, not
-- from this transaction's frozen now()).
CREATE FUNCTION pg_temp.claim_state(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT 'large=' || u.claimed_large::text || ' attempts=' || u.attempts::text || CASE WHEN u.too_large THEN ' too_large' ELSE '' END
    FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = p_id
$$;
-- A renewal by the claim the page answered: 'false', or 'true lease=<lease>'
-- when the lease it set runs `p_lease` seconds from the clock during the call
-- (or the lease it did set).
CREATE FUNCTION pg_temp.renew(p_claim text, p_id uuid, p_lease integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_t0 timestamptz; v_t1 timestamptz; v_renewed boolean; v_until timestamptz;
BEGIN
  v_t0 := clock_timestamp();
  SELECT public.file_names_renew_claim('jobs', c.row_id, c.queued_at, c.attempts, p_lease) INTO v_renewed
    FROM claims AS c WHERE c.claim = p_claim AND c.row_id = p_id;
  v_t1 := clock_timestamp();
  IF v_renewed IS NOT TRUE THEN RETURN coalesce(v_renewed::text, '<no claim>'); END IF;
  SELECT u.claimed_until INTO v_until FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = p_id;
  RETURN 'true ' || CASE WHEN v_until BETWEEN v_t0 + make_interval(secs => p_lease) AND v_t1 + make_interval(secs => p_lease)
                         THEN 'lease=' || p_lease::text ELSE 'lease ends ' || (v_until - v_t1)::text || ' after the call' END;
END $$;
-- renew_claim: a read that outlasts its lease starts the lease again.
UPDATE public.file_names_unread SET claimed_until = clock_timestamp() + interval '10 minutes' WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('renew_claim: a live claim''s lease starts again from the clock, and a large claim stays large',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088326', 900) || ' ' || pg_temp.claim_state('00000000-0000-4000-8000-000000088326'),
  'true lease=900 large=true attempts=1');
-- renew_by_the_clock: a lease that ran out after this transaction began (by
-- the clock, not by its frozen now()) is not renewed: a renewal made late in a
-- transaction that began before the lease ended would otherwise make two large
-- claims live.
CREATE TEMP TABLE lease_before AS
  SELECT u.claimed_until FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_sleep(0.01);
UPDATE public.file_names_unread SET claimed_until = now() + (clock_timestamp() - now()) / 2 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('renew_by_the_clock: a lease over by the clock, though not by the transaction''s start, is not renewed',
  (SELECT (u.claimed_until > now() AND u.claimed_until < clock_timestamp())::text FROM public.file_names_unread AS u
    WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-000000088326')
  || ' ' || pg_temp.renew('first', '00000000-0000-4000-8000-000000088326', 900),
  'true false');
UPDATE public.file_names_unread SET claimed_until = (SELECT b.claimed_until FROM lease_before AS b)
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
-- The renewal takes the large-row lock in a statement of its own (waiting for
-- it: only a page's or an upgrade's short call holds it), then checks the
-- lease in a later one, which sees every large claim made before the lock.
SELECT pg_temp.assert_eq('the renewal waits for the large-row lock in a statement of its own, then checks the lease by the clock',
  (SELECT (prosrc ~ 'PERFORM pg_advisory_xact_lock\(hashtext\(''file_names_large''\)\);')::text
          || ' ' || (position('pg_advisory_xact_lock' IN prosrc) < position('l.claimed_until > clock_timestamp()' IN prosrc))::text
          || ' ' || (substring(prosrc FROM position('pg_advisory_xact_lock' IN prosrc) FOR position('l.claimed_until > clock_timestamp()' IN prosrc) - position('pg_advisory_xact_lock' IN prosrc)) ~ ';')::text
          || ' ' || (prosrc !~ 'now\(\)')::text
     FROM pg_proc WHERE oid = 'public.file_names_renew_claim(text, uuid, timestamptz, integer, integer)'::regprocedure),
  'true true true true');
SELECT pg_temp.assert_eq('a renewed large claim keeps the one large slot: no other large row is handed out, in any place',
  (SELECT count(*)::text FROM public.file_names_unread_page('jobs', 10, 600))
  || ' ' || (SELECT count(*)::text FROM public.file_names_unread_page('workflow_executions', 10, 600))
  || ' ' || (SELECT count(*)::text FROM public.file_names_unread AS u WHERE u.claimed_large),
  '0 0 1');
SELECT pg_temp.assert_eq('a renewal with another queue time, or other attempts, renews nothing',
  (SELECT public.file_names_renew_claim('jobs', c.row_id, c.queued_at + interval '1 microsecond', c.attempts, 60)::text
          || ' ' || public.file_names_renew_claim('jobs', c.row_id, c.queued_at, c.attempts + 1, 60)::text
          || ' ' || public.file_names_renew_claim('jobs', c.row_id, c.queued_at, c.attempts - 1, 60)::text
     FROM claims AS c WHERE c.row_id = '00000000-0000-4000-8000-000000088326')
  || ' ' || (SELECT (u.claimed_until = b.claimed_until)::text FROM public.file_names_unread AS u, lease_before AS b
              WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-000000088326')
  || ' ' || pg_temp.claim_state('00000000-0000-4000-8000-000000088326'),
  'false false false true large=true attempts=1');
-- expired_claim_not_renewed: a claim whose lease has run out is no claim. The
-- first process's lease on the large job runs out; a second process is then
-- handed a large row in another place; the first's renewal must answer false,
-- or two large claims would be live.
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second' WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
UPDATE workflow_executions SET node_states = node_states WHERE id = '00000000-0000-4000-8000-0000000883b4';
INSERT INTO claims SELECT 'elsewhere', p.* FROM public.file_names_unread_page('workflow_executions', 10, 600) AS p;
SELECT pg_temp.assert_eq('(its lease over, the first process''s claim no longer holds the large slot: a second process is handed a large row in another place)',
  (SELECT string_agg(right(c.row_id::text, 2) || '@' || c.attempts::text || ' large=' || u.claimed_large::text, ', ')
     FROM claims AS c JOIN public.file_names_unread AS u ON u.place = 'workflow_executions' AND u.row_id = c.row_id WHERE c.claim = 'elsewhere'),
  'b4@1 large=true');
SELECT pg_temp.assert_eq('expired_claim_not_renewed: the first process''s renewal answers false, its entry stays as it was, and one large claim is live: the second''s',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088326', 900)
  || ' ' || (SELECT 'over=' || (u.claimed_until < now())::text || ' large=' || u.claimed_large::text || ' attempts=' || u.attempts::text
               FROM public.file_names_unread AS u WHERE u.place = 'jobs' AND u.row_id = '00000000-0000-4000-8000-000000088326')
  || ' ' || (SELECT string_agg(u.place || ':' || right(u.row_id::text, 2), ',') FROM public.file_names_unread AS u WHERE u.claimed_large AND u.claimed_until > now()),
  'false over=true large=true attempts=1 workflow_executions:b4');
UPDATE public.file_names_unread SET claimed_until = now() WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('(nor is it renewed at the very moment its lease ends)',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088326', 900), 'false');
-- (The second process is done with that row: the queue is the three jobs again.)
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088326', '00000000-0000-4000-8000-000000088327',
                                 '00000000-0000-4000-8000-000000088328']::uuid[]);
-- The first process's lease has run out, and a second process claims the row.
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second' WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
INSERT INTO claims SELECT 'second', p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('(its lease over, the row is claimed again by a second process: the same queue time, one more attempt)',
  (SELECT string_agg(c.claim || '@' || c.attempts::text, ' ' ORDER BY c.attempts) || ' ' || count(DISTINCT c.queued_at)::text
     FROM claims AS c WHERE c.row_id = '00000000-0000-4000-8000-000000088326'),
  'first@1 second@2 1');
SELECT public.file_names_defer('jobs', ARRAY[c.row_id], ARRAY[c.queued_at], ARRAY[c.attempts]) FROM claims AS c
 WHERE c.claim = 'first' AND c.row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('own_claim_only: the first process backs nothing off and renews nothing: the second''s claim stands as it was',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088326', 900) || ' ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088326'),
  'false 00:10:00 large=true attempts=2');
SELECT pg_temp.assert_eq('the second process renews its own claim',
  pg_temp.renew('second', '00000000-0000-4000-8000-000000088326', 1200) || ' ' || pg_temp.claim_state('00000000-0000-4000-8000-000000088326'),
  'true lease=1200 large=true attempts=2');
SELECT public.file_names_defer('jobs', ARRAY[c.row_id], ARRAY[c.queued_at], ARRAY[c.attempts]) FROM claims AS c
 WHERE c.claim = 'second' AND c.row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('and backs its own claim off (4 minutes after two attempts, the large slot let go)',
  pg_temp.claim_of('00000000-0000-4000-8000-000000088326'), '00:04:00 large=false attempts=2');
SELECT public.file_names_defer('jobs', x.ids,
         ARRAY(SELECT pg_temp.queued_at('jobs', t.id) FROM unnest(x.ids) WITH ORDINALITY AS t(id, o) ORDER BY t.o), ARRAY[1, 7, 0])
  FROM (SELECT ARRAY['00000000-0000-4000-8000-000000088328', '00000000-0000-4000-8000-000000088326',
                     '00000000-0000-4000-8000-000000088327']::uuid[] AS ids) AS x;
SELECT pg_temp.assert_eq('a back-off of several rows defers each whose attempts are its own, and no other',
  pg_temp.claim_of('00000000-0000-4000-8000-000000088328') || ' | ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088326')
  || ' | ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088327'),
  '00:02:00 large=false attempts=1 | 00:04:00 large=false attempts=2 | 00:01:00 large=false attempts=0');
-- What a renewal answers false to: an entry not claimed, one too large, one a
-- watched write queued again, one that is gone.
UPDATE public.file_names_unread SET claimed_until = NULL WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088328';
SELECT pg_temp.assert_eq('an entry that is not claimed is not renewed',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088328', 900) || ' ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088328'),
  'false unclaimed large=false attempts=1');
UPDATE public.file_names_unread SET claimed_until = clock_timestamp() + interval '10 minutes', too_large = true WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088328';
SELECT pg_temp.assert_eq('nor one that is too large',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088328', 900) || ' ' || pg_temp.claim_state('00000000-0000-4000-8000-000000088328'),
  'false large=false attempts=1 too_large');
UPDATE public.file_names_unread SET too_large = false WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088328';
SELECT pg_temp.assert_eq('(claimed and not too large, it is)',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088328', 900) || ' ' || pg_temp.claim_state('00000000-0000-4000-8000-000000088328'),
  'true lease=900 large=false attempts=1');
UPDATE jobs SET output_data = output_data WHERE id = '00000000-0000-4000-8000-000000088328';
SELECT pg_temp.assert_eq('after a watched write queued the row again (a new queue time, unclaimed, untried), the old claim renews nothing',
  pg_temp.renew('first', '00000000-0000-4000-8000-000000088328', 900) || ' ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088328')
  || ' ' || (SELECT (u.queued_at > c.queued_at)::text FROM claims AS c JOIN public.file_names_unread AS u ON u.place = 'jobs' AND u.row_id = c.row_id
              WHERE c.claim = 'first' AND c.row_id = '00000000-0000-4000-8000-000000088328'),
  'false unclaimed large=false attempts=0 true');
UPDATE public.file_names_unread SET claimed_until = now() + interval '1 minute' WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088326';
SELECT pg_temp.assert_eq('after the row is recorded (its entry gone), the claim renews nothing',
  (SELECT pg_temp.record1('jobs', c.row_id, c.version, c.queued_at, '[]', false) FROM claims AS c
    WHERE c.claim = 'second' AND c.row_id = '00000000-0000-4000-8000-000000088326')
  || ' ' || pg_temp.renew('second', '00000000-0000-4000-8000-000000088326', 900)
  || ' ' || pg_temp.state('jobs', '00000000-0000-4000-8000-000000088326'),
  'stored false stored {}, no unread');
-- stale_back_off_after_requeue: a write queues a row again and counts its
-- attempts from 0, so two claims of one row can both be its first attempt.
-- They differ by their queue time, and a back-off needs both: process A claims
-- the row, a write queues it again, process B claims it (its first attempt
-- again), and A's back-off, late, changes nothing of B's claim.
UPDATE public.file_names_unread SET claimed_until = NULL WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088327';
DELETE FROM claims;
INSERT INTO claims SELECT 'a', p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
UPDATE jobs SET metadata = metadata WHERE id = '00000000-0000-4000-8000-000000088327';
INSERT INTO claims SELECT 'b', p.* FROM public.file_names_unread_page('jobs', 10, 600) AS p;
SELECT pg_temp.assert_eq('(A claimed the large row, a write queued it again, B claimed it: both at a first attempt, under two queue times)',
  (SELECT string_agg(c.claim || '@' || c.attempts::text, ' ' ORDER BY c.claim) || ' ' || count(DISTINCT c.queued_at)::text
     FROM claims AS c WHERE c.row_id = '00000000-0000-4000-8000-000000088327')
  || ' | ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088327'),
  'a@1 b@1 2 | 00:10:00 large=true attempts=1');
SELECT public.file_names_defer('jobs', ARRAY[c.row_id], ARRAY[c.queued_at], ARRAY[c.attempts]) FROM claims AS c
 WHERE c.claim = 'a' AND c.row_id = '00000000-0000-4000-8000-000000088327';
SELECT pg_temp.assert_eq('stale_back_off_after_requeue: A''s back-off changes nothing of B''s claim (its lease, its large slot), and A''s renewal renews nothing',
  pg_temp.claim_of('00000000-0000-4000-8000-000000088327') || ' ' || pg_temp.renew('a', '00000000-0000-4000-8000-000000088327', 900)
  || ' ' || pg_temp.claim_of('00000000-0000-4000-8000-000000088327')
  || ' ' || (SELECT count(*)::text FROM public.file_names_unread AS u WHERE u.claimed_large AND u.claimed_until > now()),
  '00:10:00 large=true attempts=1 false 00:10:00 large=true attempts=1 1');
SELECT public.file_names_defer('jobs', ARRAY[c.row_id], ARRAY[c.queued_at], ARRAY[c.attempts]) FROM claims AS c
 WHERE c.claim = 'b' AND c.row_id = '00000000-0000-4000-8000-000000088327';
SELECT pg_temp.assert_eq('(B''s own back-off, with its queue time and its attempts, works: 2 minutes, the large slot let go)',
  pg_temp.claim_of('00000000-0000-4000-8000-000000088327'), '00:02:00 large=false attempts=1');
-- defer_counts: a back-off answers how many rows it backed off, so its caller
-- can tell a claim that was no longer its own.
SELECT pg_temp.assert_eq('defer_counts: a back-off answers the rows it backed off; one whose claim is not the caller''s counts nothing',
  (SELECT public.file_names_defer('jobs', ARRAY[c.row_id, c.row_id], ARRAY[c.queued_at, c.queued_at - interval '1 second'], ARRAY[c.attempts, c.attempts])::text
     FROM claims AS c WHERE c.claim = 'b' AND c.row_id = '00000000-0000-4000-8000-000000088327')
  || ' ' || (SELECT public.file_names_defer('jobs', ARRAY[c.row_id], ARRAY[c.queued_at], ARRAY[c.attempts + 1])::text
               FROM claims AS c WHERE c.claim = 'b' AND c.row_id = '00000000-0000-4000-8000-000000088327')
  || ' ' || public.file_names_defer('jobs', '{}', '{}', '{}')::text,
  '1 0 0');

-- not_read_takes_the_large_slot: a row a whole read did not read (stored
-- small, its text more than the call could still return) is then read in
-- slices, as a large row is, so it first takes the one large slot:
-- `file_names_claim_large` makes the caller's small claim the large one, under
-- the page's lock, only while that claim stands and no other large claim is
-- live. Refused for a slot taken, the row is let go (unclaimed, its attempts
-- as they were) and marked to be read as large (`large_text`): from then on
-- the page hands it out only as a large row, in queue order with the others.
-- One session here: the processes are the claims each was handed.
CREATE TEMP TABLE lane (who text, place text, row_id uuid, queued_at timestamptz, stored_bytes bigint, attempts int, version text, large boolean);
-- A page claimed by `p_who`: its rows in queue order, each marked when handed out large.
CREATE FUNCTION pg_temp.page_as(p_who text, p_place text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  INSERT INTO lane SELECT p_who, p_place, p.* FROM public.file_names_unread_page(p_place, 10, 600) AS p;
  SELECT string_agg(right(l.row_id::text, 2) || CASE WHEN l.large THEN ' large' ELSE '' END, ', ' ORDER BY l.queued_at)
    INTO v FROM lane AS l WHERE l.who = p_who AND l.place = p_place;
  RETURN coalesce(v, 'none');
END $$;
-- The upgrade of the claim `p_who` was handed: 'false', or 'true' when the
-- large claim's lease runs `p_lease` seconds from the clock during the call.
CREATE FUNCTION pg_temp.upgrade(p_who text, p_id uuid, p_lease integer DEFAULT 600) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c record; v_t0 timestamptz; v_t1 timestamptz; v_won boolean; v_until timestamptz;
BEGIN
  SELECT * INTO c FROM lane AS l WHERE l.who = p_who AND l.row_id = p_id;
  v_t0 := clock_timestamp();
  v_won := public.file_names_claim_large(c.place, c.row_id, c.queued_at, c.attempts, p_lease);
  v_t1 := clock_timestamp();
  IF v_won IS NOT TRUE THEN RETURN coalesce(v_won::text, '<null>'); END IF;
  SELECT u.claimed_until INTO v_until FROM public.file_names_unread AS u WHERE u.place = c.place AND u.row_id = c.row_id;
  RETURN 'true' || CASE WHEN v_until BETWEEN v_t0 + make_interval(secs => p_lease) AND v_t1 + make_interval(secs => p_lease)
                        THEN '' ELSE ' (lease ends ' || (v_until - v_t1)::text || ' after the call)' END;
END $$;
-- A queue entry in words, its claim judged by the clock.
CREATE FUNCTION pg_temp.entry(p_place text, p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT CASE WHEN u.claimed_until IS NULL THEN 'unclaimed' WHEN u.claimed_until > clock_timestamp() THEN 'claimed' ELSE 'lapsed' END
                          || ' large=' || u.claimed_large::text || ' large_text=' || u.large_text::text || ' attempts=' || u.attempts::text
                          || CASE WHEN u.too_large THEN ' too_large' ELSE '' END
                     FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = p_id), 'no entry')
$$;
-- The live large claims, of every place.
CREATE FUNCTION pg_temp.live_large() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(u.row_id::text, 2), ',' ORDER BY u.row_id), 'none')
    FROM public.file_names_unread AS u WHERE u.claimed_large AND u.claimed_until > clock_timestamp()
$$;
-- Records one row of a lane by its claim (names none, or too large).
CREATE FUNCTION pg_temp.record_lane(p_who text, p_id uuid, p_too_large boolean) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.record1(l.place, l.row_id, l.version, l.queued_at, '[]', p_too_large) FROM lane AS l WHERE l.who = p_who AND l.row_id = p_id
$$;
CREATE FUNCTION pg_temp.defer_lane(p_who text, p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT public.file_names_defer(l.place, ARRAY[l.row_id], ARRAY[l.queued_at], ARRAY[l.attempts])::text FROM lane AS l WHERE l.who = p_who AND l.row_id = p_id
$$;
-- No other large claim is live (each test above let its own go).
UPDATE public.file_names_unread SET claimed_large = false WHERE claimed_large;
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088340', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 40}'),
  ('00000000-0000-4000-8000-000000088341', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 41}'),
  ('00000000-0000-4000-8000-000000088342', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 42}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088340', '00000000-0000-4000-8000-000000088341',
                                 '00000000-0000-4000-8000-000000088342']::uuid[]);
SELECT pg_temp.assert_eq('(process a is handed three small rows)', pg_temp.page_as('a', 'jobs'), '40, 41, 42');
SELECT pg_temp.assert_eq('claim_large: a live small claim takes the one large slot: large for the lease from the call''s clock, marked to be read as large, its queue time and attempts as they were',
  pg_temp.upgrade('a', '00000000-0000-4000-8000-000000088341') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088341')
  || ' ' || (SELECT (u.queued_at = l.queued_at)::text FROM lane AS l JOIN public.file_names_unread AS u ON u.place = l.place AND u.row_id = l.row_id
              WHERE l.who = 'a' AND l.row_id = '00000000-0000-4000-8000-000000088341'),
  'true claimed large=true large_text=true attempts=1 true');
SELECT pg_temp.assert_eq('the same claim asked again holds the slot already (its own large claim is no other''s): granted again, the lease from the clock',
  pg_temp.upgrade('a', '00000000-0000-4000-8000-000000088341', 900) || ' ' || pg_temp.live_large(),
  'true 41');
SELECT pg_temp.assert_eq('upgrade then upgrade: a second claim is refused while the first holds the slot; it is let go, marked to be read as large, its attempts as they were (a claim is never counted back)',
  pg_temp.upgrade('a', '00000000-0000-4000-8000-000000088342') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088342')
  || ' ' || pg_temp.live_large(),
  'false unclaimed large=false large_text=true attempts=1 41');
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088343', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'nr1')));
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-000000088350', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'nr2')));
SELECT pg_temp.assert_eq('upgrade then page: while the upgraded claim holds the slot, no page hands out a large row in any place, nor the row let go (only ever as large)',
  pg_temp.page_as('b', 'jobs') || ' | ' || pg_temp.page_as('b', 'workflow_executions') || ' | ' || pg_temp.live_large(),
  'none | none | 41');
SELECT pg_temp.assert_eq('the record of the upgraded row frees the slot: the next page hands out the row let go, as large (the oldest first), one attempt more; the stored-large row waits',
  pg_temp.record_lane('a', '00000000-0000-4000-8000-000000088341', false)
  || ' ' || pg_temp.page_as('c', 'jobs') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088342'),
  'stored 42 large claimed large=true large_text=true attempts=2');
SELECT pg_temp.assert_eq('a back-off frees it too (one row backed off): the next page hands out the stored-large row',
  pg_temp.defer_lane('c', '00000000-0000-4000-8000-000000088342') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088342')
  || ' | ' || pg_temp.page_as('d', 'jobs'),
  '1 claimed large=false large_text=true attempts=2 | 43 large');
SELECT pg_temp.assert_eq('page then upgrade: while a page''s large row holds the slot, an upgrade is refused; the row is let go, to be read as large',
  pg_temp.upgrade('a', '00000000-0000-4000-8000-000000088340') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088340')
  || ' ' || pg_temp.live_large(),
  'false unclaimed large=false large_text=true attempts=1 43');
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second'
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088343';
SELECT pg_temp.assert_eq('a large claim whose lease ran out holds nothing: the row let go is handed out, as large, ahead of the stored-large row queued after it',
  pg_temp.page_as('e', 'jobs') || ' ' || pg_temp.live_large(),
  '40 large 40');
SELECT pg_temp.assert_eq('recorded too large, the row let go frees the slot',
  pg_temp.record_lane('e', '00000000-0000-4000-8000-000000088340', true) || ' ' || pg_temp.live_large(),
  'too_large none');
-- What cannot upgrade: a claim by another queue time or other attempts, one
-- whose lease ran out (by the clock), one queued again by a write, one too
-- large, one whose entry is gone. None takes the slot.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088344', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 44}'),
  ('00000000-0000-4000-8000-000000088345', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 45}'),
  ('00000000-0000-4000-8000-000000088346', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 46}'),
  ('00000000-0000-4000-8000-000000088347', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 47}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088344', '00000000-0000-4000-8000-000000088345',
                                 '00000000-0000-4000-8000-000000088346', '00000000-0000-4000-8000-000000088347']::uuid[]);
SELECT pg_temp.assert_eq('(process g is handed four small rows)', pg_temp.page_as('g', 'jobs'), '44, 45, 46, 47');
SELECT pg_temp.assert_eq('claim_large by another queue time, or other attempts: false, the entry as it was (not even marked)',
  (SELECT public.file_names_claim_large('jobs', l.row_id, l.queued_at + interval '1 microsecond', l.attempts, 600)::text
          || ' ' || public.file_names_claim_large('jobs', l.row_id, l.queued_at, l.attempts + 1, 600)::text
          || ' ' || public.file_names_claim_large('jobs', l.row_id, l.queued_at, l.attempts - 1, 600)::text
     FROM lane AS l WHERE l.who = 'g' AND l.row_id = '00000000-0000-4000-8000-000000088344')
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088344') || ' ' || pg_temp.live_large(),
  'false false false claimed large=false large_text=false attempts=1 none');
SELECT pg_sleep(0.01);
UPDATE public.file_names_unread SET claimed_until = now() + (clock_timestamp() - now()) / 2
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088344';
SELECT pg_temp.assert_eq('a claim whose lease ran out by the clock (though not by the transaction''s start) cannot upgrade: the slot stays free; the row, still the same queueing, is marked to be read as large',
  pg_temp.upgrade('g', '00000000-0000-4000-8000-000000088344') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088344')
  || ' ' || pg_temp.live_large(),
  'false lapsed large=false large_text=true attempts=1 none');
UPDATE public.file_names_unread SET claimed_until = now() - interval '1 second'
 WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088344';
SELECT pg_temp.assert_eq('a row marked to be read as large is handed out as large even with no row large as stored beside it (the head''s test reads the mark)',
  pg_temp.page_as('h', 'jobs') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088344'),
  '44 large claimed large=true large_text=true attempts=2');
UPDATE jobs SET output_data = '{"n": 44, "w": 1}' WHERE id = '00000000-0000-4000-8000-000000088344';
SELECT pg_temp.assert_eq('a write queues it anew: the mark gone (its new text may fit), the slot let go',
  pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088344') || ' ' || pg_temp.live_large(),
  'unclaimed large=false large_text=false attempts=0 none');
UPDATE jobs SET output_data = '{"n": 45, "w": 1}' WHERE id = '00000000-0000-4000-8000-000000088345';
UPDATE public.file_names_unread SET too_large = true WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088346';
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-000000088347';
SELECT pg_temp.assert_eq('a claim from before a write queued the row again, one too large, one whose row is gone: none upgrades, none is changed',
  pg_temp.upgrade('g', '00000000-0000-4000-8000-000000088345') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088345')
  || ' | ' || pg_temp.upgrade('g', '00000000-0000-4000-8000-000000088346') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088346')
  || ' | ' || pg_temp.upgrade('g', '00000000-0000-4000-8000-000000088347') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088347')
  || ' | ' || pg_temp.live_large(),
  'false unclaimed large=false large_text=false attempts=0 | false claimed large=false large_text=false attempts=1 too_large | false no entry | none');
-- The whole flow: a row a whole read did not read (stored small, 18 MB as
-- text, as whole_call_bounded's) takes the slot, is read in slices under it,
-- and its record lets the slot go.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088348', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089448.png"}'),
  ('00000000-0000-4000-8000-00000008834a', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_array(repeat(chr(1), 1000000), repeat(chr(1), 1000000) || ' 0f8b2c4d-1111-4222-8333-00000008944a.png', repeat(chr(1), 1000000))),
  ('00000000-0000-4000-8000-000000088349', '00000000-0000-4000-8000-000000088301', 'completed', '{"u": "0f8b2c4d-1111-4222-8333-000000089449.png"}');
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088348', '00000000-0000-4000-8000-00000008834a',
                                 '00000000-0000-4000-8000-000000088349']::uuid[]);
SELECT pg_temp.assert_eq('(process i is handed the three rows small: the 18 MB one is small as stored)', pg_temp.page_as('i', 'jobs'), '48, 4a, 49');
SELECT pg_temp.assert_eq('not_read_takes_the_large_slot: not read by the whole call, the row takes the slot, is read in slices, recorded with its name, and the slot is free again',
  (SELECT string_agg(right(t.row_id::text, 2), ',' ORDER BY t.row_id)
     FROM public.file_names_texts('jobs', ARRAY(SELECT l.row_id FROM lane AS l WHERE l.who = 'i' ORDER BY l.queued_at), 67108864) AS t
    WHERE t.texts IS NULL AND NOT t.too_large AND t.next_from = 0)
  || ' ' || pg_temp.upgrade('i', '00000000-0000-4000-8000-00000008834a') || ' ' || pg_temp.live_large()
  || ' ' || (WITH s AS MATERIALIZED (SELECT * FROM pg_temp.slices('jobs', '00000000-0000-4000-8000-00000008834a', 67108864, 8388608))
             SELECT pg_temp.record1('jobs', l.row_id, (SELECT min(s.version) FROM s), l.queued_at,
                                    to_jsonb(public.named_file_tokens('{}'::jsonb[], ARRAY(SELECT c FROM s, unnest(s.texts) AS c))), false)
               FROM lane AS l WHERE l.who = 'i' AND l.row_id = '00000000-0000-4000-8000-00000008834a')
  || ' ' || pg_temp.state('jobs', '00000000-0000-4000-8000-00000008834a') || ' ' || pg_temp.live_large(),
  '4a true 4a stored stored {0f8b2c4d-1111-4222-8333-00000008944a.png}, no unread none');
SELECT pg_temp.assert_eq('the upgrade takes the large-row lock in a statement of its own, never waiting, before it looks for a live large claim (by the clock for its own)',
  (SELECT (prosrc ~ 'v_locked := pg_try_advisory_xact_lock\(hashtext\(''file_names_large''\)\);')::text
          || ' ' || (position('pg_try_advisory_xact_lock' IN prosrc) < position('o.claimed_large AND o.claimed_until > now()' IN prosrc))::text
          || ' ' || (substring(prosrc FROM position('pg_try_advisory_xact_lock' IN prosrc) FOR position('o.claimed_large AND o.claimed_until > now()' IN prosrc) - position('pg_try_advisory_xact_lock' IN prosrc)) ~ ';')::text
          || ' ' || (prosrc ~ 'l.claimed_until > clock_timestamp\(\)')::text
          || ' ' || (prosrc !~ 'pg_advisory_xact_lock\(')::text
     FROM pg_proc WHERE oid = 'public.file_names_claim_large(text, uuid, timestamptz, integer, integer)'::regprocedure),
  'true true true true true');
DO $$ BEGIN
  PERFORM public.file_names_claim_large('assets', gen_random_uuid(), now(), 1, 600);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was upgraded]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_claim_large refuses an unknown place';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_claim_large('jobs', gen_random_uuid(), now(), 1, 0);
  RAISE EXCEPTION 'ASSERT FAIL [a lease of nothing was upgraded]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_claim_large refuses a lease under a second';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_renew_claim('assets', gen_random_uuid(), now(), 1, 600);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was renewed]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_renew_claim refuses an unknown place';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_renew_claim('jobs', gen_random_uuid(), now(), 1, 0);
  RAISE EXCEPTION 'ASSERT FAIL [a lease of nothing was renewed]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_renew_claim refuses a lease under a second';
END $$;

-- ---------------------------------------------------------------------------
-- 6b. A stopping process hands its claims back (890; once, 893).
-- ---------------------------------------------------------------------------
-- release_own_claims: a process that stops mid-read lets go of the claims it
-- still holds, by the queue time and the attempts each page returned, so that
-- another process takes them at once instead of waiting out the lease. A
-- released row is unclaimed and no longer the large claim; its attempts stay
-- as they were (the next claim counts one more), its mark to be read as large
-- stays, nothing is recorded and nothing is backed off.
-- Releases the claims `p_who` was handed for `p_ids`: how many it let go.
CREATE FUNCTION pg_temp.release_lane(p_who text, p_ids uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT public.file_names_release(min(l.place), array_agg(l.row_id ORDER BY l.row_id), array_agg(l.queued_at ORDER BY l.row_id),
                                   array_agg(l.attempts ORDER BY l.row_id))::text
    FROM lane AS l WHERE l.who = p_who AND l.row_id = ANY (p_ids)
$$;
UPDATE public.file_names_unread SET claimed_large = false WHERE claimed_large;
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'rel1')));
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088355', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 55}'),
  ('00000000-0000-4000-8000-000000088356', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 56}');
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088357', '00000000-0000-4000-8000-000000088301', 'completed', jsonb_build_object('blob', pg_temp.noise(4000, 'rel2')));
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088358', '00000000-0000-4000-8000-000000088301', 'completed', '{"n": 58}');
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-000000088359', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'rel3')));
SELECT pg_temp.only_unread(ARRAY['00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355',
                                 '00000000-0000-4000-8000-000000088356', '00000000-0000-4000-8000-000000088357',
                                 '00000000-0000-4000-8000-000000088358', '00000000-0000-4000-8000-000000088359']::uuid[]);
SELECT pg_temp.assert_eq('(process r1 is handed the oldest large job and the three small ones; the slot is its own: no large run is handed out)',
  pg_temp.page_as('r1', 'jobs') || ' | ' || pg_temp.page_as('r0', 'workflow_executions') || ' | ' || pg_temp.live_large(),
  '54 large, 55, 56, 58 | none | 54');
SELECT pg_temp.assert_eq('release_by_another_token: another queue time, or other attempts, releases nothing; the claim stays as it was',
  (SELECT public.file_names_release('jobs', ARRAY[l.row_id], ARRAY[l.queued_at + interval '1 microsecond'], ARRAY[l.attempts])::text
          || ' ' || public.file_names_release('jobs', ARRAY[l.row_id], ARRAY[l.queued_at], ARRAY[l.attempts + 1])::text
          || ' ' || public.file_names_release('jobs', ARRAY[l.row_id], ARRAY[l.queued_at], ARRAY[l.attempts - 1])::text
          || ' ' || public.file_names_release('workflow_executions', ARRAY[l.row_id], ARRAY[l.queued_at], ARRAY[l.attempts])::text
     FROM lane AS l WHERE l.who = 'r1' AND l.row_id = '00000000-0000-4000-8000-000000088354')
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088354') || ' ' || pg_temp.live_large(),
  '0 0 0 0 claimed large=true large_text=false attempts=1 54');
SELECT pg_temp.assert_eq('release_own_claims: the large claim and a small one let go (two released), unclaimed, their attempts as they were; a claim not named stays; nothing recorded',
  pg_temp.release_lane('r1', ARRAY['00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088354')
  || ' | ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088355')
  || ' | ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088356')
  || ' | ' || pg_temp.state('jobs', '00000000-0000-4000-8000-000000088354') || ' | ' || pg_temp.live_large(),
  '2 unclaimed large=false large_text=false attempts=1 | unclaimed large=false large_text=false attempts=1'
  || ' | claimed large=false large_text=false attempts=1 | no stored, unread | none');
-- 893: only a row still claimed is released, so the same claims released
-- again (one after the other, the first release done) let go of nothing.
SELECT pg_temp.assert_eq('release_once: the same claims released again release nothing; the rows stay as the first release left them',
  pg_temp.release_lane('r1', ARRAY['00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088354')
  || ' | ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088355') || ' | ' || pg_temp.live_large(),
  '0 unclaimed large=false large_text=false attempts=1 | unclaimed large=false large_text=false attempts=1 | none');
SELECT pg_temp.assert_eq('release_frees_the_slot: the next page of another place hands out its large row at once',
  pg_temp.page_as('r2', 'workflow_executions') || ' ' || pg_temp.live_large(),
  '59 large 59');
SELECT pg_temp.assert_eq('that one released too, the next page hands the released rows out again at once (the large one in its lane), each claimed one attempt more',
  pg_temp.release_lane('r2', ARRAY['00000000-0000-4000-8000-000000088359']::uuid[]) || ' ' || pg_temp.page_as('r3', 'jobs')
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088354') || ' | ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088355'),
  '1 54 large, 55 claimed large=true large_text=false attempts=2 | claimed large=false large_text=false attempts=2');
SELECT pg_temp.assert_eq('a stale release (the claim r1 held before the rows were handed out again) changes nothing of the new claims',
  pg_temp.release_lane('r1', ARRAY['00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088354') || ' | ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088355')
  || ' | ' || pg_temp.live_large(),
  '0 claimed large=true large_text=false attempts=2 | claimed large=false large_text=false attempts=2 | 54');
-- An upgraded claim (a row a whole read did not read, holding the slot) is
-- released the same way, and keeps its mark to be read as large.
SELECT pg_temp.assert_eq('release_upgraded_claim: the slot freed, the upgrade takes it; released, it is let go, still marked to be read as large, the slot free',
  pg_temp.release_lane('r3', ARRAY['00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355']::uuid[])
  || ' ' || pg_temp.upgrade('r1', '00000000-0000-4000-8000-000000088358') || ' ' || pg_temp.live_large()
  || ' ' || pg_temp.release_lane('r1', ARRAY['00000000-0000-4000-8000-000000088358']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088358') || ' ' || pg_temp.live_large(),
  '2 true 58 1 unclaimed large=false large_text=true attempts=1 none');
-- What a release leaves alone: a claim from before a write queued the row
-- again (another process has claimed it since, at the same attempt), and a
-- row too large.
UPDATE jobs SET output_data = '{"n": 56, "w": 1}' WHERE id = '00000000-0000-4000-8000-000000088356';
SELECT pg_temp.assert_eq('(a write queued 56 again; process r4 is handed it under its new queue time, at the same attempt, beside the released 54 and 55)',
  pg_temp.page_as('r4', 'jobs') || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088356'),
  '54 large, 55, 56 claimed large=false large_text=false attempts=1');
SELECT pg_temp.assert_eq('release_after_requeue: r1''s claim from before the write releases nothing; r4''s claim stands',
  pg_temp.release_lane('r1', ARRAY['00000000-0000-4000-8000-000000088356']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088356'),
  '0 claimed large=false large_text=false attempts=1');
UPDATE public.file_names_unread SET too_large = true WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088355';
SELECT pg_temp.assert_eq('a row too large is left alone, even by its own claim',
  pg_temp.release_lane('r4', ARRAY['00000000-0000-4000-8000-000000088355']::uuid[])
  || ' ' || pg_temp.entry('jobs', '00000000-0000-4000-8000-000000088355'),
  '0 claimed large=false large_text=false attempts=3 too_large');
SELECT pg_temp.assert_eq('nothing named, nothing released',
  public.file_names_release('jobs', '{}', '{}', '{}')::text, '0');
DO $$ BEGIN
  PERFORM public.file_names_release('assets', ARRAY[gen_random_uuid()], ARRAY[now()], ARRAY[1]);
  RAISE EXCEPTION 'ASSERT FAIL [an unknown place was released]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_release refuses an unknown place';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_release('jobs', ARRAY[gen_random_uuid(), gen_random_uuid()], ARRAY[now(), now()], ARRAY[1]);
  RAISE EXCEPTION 'ASSERT FAIL [rows were released without their attempts]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_release refuses rows and attempts of different lengths';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_release('jobs', ARRAY[gen_random_uuid(), gen_random_uuid()], ARRAY[now()], ARRAY[1, 1]);
  RAISE EXCEPTION 'ASSERT FAIL [rows were released without their queue times]';
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  file_names_release refuses rows and queue times of different lengths';
END $$;
SELECT pg_temp.assert_eq('the release takes no large-row lock (clearing the claim frees the slot) and never waits on a writer (SKIP LOCKED)',
  (SELECT (prosrc !~ 'advisory')::text || ' ' || (prosrc ~ 'FOR UPDATE OF l SKIP LOCKED')::text
     FROM pg_proc WHERE oid = 'public.file_names_release(text, uuid[], timestamptz[], integer[])'::regprocedure),
  'true true');
DELETE FROM jobs WHERE id IN ('00000000-0000-4000-8000-000000088354', '00000000-0000-4000-8000-000000088355', '00000000-0000-4000-8000-000000088356',
                              '00000000-0000-4000-8000-000000088357', '00000000-0000-4000-8000-000000088358');
DELETE FROM workflow_executions WHERE id = '00000000-0000-4000-8000-000000088359';

-- ---------------------------------------------------------------------------
-- 7. A delete forgets both entries.
-- ---------------------------------------------------------------------------
-- (The page tests above emptied the queue of these rows: a write of a watched
-- column queues each again.)
UPDATE jobs SET output_data = output_data WHERE id IN ('00000000-0000-4000-8000-0000000883a1', '00000000-0000-4000-8000-0000000883a6');
SELECT pg_temp.assert_eq('(a job with stored names, and one queued)',
  pg_temp.fill('jobs', '00000000-0000-4000-8000-0000000883a1') || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a6'),
  'stored / no stored, unread');
DELETE FROM jobs WHERE id IN ('00000000-0000-4000-8000-0000000883a1', '00000000-0000-4000-8000-0000000883a6');
SELECT pg_temp.assert_eq('delete_forgets: a deleted job keeps neither entry',
  pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a1') || ' / ' || pg_temp.state('jobs', '00000000-0000-4000-8000-0000000883a6'),
  'no stored, no unread / no stored, no unread');
UPDATE workflow_executions SET node_states = node_states WHERE id = '00000000-0000-4000-8000-0000000883b3';
SELECT pg_temp.assert_eq('(a run with stored names)', pg_temp.fill('workflow_executions', '00000000-0000-4000-8000-0000000883b3'), 'stored');
DELETE FROM workflow_executions WHERE id = '00000000-0000-4000-8000-0000000883b3';
SELECT pg_temp.assert_eq('a deleted run keeps neither entry',
  pg_temp.state('workflow_executions', '00000000-0000-4000-8000-0000000883b3'), 'no stored, no unread');
SELECT pg_temp.assert_eq('(an app run with stored names)',
  pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d2'), 'stored {}, no unread');
DELETE FROM app_runs WHERE id = '00000000-0000-4000-8000-0000000883d2';
SELECT pg_temp.assert_eq('a deleted app run keeps neither entry (it had stored names)',
  pg_temp.state('app_runs', '00000000-0000-4000-8000-0000000883d2'), 'no stored, no unread');
-- A workflow delete cascades to its jobs and runs, and a run's delete to the
-- app runs that point at it.
INSERT INTO jobs (id, user_id, status, workflow_id, output_data) VALUES
  ('00000000-0000-4000-8000-000000088311', '00000000-0000-4000-8000-000000088301', 'completed', '00000000-0000-4000-8000-0000000883e2', '{"a": 1}'),
  ('00000000-0000-4000-8000-000000088312', '00000000-0000-4000-8000-000000088301', 'completed', '00000000-0000-4000-8000-0000000883e2', '{"a": 2}');
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883b5', '00000000-0000-4000-8000-0000000883e2', '00000000-0000-4000-8000-000000088302', 'completed', '{"a": 1}');
INSERT INTO app_runs (id, app_id, runner_id, execution_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883d7', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302',
   '00000000-0000-4000-8000-0000000883b5', 'completed', '{"a": 1}');
SELECT pg_temp.assert_eq('(one of its jobs filled)', pg_temp.fill('jobs', '00000000-0000-4000-8000-000000088311'), 'stored');
SELECT pg_temp.assert_eq('(its run filled)', pg_temp.fill('workflow_executions', '00000000-0000-4000-8000-0000000883b5'), 'stored');
DELETE FROM workflows WHERE id = '00000000-0000-4000-8000-0000000883e2';
SELECT pg_temp.assert_eq('a workflow delete: its jobs, its run and the app run on that run keep no entry',
  (SELECT count(*)::text FROM public.stored_file_names WHERE row_id IN ('00000000-0000-4000-8000-000000088311', '00000000-0000-4000-8000-000000088312',
     '00000000-0000-4000-8000-0000000883b5', '00000000-0000-4000-8000-0000000883d7'))
  || ' ' ||
  (SELECT count(*)::text FROM public.file_names_unread WHERE row_id IN ('00000000-0000-4000-8000-000000088311', '00000000-0000-4000-8000-000000088312',
     '00000000-0000-4000-8000-0000000883b5', '00000000-0000-4000-8000-0000000883d7'))
  || ' ' || (SELECT count(*)::text FROM app_runs WHERE id = '00000000-0000-4000-8000-0000000883d7'),
  '0 0 0');

-- ---------------------------------------------------------------------------
-- 8. The queueing of every settled row (885) and the lookup (886).
-- ---------------------------------------------------------------------------
-- enqueue_covers_settled_rows: rows written before 884 cannot exist after the
-- chain, so 885 itself is run again over a job and a run of every status
-- their tables allow, and app runs of several, their queue entries removed
-- first: it queues exactly the settled jobs and runs, as
-- `file_names_row_in_flight` reads them, and every app run; an entry already
-- there is left as it is.
CREATE TEMP TABLE every_status AS
SELECT c.conrelid::regclass::text AS place, (regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g'))[1] AS status
  FROM pg_constraint AS c
 WHERE c.conname IN ('jobs_status_check', 'workflow_executions_status_check');
ALTER TABLE every_status ADD COLUMN row_id uuid NOT NULL DEFAULT gen_random_uuid();
INSERT INTO every_status (place, status) VALUES ('app_runs', 'draft'), ('app_runs', 'running'), ('app_runs', 'completed');
INSERT INTO jobs (id, user_id, status)
SELECT e.row_id, '00000000-0000-4000-8000-000000088301', e.status FROM every_status AS e WHERE e.place = 'jobs';
INSERT INTO workflow_executions (id, workflow_id, user_id, status)
SELECT e.row_id, '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', e.status FROM every_status AS e WHERE e.place = 'workflow_executions';
INSERT INTO app_runs (id, app_id, runner_id, status)
SELECT e.row_id, '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', e.status FROM every_status AS e WHERE e.place = 'app_runs';
SELECT pg_temp.assert_eq('(a job of each of 7 statuses, a run of each of 8, 3 app runs)',
  (SELECT string_agg(place || '=' || n, ' ' ORDER BY place) FROM (SELECT place, count(*)::text AS n FROM every_status GROUP BY place) AS x),
  'app_runs=3 jobs=7 workflow_executions=8');
DELETE FROM public.file_names_unread AS u USING every_status AS e WHERE u.place = e.place AND u.row_id = e.row_id;
-- One settled job's entry is there already, tried once: 885 leaves it be.
INSERT INTO public.file_names_unread (place, row_id, attempts)
SELECT 'jobs', e.row_id, 1 FROM every_status AS e WHERE e.place = 'jobs' AND e.status = 'failed';
\ir ../migrations/885_stored_file_names_enqueue.sql
SELECT pg_temp.assert_eq('enqueue_covers_settled_rows: exactly the settled jobs and runs, and every app run',
  (SELECT string_agg(e.place || ':' || e.status, ', ' ORDER BY e.place, e.status) FROM every_status AS e
    WHERE EXISTS (SELECT 1 FROM public.file_names_unread AS u WHERE u.place = e.place AND u.row_id = e.row_id)
          = public.file_names_row_in_flight(e.place, e.status)),
  NULL);
SELECT pg_temp.assert_eq('the queued ones are the settled ones, named',
  (SELECT string_agg(e.place || ':' || e.status, ',' ORDER BY e.place, e.status) FROM every_status AS e
     JOIN public.file_names_unread AS u ON u.place = e.place AND u.row_id = e.row_id),
  'app_runs:completed,app_runs:draft,app_runs:running,jobs:cancelled,jobs:completed,jobs:failed,'
  'workflow_executions:cancelled,workflow_executions:completed,workflow_executions:discarded,workflow_executions:failed,workflow_executions:timed_out');
SELECT pg_temp.assert_eq('an entry already there is left as it is',
  (SELECT u.attempts::text FROM every_status AS e JOIN public.file_names_unread AS u ON u.place = e.place AND u.row_id = e.row_id
    WHERE e.place = 'jobs' AND e.status = 'failed'),
  '1');

-- From here, only the rows each step names are queued.
DELETE FROM public.file_names_unread;
CREATE FUNCTION pg_temp.kept(p_tokens text[]) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(k.token || '=' || k.kept_because, ', ' ORDER BY k.token), '<none>') FROM public.file_names_kept(p_tokens) AS k
$$;

-- kept_by_stored_names.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088320', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883c7.png"}');
SELECT pg_temp.assert_eq('(filled)', pg_temp.fill('jobs', '00000000-0000-4000-8000-000000088320'), 'stored');
SELECT pg_temp.assert_eq('kept_by_stored_names: a stored name is named elsewhere; a name nothing holds is not kept',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883C7.PNG', '00000000-0000-4000-8000-0000000883c7.mp4', NULL, '']),
  '00000000-0000-4000-8000-0000000883c7.png=named-elsewhere');

-- kept_by_unread_name_not_job_id: a settled run not read yet that names a
-- file keeps it; one that names only a bare job id keeps nothing of that job.
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  ('00000000-0000-4000-8000-0000000883b6', '00000000-0000-4000-8000-0000000883e1', '00000000-0000-4000-8000-000000088302', 'completed',
   '{"n1": {"output": {"videoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-0000000883c8.MP4"}}, "n2": {"jobId": "00000000-0000-4000-8000-0000000883c9"}}');
SELECT pg_temp.assert_eq('kept_by_unread_name_not_job_id: by its file name (in any case); never by a bare job id',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883c8.mp4', '00000000-0000-4000-8000-0000000883c9.png']),
  '00000000-0000-4000-8000-0000000883c8.mp4=named-elsewhere');
INSERT INTO app_runs (id, app_id, runner_id, status, input_values) VALUES
  ('00000000-0000-4000-8000-0000000883d8', '00000000-0000-4000-8000-0000000883c1', '00000000-0000-4000-8000-000000088302', 'running',
   '{"photo": "https://cdn.test/images/00000000-0000-4000-8000-0000000883ca.png"}');
SELECT pg_temp.assert_eq('an app run not read yet, whatever its status, keeps what it names',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883ca.png']),
  '00000000-0000-4000-8000-0000000883ca.png=named-elsewhere');
SELECT pg_temp.assert_eq('the older lookup answers the same rows not read yet, and the stored names',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
     '00000000-0000-4000-8000-0000000883c8.mp4', '00000000-0000-4000-8000-0000000883ca.png', '00000000-0000-4000-8000-0000000883c7.png',
     '00000000-0000-4000-8000-0000000883c9.png']) AS x),
  '00000000-0000-4000-8000-0000000883c7.png,00000000-0000-4000-8000-0000000883c8.mp4,00000000-0000-4000-8000-0000000883ca.png');

-- kept_in_flight_by_job_id: an unfinished job naming the job, in its input or
-- in its title, keeps all its files.
INSERT INTO jobs (id, user_id, status, input_data, title) VALUES
  ('00000000-0000-4000-8000-000000088321', '00000000-0000-4000-8000-000000088301', 'processing',
   '{"source": "00000000-0000-4000-8000-0000000883cb"}', NULL),
  ('00000000-0000-4000-8000-000000088322', '00000000-0000-4000-8000-000000088301', 'pending', '{}',
   'From 00000000-0000-4000-8000-0000000883e5-v2.mp4');
SELECT pg_temp.assert_eq('kept_in_flight_by_job_id: by its input, and by its title',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883cb.png', '00000000-0000-4000-8000-0000000883e5.png']),
  '00000000-0000-4000-8000-0000000883cb.png=in-flight, 00000000-0000-4000-8000-0000000883e5.png=in-flight');
SELECT pg_temp.assert_eq('in_flight_rows_naming reads the title',
  (SELECT string_agg(x, ',') FROM public.in_flight_rows_naming(ARRAY['00000000-0000-4000-8000-0000000883e5']) AS x),
  '00000000-0000-4000-8000-0000000883e5');

-- An entry left on a row now in flight (the queueing racing a retry) is not
-- read as a settled row: an unfinished job is asked by job id alone.
INSERT INTO jobs (id, user_id, status, input_data) VALUES
  ('00000000-0000-4000-8000-000000088324', '00000000-0000-4000-8000-000000088301', 'processing',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000883e7.png"}');
INSERT INTO public.file_names_unread (place, row_id) VALUES ('jobs', '00000000-0000-4000-8000-000000088324');
SELECT pg_temp.assert_eq('a queued row now in flight is not read as a settled one',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e7.png']) AS x), '0');
DELETE FROM public.file_names_unread WHERE row_id = '00000000-0000-4000-8000-000000088324';

-- in_flight_columns_equal_registry: the in-flight lookup reads exactly the
-- registry's columns of jobs and of runs (both of its runs bodies).
CREATE TEMP TABLE in_flight_lists AS
SELECT m[2] AS alias, ARRAY(SELECT c[1] FROM regexp_matches(m[1], '\m' || m[2] || '\.([a-z_]+)', 'g') AS c ORDER BY 1) AS cols
  FROM regexp_matches(pg_get_functiondef('public.in_flight_rows_naming(text[])'::regprocedure),
                      'lower\(concat_ws\('' '', (((?:j|we))\.[^)]*)\)\) AS body', 'g') AS m;
SELECT pg_temp.assert_eq('in_flight_columns_equal_registry',
  (SELECT string_agg(l.alias || '=' || (l.cols = ARRAY(SELECT x FROM unnest(s.json_columns || s.text_columns) AS x ORDER BY 1))::text, ' ' ORDER BY l.alias)
     FROM in_flight_lists AS l
     JOIN public.stored_file_name_sources() AS s ON s.place = CASE l.alias WHEN 'j' THEN 'jobs' ELSE 'workflow_executions' END),
  'j=true we=true we=true');

-- name_nothing_holds_not_kept.
SELECT pg_temp.assert_eq('name_nothing_holds_not_kept',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png']), '<none>');

-- The unread search finds by file name exactly what the old probe (a
-- substring search of the row's columns as text) finds: every name the
-- adversarial job holds, a name only an escape makes, and none of the near
-- misses (a bare job id, a name split across two strings, a sibling).
UPDATE jobs SET metadata = metadata WHERE id = '00000000-0000-4000-8000-000000088317';
CREATE TEMP TABLE probe_tokens AS
SELECT unnest(public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.metadata, j.server_output], ARRAY[j.cover_url, j.title])) AS token
  FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088317'
UNION ALL
SELECT unnest(ARRAY['0f8b2c4d-1111-4222-8333-00000008831a.png', '0f8b2c4d-1111-4222-8333-000000088317.png',
                    '0f8b2c4d-1111-4222-8333-00000008832b.png', '234567-1111-4222-8333-444455556666.png']);
SELECT pg_temp.assert_eq('the unread search finds, by file name, exactly what a search of the row as text finds',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere((SELECT array_agg(token) FROM probe_tokens)) AS x),
  (SELECT string_agg(p.token, ',' ORDER BY p.token) FROM probe_tokens AS p, jobs AS j
    WHERE j.id = '00000000-0000-4000-8000-000000088317'
      AND strpos(lower(concat_ws(' ', j.input_data::text, j.output_data::text, j.metadata::text, j.server_output::text, j.cover_url, j.title)), p.token) > 0));
SELECT pg_temp.assert_eq('(that is the 20 names, and the tail of the escaped one, which a substring search finds too; not the split name or a sibling)',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere((SELECT array_agg(token) FROM probe_tokens)) AS x), '21');
DELETE FROM public.file_names_unread WHERE row_id = '00000000-0000-4000-8000-000000088317';
-- The same on the rows read member by member (containers and strings bigger
-- than one piece, more keys than one page).
UPDATE jobs SET metadata = metadata WHERE id IN ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-00000008832a');
CREATE TEMP TABLE big_probe_tokens AS
SELECT DISTINCT unnest(b.names) AS token FROM big_texts AS b
UNION SELECT unnest(ARRAY['0f8b2c4d-1111-4222-8333-0000000884ff.png', '0f8b2c4d-1111-4222-8333-000000088401.mp4', '234567-1111-4222-8333-00000008840b.png']);
SELECT pg_temp.assert_eq('the unread search of rows read member by member finds exactly what a search of the rows as text finds',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere((SELECT array_agg(token) FROM big_probe_tokens)) AS x),
  (SELECT string_agg(p.token, ',' ORDER BY p.token) FROM big_probe_tokens AS p
    WHERE EXISTS (SELECT 1 FROM jobs AS j WHERE j.id IN ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-00000008832a')
                     AND strpos(lower(concat_ws(' ', j.input_data::text, j.output_data::text, j.held_objects::text, j.metadata::text, j.server_output::text)), p.token) > 0)));
SELECT pg_temp.assert_eq('(the 29 names, and the tail of the escaped one; not a name they do not hold)',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere((SELECT array_agg(token) FROM big_probe_tokens)) AS x), '30');
DELETE FROM public.file_names_unread WHERE row_id IN ('00000000-0000-4000-8000-000000088329', '00000000-0000-4000-8000-00000008832a');
-- lookup_never_slices: the lookup reads a row not read yet only in ONE
-- bounded whole read (the row alone, under 8388608 bytes of text: the read
-- the filler makes of a row first), never in slices, which hold up to
-- hundreds of megabytes for one string and are the filler's alone, under the
-- one large-row slot. A row whose text is longer is not read at all, and
-- keeps every name left, the one it holds and any other (names-unread).
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-00000008832b', '00000000-0000-4000-8000-000000088301', 'completed',
   (SELECT jsonb_agg(repeat('segment ' || g || ' ', 60000) || CASE g WHEN 20 THEN '0f8b2c4d-1111-4222-8333-00000008841e.png' ELSE '' END ORDER BY g)
      FROM generate_series(1, 20) AS g));
SELECT pg_temp.assert_eq('(its text is over 8388608 bytes, the name in its last 1048576; read alone and whole it is not read)',
  (SELECT (octet_length(j.output_data::text) > 8388608)::text || ' ' || (strpos(j.output_data::text, '0f8b2c4d-1111-4222-8333-00000008841e.png') > octet_length(j.output_data::text) - 1048576)::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-00000008832b')
  || ' ' || (SELECT CASE WHEN t.texts IS NULL AND NOT t.too_large AND t.next_from = 0 THEN 'not read' ELSE 'read' END
               FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-00000008832b'::uuid], 67108864) AS t),
  'true true not read');
SELECT pg_temp.assert_eq('lookup_never_slices: an unread row whose text one bounded whole read cannot hold is not read: every name left is kept, as names-unread',
  pg_temp.kept(ARRAY['0f8b2c4d-1111-4222-8333-00000008841e.png', '0f8b2c4d-1111-4222-8333-00000008841f.png']),
  '0f8b2c4d-1111-4222-8333-00000008841e.png=names-unread, 0f8b2c4d-1111-4222-8333-00000008841f.png=names-unread');
SELECT pg_temp.assert_eq('the older lookup keeps every name too',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['0f8b2c4d-1111-4222-8333-00000008841e.png', '0f8b2c4d-1111-4222-8333-00000008841f.png']) AS x),
  '0f8b2c4d-1111-4222-8333-00000008841e.png,0f8b2c4d-1111-4222-8333-00000008841f.png');
SELECT pg_temp.assert_eq('while such a row exists, every name left is kept as names-unread, even one another row not read yet names (as while a too-large row exists)',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883c8.mp4']), '00000000-0000-4000-8000-0000000883c8.mp4=names-unread');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-00000008832b';
SELECT pg_temp.assert_eq('(without it, that name is named elsewhere again)',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883c8.mp4']), '00000000-0000-4000-8000-0000000883c8.mp4=named-elsewhere');
-- An unread row whose value the walk's work budget refuses (a chain of 2,000
-- one-key objects over an array of 300,000 elements) keeps every name, as one
-- too big to walk does.
INSERT INTO jobs (id, user_id, status, metadata)
SELECT '00000000-0000-4000-8000-00000008832c', '00000000-0000-4000-8000-000000088301', 'completed',
       (repeat('{"a": ', 2000) || (SELECT jsonb_agg(g)::text FROM generate_series(1, 300000) AS g) || repeat('}', 2000))::jsonb;
SELECT pg_temp.assert_eq('(stored under the ceiling, and far under 67108864 bytes decompressed; its texts are too large for its shape alone: read on its own, in slices, it is too large; in a whole call, not read)',
  (SELECT (pg_column_size(j.metadata) <= 2097152)::text || ' ' || (pg_column_size(j.metadata #> '{}') < 8388608)::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-00000008832c')
  || ' ' || (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>') || ' ' || coalesce(t.next_from::text, '-')
               FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-00000008832c'::uuid], 67108864, 0, 8388608) AS t)
  || ' ' || (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>') || ' ' || coalesce(t.next_from::text, '-')
               FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-00000008832c'::uuid], 67108864) AS t),
  'true true true <none> - false <none> 0');
SELECT pg_temp.assert_eq('an unread row the work budget refuses keeps every name',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) AS x),
  '00000000-0000-4000-8000-0000000883e6.png');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-00000008832c';
-- The work budget is the row's, in the lookup as in the filler's read: each
-- value starts from what the row's values before it charged. A row of two
-- values of 700,000 empty arrays each: either alone is read within its own
-- budget, the two together pass the 8 GiB, so the row is too large for the
-- filler and keeps every name in the lookup. With one of the two values
-- gone, it is read, and keeps only the names it holds.
INSERT INTO jobs (id, user_id, status, input_data, output_data, metadata) VALUES
  ('00000000-0000-4000-8000-00000008832d', '00000000-0000-4000-8000-000000088301', 'completed',
   (SELECT jsonb_agg('[]'::jsonb) FROM generate_series(1, 700000)), (SELECT jsonb_agg('[]'::jsonb) FROM generate_series(1, 700000)),
   '{"u": "0f8b2c4d-1111-4222-8333-00000008950a.png"}');
SELECT pg_temp.assert_eq('(each of the two values is walked within its own budget, for more than half of the row''s 8 GiB)',
  (SELECT (t.work > 4294967296 AND t.work < 2147483648 + 512::bigint * pg_column_size(d.doc))::text || ' ' || t.too_large::text
     FROM (SELECT j.input_data #> '{}' AS doc FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-00000008832d' OFFSET 0) AS d,
          public.file_names_json_texts(d.doc, 67108864) AS t),
  'true false');
SELECT pg_temp.assert_eq('row_work_budget: the two values together pass the row''s budget: too large for the filler''s read of the row, and every name kept by the lookup',
  (SELECT t.too_large::text || ' ' || coalesce(t.texts::text, '<none>')
     FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-00000008832d'::uuid], 67108864, 0, 8388608) AS t)
  || ' ' || (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e7.png']) AS x),
  'true <none> 00000000-0000-4000-8000-0000000883e7.png');
UPDATE jobs SET output_data = NULL WHERE id = '00000000-0000-4000-8000-00000008832d';
SELECT pg_temp.assert_eq('with one of the two values gone the row is read: not too large, and the lookup keeps the name it holds and no other',
  (SELECT t.too_large::text FROM public.file_names_texts('jobs', ARRAY['00000000-0000-4000-8000-00000008832d'::uuid], 67108864, 0, 8388608) AS t)
  || ' ' || (SELECT string_agg(x, ',' ORDER BY x)
               FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e7.png', '0f8b2c4d-1111-4222-8333-00000008950a.png']) AS x),
  'false 0f8b2c4d-1111-4222-8333-00000008950a.png');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-00000008832d';
DELETE FROM public.file_names_unread WHERE row_id = '00000000-0000-4000-8000-00000008832d';
-- An unread row whose value is bigger, decompressed, than 67108864 bytes is
-- not walked by the lookup: it keeps every name.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088325', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('b', repeat('x', 67200000)));
SELECT pg_temp.assert_eq('(stored under the ceiling, over 64 MiB decompressed)',
  (SELECT (pg_column_size(j.metadata) <= 2097152)::text || ' ' || (pg_column_size(j.metadata #> '{}') > 67108864)::text
     FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088325'),
  'true true');
SELECT pg_temp.assert_eq('an unread row too big to walk keeps every name',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) AS x),
  '00000000-0000-4000-8000-0000000883e6.png');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-000000088325';

-- too_large_keeps_all, and never read: a row over the stored ceiling, not
-- read yet, keeps every name, and neither lookup reads any of its value (its
-- TOAST blocks are never fetched); then a too_large entry does the same.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088323', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('blob', pg_temp.noise(100000, 'unread-ceiling')));
TRUNCATE toast_reads;
INSERT INTO toast_reads (step, fetched) VALUES ('start', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('too_large_keeps_all: a row not read yet over the ceiling keeps every name',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png', '00000000-0000-4000-8000-0000000883cb.png']),
  '00000000-0000-4000-8000-0000000883cb.png=in-flight, 00000000-0000-4000-8000-0000000883e6.png=names-unread');
INSERT INTO toast_reads (step, fetched) VALUES ('kept', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('the older lookup keeps every name too',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) AS x), '1');
INSERT INTO toast_reads (step, fetched) VALUES ('named_anywhere', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('the unread search alone answers that it cannot read it (NULL: every name kept)',
  (SELECT (public.file_names_unread_naming(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) IS NULL)::text), 'true');
INSERT INTO toast_reads (step, fetched) VALUES ('unread_naming', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('(control: casting it does read its stored value)',
  (SELECT (octet_length(j.metadata::text) > 0)::text FROM jobs AS j WHERE j.id = '00000000-0000-4000-8000-000000088323'), 'true');
INSERT INTO toast_reads (step, fetched) VALUES ('control', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('that row is never read by either lookup',
  (SELECT string_agg(r.step || '+' || r.read::text, ' ' ORDER BY r.ord)
     FROM (SELECT ord, step, fetched - lag(fetched) OVER (ORDER BY ord) > 0 AS read FROM toast_reads) AS r WHERE r.step <> 'start'),
  'kept+false named_anywhere+false unread_naming+false control+true');
DELETE FROM public.file_names_unread WHERE row_id = '00000000-0000-4000-8000-000000088323';
SELECT pg_temp.assert_eq('without it, the name is not kept',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png']), '<none>');
-- large_text_keeps_all, never read: a row the filler marked to be read in
-- slices (a whole read could not fit its text) is never read by the lookup:
-- every name left is kept, as names-unread, and none of its value is fetched.
-- Unmarked, the same row is read in its one whole read.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088352', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'marked-unread')));
UPDATE public.file_names_unread SET large_text = true WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088352';
TRUNCATE toast_reads;
INSERT INTO toast_reads (step, fetched) VALUES ('start', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('large_text_keeps_all: a row marked to be read in slices keeps every name left, as names-unread, by the keep-all rule itself (and the unread search alone answers NULL)',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) || ' ' || public.file_names_unread_keeps_all()::text
  || ' ' || (public.file_names_unread_naming(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) IS NULL)::text,
  '00000000-0000-4000-8000-0000000883e6.png=names-unread true true');
INSERT INTO toast_reads (step, fetched) VALUES ('kept', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('the older lookup keeps it too',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) AS x), '1');
INSERT INTO toast_reads (step, fetched) VALUES ('named_anywhere', pg_temp.toast_fetched());
UPDATE public.file_names_unread SET large_text = false WHERE place = 'jobs' AND row_id = '00000000-0000-4000-8000-000000088352';
SELECT pg_temp.assert_eq('(unmarked, it is read in its one whole read, and names nothing asked; the keep-all rule no longer answers)',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png']) || ' ' || public.file_names_unread_keeps_all()::text, '<none> false');
INSERT INTO toast_reads (step, fetched) VALUES ('unmarked', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('the marked row is never read by either lookup; unmarked, it is',
  (SELECT string_agg(r.step || '+' || r.read::text, ' ' ORDER BY r.ord)
     FROM (SELECT ord, step, fetched - lag(fetched) OVER (ORDER BY ord) > 0 AS read FROM toast_reads) AS r WHERE r.step <> 'start'),
  'kept+false named_anywhere+false unmarked+true');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-000000088352';
-- one_read: a deletion's lookup reads each row not read yet ONCE, even when
-- every name comes back: that one read both searches the rows and says
-- whether one cannot be read (the label), and the rest of the lookup is told
-- the rows were searched, never searching them again. Counted in TOAST blocks
-- fetched: the lookup of a name stored elsewhere fetches as many as one
-- search of the rows alone.
INSERT INTO jobs (id, user_id, status, metadata) VALUES
  ('00000000-0000-4000-8000-000000088353', '00000000-0000-4000-8000-000000088301', 'completed',
   jsonb_build_object('blob', pg_temp.noise(4000, 'one-read')));
TRUNCATE toast_reads;
INSERT INTO toast_reads (step, fetched) VALUES ('start', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('(a name stored for a row already read, asked while a TOASTed row is not read yet: named elsewhere)',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883c7.png']), '00000000-0000-4000-8000-0000000883c7.png=named-elsewhere');
INSERT INTO toast_reads (step, fetched) VALUES ('kept', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('(one search of the rows not read yet, alone, for that name: none of them names it)',
  public.file_names_unread_naming(ARRAY['00000000-0000-4000-8000-0000000883c7.png'])::text, '{}');
INSERT INTO toast_reads (step, fetched) VALUES ('one_search', pg_temp.toast_fetched());
SELECT pg_temp.assert_eq('one_read: the lookup fetched exactly what one search of the rows alone fetches',
  (SELECT (k.d = o.d AND o.d > 0)::text
     FROM (SELECT fetched - lag(fetched) OVER (ORDER BY ord) AS d, step FROM toast_reads) AS k,
          (SELECT fetched - lag(fetched) OVER (ORDER BY ord) AS d, step FROM toast_reads) AS o
    WHERE k.step = 'kept' AND o.step = 'one_search'),
  'true');
SELECT pg_temp.assert_eq('(the marker that tells the lookup the rows were searched names no file: no caller can pass it as a name)',
  (SELECT public.named_file_tokens('{}'::jsonb[], ARRAY[m[1]])::text
     FROM pg_proc AS p, regexp_matches(p.prosrc, 'v_searched constant text := ''([^'']+)''') AS m
    WHERE p.oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure),
  '{}');
SELECT pg_temp.assert_eq('a caller that does not pass the marker has the rows not read yet searched, a NULL among its names or not',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000883c8.mp4', NULL, '']) AS x),
  '00000000-0000-4000-8000-0000000883c8.mp4');
SELECT pg_temp.assert_eq('the deletion''s lookup searches the rows not read yet in one place, once, and hands the rest the marker',
  (SELECT (array_length(regexp_split_to_array(p.prosrc, 'public\.file_names_unread_naming\('), 1) - 1)::text
          || ' ' || (p.prosrc ~ 'public\.file_tokens_named_anywhere\(v_left \|\| ARRAY\[v_searched\]\)')::text
     FROM pg_proc AS p WHERE p.oid = 'public.file_names_kept(text[])'::regprocedure),
  '1 true');
DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-000000088353';
-- The lookup reads a row not read yet only through the texts, of that row
-- alone, as one whole read: never a slice, never the walk itself.
SELECT pg_temp.assert_eq('the lookup''s one read of a row not read yet: the texts of the row alone, whole',
  (SELECT (p.prosrc ~ 'FROM public\.file_names_texts\(v_place\.place, ARRAY\[v_row\.id\], 67108864\) AS t')::text
          || ' ' || (array_length(regexp_split_to_array(p.prosrc, 'public\.file_names_texts\('), 1) - 1)::text
          || ' ' || (p.prosrc !~ 'next_from|8388608|file_names_json_texts|p_slice')::text
     FROM pg_proc AS p WHERE p.oid = 'public.file_names_unread_naming(text[])'::regprocedure)
  || ' ' || (SELECT bool_and(p.prosrc !~ 'file_names_texts|file_names_json_texts|next_from|8388608')::text FROM pg_proc AS p
              WHERE p.oid IN ('public.file_names_kept(text[])'::regprocedure, 'public.file_tokens_named_anywhere(text[])'::regprocedure,
                              'public.file_names_unread_keeps_all()'::regprocedure, 'public.file_names_unread_load()'::regprocedure)),
  'true 1 true true');
UPDATE public.file_names_unread SET too_large = true WHERE row_id = '00000000-0000-4000-8000-0000000883b6';
SELECT pg_temp.assert_eq('one too_large entry anywhere: every name left is kept',
  pg_temp.kept(ARRAY['00000000-0000-4000-8000-0000000883e6.png', '00000000-0000-4000-8000-0000000883c7.png']),
  '00000000-0000-4000-8000-0000000883c7.png=names-unread, 00000000-0000-4000-8000-0000000883e6.png=names-unread');
SELECT pg_temp.assert_eq('the load: rows not read yet, their bytes as stored, the too_large count',
  (SELECT l.unread::text || ' ' || (l.unread_stored_bytes = (SELECT coalesce(pg_column_size(ar.node_states), 0) + coalesce(pg_column_size(ar.input_values), 0) FROM app_runs AS ar
                                                               WHERE ar.id = '00000000-0000-4000-8000-0000000883d8'))::text || ' ' || l.too_large::text
     FROM public.file_names_unread_load() AS l),
  '1 true 1');
UPDATE public.file_names_unread SET too_large = false WHERE row_id = '00000000-0000-4000-8000-0000000883b6';
-- unread_load_counts_first: past 500 rows not read yet the count alone
-- answers (the backend waits on it), and their bytes are not summed.
CREATE TEMP TABLE load_steps AS
SELECT 'two rows'::text AS step, l.unread, l.unread_stored_bytes, l.too_large FROM public.file_names_unread_load() AS l;
INSERT INTO public.file_names_unread (place, row_id) SELECT 'jobs', gen_random_uuid() FROM generate_series(1, 498);
INSERT INTO load_steps SELECT '500 rows', l.unread, l.unread_stored_bytes, l.too_large FROM public.file_names_unread_load() AS l;
INSERT INTO public.file_names_unread (place, row_id) VALUES ('jobs', '00000000-0000-4000-8000-0000000883fe');
INSERT INTO load_steps SELECT '501 rows', l.unread, l.unread_stored_bytes, l.too_large FROM public.file_names_unread_load() AS l;
UPDATE public.file_names_unread SET too_large = true WHERE row_id = '00000000-0000-4000-8000-0000000883fe';
INSERT INTO load_steps SELECT '500 rows and one too large', l.unread, l.unread_stored_bytes, l.too_large FROM public.file_names_unread_load() AS l;
SELECT pg_temp.assert_eq('unread_load_counts_first: up to 500 rows their stored bytes are summed (rows that are gone count none); past 500, not at all',
  (SELECT string_agg(s.step || ': ' || s.unread::text || ' '
                     || CASE WHEN s.unread_stored_bytes = 0 THEN 'none' WHEN s.unread_stored_bytes = f.unread_stored_bytes THEN 'the same bytes' ELSE 'other bytes' END
                     || ' ' || s.too_large::text, ', ' ORDER BY s.unread, s.too_large)
     FROM load_steps AS s, load_steps AS f WHERE f.step = 'two rows')
  || ' ' || (SELECT (f.unread_stored_bytes > 0)::text FROM load_steps AS f WHERE f.step = 'two rows'),
  'two rows: 2 the same bytes 0, 500 rows: 500 the same bytes 0, 500 rows and one too large: 500 the same bytes 1, 501 rows: 501 none 0 true');
DELETE FROM public.file_names_unread AS u
 WHERE u.place = 'jobs' AND NOT EXISTS (SELECT 1 FROM jobs AS j WHERE j.id = u.row_id);

-- one_snapshot: the lookup a deletion makes, and every function it calls, is
-- read in the calling query's snapshot: none of them VOLATILE (a VOLATILE one
-- takes a new snapshot per statement).
SELECT pg_temp.assert_eq('one_snapshot: the four lookups are STABLE, and nothing they call is VOLATILE',
  (SELECT string_agg(f || '=' || p.provolatile::text, ' ' ORDER BY f)
     FROM unnest(ARRAY['public.file_names_kept(text[])', 'public.file_tokens_named_anywhere(text[])', 'public.in_flight_rows_naming(text[])',
                       'public.file_names_unread_load()', 'public.file_names_unread_keeps_all()', 'public.stored_file_name_sources()',
                       'public.file_names_unread_naming(text[])', 'public.file_names_texts(text, uuid[], bigint, bigint, bigint)',
                       'public.file_names_row_in_flight(text, text)', 'public.named_file_tokens(jsonb[], text[])',
                       'public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint)',
                       'public.file_names_json_string_bytes(text, bigint, bigint)']) AS f
     JOIN pg_proc AS p ON p.oid = f::regprocedure),
  'public.file_names_json_string_bytes(text, bigint, bigint)=i '
  'public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint)=i public.file_names_kept(text[])=s public.file_names_row_in_flight(text, text)=i '
  'public.file_names_texts(text, uuid[], bigint, bigint, bigint)=s public.file_names_unread_keeps_all()=s '
  'public.file_names_unread_load()=s public.file_names_unread_naming(text[])=s public.file_tokens_named_anywhere(text[])=s public.in_flight_rows_naming(text[])=s '
  'public.named_file_tokens(jsonb[], text[])=i public.stored_file_name_sources()=i');
SELECT pg_temp.assert_eq('the public functions the lookups call are exactly those listed (a new one is looked at)',
  (SELECT string_agg(DISTINCT m[1], ',' ORDER BY m[1])
     FROM pg_proc AS p, regexp_matches(p.prosrc, 'public\.([a-z_]+)\(', 'g') AS m
    WHERE p.oid IN ('public.file_names_kept(text[])'::regprocedure, 'public.file_tokens_named_anywhere(text[])'::regprocedure,
                    'public.in_flight_rows_naming(text[])'::regprocedure, 'public.file_names_unread_load()'::regprocedure,
                    'public.file_names_unread_keeps_all()'::regprocedure, 'public.file_names_unread_naming(text[])'::regprocedure)
      AND EXISTS (SELECT 1 FROM pg_proc AS q WHERE q.proname = m[1] AND q.pronamespace = 'public'::regnamespace)),
  'file_names_row_in_flight,file_names_texts,file_names_unread_keeps_all,file_names_unread_naming,file_tokens_named_anywhere,in_flight_rows_naming,named_file_tokens,stored_file_name_sources');

-- old_indexes_gone.
SELECT pg_temp.assert_eq('old_indexes_gone: the jobs, runs and app runs file-name indexes',
  (SELECT string_agg(i, ',') FROM unnest(ARRAY['public.idx_jobs_named_file_tokens', 'public.idx_workflow_executions_named_file_tokens',
                                                'public.idx_app_runs_named_file_tokens']) AS i WHERE to_regclass(i) IS NOT NULL),
  NULL);

-- stored_names_probe_uses_gin: with stored_file_names filled, the lookup's
-- probe of it (taken from its own body), for 200 names, reads its GIN index in
-- its generic plan and in its plan with the values, scans allowed.
INSERT INTO public.stored_file_names (place, row_id, names)
SELECT 'jobs', gen_random_uuid(), ARRAY(SELECT gen_random_uuid()::text || '.png' FROM generate_series(1, 1 + g % 3)) FROM generate_series(1, 5000) AS g;
ANALYZE public.stored_file_names;
CREATE FUNCTION pg_temp.stored_probe_plan(p_generic boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE probe text;
DECLARE plan text := '';
DECLARE line text;
BEGIN
  SELECT substring(prosrc FROM 'v_hit := ARRAY\((SELECT n\.token FROM unnest\(v_left\) AS n\(token\)\s+WHERE EXISTS \(SELECT 1 FROM public\.stored_file_names AS sfn WHERE sfn\.names @> ARRAY\[n\.token\]\))\);')
    INTO probe FROM pg_proc WHERE oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure;
  IF probe IS NULL THEN RETURN '<no probe>'; END IF;
  EXECUTE 'PREPARE pg_temp_stored(text[]) AS ' || replace(probe, 'v_left', '$1');
  IF p_generic THEN SET LOCAL plan_cache_mode = force_generic_plan; ELSE SET LOCAL plan_cache_mode = force_custom_plan; END IF;
  FOR line IN EXECUTE format('EXPLAIN EXECUTE pg_temp_stored(%L)', ARRAY(SELECT gen_random_uuid()::text || '.png' FROM generate_series(1, 200))) LOOP
    plan := plan || line || E'\n';
  END LOOP;
  DEALLOCATE pg_temp_stored;
  RESET plan_cache_mode;
  RETURN plan;
END $$;
SELECT pg_temp.assert_eq('stored_names_probe_uses_gin (5000 rows, 200 names, generic and with values)',
  (SELECT string_agg(CASE WHEN g THEN 'generic' ELSE 'custom' END || '=' ||
          (position('idx_stored_file_names_names' IN pg_temp.stored_probe_plan(g)) > 0
           AND position('Seq Scan on stored_file_names' IN pg_temp.stored_probe_plan(g)) = 0)::text, ' ' ORDER BY g)
     FROM unnest(ARRAY[false, true]) AS g),
  'custom=true generic=true');

-- ---------------------------------------------------------------------------
-- 9. Grants.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('grants: no browser role executes any new function; the service role does',
  (SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.proname)
     FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'file\_names\_%' OR p.proname LIKE 'stored\_file\_name%')
      AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
           OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))),
  NULL);
SELECT pg_temp.assert_eq('grants: no browser role has any privilege on either table; the service role reads them and writes neither',
  (SELECT string_agg(t || ' anon=' || has_table_privilege('anon', t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')::text
                     || ' authenticated=' || has_table_privilege('authenticated', t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')::text
                     || ' service_role_select=' || has_table_privilege('service_role', t, 'SELECT')::text
                     || ' service_role_write=' || has_table_privilege('service_role', t, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')::text,
                     '; ' ORDER BY t)
     FROM unnest(ARRAY['public.file_names_unread', 'public.stored_file_names']) AS t),
  'public.file_names_unread anon=false authenticated=false service_role_select=true service_role_write=false; '
  'public.stored_file_names anon=false authenticated=false service_role_select=true service_role_write=false');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.file_names_record('jobs', '[]');
  RAISE EXCEPTION 'ASSERT FAIL [authenticated called file_names_record]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  a browser role cannot record names';
END $$;
DO $$ BEGIN
  INSERT INTO public.stored_file_names (place, row_id, names) VALUES ('jobs', gen_random_uuid(), '{}');
  RAISE EXCEPTION 'ASSERT FAIL [authenticated wrote stored names]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  a browser role cannot write stored names';
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.file_names_unread_page('jobs', 1, 1);
  RAISE EXCEPTION 'ASSERT FAIL [anon claimed a page]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the anonymous role cannot claim a page';
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  DELETE FROM public.file_names_unread;
  RAISE EXCEPTION 'ASSERT FAIL [service_role deleted queue entries directly]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the service role writes the tables only through the functions';
END $$;
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-000000088313', '00000000-0000-4000-8000-000000088301', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-000000088313.png"}');
SELECT pg_temp.assert_eq('service_role: a write queues, and the filler''s functions read and record',
  pg_temp.fill('jobs', '00000000-0000-4000-8000-000000088313') || ' ' || pg_temp.state('jobs', '00000000-0000-4000-8000-000000088313'),
  'stored stored {00000000-0000-4000-8000-000000088313.png}, no unread');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
