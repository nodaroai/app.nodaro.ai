-- ============================================================================
-- Behavioral proof: a job deleted for good can tell which of its files
-- anything still names (798's `named_file_tokens`, 799's answer, the
-- `*_named_file_tokens_index` migrations and the `*_file_tokens_named_anywhere`
-- lookup).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000074101 upward).
--
-- WHY THIS PROOF EXISTS. A deleted job's deliverables (its preview, images,
-- thumbnails, audio) are removed only when nothing names them, and their
-- addresses are copied verbatim into many places. A place the lookup does not
-- ask, or a spelling the index does not read, is a file removed while
-- something still shows it, and a storage delete cannot be undone. So this
-- proof holds:
--   1. the file names (798) against the golden table the backend reads too;
--   2. the delete's answer of each deleted job's own files (799);
--   3. the lookup over a copied workflow, an app snapshot, a run's node
--      states, an entity's pictures, another job's input and output, a Library
--      item's metadata, a saved version, a view link, an app run, a scheduled
--      post and a moodboard; a name nothing holds is not answered; an
--      unfinished job and a running run are answered by the in-flight lookup;
--      a workflow delete takes the names its own rows held with it;
--   4. the indexes: the places whose index is built (800 to 806) and that
--      the rest are deferred (their migrations, 807 to 857, build nothing,
--      and 859 and 860 only their small btree index: the builds exceeded the
--      migration statement limit on production-sized tables, decided
--      2026-11-29), so section 3 above holds
--      the lookup's answers without them; each built index read in the
--      lookup's generic plan, its expression the lookup's probe word for word;
--   5. every column of the schema that can hold an address is read by the
--      lookup's probe for its place or listed here with why it is not, so a
--      new one fails this proof;
--   6. the grants.
--
-- Run locally (throwaway container; CI runs the image named below):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/job-delete-deliverables.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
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

-- ---------------------------------------------------------------------------
-- 1. The file names. The backend's test (backend/src/lib/__tests__/
-- named-file-tokens.test.ts) reads the rows between the golden markers from
-- this file and holds its own reading to them, so the two cannot drift.
-- Each row: a text value, and the names it holds.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE golden (input text, tokens text[]);
INSERT INTO golden (input, tokens) VALUES
-- golden:begin
  ('https://media.test/videos/0f8b2c4d-1111-4222-8333-444455556666.mp4', '{0f8b2c4d-1111-4222-8333-444455556666.mp4}'),
  ('https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666-v2.png?v=3&w=1', '{0f8b2c4d-1111-4222-8333-444455556666-v2.png}'),
  ('http://pub-1234.r2.dev/thumbnails/0f8b2c4d-1111-4222-8333-444455556666.png#top', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('https://media.test/cdn-cgi/image/width=400,format=auto/thumbnails/0f8b2c4d-1111-4222-8333-444455556666.png', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('https://media.test/cdn-cgi/media/mode=frame,time=1s/https://media.test/videos/0f8b2c4d-1111-4222-8333-444455556666.mp4', '{0f8b2c4d-1111-4222-8333-444455556666.mp4}'),
  ('/v1/image-proxy?url=https%3A%2F%2Fmedia.test%2Fimages%2F0f8b2c4d-1111-4222-8333-444455556666.png', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('videos/0f8b2c4d-1111-4222-8333-444455556666-master.mov', '{0f8b2c4d-1111-4222-8333-444455556666-master.mov}'),
  ('HTTPS://MEDIA.TEST/IMAGES/0F8B2C4D-1111-4222-8333-444455556666.PNG', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('Use https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png. Then go on.', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('![shot](https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png)', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('see videos/0f8b2c4d-1111-4222-8333-444455556666-v1.mp4_ there', '{0f8b2c4d-1111-4222-8333-444455556666-v1.mp4}'),
  ('https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png and https://media.test/audios/9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp3', '{0f8b2c4d-1111-4222-8333-444455556666.png,9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp3}'),
  ('https://media.test/videos/0f8b2c4d-1111-4222-8333-444455556666-9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp4', '{0f8b2c4d-1111-4222-8333-444455556666-9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp4}'),
  ('https://media.test/thumbnails/yt-0f8b2c4d-1111-4222-8333-444455556666.png', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('lottie/0f8b2c4d-1111-4222-8333-444455556666.json.gz', '{0f8b2c4d-1111-4222-8333-444455556666.json.gz}'),
  ('{"url": "https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png"}', '{0f8b2c4d-1111-4222-8333-444455556666.png}'),
  ('0f8b2c4d-1111-4222-8333-444455556666', '{}'),
  ('lottie/0f8b2c4d-1111-4222-8333-444455556666', '{}'),
  ('videos/0f8b2c4d-1111-4222-8333-444455556666.', '{}'),
  ('https://media.test/images/0%668b2c4d-1111-4222-8333-444455556666.png', '{668b2c4d-1111-4222-8333-444455556666.png}'),
  ('https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png', '{0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png}'),
  ('https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png', '{}'),
  ('a prompt with no address at all', '{}'),
  ('', '{}')
-- golden:end
;
SELECT pg_temp.assert_eq('every golden row reads as the table says',
  (SELECT string_agg(format('%L -> %s (expected %s)', g.input, public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[g.input]), g.tokens), '; ')
     FROM golden AS g
    WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[g.input]) IS DISTINCT FROM g.tokens),
  NULL);

-- The key a job writes, and the one name it is read as (NULL: the backend
-- keeps that file, since no index could find it). The backend's test reads
-- these rows too.
CREATE TEMP TABLE golden_keys (key text, token text);
INSERT INTO golden_keys (key, token) VALUES
-- golden-keys:begin
  ('videos/0f8b2c4d-1111-4222-8333-444455556666.mp4', '0f8b2c4d-1111-4222-8333-444455556666.mp4'),
  ('images/0f8b2c4d-1111-4222-8333-444455556666-v1.png', '0f8b2c4d-1111-4222-8333-444455556666-v1.png'),
  ('videos/0f8b2c4d-1111-4222-8333-444455556666-master.mov', '0f8b2c4d-1111-4222-8333-444455556666-master.mov'),
  ('videos/0f8b2c4d-1111-4222-8333-444455556666.MP4', '0f8b2c4d-1111-4222-8333-444455556666.mp4'),
  ('lottie/0f8b2c4d-1111-4222-8333-444455556666', NULL),
  ('thumbnails/yt-0f8b2c4d-1111-4222-8333-444455556666.png', NULL),
  ('images/0f8b2c4d-1111-4222-8333-444455556666+x.png', NULL),
  ('videos/0f8b2c4d-1111-4222-8333-444455556666.', NULL),
  ('images/0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png', '0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png'),
  ('images/0f8b2c4d-1111-4222-8333-444455556666-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png', NULL)
-- golden-keys:end
;
-- A key with a name reads as exactly that name, alone; a key without one does
-- not read as its own file name.
SELECT pg_temp.assert_eq('each key with a name reads as exactly that name',
  (SELECT string_agg(k.key, ', ') FROM golden_keys AS k
    WHERE k.token IS NOT NULL AND public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[k.key]) IS DISTINCT FROM ARRAY[k.token]),
  NULL);
SELECT pg_temp.assert_eq('a key without a name never reads as its own file name',
  (SELECT string_agg(k.key, ', ') FROM golden_keys AS k
    WHERE k.token IS NULL
      AND public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[k.key]) = ARRAY[lower(regexp_replace(k.key, '^.*/', ''))]),
  NULL);

-- A jsonb value: its strings and its object keys at any depth, escapes kept.
SELECT pg_temp.assert_eq('a jsonb value: strings and object keys at any depth',
  public.named_file_tokens(ARRAY['{"a": {"b": ["https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png"]}, "9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp4": 1}'::jsonb], NULL)::text,
  '{0f8b2c4d-1111-4222-8333-444455556666.png,9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp4}');
SELECT pg_temp.assert_eq('a jsonb string with escaped line breaks around an address',
  public.named_file_tokens(ARRAY['{"t": "one\nhttps://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png\ttwo"}'::jsonb], NULL)::text,
  '{0f8b2c4d-1111-4222-8333-444455556666.png}');
SELECT pg_temp.assert_eq('several values, NULLs among them, one sorted set',
  public.named_file_tokens(
    ARRAY[NULL::jsonb, '["https://media.test/audios/9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp3"]'::jsonb],
    ARRAY[NULL::text, 'https://media.test/images/0f8b2c4d-1111-4222-8333-444455556666.png', 'https://media.test/audios/9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp3'])::text,
  '{0f8b2c4d-1111-4222-8333-444455556666.png,9e7d6c5b-aaaa-4bbb-8ccc-ddddeeeeffff.mp3}');
SELECT pg_temp.assert_eq('the function is IMMUTABLE and PARALLEL SAFE (an index can use it), at its real cost',
  (SELECT provolatile::text || proparallel::text || procost::text FROM pg_proc WHERE oid = 'public.named_file_tokens(jsonb[], text[])'::regprocedure),
  'is100000');

-- ---------------------------------------------------------------------------
-- Fixtures.
-- ---------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000074101', 'deliverables-owner@jd.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000074102', 'deliverables-other@jd.test', '{}', 'authenticated', 'authenticated');
INSERT INTO projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000741f1', '00000000-0000-4000-8000-000000074101', 'p'),
  ('00000000-0000-4000-8000-0000000741f2', '00000000-0000-4000-8000-000000074102', 'p-other');

-- ---------------------------------------------------------------------------
-- 2. The delete answers its jobs' own files (799).
-- ---------------------------------------------------------------------------
INSERT INTO workflows (id, project_id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000741e9', '00000000-0000-4000-8000-0000000741f1', '00000000-0000-4000-8000-000000074101', 'answer');
-- A job whose output names its preview, its kept original (in
-- `originalVideoUrl`, left out: a recorded file's field), its thumbnail, an
-- echoed input of another job and a transcript; its held output names one more file of its
-- own and its restricted output another. Its record (`stored`) is a list,
-- which 736 never read: no bytes, no recorded files, and no error.
INSERT INTO jobs (id, user_id, status, workflow_id, output_data, held_output_data, restricted_output_data, server_output) VALUES
  ('00000000-0000-4000-8000-0000000741d1', '00000000-0000-4000-8000-000000074101', 'completed', '00000000-0000-4000-8000-0000000741e9',
   '{"videoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741d1.mp4",
     "originalVideoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741d1-master.mov",
     "thumbnailUrl": "https://cdn.test/thumbnails/00000000-0000-4000-8000-0000000741d1.png",
     "source": {"url": "https://cdn.test/images/00000000-0000-4000-8000-0000000741ff.png"},
     "transcript": "no url here"}',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741d1-held.png"}',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741d1-restricted.png"}',
   '{"stored": ["not", "an", "object"]}'),
  -- A job naming no file of its own: not answered.
  ('00000000-0000-4000-8000-0000000741d2', '00000000-0000-4000-8000-000000074101', 'completed', '00000000-0000-4000-8000-0000000741e9',
   '{"text": "words", "source": {"url": "https://cdn.test/images/00000000-0000-4000-8000-0000000741ff.png"}}', NULL, NULL, NULL);
-- Its child, whose output names a file of the child's own.
INSERT INTO jobs (id, user_id, status, parent_job_id, output_data) VALUES
  ('00000000-0000-4000-8000-0000000741d3', '00000000-0000-4000-8000-000000074101', 'completed', '00000000-0000-4000-8000-0000000741d1',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741d3.png"}');

CREATE TEMP TABLE answer AS
SELECT public.delete_job_with_recast_cleanup('00000000-0000-4000-8000-0000000741d1', '00000000-0000-4000-8000-000000074101', false) AS a;
SELECT pg_temp.assert_eq('the job delete is done',
  (SELECT (a ->> 'deleted') FROM answer), 'true');
SELECT pg_temp.assert_eq('it answers the job and its child, each with its owner',
  (SELECT string_agg(k || '=' || (a -> 'deliverablesByJob' -> k ->> 'owner'), ',' ORDER BY k) FROM answer, jsonb_object_keys(a -> 'deliverablesByJob') AS k),
  '00000000-0000-4000-8000-0000000741d1=00000000-0000-4000-8000-000000074101,00000000-0000-4000-8000-0000000741d3=00000000-0000-4000-8000-000000074101');
SELECT pg_temp.assert_eq('the job''s files: its output, held and restricted output urls carrying its id, sorted, the echoed input and originalVideoUrl left out',
  (SELECT (a -> 'deliverablesByJob' -> '00000000-0000-4000-8000-0000000741d1' -> 'files')::text FROM answer),
  '["https://cdn.test/images/00000000-0000-4000-8000-0000000741d1-held.png", "https://cdn.test/images/00000000-0000-4000-8000-0000000741d1-restricted.png", "https://cdn.test/thumbnails/00000000-0000-4000-8000-0000000741d1.png", "https://cdn.test/videos/00000000-0000-4000-8000-0000000741d1.mp4"]');
SELECT pg_temp.assert_eq('each job answers what the Library filing reads: completed, child, cleaned, and only the filing fields of its output',
  (SELECT (a -> 'deliverablesByJob' -> '00000000-0000-4000-8000-0000000741d1' -> 'filing')::text FROM answer),
  '{"child": false, "output": {"videoUrl": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741d1.mp4"}, "cleaned": false, "completed": true}');
SELECT pg_temp.assert_eq('a child job says so',
  (SELECT (a -> 'deliverablesByJob' -> '00000000-0000-4000-8000-0000000741d3' -> 'filing' ->> 'child') FROM answer), 'true');
SELECT pg_temp.assert_eq('a record that is not an object answers no bytes and no recorded files',
  (SELECT (a -> 'storedBytesByOwner')::text || (a -> 'recordedFilesByJob')::text FROM answer),
  '{}{}');
SELECT pg_temp.assert_eq('a job naming no file of its own is not answered (and was not deleted)',
  (SELECT count(*)::text FROM jobs WHERE id = '00000000-0000-4000-8000-0000000741d2'), '1');
SELECT pg_temp.assert_eq('deleted_jobs_answer for a row that still exists answers no files',
  (public.deleted_jobs_answer(public.deleting_jobs_records(ARRAY['00000000-0000-4000-8000-0000000741d2'::uuid])) -> 'deliverablesByJob')::text,
  '{}');
INSERT INTO jobs (id, user_id, status, workflow_id, output_data) VALUES
  ('00000000-0000-4000-8000-0000000741d4', '00000000-0000-4000-8000-000000074101', 'failed', '00000000-0000-4000-8000-0000000741e9',
   '{"_cleaned": true, "imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741d4.png"}');
SELECT pg_temp.assert_eq('a job a retention pass processed, and one that did not complete, say so',
  ((public.delete_job_with_recast_cleanup('00000000-0000-4000-8000-0000000741d4', '00000000-0000-4000-8000-000000074101', false)
     -> 'deliverablesByJob' -> '00000000-0000-4000-8000-0000000741d4' -> 'filing') - 'output'::text)::text,
  '{"child": false, "cleaned": true, "completed": false}');
SELECT pg_temp.assert_eq('a workflow delete answers its jobs'' files',
  (SELECT string_agg(k, ',') FROM jsonb_object_keys(
    public.delete_workflow_with_recast_cleanup('00000000-0000-4000-8000-0000000741e9', '00000000-0000-4000-8000-000000074101') -> 'deliverablesByJob') AS k),
  NULL);
-- (The workflow's only job left, 741d2, names no file of its own.)

-- ---------------------------------------------------------------------------
-- 3. The places. Each deleted file is a name (its job id 74 1a?), and each
-- place below names one of them. The names' jobs need no row: they are gone.
-- Jobs, runs and app runs are asked through their stored names (884 to 886):
-- `pg_temp.fill_queued()` does what the backend's filler does for every row
-- queued, reading each row's texts and recording the names the backend's
-- reading of 798 takes from them.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.fill_queued() RETURNS text LANGUAGE plpgsql AS $$
DECLARE u record;
DECLARE t record;
DECLARE outcomes text := '';
DECLARE outcome text;
BEGIN
  FOR u IN SELECT q.place, q.row_id, q.queued_at FROM public.file_names_unread AS q ORDER BY q.place, q.row_id LOOP
    SELECT * INTO t FROM public.file_names_texts(u.place, ARRAY[u.row_id], 1048576);
    SELECT r.outcome INTO outcome FROM public.file_names_record(u.place, jsonb_build_array(jsonb_build_object(
      'row_id', u.row_id, 'version', t.version, 'queued_at', u.queued_at,
      'names', to_jsonb(public.named_file_tokens('{}'::jsonb[], t.texts)), 'too_large', false))) AS r;
    outcomes := outcomes || outcome || ' ';
  END LOOP;
  RETURN outcomes;
END $$;
INSERT INTO workflows (id, project_id, user_id, name, nodes, settings) VALUES
  -- The original workflow, which the cascade below deletes with its rows.
  ('00000000-0000-4000-8000-0000000741e1', '00000000-0000-4000-8000-0000000741f1', '00000000-0000-4000-8000-000000074101', 'original',
   '[{"id": "n1", "data": {"results": [{"url": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741a1.mp4"}]}}]', '{}'),
  -- A copy of it, made by another user: its nodes as they were, a query string added.
  ('00000000-0000-4000-8000-0000000741e2', '00000000-0000-4000-8000-0000000741f2', '00000000-0000-4000-8000-000000074102', 'copy',
   '[{"id": "n1", "data": {"results": [{"url": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741a1.mp4?v=2"}]}}]',
   '{"studio": {"shots": [{"still": "https://cdn.test/images/00000000-0000-4000-8000-0000000741b2.png"}]}}');
INSERT INTO published_apps (id, workflow_id, creator_id, slug, name, snapshot_nodes, snapshot_edges) VALUES
  ('00000000-0000-4000-8000-0000000741c1', '00000000-0000-4000-8000-0000000741e1', '00000000-0000-4000-8000-000000074101', 'deliverables-app', 'app',
   '[{"id": "n1", "data": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741a2-v1.png"}}]', '[]');
-- The copy's own published app, and a run of it.
INSERT INTO published_apps (id, workflow_id, creator_id, slug, name, snapshot_nodes, snapshot_edges) VALUES
  ('00000000-0000-4000-8000-0000000741c0', '00000000-0000-4000-8000-0000000741e2', '00000000-0000-4000-8000-000000074102', 'deliverables-copy-app', 'copy app', '[]', '[]');
INSERT INTO app_runs (id, app_id, node_states) VALUES
  ('00000000-0000-4000-8000-0000000741c2', '00000000-0000-4000-8000-0000000741c0',
   '{"n1": {"output": {"audioUrl": "https://cdn.test/audios/00000000-0000-4000-8000-0000000741ac.mp3"}}}');
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states) VALUES
  -- A settled run of the original.
  ('00000000-0000-4000-8000-0000000741c3', '00000000-0000-4000-8000-0000000741e1', '00000000-0000-4000-8000-000000074101', 'completed',
   '{"n1": {"output": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741a3.png"}}}'),
  -- A running run of the copy: not in the settled index, read by the in-flight lookup.
  ('00000000-0000-4000-8000-0000000741c4', '00000000-0000-4000-8000-0000000741e2', '00000000-0000-4000-8000-000000074102', 'running',
   '{"n1": {"input": {"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741a4.png"}}}');
INSERT INTO workflow_history (workflow_id, version, nodes, edges) VALUES
  ('00000000-0000-4000-8000-0000000741e1', 1, '[{"id": "n1", "data": {"url": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741aa.mp4"}}]', '[]');
INSERT INTO workflow_view_links (workflow_id, owner_id, token, export_snapshot, exported_at, export_includes_assets) VALUES
  ('00000000-0000-4000-8000-0000000741e1', '00000000-0000-4000-8000-000000074101', repeat('a', 43),
   '{"nodes": [{"data": {"url": "https://cdn.test/images/00000000-0000-4000-8000-0000000741ab.png"}}]}', now(), false);
INSERT INTO characters (id, project_id, name, reference_image_url) VALUES
  ('00000000-0000-4000-8000-0000000741c5', '00000000-0000-4000-8000-0000000741f2', 'c', 'https://pub-1234.r2.dev/images/00000000-0000-4000-8000-0000000741a5.png');
INSERT INTO locations (id, name, sheets) VALUES
  ('00000000-0000-4000-8000-0000000741c6', 'l', '{"front": "https://cdn.test/cdn-cgi/image/width=400/images/00000000-0000-4000-8000-0000000741a6.png"}');
INSERT INTO jobs (id, user_id, status, input_data, output_data) VALUES
  -- Another, settled job whose input names a file through a proxy's escaped url.
  ('00000000-0000-4000-8000-0000000741c7', '00000000-0000-4000-8000-000000074102', 'completed',
   '{"imageUrl": "https://api.test/v1/image-proxy?url=https%3A%2F%2Fcdn.test%2Fimages%2F00000000-0000-4000-8000-0000000741a7.png"}', NULL),
  -- An unfinished job whose input names a file: not in the settled index, read by the in-flight lookup.
  ('00000000-0000-4000-8000-0000000741c8', '00000000-0000-4000-8000-000000074102', 'processing',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741a8.png"}', NULL),
  -- Another settled job whose output repeats a file.
  ('00000000-0000-4000-8000-0000000741c9', '00000000-0000-4000-8000-000000074102', 'completed', '{}',
   '{"echo": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741b1.mp4"}');
INSERT INTO assets (id, user_id, type, filename, mime_type, size_bytes, r2_key, metadata) VALUES
  ('00000000-0000-4000-8000-0000000741ca', '00000000-0000-4000-8000-000000074101', 'video', 'v.mp4', 'video/mp4', 0,
   'videos/00000000-0000-4000-8000-0000000741ff.mp4', '{"thumbnail_url": "https://cdn.test/thumbnails/00000000-0000-4000-8000-0000000741a9.png"}');
INSERT INTO social_connections (id, user_id, platform, platform_user_id, access_token_encrypted) VALUES
  ('00000000-0000-4000-8000-0000000741cb', '00000000-0000-4000-8000-000000074101', 'tiktok', 'x', 'x');
INSERT INTO scheduled_posts (user_id, connection_id, platform, action, scheduled_at, media) VALUES
  ('00000000-0000-4000-8000-000000074101', '00000000-0000-4000-8000-0000000741cb', 'tiktok', 'publish', now() + interval '1 day',
   '[{"url": "https://cdn.test/videos/00000000-0000-4000-8000-0000000741ad.mp4"}]');
INSERT INTO moodboards (user_id, name, images) VALUES
  ('00000000-0000-4000-8000-000000074101', 'm', '[{"url": "https://cdn.test/images/00000000-0000-4000-8000-0000000741ae.png"}]');

CREATE TEMP TABLE asked (token text);
INSERT INTO asked (token) VALUES
  ('00000000-0000-4000-8000-0000000741a0.png'),       -- named nowhere
  ('00000000-0000-4000-8000-0000000741a1.mp4'),       -- the original's nodes and the copy's
  ('00000000-0000-4000-8000-0000000741a2-v1.png'),    -- the app's snapshot
  ('00000000-0000-4000-8000-0000000741a3.png'),       -- a settled run's node states
  ('00000000-0000-4000-8000-0000000741a4.png'),       -- a running run (in-flight lookup)
  ('00000000-0000-4000-8000-0000000741a5.png'),       -- a character's picture, the fallback host
  ('00000000-0000-4000-8000-0000000741a6.png'),       -- a location's sheet, through a transform
  ('00000000-0000-4000-8000-0000000741a7.png'),       -- another job's input, escaped in a proxy url
  ('00000000-0000-4000-8000-0000000741a8.png'),       -- an unfinished job's input (in-flight lookup)
  ('00000000-0000-4000-8000-0000000741a9.png'),       -- a Library item's thumbnail
  ('00000000-0000-4000-8000-0000000741aa.mp4'),       -- a saved version
  ('00000000-0000-4000-8000-0000000741ab.png'),       -- a view link's snapshot
  ('00000000-0000-4000-8000-0000000741ac.mp3'),       -- an app run's node states
  ('00000000-0000-4000-8000-0000000741ad.mp4'),       -- a scheduled post's media
  ('00000000-0000-4000-8000-0000000741ae.png'),       -- a moodboard
  ('00000000-0000-4000-8000-0000000741b1.mp4'),       -- another job's output
  ('00000000-0000-4000-8000-0000000741b2.png'),       -- the copy's Studio settings
  ('00000000-0000-4000-8000-0000000741a3.mp4');       -- a sibling of a named file, named nowhere

SELECT pg_temp.assert_eq('the settled job, run and app run fixtures are read and their names stored',
  pg_temp.fill_queued(), 'stored stored stored stored ');
SELECT pg_temp.assert_eq('none is left to read; the unfinished ones were never queued',
  (SELECT count(*)::text FROM public.file_names_unread)
  || ' ' || (SELECT string_agg(right(n.row_id::text, 2), ',' ORDER BY n.row_id) FROM public.stored_file_names AS n
              WHERE n.row_id IN ('00000000-0000-4000-8000-0000000741c2', '00000000-0000-4000-8000-0000000741c3', '00000000-0000-4000-8000-0000000741c4',
                                 '00000000-0000-4000-8000-0000000741c7', '00000000-0000-4000-8000-0000000741c8', '00000000-0000-4000-8000-0000000741c9')),
  '0 c2,c3,c7,c9');
SELECT pg_temp.assert_eq('the one call a deletion makes: each name kept, and why; a name nothing holds is not',
  (SELECT string_agg(k.token || '=' || k.kept_because, ',' ORDER BY k.token) FROM public.file_names_kept((SELECT array_agg(token) FROM asked)) AS k),
  '00000000-0000-4000-8000-0000000741a1.mp4=named-elsewhere,00000000-0000-4000-8000-0000000741a2-v1.png=named-elsewhere,'
  '00000000-0000-4000-8000-0000000741a3.png=named-elsewhere,00000000-0000-4000-8000-0000000741a4.png=in-flight,'
  '00000000-0000-4000-8000-0000000741a5.png=named-elsewhere,00000000-0000-4000-8000-0000000741a6.png=named-elsewhere,'
  '00000000-0000-4000-8000-0000000741a7.png=named-elsewhere,00000000-0000-4000-8000-0000000741a8.png=in-flight,'
  '00000000-0000-4000-8000-0000000741a9.png=named-elsewhere,00000000-0000-4000-8000-0000000741aa.mp4=named-elsewhere,'
  '00000000-0000-4000-8000-0000000741ab.png=named-elsewhere,00000000-0000-4000-8000-0000000741ac.mp3=named-elsewhere,'
  '00000000-0000-4000-8000-0000000741ad.mp4=named-elsewhere,00000000-0000-4000-8000-0000000741ae.png=named-elsewhere,'
  '00000000-0000-4000-8000-0000000741b1.mp4=named-elsewhere,00000000-0000-4000-8000-0000000741b2.png=named-elsewhere');
SELECT pg_temp.assert_eq('the names something still holds, and only those (the older lookup, settled rows and places)',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere((SELECT array_agg(token) FROM asked)) AS x),
  '00000000-0000-4000-8000-0000000741a1.mp4,00000000-0000-4000-8000-0000000741a2-v1.png,'
  '00000000-0000-4000-8000-0000000741a3.png,00000000-0000-4000-8000-0000000741a5.png,'
  '00000000-0000-4000-8000-0000000741a6.png,00000000-0000-4000-8000-0000000741a7.png,'
  '00000000-0000-4000-8000-0000000741a9.png,00000000-0000-4000-8000-0000000741aa.mp4,'
  '00000000-0000-4000-8000-0000000741ab.png,00000000-0000-4000-8000-0000000741ac.mp3,'
  '00000000-0000-4000-8000-0000000741ad.mp4,00000000-0000-4000-8000-0000000741ae.png,'
  '00000000-0000-4000-8000-0000000741b1.mp4,00000000-0000-4000-8000-0000000741b2.png');
-- A template's Markdown description (rendered, images included), a prompt
-- snippet's text, and a video-editor project and version, by the names the
-- backend recorded with their content.
INSERT INTO workflow_templates (workflow_id, creator_id, name, markdown_description, snapshot_nodes, snapshot_edges) VALUES
  ('00000000-0000-4000-8000-0000000741e2', '00000000-0000-4000-8000-000000074102', 'template',
   '## Look
![frame](https://cdn.test/images/00000000-0000-4000-8000-0000000741af.png)', '[]', '[]');
INSERT INTO prompt_snippets (user_id, name, text) VALUES
  ('00000000-0000-4000-8000-000000074102', 'snippet', 'in the style of https://cdn.test/images/00000000-0000-4000-8000-0000000741b3.png');
INSERT INTO editor_projects (id, user_id, name, named_files) VALUES
  ('00000000-0000-4000-8000-0000000741cc', '00000000-0000-4000-8000-000000074102', 'edit', '{00000000-0000-4000-8000-0000000741b4.mp4}');
INSERT INTO editor_project_versions (project_id, number, label, author, kind, content_hash, size_bytes, blob_key, named_files) VALUES
  ('00000000-0000-4000-8000-0000000741cc', 1, 'v1', 'me', 'full', repeat('a', 64), 1, 'editor-projects/x/v-1.json.gz', '{00000000-0000-4000-8000-0000000741b5.mp3}');
SELECT pg_temp.assert_eq('a template''s Markdown, a snippet''s text, an editor project and an editor version keep their names',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
    '00000000-0000-4000-8000-0000000741af.png', '00000000-0000-4000-8000-0000000741b3.png',
    '00000000-0000-4000-8000-0000000741b4.mp4', '00000000-0000-4000-8000-0000000741b5.mp3',
    '00000000-0000-4000-8000-0000000741a0.png']) AS x),
  '00000000-0000-4000-8000-0000000741af.png,00000000-0000-4000-8000-0000000741b3.png,'
  '00000000-0000-4000-8000-0000000741b4.mp4,00000000-0000-4000-8000-0000000741b5.mp3');
-- A project never saved (no content) does not hold anything back, read or not.
INSERT INTO editor_projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000741ce', '00000000-0000-4000-8000-000000074102', 'empty');
SELECT pg_temp.assert_eq('a project never saved, its names not read, keeps nothing back',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741a0.png']) AS x),
  '0');
DELETE FROM editor_projects WHERE id = '00000000-0000-4000-8000-0000000741ce';
-- A project with content (or a version) whose names are not read yet keeps every name.
UPDATE editor_projects SET named_files = NULL, blob_key = 'editor-projects/x/c.json.gz' WHERE id = '00000000-0000-4000-8000-0000000741cc';
SELECT pg_temp.assert_eq('an editor project with content, not read yet, keeps every name',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741a0.png']) AS x),
  '00000000-0000-4000-8000-0000000741a0.png');
UPDATE editor_projects SET named_files = '{}' WHERE id = '00000000-0000-4000-8000-0000000741cc';
UPDATE editor_project_versions SET named_files = NULL WHERE project_id = '00000000-0000-4000-8000-0000000741cc';
SELECT pg_temp.assert_eq('an editor version not read yet keeps every name',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741a0.png']) AS x),
  '1');
UPDATE editor_project_versions SET named_files = '{}' WHERE project_id = '00000000-0000-4000-8000-0000000741cc';
SELECT pg_temp.assert_eq('once read, a name nothing holds is answered by none',
  (SELECT count(*)::text FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741a0.png']) AS x),
  '0');

-- editor_project_save stores the names with new content, fills them in on a
-- save of the same content when the row has none, and a call without them
-- (code from before 858) stores none.
UPDATE editor_projects SET holder_id = 'tab', named_files = NULL WHERE id = '00000000-0000-4000-8000-0000000741cc';
CREATE TEMP TABLE saves (step int, saved boolean);
INSERT INTO saves SELECT 1, saved FROM public.editor_project_save('00000000-0000-4000-8000-0000000741cc', '00000000-0000-4000-8000-000000074102', 'tab',
  repeat('b', 64), 10, 'editor-projects/x/a.json.gz', NULL, '{00000000-0000-4000-8000-0000000741b6.png}');
SELECT pg_temp.assert_eq('a save stores the names with the content',
  (SELECT saved::text FROM saves WHERE step = 1) || ' ' || (SELECT named_files::text FROM editor_projects WHERE id = '00000000-0000-4000-8000-0000000741cc'),
  'true {00000000-0000-4000-8000-0000000741b6.png}');
UPDATE editor_projects SET named_files = NULL WHERE id = '00000000-0000-4000-8000-0000000741cc';
INSERT INTO saves SELECT 2, saved FROM public.editor_project_save('00000000-0000-4000-8000-0000000741cc', '00000000-0000-4000-8000-000000074102', 'tab',
  repeat('b', 64), 10, 'editor-projects/x/a.json.gz', NULL, '{00000000-0000-4000-8000-0000000741b6.png}');
SELECT pg_temp.assert_eq('a save of the same content fills in the names a row has none of',
  (SELECT saved::text FROM saves WHERE step = 2) || ' ' || (SELECT named_files::text FROM editor_projects WHERE id = '00000000-0000-4000-8000-0000000741cc'),
  'false {00000000-0000-4000-8000-0000000741b6.png}');
INSERT INTO saves SELECT 3, saved FROM public.editor_project_save(p_id => '00000000-0000-4000-8000-0000000741cc', p_user => '00000000-0000-4000-8000-000000074102',
  p_holder => 'tab', p_hash => repeat('c', 64), p_size => 10, p_blob_key => 'editor-projects/x/b.json.gz');
SELECT pg_temp.assert_eq('a save without names (older code) stores none: not read yet',
  (SELECT saved::text FROM saves WHERE step = 3) || ' ' || coalesce((SELECT named_files::text FROM editor_projects WHERE id = '00000000-0000-4000-8000-0000000741cc'), '<none>'),
  'true <none>');
DELETE FROM editor_projects WHERE id = '00000000-0000-4000-8000-0000000741cc';

SELECT pg_temp.assert_eq('a name is asked in any case',
  (SELECT string_agg(x, ',') FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741A1.MP4', NULL, '']) AS x),
  '00000000-0000-4000-8000-0000000741a1.mp4');
SELECT pg_temp.assert_eq('the in-flight lookup: the running run and the unfinished job, by the deleted jobs'' ids',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.in_flight_rows_naming(ARRAY[
    '00000000-0000-4000-8000-0000000741a0', '00000000-0000-4000-8000-0000000741a4',
    '00000000-0000-4000-8000-0000000741A8', '00000000-0000-4000-8000-0000000741a7']) AS x),
  '00000000-0000-4000-8000-0000000741a4,00000000-0000-4000-8000-0000000741a8');

-- A run and a job that settle are queued: answered by their file names until
-- they are read, then by their stored names.
UPDATE workflow_executions SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000741c4';
UPDATE jobs SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000741c8';
SELECT pg_temp.assert_eq('once settled, the run and the job are answered as rows not read yet, by their file names',
  (SELECT string_agg(k.token || '=' || k.kept_because, ',' ORDER BY k.token) FROM public.file_names_kept(ARRAY[
    '00000000-0000-4000-8000-0000000741a4.png', '00000000-0000-4000-8000-0000000741a8.png']) AS k)
  || ' ' || (SELECT count(*)::text FROM public.file_names_unread),
  '00000000-0000-4000-8000-0000000741a4.png=named-elsewhere,00000000-0000-4000-8000-0000000741a8.png=named-elsewhere 2');
SELECT pg_temp.assert_eq('(read)', pg_temp.fill_queued(), 'stored stored ');
SELECT pg_temp.assert_eq('and once read, by their stored names',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
    '00000000-0000-4000-8000-0000000741a4.png', '00000000-0000-4000-8000-0000000741a8.png']) AS x)
  || ' ' || (SELECT count(*)::text FROM public.file_names_unread)
  || ' ' || (SELECT count(*)::text FROM public.stored_file_names WHERE row_id IN ('00000000-0000-4000-8000-0000000741c4', '00000000-0000-4000-8000-0000000741c8')),
  '00000000-0000-4000-8000-0000000741a4.png,00000000-0000-4000-8000-0000000741a8.png 0 2');
SELECT pg_temp.assert_eq('and no longer in the in-flight lookup',
  (SELECT count(*)::text FROM public.in_flight_rows_naming(ARRAY[
    '00000000-0000-4000-8000-0000000741a4', '00000000-0000-4000-8000-0000000741a8']) AS x),
  '0');

-- Deleting the original takes its own rows' names with it: its saved version,
-- its view link, its run and its published app. The copy still names a1.
SELECT pg_temp.assert_eq('the original workflow is deleted',
  (public.delete_workflow_with_recast_cleanup('00000000-0000-4000-8000-0000000741e1', '00000000-0000-4000-8000-000000074101') ->> 'deleted'),
  'true');
SELECT pg_temp.assert_eq('the names only the deleted workflow held are no longer held',
  (SELECT string_agg(x, ',' ORDER BY x) FROM public.file_tokens_named_anywhere(ARRAY[
    '00000000-0000-4000-8000-0000000741a1.mp4', '00000000-0000-4000-8000-0000000741a2-v1.png',
    '00000000-0000-4000-8000-0000000741a3.png', '00000000-0000-4000-8000-0000000741aa.mp4',
    '00000000-0000-4000-8000-0000000741ab.png']) AS x),
  '00000000-0000-4000-8000-0000000741a1.mp4');

-- ---------------------------------------------------------------------------
-- 4. The indexes and the plan. Only the places of 800 to 806 have their index;
-- the others are deferred (their migrations build nothing), and every answer
-- above was given without them. Jobs, runs and app runs are no longer places:
-- their names are stored beside them (886 dropped their indexes). Each built index's probe, in its generic plan
-- (the plan a cached call uses), with sequential scans allowed. The largest
-- places are filled first, so an index is chosen over a scan the way it is on
-- a real database; and every built index's expression is the lookup's probe
-- for its place, word for word, so the planner can match each one.
-- ---------------------------------------------------------------------------
INSERT INTO workflows (id, project_id, user_id, name, nodes)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000741f2', '00000000-0000-4000-8000-000000074102', 'bulk',
       jsonb_build_array(jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png'))
  FROM generate_series(1, 3000);
INSERT INTO workflow_history (workflow_id, version, nodes, edges)
SELECT '00000000-0000-4000-8000-0000000741e2', g, jsonb_build_array(jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png')), '[]'
  FROM generate_series(2, 3001) AS g;
INSERT INTO jobs (id, user_id, status, input_data, output_data)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000074102', 'completed', '{}',
       jsonb_build_object('imageUrl', 'https://cdn.test/images/' || gen_random_uuid() || '.png')
  FROM generate_series(1, 3000);
INSERT INTO workflow_executions (id, workflow_id, user_id, status, node_states)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000741e2', '00000000-0000-4000-8000-000000074102', 'completed',
       jsonb_build_object('n', jsonb_build_object('url', 'https://cdn.test/images/' || gen_random_uuid() || '.png'))
  FROM generate_series(1, 3000);
INSERT INTO assets (id, user_id, type, filename, mime_type, size_bytes, r2_key)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000074102', 'image', 'i.png', 'image/png', 0, 'images/' || gen_random_uuid() || '.png'
  FROM generate_series(1, 3000);
INSERT INTO characters (id, project_id, name, reference_image_url)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000741f2', 'bulk', 'https://cdn.test/images/' || gen_random_uuid() || '.png'
  FROM generate_series(1, 3000);
-- The bulk jobs and runs are read at once, as the filler would: their names
-- stored, their queue entries gone (the lookups below would otherwise read
-- every one of them, one row and one column at a time).
INSERT INTO public.stored_file_names (place, row_id, names)
SELECT 'jobs', j.id, public.named_file_tokens(ARRAY[j.input_data, j.output_data], ARRAY[]::text[])
  FROM public.file_names_unread AS u JOIN jobs AS j ON j.id = u.row_id WHERE u.place = 'jobs'
UNION ALL
SELECT 'workflow_executions', we.id, public.named_file_tokens(ARRAY[we.node_states], ARRAY[]::text[])
  FROM public.file_names_unread AS u JOIN workflow_executions AS we ON we.id = u.row_id WHERE u.place = 'workflow_executions';
DELETE FROM public.file_names_unread WHERE place IN ('jobs', 'workflow_executions');
ANALYZE public.workflows;
ANALYZE public.workflow_history;
ANALYZE public.jobs;
ANALYZE public.workflow_executions;
ANALYZE public.assets;
INSERT INTO editor_projects (id, user_id, name, named_files)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-000000074102', 'bulk', ARRAY[gen_random_uuid()::text || '.mp4']
  FROM generate_series(1, 3000);
INSERT INTO editor_projects (id, user_id, name, named_files) VALUES
  ('00000000-0000-4000-8000-0000000741cd', '00000000-0000-4000-8000-000000074102', 'bulk versions', '{}');
INSERT INTO editor_project_versions (project_id, number, label, author, kind, content_hash, size_bytes, blob_key, named_files)
SELECT '00000000-0000-4000-8000-0000000741cd', g, 'v', 'me', 'full', repeat('a', 64), 1, 'editor-projects/x/v-' || g || '.json.gz', ARRAY[gen_random_uuid()::text || '.mp4']
  FROM generate_series(1, 3000) AS g;
ANALYZE public.characters;
ANALYZE public.editor_projects;
ANALYZE public.editor_project_versions;

-- A place's two probes, as the lookup asks them: its static queries, taken
-- from the lookup's own body. `batch`: the one for all the names left, as an
-- EXISTS; `name`: the one for each name, which only a place the first found
-- anything in asks. Each prepared with its names as the parameter.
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

CREATE TEMP TABLE token_indexes AS
SELECT ic.relname::text AS index_name, tc.relname::text AS table_name,
       pg_get_expr(i.indexprs, i.indrelid) AS expr, i.indpred IS NOT NULL AS partial
  FROM pg_index AS i
  JOIN pg_class AS ic ON ic.oid = i.indexrelid
  JOIN pg_class AS tc ON tc.oid = i.indrelid
 WHERE ic.relname LIKE 'idx\_%\_named\_file\_tokens' AND ic.relnamespace = 'public'::regnamespace;
SELECT pg_temp.assert_eq('the places whose index is built: those of 800 to 806',
  (SELECT string_agg(table_name, ',' ORDER BY table_name) FROM token_indexes),
  'community_listing_snapshots,community_listings,published_apps,workflow_history,workflow_templates,workflow_view_links,workflows');
SELECT pg_temp.assert_eq('the deferred migrations build nothing: no other index reads named_file_tokens, under any name',
  (SELECT count(*)::text FROM pg_index AS i JOIN pg_class AS ic ON ic.oid = i.indexrelid
    WHERE ic.relnamespace = 'public'::regnamespace AND pg_get_indexdef(i.indexrelid) LIKE '%named_file_tokens(%'),
  '7');
SELECT pg_temp.assert_eq('the video-editor places also find their rows not read yet (built: small btree indexes)',
  (SELECT string_agg(indexname, ',' ORDER BY indexname) FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx\_editor\_%\_named\_files\_unknown'),
  'idx_editor_project_versions_named_files_unknown,idx_editor_projects_named_files_unknown');
SELECT pg_temp.assert_eq('the projects one only finds a project with content (as the lookup asks)',
  (SELECT pg_get_expr(i.indpred, i.indrelid) FROM pg_index AS i WHERE i.indexrelid = 'public.idx_editor_projects_named_files_unknown'::regclass),
  '((named_files IS NULL) AND (blob_key IS NOT NULL))');
SELECT pg_temp.assert_eq('each built one is a GIN index on named_file_tokens, none partial',
  (SELECT string_agg(t.index_name, ', ') FROM token_indexes AS t
     JOIN pg_class AS ic ON ic.relname = t.index_name
     JOIN pg_am AS am ON am.oid = ic.relam
    WHERE am.amname <> 'gin' OR t.expr NOT LIKE 'named_file_tokens(%' OR t.partial),
  NULL);

-- The places the lookup asks, each read off its first probe: its heading, its
-- table, its alias and the arguments of its named_file_tokens call. The
-- deferred indexes are built from these probes, so they are what section 5
-- holds the schema to (with the columns jobs, runs and app runs keep their
-- names from, 884's registry).
CREATE TEMP TABLE lookup_places AS
SELECT m[1] AS heading, m[2] AS tbl, m[3] AS alias, m[4] AS args
  FROM pg_proc AS p,
       regexp_matches(p.prosrc,
         E'-- ([a-z0-9_]+)\n  IF cardinality\\(v_left\\) > 0\n     AND EXISTS \\(SELECT 1 FROM public\\.([a-z0-9_]+) AS ([a-z0-9_]+) WHERE public\\.named_file_tokens\\(([^\n]*)\\) && v_left',
         'g') AS m
 WHERE p.oid = 'public.file_tokens_named_anywhere(text[])'::regprocedure;
CREATE TEMP TABLE lookup_columns AS
SELECT DISTINCT p.tbl, c[1] AS col
  FROM lookup_places AS p, regexp_matches(p.args, '\m' || p.alias || '\.([a-z0-9_]+)', 'g') AS c;
SELECT pg_temp.assert_eq('the lookup asks 57 places, each once, under its own heading; jobs, runs and app runs are none of them',
  (SELECT count(*)::text || ' ' || count(DISTINCT tbl)::text || ' ' || count(*) FILTER (WHERE heading <> tbl)::text
          || ' ' || count(*) FILTER (WHERE tbl IN ('jobs', 'workflow_executions', 'app_runs'))::text FROM lookup_places),
  '57 57 0 0');
SELECT pg_temp.assert_eq('every built index is on a place the lookup asks',
  (SELECT string_agg(t.table_name, ',') FROM token_indexes AS t WHERE NOT EXISTS (SELECT 1 FROM lookup_places AS p WHERE p.tbl = t.table_name)),
  NULL);
SELECT pg_temp.assert_eq('the in-flight lookup reads the in-flight statuses (as the status indexes do)',
  (SELECT (position($q$j.status IN ('pending', 'queued', 'processing', 'pending_review')$q$ IN prosrc) > 0)::text
       || ' ' || (position($q$we.status IN ('pending', 'running')$q$ IN prosrc) > 0 AND position($q$we.status = 'stopping'$q$ IN prosrc) > 0)::text
     FROM pg_proc WHERE oid = 'public.in_flight_rows_naming(text[])'::regprocedure),
  'true true');
-- Every status the jobs and runs tables allow: a row is in flight for the
-- stored names (884's `file_names_row_in_flight`, which decides what is
-- queued and what the lookup reads as not read yet) exactly when the in-flight
-- lookup reads it.
SELECT pg_temp.assert_eq('the stored names and the in-flight lookup agree on every status',
  (SELECT string_agg(x.place || ':' || x.status, ',') FROM (
     SELECT c.conrelid::regclass::text AS place, (regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g'))[1] AS status
       FROM pg_constraint AS c WHERE c.conname IN ('jobs_status_check', 'workflow_executions_status_check')) AS x
    WHERE public.file_names_row_in_flight(x.place, x.status) <> (
      SELECT position('''' || x.status || '''' IN substring(p.prosrc FROM CASE x.place WHEN 'jobs' THEN 'j\.status IN \([^)]*\)' ELSE 'we\.status IN \([^)]*\)[\s\S]*we\.status = ''[a-z_]+''' END)) > 0
        FROM pg_proc AS p WHERE p.oid = 'public.in_flight_rows_naming(text[])'::regprocedure)),
  NULL);

DO $$
DECLARE plan text;
DECLARE src text;
DECLARE r record;
DECLARE kind text;
DECLARE missing text := '';
DECLARE probed text := '';
BEGIN
  IF current_setting('enable_seqscan') <> 'on' THEN RAISE EXCEPTION 'ASSERT FAIL [sequential scans must be allowed]'; END IF;
  -- The places filled above, as a real database's are, that have their index
  -- built: each probed through it, never scanned. (A place the planner knows
  -- to be empty is scanned, which costs nothing; on a real database every
  -- place holds rows. A place whose index is deferred is scanned until it is
  -- built.)
  FOR r IN SELECT index_name, table_name FROM token_indexes
            WHERE table_name IN ('workflows', 'workflow_history', 'assets', 'characters', 'editor_projects', 'editor_project_versions')
            ORDER BY table_name LOOP
    FOR kind IN SELECT unnest(ARRAY['batch', 'name']) LOOP
      plan := pg_temp.probe_plan(r.table_name, kind);
      IF plan IS NULL OR position(r.index_name IN plan) = 0 OR position('Seq Scan' IN plan) > 0 THEN
        RAISE EXCEPTION 'ASSERT FAIL [the lookup''s % probe of % does not read its index]: %', kind, r.table_name, coalesce(plan, '<no probe>');
      END IF;
    END LOOP;
    probed := probed || r.table_name || ' ';
  END LOOP;
  IF probed <> 'workflow_history workflows ' THEN
    RAISE EXCEPTION 'ASSERT FAIL [the filled places with a built index are workflows and workflow_history]: %', probed;
  END IF;
  RAISE NOTICE 'ok  the lookup probes the filled places with a built index through it, both probes, in generic plans (scans allowed)';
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

-- The in-flight lookup reads the unfinished rows through the status indexes,
-- never by scanning jobs or runs (which the proof filled with settled rows).
CREATE FUNCTION pg_temp.in_flight_plan() RETURNS text LANGUAGE plpgsql AS $$
DECLARE body text;
DECLARE plan text := '';
DECLARE line text;
BEGIN
  SELECT prosrc INTO body FROM pg_proc WHERE oid = 'public.in_flight_rows_naming(text[])'::regprocedure;
  body := replace(body, 'p_needles', '$1');
  EXECUTE 'PREPARE pg_temp_in_flight(text[]) AS ' || body;
  SET LOCAL plan_cache_mode = force_generic_plan;
  FOR line IN EXECUTE 'EXPLAIN EXECUTE pg_temp_in_flight(ARRAY[''x''])' LOOP
    plan := plan || line || E'\n';
  END LOOP;
  DEALLOCATE pg_temp_in_flight;
  RETURN plan;
END $$;
DO $$
DECLARE plan text := pg_temp.in_flight_plan();
BEGIN
  IF position('Seq Scan on jobs ' IN plan) > 0 OR position('Seq Scan on workflow_executions ' IN plan) > 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL [the in-flight lookup scans jobs or runs]: %', plan;
  END IF;
  IF position('idx_jobs_status' IN plan) = 0 OR position('idx_workflow_executions_active_status' IN plan) = 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL [the in-flight lookup does not read the status indexes]: %', plan;
  END IF;
  RAISE NOTICE 'ok  the in-flight lookup reads unfinished jobs and runs through their status indexes (generic plan, scans allowed)';
END $$;
RESET plan_cache_mode;

-- (The backend's test holds the in-flight lookup's statuses to
-- IN_FLIGHT_JOB_STATUSES and ACTIVE_EXECUTION_STATUSES.)

-- ---------------------------------------------------------------------------
-- 5. Every column that can hold an address. A json/jsonb or array column, or
-- a text column whose name says it holds an address, a file or a body of
-- text, is either read by the lookup's probe for its place (the expression its
-- index is built on, or will be once a deferred one is), or for jobs, runs and
-- app runs one of the columns their stored names are read from (884's
-- registry), or listed here with why it is not. A new one fails here until it is one or the other; an entry
-- for a column that is gone, or that the lookup now reads, fails too.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE not_a_place (tbl text, cols text[], reason text);
INSERT INTO not_a_place (tbl, cols, reason) VALUES
  ('_nodaro_migrations', '{filename}', 'the migration runner''s own bookkeeping'),
  ('account_sanctions', '{policy_step}', 'a sanction''s policy step: no file'),
  ('admin_actions', '{payload}', 'an audit record of what an admin did; nothing shows a file from it'),
  ('admin_alerts', '{metadata}', 'an alert''s details for the admin page; nothing shows a file from it'),
  ('admin_messages', '{rendered_subject}', 'an email subject line'),
  ('analytics_checks', '{detail}', 'a check of the customer numbers: sums, and the payment provider''s ids'),
  ('analytics_checks', '{name,period}', 'which check of the customer numbers, and of which month'),
  ('analytics_results', '{data}', 'a night''s customer numbers: counts and sums'),
  ('analytics_results', '{name}', 'which of the customer numbers'),
  ('analytics_runs', '{steps}', 'the log of a nightly run: its steps and how each went'),
  ('analytics_settings', '{key,value}', 'a switch of the customer numbers'),
  ('analytics_sync_state', '{name,problem,shape}', 'what is read every night, how far it got, and the error the platform writes'),
  ('api_keys', '{key_hash,key_prefix}', 'a secret''s hash and prefix'),
  ('api_tokens', '{workflow_ids}', 'workflow ids'),
  ('app_runs', '{hidden_nodes}', 'node ids'),
  ('app_settings', '{key}', 'a setting''s name'),
  ('assets', '{content_hash,filename}', 'a hash and a download name, not an address'),
  ('availability_overrides', '{enabled}', 'feature names'),
  ('characters', '{image_provider}', 'a provider name'),
  ('clarity_days', '{key}', 'a page of our own sites, a source, a channel or a device, as the recording tool counts them'),
  ('client_apps', '{settings_key}', 'a setting''s name'),
  ('collection_records', '{dedupe_key,idempotency_key}', 'deduplication keys'),
  ('color_palettes', '{colors}', 'colors'),
  ('community_listings', '{tags}', 'labels'),
  ('competitor_card_actions', '{card,verdict,post_url}', 'cards about other accounts'' public posts, their addresses on other sites'),
  ('competitor_scans', '{cards,counts,posts}', 'scans of other accounts'' public posts, their addresses on other sites'),
  ('content_check_sent_texts', '{texts}', 'the texts a request was sent with in place of its own, kept for admins: shown as text on the admin job page, never loaded as media, and deleted with their job'),
  ('content_checks', '{categories,held_keys,held_sources,signals}', 'a content check''s record: the checker''s labels and named figures, short words and numbers the platform cleans before they are written; held_keys names the copies of a blocked result kept for review, under the held/ prefix, which no clean-up of a job''s files reaches (the hold deletes them when they expire), and held_sources the files they were copied from, which the same block deletes before the record says held; none of them names a file a deleted job''s clean-up must keep'),
  ('content_restrictions', '{asset_ids,bytes,content_hash,job_ids,prior,r2_keys,source_url}', 'a restriction: evidence, which the legal hold keeps (heldAmong)'),
  ('content_rights_confirmations', '{normalized_url,platform_video_id,source_url}', 'where an import came from, on another site'),
  ('creatures', '{image_provider}', 'a provider name'),
  ('credit_cost_audit', '{model_config,model_key,raw_response_sample}', 'a provider cost audit: no file of ours'),
  ('customer_health', '{next_action}', 'one of our own words for what to do'),
  ('customer_health', '{reasons}', 'our own sentences of why a score is what it is'),
  ('customer_health_days', '{next_action,risk}', 'our own words for a day''s score'),
  ('customer_segments', '{sent}', 'what the mailing tool was told of an account: four words'),
  ('deployment_integration_keys', '{allowed_cidrs}', 'network ranges'),
  ('developer_app_authorizations', '{scopes_granted}', 'scope names'),
  ('developer_apps', '{allowed_origins,homepage_url,redirect_uris,scopes_requested}', 'origins, redirects and scopes of an outside app'),
  ('editor_project_versions', '{blob_key,content_hash}', 'the key and hash of the version''s file in its own bucket; the names that content holds are named_files, read by the lookup'),
  ('editor_project_versions', '{label}', 'a version''s name, at most 120 characters; its content''s names are named_files, read by the lookup'),
  ('editor_projects', '{blob_key,content_hash}', 'the key and hash of the content''s file in its own bucket; the names that content holds are named_files, read by the lookup'),
  ('engine_environments', '{platform_supports,supports}', 'capability lists'),
  ('experiment_members', '{experiment}', 'which experiment of ours'),
  ('first_remake_offers', '{hold_ids}', 'hold ids'),
  ('http_credentials', '{bound_url,config}', 'an outside service''s credentials and address'),
  ('ig_autoreply_contacts', '{igsid}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('ig_autoreply_pages', '{page_name}', 'other accounts and posts on other sites'),
  ('ig_autoreply_rules', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('ig_autoreply_rules', '{keywords,media_ids}', 'the words and Instagram post ids an automatic reply answers to: matched against comments, never loaded as media'),
  ('ig_autoreply_rules', '{dm_button_title,dm_button_url,dm_text,public_reply}', 'a reply an account owner writes to be sent on Instagram: text and an outside link, never loaded as media'),
  ('ig_autoreply_sends', '{comment_id,message_id}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('ig_autoreply_sends', '{reason}', 'an error the platform writes'),
  ('ig_autoreply_sends', '{recipient_username}', 'other accounts and posts on other sites'),
  ('ig_webhook_events', '{event_key,field}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('ig_webhook_events', '{error}', 'an error the platform writes'),
  ('ig_webhook_events', '{payload}', 'an event Instagram delivers about comments and messages on another site, kept 30 days: never loaded as media'),
  ('image_critic_verdicts', '{issues}', 'a critic''s notes on an image'),
  ('job_checkpoints', '{data}', 'an unfinished job''s resume state, deleted with its job; the job''s input and output are read by the in-flight lookup'),
  ('job_policy_decisions', '{labels}', 'labels'),
  ('jobs', '{charged_block_replay,error_hint,idempotency_key,llm_billing}', 'an error hint, a key and billing figures (a kept charge''s settlement inputs: flags and numbers): no file'),
  ('lane_usage_daily', '{peak_by_source,peak_over_limit,peak_queued,peak_running}', 'counters'),
  ('layer_edits', '{edit}', 'a saved edit of a split: split job ids, layer numbers, boxes and turns, written field by field by the API; never a file address'),
  ('llm_prompt_versions', '{output_schema_name}', 'a schema name'),
  ('llm_side_holds', '{hold_key,ledger}', 'a credit hold''s key and ledger'),
  ('run_releases', '{result}', 'what a run release gave back: counts'),
  ('locations', '{image_provider}', 'a provider name'),
  ('numbers_keys', '{ends_with}', 'the last letters of a key'),
  ('numbers_keys', '{key_hash}', 'a secret''s hash'),
  ('objects', '{image_provider}', 'a provider name'),
  ('organization_audit_log', '{details}', 'an audit record; nothing shows a file from it'),
  ('payment_checks', '{card_brand,card_key,card_last4,cardholder_key,purchase_ref,rule,runtime_env,steps}', 'a payment attempt as the purchase policy reads it: keyed digests, a card brand and last four digits, the payment provider''s reference, a policy key, an environment, and the path the policy recorded; no file'),
  ('pipeline_entities', '{depends_on,entity_key}', 'entity ids and keys'),
  ('pipeline_entity_variants', '{variant_key}', 'a variant''s name'),
  ('pipelines', '{output_resolution}', 'a resolution'),
  ('plugin_account_secrets', '{metadata}', 'an outside account''s secret details'),
  ('pricing_page_content', '{content}', 'the pricing page''s wording an admin saves (which models its cards list and how each is worded): shown as text, never loaded as media'),
  ('pricing_page_content_changes', '{new_content,old_content}', 'the history of the pricing page''s wording: the same, before and after each save'),
  ('profiles', '{outputs_public_reason}', 'a reason code'),
  ('published_apps', '{allowed_origins,output_types,preview_media_type,tags,thumbnail_node_id}', 'origins, types, labels and a node id'),
  ('purchase_locks', '{reason,runtime_env}', 'a purchase lock: the policy''s key for what placed it, and an environment; no file'),
  ('recast_audio_bases', '{base_url}', 'a private base under its own key, removed by the delete that answers it'),
  ('retained_images', '{content_type}', 'a media type'),
  ('retained_videos', '{content_type}', 'a media type'),
  ('rights_complaint_events', '{data}', 'a complaint''s history: evidence, which the legal hold keeps'),
  ('rights_complaints', '{matched_asset_ids,matched_confirmation_ids,matched_user_ids,original_work_url,reported_content,reported_urls}', 'a complaint: evidence, which the legal hold keeps (heldAmong)'),
  ('rights_counter_notices', '{content_identification}', 'a counter notice: evidence, which the legal hold keeps'),
  ('rights_declarations', '{text,text_hash}', 'a declaration''s words'),
  ('rights_events', '{detail}', 'a rights record''s history'),
  ('saved_posts', '{tags}', 'labels'),
  ('scene3d_artifact_gc', '{object_key}', 'a 3D artifact under its own key, collected by its own lane'),
  ('scene3d_artifacts', '{object_key}', 'a 3D artifact under its own key, collected by its own lane'),
  ('scene3d_deliveries', '{source_content_hash}', 'a hash'),
  ('scene3d_upload_intents', '{object_key}', 'a 3D upload under its own key'),
  ('scheduled_posts', '{platform_post_url}', 'the post''s address on the other site'),
  ('signup_signals', '{browser_key,cookie_key,device_key,domain_key,net_key_hash,reasons}', 'sign-up signals'),
  ('social_connections', '{metadata,platform_avatar_url,scopes}', 'an outside account''s details and picture on its own site'),
  ('storage_delete_retries', '{r2_key,url}', 'files already being deleted'),
  ('stored_file_names', '{names}', 'the file names read off jobs, runs and app runs and kept beside them (884): those rows are the places, and the lookup asks these names in their stead (886)'),
  ('stripe_disputes', '{reason}', 'the payment provider''s word of why'),
  ('stripe_events', '{reason,subscription_id}', 'the payment provider''s word and its id'),
  ('stripe_invoice_lines', '{subscription_id}', 'the payment provider''s id'),
  ('stripe_invoices', '{billing_reason,subscription_id}', 'the payment provider''s word and its id'),
  ('stripe_refunds', '{failure_reason,reason}', 'the payment provider''s words'),
  ('stripe_subscription_states', '{cancel_feedback,cancel_reason,interval}', 'the payment provider''s words'),
  ('tier_config', '{features}', 'plan features'),
  ('tracked_competitors', '{about_platforms,accounts,search_terms}', 'other accounts on other sites'),
  ('tracked_competitors', '{last_scan_wallet_refusal}', 'what a deployment''s wallet said when it declined a scan: its reason, and its offer''s link on the wallet''s own site; nothing shows a file from it'),
  ('transactions', '{receipt_url}', 'a payment receipt on the payment provider''s site'),
  ('trend_radar_candidates', '{first_seen_url,history,panel,platforms,posts,search,templates_elsewhere,top_post}', 'public posts on other sites'),
  ('trend_radar_settings', '{alerts,last_run,thresholds}', 'settings and counters'),
  ('trend_radar_sources', '{seen_slugs,url}', 'sources on other sites'),
  ('trend_tags', '{labels}', 'labels'),
  ('trends', '{badges,tags}', 'labels'),
  ('usage_logs', '{metadata}', 'a billing record; nothing shows a file from it'),
  ('video_route_ledger', '{detail,key}', 'a billing ledger'),
  ('webhook_deliveries', '{response_body}', 'what the receiver answered'),
  ('webhooks', '{events,url}', 'event names and the receiver''s address'),
  ('weekly_people', '{detail}', 'counts of an account''s week'),
  ('weekly_people', '{finding,pattern}', 'our own words for what an account''s week was'),
  ('weekly_summaries', '{data,words}', 'a week''s numbers, and our sentences about them'),
  ('weekly_summaries', '{written_by}', 'our own word for who worded a week'),
  ('workflow_executions', '{idempotency_key}', 'a key'),
  ('workflow_templates', '{listed_in,node_types_used,output_types,preview_media_type,providers_used,tags}', 'labels, types and names'),
  ('workflows', '{cover_node_types}', 'node types'),
  -- Free text nobody but an operator writes, or the platform writes itself:
  -- shown as text, never loaded as media, never sent to a provider.
  ('account_blocks', '{reason}', 'an operator''s note on a blocked account'),
  ('account_infringements', '{note,withdraw_reason}', 'an operator''s note on an infringement record'),
  ('account_sanctions', '{departure_reason,lift_reason,note,reason}', 'an operator''s note on a sanction'),
  ('admin_actions', '{reason}', 'an operator''s note in the audit record'),
  ('blocked_networks', '{label}', 'an operator''s name for a blocked network'),
  ('content_restrictions', '{lift_reason,reason}', 'an operator''s note on a restriction (evidence the legal hold keeps)'),
  ('credit_anomalies', '{admin_notes}', 'an operator''s note on a billing anomaly'),
  ('credit_cost_audit', '{notes}', 'a note on a provider cost audit'),
  ('deployment_allowance_grants', '{note}', 'an operator''s note on an allowance grant'),
  ('deployment_allowance_pending', '{note}', 'an operator''s note on a pending allowance'),
  ('deployment_payer_settings', '{enforcement_note}', 'an operator''s note on the payer''s enforcement'),
  ('import_source_policies', '{note}', 'an operator''s note on an import policy'),
  ('lane_user_overrides', '{note}', 'an operator''s note on a concurrency override'),
  ('plugin_account_secrets', '{label,status_reason}', 'an outside account''s name and status'),
  ('quiet_stops', '{reason}', 'why a run was stopped quietly, written by the platform'),
  ('content_checks', '{skip_reason}', 'why a content check did not judge a request: a short word the checker writes, cleaned to a slug before it is written'),
  ('content_checks', '{charge_retry_reason}', 'why a kept charge is still open: one of three fixed codes its CHECK lists, written by the platform'),
  ('content_checks', '{worst_item_role}', 'the request field a content check''s deciding item came from: a key its CHECK holds to letters, digits and _ . - [ ], written by the platform, never the field''s value'),
  ('video_route_deferred_repayments', '{reason}', 'a billing record''s reason'),
  ('video_route_ledger', '{note}', 'a billing ledger''s note'),
  ('credit_transactions', '{description}', 'a ledger line the platform writes'),
  ('admin_alerts', '{message}', 'an alert the platform writes for operators'),
  ('admin_messages', '{error_message}', 'the mail provider''s error for a message'),
  ('jobs', '{error_detail,error_message}', 'a job''s error, written by the platform'),
  ('workflow_executions', '{error_message}', 'a run''s error, written by the platform'),
  ('pipelines', '{current_progress_message,failure_reason,fork_reason}', 'a pipeline''s status text, written by the platform'),
  ('pipeline_stages', '{awaiting_reason,stage_completion_blocked_reason}', 'a stage''s status text, written by the platform'),
  ('webhooks', '{disabled_reason}', 'why a webhook was switched off, written by the platform'),
  ('job_policy_decisions', '{reason,user_message}', 'a policy decision''s reason and the message shown for it, written by the platform'),
  ('assets', '{source_detail}', 'the client surface a Library item came from'),
  ('jobs', '{source_detail}', 'the client surface a job came from'),
  ('user_surfaces', '{detail}', 'the client surface a person was seen on'),
  ('profiles', '{subscription_tier}', 'a plan name'),
  ('admin_messages', '{loops_message_id}', 'the mail provider''s id for a message'),
  ('monthly_statements', '{message_id}', 'the mail provider''s id for a statement'),
  ('outputs_public_notices', '{message_id}', 'the mail provider''s id for a notice'),
  ('deployment_allowance_pending', '{sso_subject}', 'a sign-in subject id'),
  ('external_wallet_operations', '{sso_subject}', 'a sign-in subject id'),
  ('subscriptions', '{stripe_subscription_id}', 'the payment provider''s id'),
  ('gallery_reports', '{details,reason}', 'a report about a job, deleted with that job (its job_id cascades)'),
  ('community_listing_reports', '{reason}', 'a report about a listing, read by moderators as text'),
  ('rights_counter_notices', '{court_action_ended_note_enc,court_action_note_enc,declined_reason}', 'a counter notice: evidence, encrypted, which the legal hold keeps'),
  ('trend_radar_candidates', '{label,reject_reason,summary}', 'about public posts on other sites'),
  ('journey_events', '{once_key,props}', 'a visit''s analytics event: a step name and its counters'),
  ('pageviews', '{path,title}', 'a visit''s analytics: which page of a Nodaro site was seen'),
  ('visitor_sessions', '{landing_path,utm_content}', 'a visit''s analytics: the landing page and campaign tag'),
  ('site_step_counts', '{reason}', 'a count of visitor steps: the reason is a slug from a closed vocabulary (or * or empty), never a file address'),
  -- Every other text column whose values are not fixed and whose name is not a
  -- machine value's: what it holds, and why no file of ours is named there.
  ('admin_alerts', '{severity}', 'a setting word'),
  ('api_keys', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('api_tokens', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('app_earnings', '{app_name_snapshot,app_slug_snapshot}', 'a copy of an app''s name or slug, kept for its run history'),
  ('app_reports', '{node}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('app_runs', '{app_name_snapshot,app_slug_snapshot}', 'a copy of an app''s name or slug, kept for its run history'),
  ('app_runs', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('catalog_favorites', '{catalog}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('characters', '{gender,lora_trigger_word}', 'a setting word'),
  ('characters', '{lora_training_error}', 'an error the platform writes'),
  ('characters', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('client_apps', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('collections', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('color_palettes', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('community_listings', '{creator_display_name}', 'a person''s name'),
  ('content_check_sent_texts', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('content_checks', '{level,runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('copilot_turns', '{error}', 'an error the platform writes'),
  ('creatures', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('credit_cost_audit', '{nodaro_credit_identifier}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('deployment_integration_keys', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('developer_apps', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('editor_project_versions', '{author}', 'a person''s name'),
  ('editor_projects', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('faces', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('first_remake_offers', '{finalize_error}', 'an error the platform writes'),
  ('folders', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('generation_sessions', '{tool}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('http_credentials', '{bound_match}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('http_credentials', '{ciphertext}', 'an encrypted secret'),
  ('http_credentials', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('jobs', '{finalize_claimed_by,input_fingerprint,mcp_client}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('jobs', '{reconcile_last_error}', 'an error the platform writes'),
  ('kie_credit_snapshots', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('lane_history_days', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('lane_provider_daily', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('lane_requeue_payloads', '{bull_queue}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('lane_requeue_payloads', '{name}', 'a BullMQ job name the platform writes when it parks a queue entry: never loaded as media'),
  ('lane_usage_daily', '{payer,runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('layer_edits', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('llm_calls', '{error}', 'an error the platform writes'),
  ('llm_calls', '{task}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('llm_prompt_versions', '{task}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('llm_side_holds', '{sweep_last_error}', 'an error the platform writes'),
  ('run_releases', '{last_error}', 'an error the platform writes'),
  ('run_releases', '{reason,runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('locations', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('model_execution_stats', '{aspect_ratio,quality}', 'a setting word'),
  ('model_pricing', '{tier_restriction}', 'a setting word'),
  ('model_pricing_changes', '{new_tier_restriction,old_tier_restriction}', 'a setting word'),
  ('model_pricing_changes', '{reason}', 'an operator''s note in the price list''s history'),
  ('monthly_statements', '{month}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('moodboards', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('nodaro_motion_settings_sets', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('node_preset_groups', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('node_presets', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('objects', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('organizations', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('picker_catalog_gaps', '{dimension,observed,observed_norm}', 'a word a model chose that no picker lists, counted'),
  ('pipelines', '{language}', 'a setting word'),
  ('pipelines', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('plugin_account_secrets', '{ciphertext}', 'an encrypted secret'),
  ('plugin_account_secrets', '{plugin,runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('pricing_assignments', '{runtime_env}', 'the deployment name written by the pricing service, never a file'),
  ('pricing_observations', '{runtime_env}', 'the deployment name written by the pricing service, never a file'),
  ('pricing_rollouts', '{runtime_env}', 'the deployment name written by the pricing service, never a file'),
  ('pricing_page_content', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('pricing_page_content_changes', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('profiles', '{first_touch_channel,last_touch_channel,preferred_locale}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('profiles', '{full_name}', 'a person''s name'),
  ('profiles', '{signup_site,signup_tool}', 'where an account signed up: one of our sites'' host names and a lower-case slug the route bounds (912); never loaded as media'),
  ('projects', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('prompt_snippets', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('provider_credentials', '{ciphertext}', 'an encrypted secret'),
  ('published_apps', '{creator_display_name}', 'a person''s name'),
  ('published_apps', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('retained_images', '{sha256}', 'a hash'),
  ('retained_videos', '{sha256}', 'a hash'),
  ('rights_complaint_events', '{actor}', 'a complaint or counter notice: evidence (some of it encrypted), which the legal hold keeps'),
  ('rights_complaints', '{complainant_address_enc,complainant_name_enc,complainant_phone_enc,decision,explanation,original_work,reference,signature_enc}', 'a complaint or counter notice: evidence (some of it encrypted), which the legal hold keeps'),
  ('rights_counter_notices', '{address_enc,location_before,name_enc,phone_enc,reference,signature_enc}', 'a complaint or counter notice: evidence (some of it encrypted), which the legal hold keeps'),
  ('scene3d_artifacts', '{sha256}', 'a hash'),
  ('scene3d_deliveries', '{source_plan_sha256}', 'a hash'),
  ('scene3d_upload_intents', '{receipt_etag,receipt_sha256}', 'a hash'),
  ('scheduled_posts', '{account_avatar_url,account_name}', 'the disconnected account''s own name and picture on its site, kept so the history can still say where a post went'),
  ('scheduled_posts', '{last_error}', 'an error the platform writes'),
  ('scheduled_posts', '{audience_country,audience_timezone,recommended_slot}', 'a place''s code, its time zone and an hour of our own table'),
  ('social_connections', '{display_name,platform_username}', 'a person''s name'),
  ('social_connections', '{posting_hours}', 'weekday numbers and hours of the day'),
  ('social_connections', '{audience_country,audience_timezone}', 'a place''s code and its time zone'),
  ('social_connections', '{collab_accept_from}', 'other accounts'' usernames'),
  ('storage_delete_retries', '{last_error}', 'an error the platform writes'),
  ('style_presets', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('tracked_competitors', '{brand,website}', 'other accounts and posts on other sites'),
  ('tracked_competitors', '{last_scan_error}', 'an error the platform writes'),
  ('trend_radar_candidates', '{first_seen_name,name,sound_name}', 'other accounts and posts on other sites'),
  ('trend_radar_sources', '{last_error}', 'an error the platform writes'),
  ('trend_radar_sources', '{name}', 'other accounts and posts on other sites'),
  ('trend_tags', '{tag}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('tutorial_categories', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('upload_storage_reservations', '{object_key,object_tag}', 'an unfinished large upload''s own key and tag, released by its own cleanup'),
  ('user_consents', '{grant_source,source_app}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('video_route_deferred_repayments', '{last_error}', 'an error the platform writes'),
  ('video_route_ledger', '{ref}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('visitor_sessions', '{gclid}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('voice_clones', '{accent,gender}', 'a setting word'),
  ('voice_clones', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('voice_favorites', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('webhook_deliveries', '{last_error}', 'an error the platform writes'),
  ('webhooks', '{runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('workflow_executions', '{mcp_client,runtime_env}', 'a machine value the platform writes (a client, an environment, a task, a queue, a period, a reference)'),
  ('workflow_templates', '{creator_display_name}', 'a person''s name'),
  ('workflow_templates', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('workflows', '{name}', 'a short name people give a row: shown as a label, never loaded as media'),
  ('workspaces', '{name}', 'a short name people give a row: shown as a label, never loaded as media');

CREATE TEMP TABLE address_columns AS
SELECT c.table_name::text AS tbl, c.column_name::text AS col
  FROM information_schema.columns AS c
  JOIN information_schema.tables AS t USING (table_schema, table_name)
 WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
   AND (c.udt_name IN ('json', 'jsonb') OR c.data_type = 'ARRAY'
     OR (c.udt_name IN ('text', 'varchar', 'bpchar')
         AND (c.column_name ~ '(url|image|video|audio|thumb|avatar|pictur|media|poster|cover|key|path|src|file|photo|portrait|sheet|logo|icon|banner|frame|clip|asset|link|preview|still|render|output|result|uri)'
           OR c.column_name ~ '(^|_)(content|body|text)(_|$)'
           -- Free text a person or a model writes, where an address can be pasted.
           OR c.column_name ~ '(descr|markdown|prompt|note|message|caption|comment|summary|instruction|bio|title|label|reason|detail|transcript|lyric|script|query|answer|question|subject|feedback|story)'
           -- And every other text column, unless its values are fixed by a
           -- CHECK listing them, or its name says it holds a machine value
           -- (an id, a status or kind, a hash, a token, a time, a slug, an
           -- email, a provider or model id, a code, a version, a locale...),
           -- which nobody writes an address into.
           OR (NOT EXISTS (SELECT 1 FROM pg_constraint AS k
                            WHERE k.conrelid = to_regclass('public.' || quote_ident(c.table_name)) AND k.contype = 'c'
                              AND pg_get_constraintdef(k.oid) ~ ('\m' || c.column_name || '\M.*(= ANY|IN \()'))
               AND c.column_name !~ '(^id$|_id$|^status$|_status$|_type$|^type$|^kind$|_kind$|hash|token|_at$|^slug$|_slug$|^email|_email|^provider|_provider|^model|_model|^source$|^platform$|^locale$|^country|^currency|^tier$|_tier$|^role$|^mode$|^code$|_code$|^action$|^event$|^ip|_ip$|^lane|^stage|^step|^state$|^version|_version$|^category$|_category$|^format$|^engine|^env|^origin$|^client|secret|password|^scope|^plan|^stripe|^sku|_sku$|^etag|^mime|^bucket|^region|^device|^browser|^os$|^utm|^channel|^site$|^host|_host$|^domain|^handle$|^username|^user_agent|^referrer)'))));
CREATE TEMP TABLE indexed_columns AS
SELECT DISTINCT tc.relname::text AS tbl, a.attname::text AS col
  FROM pg_index AS i
  JOIN pg_class AS ic ON ic.oid = i.indexrelid
  JOIN pg_class AS tc ON tc.oid = i.indrelid
  JOIN pg_depend AS d ON d.classid = 'pg_class'::regclass AND d.objid = i.indexrelid
                     AND d.refclassid = 'pg_class'::regclass AND d.refobjid = i.indrelid AND d.refobjsubid > 0
  JOIN pg_attribute AS a ON a.attrelid = i.indrelid AND a.attnum = d.refobjsubid
 WHERE ic.relname LIKE 'idx\_%\_named\_file\_tokens' AND ic.relnamespace = 'public'::regnamespace;
CREATE TEMP TABLE listed_columns AS
SELECT n.tbl, unnest(n.cols) AS col FROM not_a_place AS n;
INSERT INTO lookup_columns (tbl, col)
SELECT s.place, unnest(s.json_columns || s.text_columns) FROM public.stored_file_name_sources() AS s;

-- Where a place's index is built, the columns read off its probe are exactly
-- the ones its index reads, so the reading below is the index's for the
-- deferred places too.
SELECT pg_temp.assert_eq('a built index reads exactly the columns of its place''s probe',
  (SELECT string_agg(coalesce(i.tbl, l.tbl) || '.' || coalesce(i.col, l.col), ', ' ORDER BY coalesce(i.tbl, l.tbl), coalesce(i.col, l.col))
     FROM indexed_columns AS i
     FULL JOIN (SELECT * FROM lookup_columns WHERE tbl IN (SELECT table_name FROM token_indexes)) AS l USING (tbl, col)
    WHERE i.tbl IS NULL OR l.tbl IS NULL),
  NULL);
SELECT pg_temp.assert_eq('every column that can hold an address is read by the lookup or listed with why not',
  (SELECT string_agg(c.tbl || '.' || c.col, ', ' ORDER BY c.tbl, c.col) FROM address_columns AS c
    WHERE NOT EXISTS (SELECT 1 FROM lookup_columns AS i WHERE i.tbl = c.tbl AND i.col = c.col)
      AND NOT EXISTS (SELECT 1 FROM listed_columns AS l WHERE l.tbl = c.tbl AND l.col = c.col)),
  NULL);
SELECT pg_temp.assert_eq('every listed column exists and is not read by the lookup (no stale entry)',
  (SELECT string_agg(l.tbl || '.' || l.col, ', ' ORDER BY l.tbl, l.col) FROM listed_columns AS l
    WHERE NOT EXISTS (SELECT 1 FROM address_columns AS c WHERE c.tbl = l.tbl AND c.col = l.col)
       OR EXISTS (SELECT 1 FROM lookup_columns AS i WHERE i.tbl = l.tbl AND i.col = l.col)),
  NULL);

-- ---------------------------------------------------------------------------
-- 6. Grants. The two lookups are the backend's only; the names function stays
-- executable by every role (an index expression runs as the writer).
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the lookups are service-role only',
  (SELECT string_agg(format('%s anon=%s authenticated=%s service_role=%s', f,
          has_function_privilege('anon', f, 'EXECUTE')::text, has_function_privilege('authenticated', f, 'EXECUTE')::text,
          has_function_privilege('service_role', f, 'EXECUTE')::text), '; ' ORDER BY f)
     FROM unnest(ARRAY['public.file_names_kept(text[])', 'public.file_tokens_named_anywhere(text[])', 'public.in_flight_rows_naming(text[])']) AS f),
  'public.file_names_kept(text[]) anon=false authenticated=false service_role=true; '
  'public.file_tokens_named_anywhere(text[]) anon=false authenticated=false service_role=true; '
  'public.in_flight_rows_naming(text[]) anon=false authenticated=false service_role=true');
SELECT pg_temp.assert_eq('the names function runs for every writer',
  (SELECT has_function_privilege('authenticated', 'public.named_file_tokens(jsonb[], text[])', 'EXECUTE')
          AND has_function_privilege('anon', 'public.named_file_tokens(jsonb[], text[])', 'EXECUTE'))::text,
  'true');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.file_tokens_named_anywhere(ARRAY['x.png']);
  RAISE EXCEPTION 'ASSERT FAIL [authenticated called the lookup]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  a browser role cannot call the lookup';
END $$;
DO $$ BEGIN
  PERFORM public.file_names_kept(ARRAY['x.png']);
  RAISE EXCEPTION 'ASSERT FAIL [authenticated called file_names_kept]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  a browser role cannot call file_names_kept';
END $$;
RESET ROLE;
-- One settled job not read yet, so the service role's lookups below walk a
-- row of the queue too.
INSERT INTO jobs (id, user_id, status, output_data) VALUES
  ('00000000-0000-4000-8000-0000000741cf', '00000000-0000-4000-8000-000000074102', 'completed',
   '{"imageUrl": "https://cdn.test/images/00000000-0000-4000-8000-0000000741b7.png"}');
SELECT pg_temp.assert_eq('(it is the one row not read yet)',
  (SELECT string_agg(right(row_id::text, 4), ',') FROM public.file_names_unread), '41cf');
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_eq('service_role: the lookup finds a name in a row not read yet',
  (SELECT string_agg(x, ',') FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741b7.png']) AS x),
  '00000000-0000-4000-8000-0000000741b7.png');
SELECT pg_temp.assert_eq('service_role: the lookup answers',
  (SELECT string_agg(x, ',') FROM public.file_tokens_named_anywhere(ARRAY['00000000-0000-4000-8000-0000000741a1.mp4']) AS x),
  '00000000-0000-4000-8000-0000000741a1.mp4');
SELECT pg_temp.assert_eq('service_role: file_names_kept answers',
  (SELECT string_agg(k.token || '=' || k.kept_because, ',') FROM public.file_names_kept(ARRAY['00000000-0000-4000-8000-0000000741a1.mp4', '00000000-0000-4000-8000-0000000741a0.png']) AS k),
  '00000000-0000-4000-8000-0000000741a1.mp4=named-elsewhere');
SELECT pg_temp.assert_eq('service_role: the in-flight lookup answers',
  (SELECT count(*)::text FROM public.in_flight_rows_naming(ARRAY['00000000-0000-4000-8000-0000000741a0'])),
  '0');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
