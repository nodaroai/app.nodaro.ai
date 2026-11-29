-- 798 — The names of our stored files a value holds (decided 2026-11-23).
--
-- A job deleted for good takes its stored files with it when nothing still
-- uses them: its preview, its images, thumbnails, audio and any other file its
-- output names. Its addresses are copied verbatim into places with no index
-- of their own: a duplicated or copied workflow's nodes and settings, a
-- published app's snapshot, a run's node states, a view link's snapshot, a
-- character's pictures, another job's input. So each of those places gets an
-- index on the names of the files it holds (one migration per table, after
-- this one), and the delete asks all of them before it removes a file
-- (`file_tokens_named_anywhere`, the last migration of this set).
--
-- WHAT A NAME IS. Every file a job writes is in its job's key family
-- (backend/src/lib/job-key-family.ts): `<prefix>/<jobId>[-<suffix>].<ext>`.
-- Its NAME here is its file name, lower-cased: the job id, the suffix and the
-- extension (`0f8b…-v2.png`). `named_file_tokens` returns every such name a
-- value holds anywhere: a job id followed by the characters a file name is
-- made of (letters, digits, `_`, `.`, `-`), its trailing `.`, `_` and `-`
-- trimmed, kept only when it ends in an extension. Read off the whole text of
-- each value (a jsonb value's JSON text: the strings and the object keys at
-- any depth, whose file-name characters JSON never escapes), so every way an
-- address can be written names the same file: the public host, the fallback
-- host or a host of its own, a query string, an image or media transform
-- (`/cdn-cgi/image/<options>/…`, its source a key or a whole address), a
-- proxy's percent-escaped `url=` parameter, a bare key, an address inside a
-- prompt or a message. A host is deliberately not read: an IMMUTABLE function
-- cannot know the deployment's hosts, and a name another host also serves
-- only keeps a file that could have gone. A bare job id (a node's `jobId`) is
-- not a file name, so it is not indexed.
--
-- A name is at most 255 bytes (a file name's own limit on every storage the
-- platform runs on). A longer run of file-name characters is not a name: it
-- is not indexed, so a GIN entry can never grow past what a write can store
-- (a value that held one would otherwise fail the write that made it), and a
-- key whose file name is longer is never removed (the backend reads it as no
-- name).
--
-- The backend reads a key's name the same way (`fileTokenOfKey`,
-- backend/src/lib/named-file-tokens.ts) and keeps any file whose key it cannot
-- read as exactly one name (no extension, a character outside the set). One
-- golden table, in supabase/tests/job-delete-deliverables.behavior.sql, holds
-- the two readings equal (the backend's test reads it from that file).
--
-- Two files of a job whose names are equal (`images/<id>.png` and
-- `thumbnails/<id>.png`) are one name: a place naming one keeps both. A name
-- written with one of its own characters percent-escaped (`%61` for `a`) is
-- not read; nothing the platform or a browser writes does that.
--
-- ITS COST (100000, against a plain operator's 1: as much as reading a few
-- hundred pages, which is what a large value's regular expression costs).
-- Saying so is what makes a lookup read the index. The lookup
-- (`file_tokens_named_anywhere`) asks each place `EXISTS (… WHERE
-- named_file_tokens(…) && <names>)`; not knowing the names, the planner
-- guesses that 0.5% of the rows hold them, so a scan would find one after a
-- few hundred rows, and at a low cost it reads the table instead (probed: at
-- the default cost the generic plan scans jobs, workflows and the other large
-- places, and at 1000 a probe of a filled jobs table still did). A name
-- nearly always names no row, so that scan would read the whole table and run
-- this function on every row. At this cost the scan's few hundred rows cost
-- far more than the index on every place, and the proof holds the plan to it.
--
-- WHY EXECUTE STAYS WITH EVERY ROLE (495's reasoning). An index expression is
-- evaluated with the writer's privileges on every insert and update of its
-- table; revoking it would fail those writes. The function is pure and reads
-- nothing. Safe to re-run.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.named_file_tokens(p_json jsonb[], p_text text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
COST 100000
SET search_path = ''
AS $$
  SELECT coalesce(array_agg(DISTINCT t.token ORDER BY t.token), '{}'::text[])
  FROM (
    SELECT rtrim(lower(m.hit[1]), '._-') AS token
    FROM (
      SELECT s.value FROM unnest(p_text) AS s(value)
      UNION ALL
      SELECT j.doc::text FROM unnest(p_json) AS j(doc)
    ) AS v(value)
    CROSS JOIN LATERAL regexp_matches(
      v.value,
      '([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}[A-Za-z0-9_.-]*)',
      'g'
    ) AS m(hit)
    WHERE v.value IS NOT NULL
  ) AS t
  WHERE t.token ~ '\.[a-z0-9]+$'
    AND octet_length(t.token) <= 255
$$;

GRANT EXECUTE ON FUNCTION public.named_file_tokens(jsonb[], text[]) TO PUBLIC;
