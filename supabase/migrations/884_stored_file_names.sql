-- 884 — The file names of jobs, runs and app runs, kept beside the rows
-- (decided 2026-11-30).
--
-- A job deleted for good removes a stored file of its own only when nothing
-- still names it (`file_tokens_named_anywhere`, 861 and 866). Every place is
-- asked through 798's `named_file_tokens`, a regular expression over the
-- whole JSON text of a row. For `jobs`, `workflow_executions` and `app_runs`
-- that cannot run inside the database: their rows are too many and too large
-- to index that way, to keep such an index on every write, or to scan
-- without one. So their names are kept OUTSIDE the rows: the backend reads a
-- row's text, takes its names off the database (its reading of 798, held
-- equal to it by the golden table in
-- supabase/tests/job-delete-deliverables.behavior.sql), and records them
-- here. Nothing in this file runs a regular expression over a row.
--
-- THE TABLES. New and empty, so each is created with its indexes here. RLS
-- on and no policies; in no publication; the service role reads them and
-- no role writes them, except through the functions and triggers below.
--   `stored_file_names (place, row_id, names)`: a row's file names,
--     lower-cased, sorted, GIN-indexed. Written only by `file_names_record`,
--     and only for the row version the names were read from.
--   `file_names_unread (place, row_id, queued_at, too_large, claimed_until,
--     claimed_large, attempts, large_text)`: the rows whose names are not
--     stored. A settled job or run, and any app run, is queued by every write
--     of a column its names are read from, and claimed by the filler a page
--     at a time. `too_large`: a row the filler will not read (only its size
--     marks it), which keeps every name while it exists. `large_text`: a row
--     a whole read could not fit, read from then on as a large row (below).
--
-- THE REGISTRY. `stored_file_name_sources()` lists each place's columns, its
-- jsonb ones then its text ones: what the triggers fire on, what the texts
-- are read from, what a stored size sums. The proof holds the trigger lists
-- to it. `file_names_row_in_flight(place, status)` says which rows are in
-- flight: the backend's `IN_FLIGHT_JOB_STATUSES` for jobs and
-- `ACTIVE_EXECUTION_STATUSES` for runs (861's lists); an app run never is.
--
-- THE TRIGGERS, in the writer's own transaction, so stored names are never
-- trusted past a write of anything they were read from:
--   `stored_file_names_mark`, AFTER INSERT OR UPDATE OF the registry's
--     columns (and `status` on jobs and runs), per row: it deletes the row's
--     stored names, then queues the row, or, for a job or run in flight,
--     takes it off the queue (in-flight rows are searched by job id). A
--     re-queued row is unclaimed and untried again. `UPDATE OF` fires on a
--     column being SET, whatever its value, and does not see a change a
--     BEFORE trigger makes to another column: the proof holds every BEFORE
--     trigger on the three tables to these lists.
--   `stored_file_names_forget`, AFTER DELETE, per row: both entries go.
--
-- THE FILLER'S FUNCTIONS (service role only; the place is checked against
-- the registry, and the tables are named from it with %I):
--   `file_names_unread_page(place, limit, lease)` claims up to `limit` of
--     the place's queued rows, oldest first, for `lease` seconds, counting an
--     attempt for each, and returns each with its queue time, its stored
--     size (`pg_column_size`: no value is read whole), its version (the
--     row's `xmin`; none for a row that is gone) and whether it was handed
--     out as the large row (`large`, read in slices). A row of 65536 stored
--     bytes or more is large, and so is one marked `large_text`: at most ONE
--     large row is CLAIMED at a time, across every place and every process
--     (by a page, or by `file_names_claim_large`). It is looked for among the
--     place's `limit` oldest claimable rows; only when one of them is large
--     is the advisory lock asked for, and never waited on (a caller that
--     does not get it hands out no large row this time); its holder claims
--     one only while no unexpired large claim exists anywhere (one probe of
--     `idx_file_names_unread_large_claim`). That check sees the other
--     callers' commits because each statement takes a new snapshot, so the
--     function refuses to run under any isolation but READ COMMITTED. The
--     rest of the page is small rows only, so large rows at the head of the
--     queue never hold small ones back. Rows are claimed `FOR UPDATE SKIP
--     LOCKED`: two callers never get the same row. The slot limits CLAIMS,
--     not reads: a watched write of the row (which queues it again,
--     unclaimed) or a late defer frees it while the reader it was handed to
--     may still be casting it.
--   `file_names_texts(place, row_ids, max_text_bytes[, from, slice_bytes])`
--     returns each row's version and its texts: each jsonb column walked by
--     `file_names_json_texts` (below), never cast whole, and returned as
--     pieces of its text (its keys, its strings, and each container small
--     enough for its text to be bounded: no number is rendered outside one),
--     in chunks; then its text columns as they are. One row at a time, one column at a time, against a
--     running total: past `max_text_bytes` the row is too large and no texts
--     come back. A column whose bytes as stored, or a jsonb value whose bytes
--     decompressed, alone pass what is left is not walked at all; a value
--     whose shape would take more work than its size pays for (the walk's
--     work budget) is too large as well; and a row stored over 2097152 bytes
--     is never read (its text could be tens of times that). With
--     `slice_bytes`, one row is read in slices over several calls (`next_from`
--     says where the next one starts): an answer then holds up to one slice
--     and one more piece. Without it, the rows asked come back whole while
--     the answer stays under 8388608 bytes of text; a row that does not fit
--     what the call may still return comes back not read (`texts` NULL, not
--     too large, `next_from` 0), its text never made, to be read on its own
--     in slices, under the one large slot (`file_names_claim_large`). STABLE:
--     every read sees the calling query's snapshot, so a row's version
--     matches its texts.
--   `file_names_record(place, entries)` records what the filler read, each
--     entry `{row_id, version, queued_at, names, too_large}`, answering
--     each: `gone` (no row; the entry dropped), `in_flight` (the row is in
--     flight; the entry dropped, nothing stored), `stale` (a writer holds
--     the row now, or its version or its queue entry moved since it was
--     read; nothing recorded, and a large claim is let go), `too_large` (the
--     entry kept, marked, unclaimed) or `stored` (the names stored, the entry
--     dropped). The rows are locked FOR SHARE SKIP LOCKED, in id order:
--     while the record holds a row no write can change it, and the record
--     never waits on a writer, so it can never deadlock with one.
--   `file_names_defer(place, row_ids, queued_ats, attempts)` puts a row that
--     failed for any other reason off for 2^attempts minutes, at most 6
--     hours, and lets go of its large claim, answering how many rows it put
--     off. A failure never makes a row too large.
--   `file_names_renew_claim(place, row_id, queued_at, attempts, lease)`
--     starts a claim's lease again, for a read that outlasts it, while that
--     lease has not run out by the clock (taking the large-row lock first,
--     waiting for it: a renewal never stands beside another large claim).
--   `file_names_claim_large(place, row_id, queued_at, attempts, lease)`
--     makes a small claim the one large claim, for a row a whole read did
--     not read: such a row is read in slices, as a large row is, and so
--     under the same one slot. The lock is tried in a statement of its own
--     and never waited for, as the page's is. Refused because the slot is
--     taken, the row is let go (never backed off, never recorded: a refusal
--     is no failure) and marked `large_text`, so the page hands it out only
--     as the large row from then on, in queue order: refused at most once per
--     queueing, it cannot loop, and it waits for the slot in line with every
--     large row, so it cannot starve. The function's comment has the rule.
--     These three act on the caller's own claim only: the entry's queue time
--     and its `attempts`, as the page returned them, must both still be the
--     caller's (a write queues the row under a new queue time and counts its
--     attempts from 0 again, so neither says it alone).
--
-- THE NUMBERS the backend filler shares (a backend test holds them equal):
-- 65536 stored bytes, a large row; 2097152 stored bytes, the ceiling past
-- which a row is never cast.
--
-- LOCKS. The tables, their indexes and the functions are new and lock
-- nothing that exists. Each `CREATE OR REPLACE TRIGGER` takes SHARE ROW
-- EXCLUSIVE on its table (writes wait, reads do not), held until this file
-- commits: that is why the six triggers come last, jobs first, then
-- workflow_executions, then app_runs, each wait bounded by the lock_timeout.
-- (`DROP TRIGGER IF EXISTS` takes ACCESS EXCLUSIVE, which stops reads too,
-- even when there is no trigger to drop: measured, so it is not used.) No
-- statement reads or rewrites the three tables or builds an index on them.
--
-- Safe to re-run: IF NOT EXISTS, CREATE OR REPLACE (functions and triggers).
SET LOCAL lock_timeout = '2s';

-- ---------------------------------------------------------------------------
-- The tables.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stored_file_names (
  place text NOT NULL CHECK (place IN ('jobs', 'workflow_executions', 'app_runs')),
  row_id uuid NOT NULL,
  names text[] NOT NULL,
  CONSTRAINT stored_file_names_pkey PRIMARY KEY (place, row_id)
);
-- No pending list (fastupdate off): the lookup probes this index once per
-- name, and every probe would otherwise scan the whole pending list (measured:
-- 200 names took ~200 ms with one, ~1 ms without).
CREATE INDEX IF NOT EXISTS idx_stored_file_names_names ON public.stored_file_names USING gin (names) WITH (fastupdate = off);

CREATE TABLE IF NOT EXISTS public.file_names_unread (
  place text NOT NULL CHECK (place IN ('jobs', 'workflow_executions', 'app_runs')),
  row_id uuid NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  too_large boolean NOT NULL DEFAULT false,
  claimed_until timestamptz,
  claimed_large boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0,
  -- A whole read could not fit its text: read in slices, as a large row is.
  large_text boolean NOT NULL DEFAULT false,
  CONSTRAINT file_names_unread_pkey PRIMARY KEY (place, row_id)
);
CREATE INDEX IF NOT EXISTS idx_file_names_unread_queue ON public.file_names_unread (place, queued_at);
-- The large row claimed now, if any: one probe, however long the queue.
CREATE INDEX IF NOT EXISTS idx_file_names_unread_large_claim ON public.file_names_unread (claimed_until) WHERE claimed_large;

ALTER TABLE public.stored_file_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_names_unread ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stored_file_names FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.file_names_unread FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.stored_file_names TO service_role;
GRANT SELECT ON TABLE public.file_names_unread TO service_role;

-- ---------------------------------------------------------------------------
-- The registry, and which rows are in flight.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stored_file_name_sources()
RETURNS TABLE(place text, json_columns text[], text_columns text[])
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT v.place, v.json_columns, v.text_columns
  FROM (VALUES
    ('jobs',
     ARRAY['input_data', 'output_data', 'held_output_data', 'held_completion_fields', 'held_objects',
           'restricted_output_data', 'metadata', 'server_output', 'video_assembly_recovery', 'submission_context']::text[],
     ARRAY['cover_url', 'title']::text[]),
    ('workflow_executions',
     ARRAY['node_states', 'inline_graph', 'input_overrides', 'trigger_data', 'video_link_files']::text[],
     ARRAY[]::text[]),
    ('app_runs',
     ARRAY['node_states', 'input_values']::text[],
     ARRAY[]::text[])
  ) AS v(place, json_columns, text_columns)
$$;

CREATE OR REPLACE FUNCTION public.file_names_row_in_flight(p_place text, p_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(CASE p_place
    WHEN 'jobs' THEN p_status IN ('pending', 'queued', 'processing', 'pending_review')
    WHEN 'workflow_executions' THEN p_status IN ('pending', 'running', 'stopping')
    ELSE false
  END, false)
$$;

-- ---------------------------------------------------------------------------
-- The trigger functions (the triggers themselves are the last statements).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stored_file_names_mark()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- As text: TG_TABLE_NAME is a `name` (collation "C"), and comparing `place`
  -- with it would not use the key (a scan of the whole table on every write).
  v_place text := TG_TABLE_NAME;
BEGIN
  DELETE FROM public.stored_file_names AS n
   WHERE n.place = v_place AND n.row_id = NEW.id;
  IF public.file_names_row_in_flight(v_place, NEW.status) THEN
    DELETE FROM public.file_names_unread AS u
     WHERE u.place = v_place AND u.row_id = NEW.id;
  ELSE
    INSERT INTO public.file_names_unread AS u (place, row_id, queued_at, too_large, claimed_until, claimed_large, attempts, large_text)
    VALUES (v_place, NEW.id, clock_timestamp(), false, NULL, false, 0, false)
    ON CONFLICT ON CONSTRAINT file_names_unread_pkey DO UPDATE
       SET queued_at = excluded.queued_at, too_large = false, claimed_until = NULL, claimed_large = false, attempts = 0,
           large_text = false;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.stored_file_names_forget()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_place text := TG_TABLE_NAME;
BEGIN
  DELETE FROM public.stored_file_names AS n
   WHERE n.place = v_place AND n.row_id = OLD.id;
  DELETE FROM public.file_names_unread AS u
   WHERE u.place = v_place AND u.row_id = OLD.id;
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- The filler's functions.
-- ---------------------------------------------------------------------------
-- Its answer gained `large` (which lane each row was handed out in): a changed
-- return type needs the old function dropped first.
DROP FUNCTION IF EXISTS public.file_names_unread_page(text, integer, integer);
CREATE OR REPLACE FUNCTION public.file_names_unread_page(p_place text, p_limit integer, p_lease_seconds integer)
RETURNS TABLE(row_id uuid, queued_at timestamptz, stored_bytes bigint, attempts integer, version text, large boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_columns text[];
  v_size text;
  v_until timestamptz;
  v_head uuid[];
  v_head_large boolean := false;
  v_locked boolean := false;
  v_large uuid[] := '{}';
  v_small uuid[] := '{}';
BEGIN
  SELECT s.json_columns || s.text_columns INTO v_columns
    FROM public.stored_file_name_sources() AS s WHERE s.place = p_place;
  IF v_columns IS NULL THEN
    RAISE EXCEPTION 'file_names_unread_page: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_lease_seconds IS NULL OR p_lease_seconds < 1 THEN
    RAISE EXCEPTION 'file_names_unread_page: the limit and the lease must be at least 1' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- The one-large-row check below sees the claims other callers committed
  -- only because each statement here takes a fresh snapshot.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'file_names_unread_page: needs READ COMMITTED, not %', current_setting('transaction_isolation')
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  v_until := now() + make_interval(secs => p_lease_seconds);
  -- The row's stored size: each column as stored, nothing read whole.
  v_size := (SELECT string_agg(format('coalesce(pg_column_size(s.%I), 0)::bigint', c), ' + ') FROM unnest(v_columns) AS c);

  -- At most one large row, from the place's `p_limit` oldest claimable rows.
  -- A row is large when it is stored at 65536 bytes or more, or when it is
  -- marked `large_text` (a whole read could not fit its text). The lock is
  -- asked for only when one of them is large, and never waited for: a caller
  -- that does not get it hands out no large row this time. Whoever holds it
  -- checks that no large claim is live and claims one, in one transaction,
  -- so two callers never both hand one out.
  v_head := ARRAY(
    SELECT u.row_id FROM public.file_names_unread AS u
     WHERE u.place = p_place AND NOT u.too_large
       AND (u.claimed_until IS NULL OR u.claimed_until < now())
     ORDER BY u.queued_at
     LIMIT p_limit);
  v_head_large := EXISTS (SELECT 1 FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = ANY (v_head) AND u.large_text);
  IF NOT v_head_large THEN
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM public.%I AS s WHERE s.id = ANY ($1) AND (%s) >= 65536)', p_place, v_size)
      INTO v_head_large
      USING v_head;
  END IF;
  IF v_head_large THEN
    -- The lock in a statement of its own, the check for a live claim in the
    -- next: only a statement begun after the lock is held sees every claim
    -- committed before it.
    v_locked := pg_try_advisory_xact_lock(hashtext('file_names_large'));
  END IF;
  IF v_locked
     AND NOT EXISTS (SELECT 1 FROM public.file_names_unread AS u WHERE u.claimed_large AND u.claimed_until > now()) THEN
    EXECUTE format($q$
      WITH c AS (
        SELECT u.place, u.row_id
          FROM public.file_names_unread AS u
          LEFT JOIN public.%I AS s ON s.id = u.row_id
         WHERE u.place = $1 AND u.row_id = ANY ($2) AND NOT u.too_large
           AND (u.claimed_until IS NULL OR u.claimed_until < now())
           AND (u.large_text OR (%s) >= 65536)
         ORDER BY u.queued_at
         LIMIT 1
           FOR UPDATE OF u SKIP LOCKED
      ), claimed AS (
        UPDATE public.file_names_unread AS u
           SET claimed_until = $3, claimed_large = true, attempts = u.attempts + 1
          FROM c
         WHERE u.place = c.place AND u.row_id = c.row_id
        RETURNING u.row_id
      )
      SELECT coalesce(array_agg(claimed.row_id), '{}') FROM claimed
    $q$, p_place, v_size)
    INTO v_large
    USING p_place, v_head, v_until;
  END IF;

  -- The rest of the page: small rows, oldest first, past any large ones (a
  -- row marked `large_text` is never one: it waits for the large slot).
  IF p_limit > cardinality(v_large) THEN
    EXECUTE format($q$
      WITH c AS (
        SELECT u.place, u.row_id
          FROM public.file_names_unread AS u
          LEFT JOIN public.%I AS s ON s.id = u.row_id
         WHERE u.place = $1 AND NOT u.too_large AND NOT u.large_text
           AND (u.claimed_until IS NULL OR u.claimed_until < now())
           AND (%s) < 65536
         ORDER BY u.queued_at
         LIMIT $2
           FOR UPDATE OF u SKIP LOCKED
      ), claimed AS (
        UPDATE public.file_names_unread AS u
           SET claimed_until = $3, claimed_large = false, attempts = u.attempts + 1
          FROM c
         WHERE u.place = c.place AND u.row_id = c.row_id
        RETURNING u.row_id
      )
      SELECT coalesce(array_agg(claimed.row_id), '{}') FROM claimed
    $q$, p_place, v_size)
    INTO v_small
    USING p_place, p_limit - cardinality(v_large), v_until;
  END IF;

  -- `large`: the row was handed out as the one large row (its reader reads it
  -- in slices, under that claim).
  RETURN QUERY EXECUTE format($q$
    SELECT u.row_id, u.queued_at, (%s), u.attempts, s.xmin::text, u.claimed_large
      FROM public.file_names_unread AS u
      LEFT JOIN public.%I AS s ON s.id = u.row_id
     WHERE u.place = $1 AND u.row_id = ANY ($2)
     ORDER BY u.queued_at
  $q$, v_size, p_place)
  USING p_place, v_large || v_small;
END;
$$;

-- The bytes a string takes in a jsonb value's text, its two quotes included:
-- what `to_jsonb(p_string)::text` would be long, found without rendering the
-- string whole. The text of a string can take six times its bytes, so one
-- that might not fit what is left is measured first: 1 MiB of it at a time
-- (each part cut between two characters and rendered alone: an escape never
-- depends on its neighbours, so the parts' lengths add up to the whole's).
-- NULL as soon as the length passes `p_most`, or as soon as rendering the
-- next part would take the work past `p_work` (24 a byte of text, as the
-- walk charges all rendering): the caller charges 24 a byte of the length it
-- is given. Besides the string: one copy of it, and at most 1 MiB and its
-- text.
CREATE OR REPLACE FUNCTION public.file_names_json_string_bytes(p_string text, p_most bigint, p_work bigint)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
DECLARE
  v_bytes bytea := convert_to(p_string, 'UTF8');
  v_n integer := octet_length(v_bytes);
  v_from integer := 1;
  v_to integer;
  v_len bigint := 2;
BEGIN
  -- (Its two quotes alone may not fit.)
  IF v_len > p_most THEN
    RETURN NULL;
  END IF;
  WHILE v_from <= v_n LOOP
    v_to := least(v_from + 1048576, v_n + 1);
    -- Not inside a character: a byte that continues one is 10xxxxxx.
    WHILE v_to <= v_n AND (get_byte(v_bytes, v_to - 1) & 192) = 128 LOOP
      v_to := v_to + 1;
    END LOOP;
    IF 24 * (v_len + 6 * (v_to - v_from)::bigint) > p_work THEN
      RETURN NULL;
    END IF;
    v_len := v_len + octet_length(to_jsonb(convert_from(substring(v_bytes FROM v_from FOR v_to - v_from), 'UTF8'))::text) - 2;
    IF v_len > p_most THEN
      RETURN NULL;
    END IF;
    v_from := v_to;
  END LOOP;
  RETURN v_len;
END;
$$;

-- (Every shape this function had before this file was released, the last one
-- included: its answer's columns changed, which a replace cannot do.)
DROP FUNCTION IF EXISTS public.file_names_json_texts(jsonb, bigint);
DROP FUNCTION IF EXISTS public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint);
DROP FUNCTION IF EXISTS public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, text[]);
DROP FUNCTION IF EXISTS public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[]);
DROP FUNCTION IF EXISTS public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint);
-- One jsonb value, read for its file names. It is never rendered whole: it is
-- walked, and returned as PIECES of the text `value::text` gives, each key
-- and string in them rendered exactly as that text renders it:
--   an object's member whose value is a string of at most 262144 bytes, or a
--     container rendered whole (below): its key in front (`"key": value`; a
--     key that with its value passes 262144 bytes is a piece of its own);
--   the key alone, of any other member: a number, a boolean, a null (never
--     rendered), a bigger string, a container not rendered whole;
--   an array's strings, a run of them together as an array (`["a", "b"]`)
--     when they are at most 262144 bytes, else each on its own;
--   an array's container rendered whole;
--   a string bigger than 262144 bytes, alone.
-- A CONTAINER IS RENDERED WHOLE only when its text is bounded by its bytes.
-- A string's text is at most six times its bytes (a run of control
-- characters), but a number's is not bounded by its bytes at all: 12 bytes
-- render as up to 147457 (`1e131071`, 131072 digits; `0e-16383`, 16385
-- characters). So:
--   a container of at most 256 bytes is rendered (it holds at most 20
--     numbers);
--   one of at most 262144 bytes has its nodes' types counted where they lie.
--     An array that holds no string and no object gives no piece at all.
--     With at most 32 numbers it is rendered; with more, each number is
--     looked at first, and it is rendered only when none has more than 40
--     digits on either side of its point (84 bytes of text at most, its
--     separator included);
--   a container rendered without its numbers looked at is checked once
--     rendered: longer than six times its bytes and 84 for each number it can
--     hold, it holds a longer number, and its text is not used;
--   any other, and one whose text is not used, is read member by member in
--     its turn, as the value itself always is: there an array's numbers,
--     booleans and nulls are passed over, and a member that is one gives its
--     key alone.
-- So a piece is at most 13 times its bytes (six for its keys and strings, 84
-- for each 12 bytes of numbers), at most 3407892 bytes, unless it is one
-- string or key bigger than 262144 bytes, at most six times its bytes; a
-- value's texts are at most 13 times its bytes in all; and the longest text
-- rendered and not used is 6291520 bytes (32 numbers at 147457, and six times
-- 262144).
-- A name is made of characters no JSON punctuation holds (798) and needs four
-- hyphens inside it, which no number's text has: it never spans two pieces
-- and never lies in a number, so the names the pieces hold are exactly the
-- names of `value::text` (the proof holds this on adversarial values). Pieces
-- are joined (`\n`) into chunks of about 1 MiB: a run of pieces ends once its
-- text reaches 1 MiB, and a chunk is closed once it holds 1 MiB, so a chunk
-- is under 2 MiB and one piece. The value
-- must come decompressed and in memory (`column #> '{}'`, as both callers
-- pass it): one read straight off a row would be fetched, and decompressed,
-- again by every read below, so a compressed one is refused.
--
-- OFFSETS. Each piece takes its bytes plus one (its separator), counted from
-- `p_start` (where this value starts in its row): the walk's order and these
-- offsets are the same on every call, so a caller can read a value in slices.
-- Only pieces starting at or after `p_from` are returned; with `p_slice` set,
-- the walk stops right after the piece that brings the returned bytes to
-- `p_slice`, and `next_from` is the offset after it. A piece is never split,
-- so an answer holds up to `p_slice` - 1 bytes and one more piece: at most
-- 3407892 bytes, or one bigger string or key, which can be as long as the
-- budget allows. `used` is this value's length in offsets once walked to its
-- end; `returned`, the bytes returned; `work`, what the call has charged to
-- its work budget (below), this value included.
--
-- THE TEXT BUDGET. A value bigger, decompressed, than `p_budget` less
-- `p_start` is not read at all (`too_large`), and neither is a piece that
-- ends past `p_budget`: each piece of a run is checked, once the run is
-- rendered, against what is exactly left. A string bigger than 262144 bytes,
-- or a key, that might not fit at six times its bytes is measured before it
-- is rendered, 1 MiB at a time (`file_names_json_string_bytes`). So nothing
-- is ever rendered that is more than one run (1 MiB and a piece) or one text
-- not used (6291520 bytes) past the budget.
--
-- THE WORK BUDGET. What a call may do is bounded by the value's size, never
-- by its shape: each value has 2 GiB and 512 times its bytes, and a call (a
-- row's values one after another: `p_work` is what the ones before charged)
-- 8 GiB in all. The unit is a quarter of a nanosecond of this function's own
-- work as measured (4096 of them a microsecond). Each charge is made BEFORE
-- the work it pays for, but rendering, whose length is known only once it is
-- done: at most one run (1 MiB and a piece), or one text not used, is
-- rendered before its charge. Past the budget the value is `too_large`.
--   a container read member by member: 4 times its bytes (its copy, and its
--     members' copies, each made twice), its path's bytes, and 4096 for each
--     level of that path; and 65536 when it is found, for its place in the
--     list and the statements that will open it;
--   an object's keys, listed: 2 times its bytes (the statement that lists
--     them is handed a copy of it), except the value's own, which the
--     caller's query lists;
--   an object's member: 12288 (its read, and its share of that list);
--   an array's run: 16384 (its paths are built and read whatever its
--     length), and 512 an element; 512 more an element when the run holds
--     strings (they are read together), 512 more when its elements are looked
--     at one by one (it holds a container, or strings that did not go
--     together), and 5120 for each element copied on its own. A run that ends
--     early (its text reached 1 MiB, or a string bigger than one piece came)
--     gets back only the 512 of each element it did not look at, and the next
--     run is as long as it got: an array is never read again and again for a
--     few elements at a time unpaid;
--   a container whose nodes are counted: 2048, and 384 a node (96 a byte
--     held for it until they are counted: a node takes 4 bytes or more); when
--     its numbers are looked at, 384 a node more and 1536 a number;
--   rendering, a text not used included, and measuring a string before it:
--     24 a byte of text.
-- So: no path from the value's root is ever read for a member, and a long
-- key above many members is paid for once, when its container is copied. A
-- chain of containers that each hold nearly all of the value is paid for at
-- every level, and ends `too_large` after about 85 objects or 128 arrays
-- (more, for a value small beside the 2 GiB; fewer past 12 MiB, where the
-- call's 8 GiB holds: about 21 objects at 64 MiB). A run's own cost does not
-- depend on its length, and a run with no string to read makes the next one
-- twice as long (up to 4096), so an array is not read a few elements at a
-- time for long. Members alone use the budget up only when they are tiny and
-- in their hundreds of thousands, or past what the 8 GiB pays for: about
-- 650,000 members of objects bigger than 262144 bytes, 1,200,000 small
-- containers of such arrays, 6,000,000 strings or 16,000,000 numbers of
-- arrays in one call. Measured, on the machine the proof was written on
-- (under heavy load at the time): 2,800 to 7,400 units charged for each
-- microsecond spent, over every shape tried, so 8 GiB of work is 1.2 to 3.1
-- seconds there. Documents as they are written took a quarter to six tenths
-- of it at 34 to 48 MB (nodes with their outputs, a transcript of 600,000
-- words, wide maps of settings), and a list of 60,000 records of 40 numbers
-- each (51 MB), where every number is looked at, eight tenths.
--
-- MEMORY, besides the value itself, at any one time. (The value is
-- decompressed by its caller before the walk can refuse it for its size: a
-- row at the stored ceiling can hold about 175 MB. One that is itself a
-- string is copied once more there, by `#> '{}'`. A value that is read is at
-- most the budget.)
--   one container read member by member, copied out (two copies for the
--     moment the copy is made); the value itself is read in place;
--   for an object, its keys (their bytes and about 8 each), 65536 of them at
--     a time as a list; and, while the statement that lists them runs, one
--     more copy of the object and that statement's own list of the keys (24
--     bytes a key, more for a key over 7 bytes: a member takes at least 9
--     bytes of its object, so at most about 4 times the object, and a small
--     part of it unless its members are tiny), sorted within `work_mem`;
--   one run: up to 256 members of an object, or up to 4096 elements of an
--     array (their types, 13 bytes each; their strings, copied once more:
--     a run is as long as the last one's strings were short, so about 262144
--     bytes of them unless they suddenly grow, and never more than the
--     array's own); its pieces, 1 MiB of text and one more piece (at most
--     3407892 bytes, or one text of at most 6291520 that is not used), and
--     about four copies of that text while it is joined and handed over;
--   one container of at most 262144 bytes being counted: its copy; its
--     nodes' types (at most 65536 of them, about 11 bytes each, twice); its
--     numbers, copied once more; and what reading them leaves until the
--     member is done with, about 150 bytes a node (10 MB at most);
--   one string bigger than 262144 bytes: its copy, and about four copies of
--     its text while it is rendered and handed over; while it is measured,
--     two copies of it, and 1 MiB of it with that part's text;
--   the containers yet to read: each its key or index and 40 bytes (their
--     keys are parts of the value, and the 65536 each is charged holds their
--     number to 131072 in a call);
--   and the pieces returned.
-- No copy is made per level or per member beyond these. `p_root_keys`: the
-- value's keys, when it is an object, in its own order, one array for every
-- 65536 of them (`ARRAY(SELECT jsonb_agg(k.key ORDER BY k.o) FROM
-- jsonb_object_keys(value) WITH ORDINALITY AS k(key, o) GROUP BY (k.o - 1) /
-- 65536 ORDER BY (k.o - 1) / 65536)` in the caller's query, where the value
-- is not a parameter and nothing is copied).
CREATE OR REPLACE FUNCTION public.file_names_json_texts(
  p_doc jsonb, p_budget bigint, p_start bigint DEFAULT 0, p_from bigint DEFAULT 0, p_slice bigint DEFAULT NULL,
  p_root_keys jsonb[] DEFAULT NULL, p_work bigint DEFAULT 0,
  OUT texts text[], OUT used bigint, OUT too_large boolean, OUT next_from bigint, OUT returned bigint, OUT work bigint)
LANGUAGE plpgsql
IMMUTABLE
-- PARALLEL UNSAFE: its exception block opens a subtransaction, which a
-- parallel worker cannot.
PARALLEL UNSAFE
SET search_path = ''
-- A statement handed a value as a parameter is planned with that value copied
-- into its plan, twice over, unless the plan is the generic one (measured: a
-- key list over a 58 MB object held 168 MB more while it ran, 58 MB with
-- this).
SET plan_cache_mode = force_generic_plan
AS $$
DECLARE
  -- The containers to read, the value first: each one's parent in this list,
  -- its key or index there, its kind, its bytes, and its path's bytes and
  -- length. Only a container read member by member is ever added.
  q_parent integer[] := ARRAY[0];
  q_seg text[] := ARRAY[NULL::text];
  q_kind text[];
  q_size bigint[];
  q_plen bigint[] := ARRAY[0::bigint];
  q_depth integer[] := ARRAY[0];
  v_next integer := 0;
  v_open boolean := false;
  v_x jsonb;
  v_path text[];
  v_kind text;
  v_size bigint;
  v_work bigint;
  v_work_max bigint;
  v_pages jsonb[];
  v_page integer := 0;
  v_page_keys jsonb;
  v_keys text[];
  v_n integer := 0;
  v_i integer := 0;
  v_k integer;
  v_run integer;
  v_done integer;
  v_run_text bigint;
  v_width integer;
  v_types jsonb;
  v_strings jsonb;
  v_strings_done integer;
  v_batched boolean;
  v_left bigint;
  v_key text;
  v_seg text;
  v jsonb;
  v_t text;
  v_sz bigint;
  v_how integer;
  v_nodes jsonb;
  v_count integer;
  v_numbers integer;
  v_j integer;
  v_txt text;
  v_piece text;
  v_big text;
  v_len bigint;
  v_new text[];
  v_offset bigint;
  v_buf text[] := '{}';
  v_buf_bytes bigint := 0;
  v_out text[] := '{}';
BEGIN
  texts := NULL;
  used := 0;
  too_large := false;
  next_from := NULL;
  returned := 0;
  work := coalesce(p_work, 0);
  v_offset := coalesce(p_start, 0);
  IF p_doc IS NULL THEN
    texts := '{}';
    RETURN;
  END IF;
  -- A compressed value would be decompressed again by every read below, and
  -- its size here would be its compressed one: refused.
  IF pg_column_compression(p_doc) IS NOT NULL THEN
    RAISE EXCEPTION 'file_names_json_texts: the value must come decompressed (column #> ''{}'')'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Its bytes, decompressed, past what is left: not read.
  v_size := pg_column_size(p_doc);
  IF v_size > p_budget - v_offset THEN
    too_large := true;
    RETURN;
  END IF;
  v_kind := jsonb_typeof(p_doc);
  IF v_kind NOT IN ('object', 'array', 'string') THEN
    texts := '{}';
    RETURN;
  END IF;
  q_kind := ARRAY[v_kind];
  q_size := ARRAY[v_size];
  -- The work budget: this value's own, on top of what the call has charged
  -- already, within the call's.
  v_work_max := least(work + 2147483648 + 512 * v_size, 8589934592);
  v_work := work;
  BEGIN
    <<pieces>>
    LOOP
      v_new := '{}';
      v_big := NULL;
      v_left := p_budget - v_offset;
      IF NOT v_open THEN
        EXIT pieces WHEN v_next >= cardinality(q_parent);
        v_next := v_next + 1;
        v_kind := q_kind[v_next];
        v_size := q_size[v_next];
        IF v_kind = 'string' THEN
          -- The value is itself a string: one piece. Its text can take six
          -- times its bytes: when that might not fit, it is measured first.
          IF 6 * v_size + 16 > v_left THEN
            v_len := public.file_names_json_string_bytes(p_doc #>> '{}', v_left - 1, v_work_max - v_work);
            IF v_len IS NULL THEN
              -- (What it rendered before it stopped is charged all the same.)
              v_work := v_work + 24 * least(6 * v_size + 16, v_left + 6291472);
              too_large := true;
              EXIT pieces;
            END IF;
            v_work := v_work + 24 * v_len;
          END IF;
          v_big := p_doc::text;
        ELSE
          -- A container: charged before it is copied.
          v_work := v_work + 4 * v_size + q_plen[v_next] + 4096 * q_depth[v_next];
          IF v_work > v_work_max THEN
            too_large := true;
            EXIT pieces;
          END IF;
          IF v_next > 1 THEN
            v_k := q_depth[v_next];
            v_path := array_fill(NULL::text, ARRAY[v_k]);
            v_i := v_next;
            WHILE v_k > 0 LOOP
              v_path[v_k] := q_seg[v_i];
              v_i := q_parent[v_i];
              v_k := v_k - 1;
            END LOOP;
            v_x := p_doc #> v_path;
            v_path := NULL;
            IF v_x IS NULL THEN
              RAISE EXCEPTION 'file_names_json_texts: a container was not found where it was read' USING ERRCODE = 'data_exception';
            END IF;
          END IF;
          v_i := 0;
          IF v_kind = 'array' THEN
            v_n := jsonb_array_length(CASE WHEN v_next = 1 THEN p_doc ELSE v_x END);
            -- Its first run: all of a small array, 64 elements of a bigger one.
            v_width := CASE WHEN v_size <= 1048576 THEN 4096 ELSE 64 END;
            v_strings_done := 0;
          ELSE
            -- An object's keys, listed once, in its own order: one array for
            -- every 65536 of them. The value's own come from the caller when
            -- it has them; any other list is one statement over the object,
            -- which is handed a copy of it.
            IF v_next = 1 AND p_root_keys IS NOT NULL THEN
              v_pages := p_root_keys;
            ELSE
              v_work := v_work + 2 * v_size;
              IF v_work > v_work_max THEN
                too_large := true;
                EXIT pieces;
              END IF;
              IF v_next = 1 THEN
                v_pages := ARRAY(SELECT jsonb_agg(t.k ORDER BY t.o)
                                   FROM jsonb_object_keys(p_doc) WITH ORDINALITY AS t(k, o)
                                  GROUP BY (t.o - 1) / 65536 ORDER BY (t.o - 1) / 65536);
              ELSE
                v_pages := ARRAY(SELECT jsonb_agg(t.k ORDER BY t.o)
                                   FROM jsonb_object_keys(v_x) WITH ORDINALITY AS t(k, o)
                                  GROUP BY (t.o - 1) / 65536 ORDER BY (t.o - 1) / 65536);
              END IF;
            END IF;
            v_page := 0;
            v_n := 0;
          END IF;
          -- (An empty array has no run to read.)
          v_open := v_kind = 'object' OR v_n > 0;
        END IF;
      END IF;
      IF v_open AND v_kind = 'object' THEN
        IF v_i >= v_n AND v_page < cardinality(v_pages) THEN
          -- The next 65536 of its keys.
          v_page := v_page + 1;
          v_page_keys := v_pages[v_page];
          v_keys := ARRAY(SELECT e.k FROM jsonb_array_elements_text(v_page_keys) WITH ORDINALITY AS e(k, o) ORDER BY e.o);
          v_page_keys := NULL;
          v_n := cardinality(v_keys);
          v_i := 0;
        END IF;
        -- A run of its members: up to 256, or 1 MiB of their text, charged
        -- before they are read.
        v_run := least(256, v_n - v_i);
        v_work := v_work + 12288 * v_run;
        IF v_work > v_work_max THEN
          too_large := true;
          EXIT pieces;
        END IF;
        v_run_text := 0;
        v_done := v_run;
        FOR v_k IN 1 .. v_run LOOP
          v_key := v_keys[v_i + v_k];
          v := (CASE WHEN v_next = 1 THEN p_doc ELSE v_x END) -> v_key;
          IF v IS NULL THEN
            RAISE EXCEPTION 'file_names_json_texts: the keys given are not the value''s' USING ERRCODE = 'invalid_parameter_value';
          END IF;
          v_sz := pg_column_size(v);
          v_t := jsonb_typeof(v);
          -- What becomes of its value: 0, nothing (a number, a boolean, a
          -- null, or a container that holds no string and no key); 1, its
          -- text; 2, a string of its own; 3, read member by member later.
          IF v_t = 'string' THEN
            v_how := CASE WHEN v_sz <= 262144 THEN 1 ELSE 2 END;
          ELSIF v_t NOT IN ('object', 'array') THEN
            v_how := 0;
          ELSIF v_sz <= 256 THEN
            -- At most 20 numbers, of 12 bytes or more each.
            v_how := 1;
            v_numbers := v_sz / 12;
          ELSIF v_sz > 262144 THEN
            v_how := 3;
          ELSE
            -- A container of 257 to 262144 bytes: its nodes' types, counted
            -- where they lie (2048, and 96 a byte held for it until they are
            -- counted, 384 each).
            v_work := v_work + 2048 + 96 * v_sz;
            IF v_work > v_work_max THEN
              too_large := true;
              EXIT pieces;
            END IF;
            v_nodes := jsonb_path_query_array(v, 'strict $.**.type()');
            v_count := jsonb_array_length(v_nodes);
            v_work := v_work - 96 * v_sz + 384 * v_count;
            v_txt := v_nodes::text;
            v_nodes := NULL;
            v_numbers := (octet_length(v_txt) - octet_length(replace(v_txt, '"number"', ''))) / 8;
            IF strpos(v_txt, '"string"') = 0 AND strpos(v_txt, '"object"') = 0 THEN
              -- No string and no key in it: no piece.
              v_how := 0;
            ELSIF v_numbers <= 32 THEN
              v_how := 1;
            ELSE
              -- More numbers than a piece may hold unseen: each is looked at
              -- (384 a node to find them, 1536 a number), and the container
              -- is rendered whole only when none of them has more than 40
              -- digits on either side of its point (84 bytes of text at most).
              v_work := v_work + 384 * v_count + 1536 * v_numbers;
              IF v_work > v_work_max THEN
                too_large := true;
                EXIT pieces;
              END IF;
              v_nodes := jsonb_path_query_array(v, 'strict $.** ? (@.type() == "number")');
              v_how := CASE WHEN jsonb_path_exists(v_nodes, 'strict $[*] ? (@ >= 1e40 || @ <= -1e40)') THEN 3 ELSE 1 END;
              IF v_how = 1 THEN
                FOR v_j IN 0 .. v_numbers - 1 LOOP
                  IF scale((v_nodes -> v_j)::numeric) > 40 THEN
                    v_how := 3;
                    EXIT;
                  END IF;
                END LOOP;
              END IF;
              v_nodes := NULL;
            END IF;
            v_txt := NULL;
          END IF;
          -- A key that might not fit what is left after this run's pieces so
          -- far (its text can take six times its bytes) is measured before
          -- it is rendered.
          IF 6 * octet_length(v_key) + 16 > v_left - v_run_text THEN
            v_len := public.file_names_json_string_bytes(v_key, v_left - v_run_text - 1, v_work_max - v_work);
            IF v_len IS NULL THEN
              v_work := v_work + 24 * least(6 * octet_length(v_key) + 16, greatest(v_left - v_run_text, 0) + 6291472);
              too_large := true;
              EXIT pieces;
            END IF;
            v_work := v_work + 24 * v_len;
          END IF;
          IF v_how = 1 THEN
            -- Its text. A container's is checked: longer than six times its
            -- bytes and 84 for each number it can hold, it holds a number
            -- longer than that (one the walk did not look at). It is then
            -- not used (its rendering is paid for all the same) and the
            -- container is read member by member.
            v_txt := v::text;
            IF v_t <> 'string' AND octet_length(v_txt) > 6 * v_sz + 16 + 84 * v_numbers THEN
              v_work := v_work + 24 * octet_length(v_txt);
              IF v_work > v_work_max THEN
                too_large := true;
                EXIT pieces;
              END IF;
              v_how := 3;
            END IF;
          END IF;
          v_piece := to_jsonb(v_key)::text;
          IF v_how = 1 AND octet_length(v_key) + v_sz <= 262144 THEN
            -- Its key and its value, as the column's text renders them.
            v_piece := v_piece || ': ' || v_txt;
          END IF;
          v_new := array_append(v_new, v_piece);
          v_run_text := v_run_text + octet_length(v_piece) + 1;
          IF v_how = 1 AND octet_length(v_key) + v_sz > 262144 THEN
            -- A long key: its value is a piece of its own.
            v_new := array_append(v_new, v_txt);
            v_run_text := v_run_text + octet_length(v_txt) + 1;
          ELSIF v_how = 2 THEN
            -- A big string: its key, then a piece of its own, measured
            -- first when it might not fit.
            IF 6 * v_sz + 16 > v_left - v_run_text THEN
              v_len := public.file_names_json_string_bytes(v #>> '{}', v_left - v_run_text - 1, v_work_max - v_work);
              IF v_len IS NULL THEN
                v_work := v_work + 24 * least(6 * v_sz + 16, greatest(v_left - v_run_text, 0) + 6291472);
                too_large := true;
                EXIT pieces;
              END IF;
              v_work := v_work + 24 * v_len;
            END IF;
            v_big := v::text;
            v_done := v_k;
            EXIT;
          ELSIF v_how = 3 THEN
            -- A container read member by member: its key now, itself later,
            -- from its own copy (65536 for its place in the list).
            v_work := v_work + 65536;
            IF v_work > v_work_max THEN
              too_large := true;
              EXIT pieces;
            END IF;
            q_parent := array_append(q_parent, v_next);
            q_seg := array_append(q_seg, v_key);
            q_kind := array_append(q_kind, v_t);
            q_size := array_append(q_size, v_sz);
            q_plen := array_append(q_plen, q_plen[v_next] + octet_length(v_key));
            q_depth := array_append(q_depth, q_depth[v_next] + 1);
          END IF;
          v_txt := NULL;
          -- The run ends at 1 MiB of text.
          IF v_run_text >= 1048576 THEN
            v_done := v_k;
            EXIT;
          END IF;
        END LOOP;
        v := NULL;
        -- As far as the run got: the members it did not reach are not paid for.
        v_i := v_i + v_done;
        v_work := v_work - 12288 * (v_run - v_done);
        IF v_i >= v_n AND v_page >= cardinality(v_pages) THEN
          v_open := false;
          v_x := NULL;
          v_keys := NULL;
          v_pages := NULL;
        END IF;
      ELSIF v_open THEN
        -- A run of an array's elements, charged before it is read: 16384
        -- for the run itself (its paths are built and read whatever its
        -- length), 512 an element. Their types first, read where they lie:
        -- numbers, booleans and nulls are passed over without being touched
        -- again.
        v_run := least(v_width, v_n - v_i);
        v_work := v_work + 16384 + 512 * v_run;
        IF v_work > v_work_max THEN
          too_large := true;
          EXIT pieces;
        END IF;
        v_types := jsonb_path_query_array(CASE WHEN v_next = 1 THEN p_doc ELSE v_x END,
                     ('strict $[' || v_i || ' to ' || (v_i + v_run - 1) || '].type()')::jsonpath);
        v_run_text := 0;
        v_batched := true;
        IF v_types @> '["string"]' AND v_i + v_run > v_strings_done THEN
          -- Its strings, together (512 an element more, charged first): one
          -- piece when they are at most 262144 bytes and sure to fit, else
          -- each on its own, below. The next run is as long as these were
          -- short.
          v_work := v_work + 512 * v_run;
          IF v_work > v_work_max THEN
            too_large := true;
            EXIT pieces;
          END IF;
          v_strings := jsonb_path_query_array(CASE WHEN v_next = 1 THEN p_doc ELSE v_x END,
                         ('strict $[' || greatest(v_i, v_strings_done) || ' to ' || (v_i + v_run - 1) || '] ? (@.type() == "string")')::jsonpath);
          v_sz := pg_column_size(v_strings);
          IF v_sz <= 262144 AND 6 * (v_sz + 16) <= v_left THEN
            IF jsonb_array_length(v_strings) > 0 THEN
              v_piece := v_strings::text;
              v_new := array_append(v_new, v_piece);
              v_run_text := octet_length(v_piece) + 1;
            END IF;
            v_strings_done := v_i + v_run;
          ELSE
            v_batched := false;
          END IF;
          v_width := CASE WHEN v_sz > 262144 THEN greatest(1, v_width / 2)
                          WHEN v_sz < 65536 THEN least(4096, v_width * 2) ELSE v_width END;
          v_strings := NULL;
        ELSE
          -- No string to read in it: the next run is twice as long.
          v_width := least(4096, v_width * 2);
        END IF;
        IF NOT v_batched OR v_types @> '["object"]' OR v_types @> '["array"]' THEN
          -- Its containers (and its strings, when they did not go together),
          -- one at a time: 512 an element more for looking at each, and 5120
          -- before one is copied.
          v_work := v_work + 512 * v_run;
          IF v_work > v_work_max THEN
            too_large := true;
            EXIT pieces;
          END IF;
          v_done := v_run;
          FOR v_k IN 1 .. v_run LOOP
            v_t := v_types ->> (v_k - 1);
            CONTINUE WHEN v_t NOT IN ('object', 'array') AND (v_t <> 'string' OR v_i + v_k <= v_strings_done);
            v_work := v_work + 5120;
            IF v_work > v_work_max THEN
              too_large := true;
              EXIT pieces;
            END IF;
            v := (CASE WHEN v_next = 1 THEN p_doc ELSE v_x END) -> (v_i + v_k - 1);
            v_sz := pg_column_size(v);
            -- What becomes of it, as of an object's member.
            IF v_t = 'string' THEN
              v_how := CASE WHEN v_sz <= 262144 THEN 1 ELSE 2 END;
            ELSIF v_sz <= 256 THEN
              v_how := 1;
              v_numbers := v_sz / 12;
            ELSIF v_sz > 262144 THEN
              v_how := 3;
            ELSE
              -- A container of 257 to 262144 bytes: its nodes' types, counted
              -- where they lie (2048, and 96 a byte held for it until they are
              -- counted, 384 each).
              v_work := v_work + 2048 + 96 * v_sz;
              IF v_work > v_work_max THEN
                too_large := true;
                EXIT pieces;
              END IF;
              v_nodes := jsonb_path_query_array(v, 'strict $.**.type()');
              v_count := jsonb_array_length(v_nodes);
              v_work := v_work - 96 * v_sz + 384 * v_count;
              v_txt := v_nodes::text;
              v_nodes := NULL;
              v_numbers := (octet_length(v_txt) - octet_length(replace(v_txt, '"number"', ''))) / 8;
              IF strpos(v_txt, '"string"') = 0 AND strpos(v_txt, '"object"') = 0 THEN
                -- No string and no key in it: no piece.
                v_how := 0;
              ELSIF v_numbers <= 32 THEN
                v_how := 1;
              ELSE
                -- More numbers than a piece may hold unseen: each is looked at
                -- (384 a node to find them, 1536 a number), and the container
                -- is rendered whole only when none of them has more than 40
                -- digits on either side of its point (84 bytes of text at most).
                v_work := v_work + 384 * v_count + 1536 * v_numbers;
                IF v_work > v_work_max THEN
                  too_large := true;
                  EXIT pieces;
                END IF;
                v_nodes := jsonb_path_query_array(v, 'strict $.** ? (@.type() == "number")');
                v_how := CASE WHEN jsonb_path_exists(v_nodes, 'strict $[*] ? (@ >= 1e40 || @ <= -1e40)') THEN 3 ELSE 1 END;
                IF v_how = 1 THEN
                  FOR v_j IN 0 .. v_numbers - 1 LOOP
                    IF scale((v_nodes -> v_j)::numeric) > 40 THEN
                      v_how := 3;
                      EXIT;
                    END IF;
                  END LOOP;
                END IF;
                v_nodes := NULL;
              END IF;
              v_txt := NULL;
            END IF;
            IF v_how = 1 THEN
              -- Its text: a container's checked as an object's member's is.
              v_piece := v::text;
              IF v_t <> 'string' AND octet_length(v_piece) > 6 * v_sz + 16 + 84 * v_numbers THEN
                v_work := v_work + 24 * octet_length(v_piece);
                IF v_work > v_work_max THEN
                  too_large := true;
                  EXIT pieces;
                END IF;
                v_how := 3;
              ELSE
                v_new := array_append(v_new, v_piece);
                v_run_text := v_run_text + octet_length(v_piece) + 1;
              END IF;
            END IF;
            IF v_how = 2 THEN
              IF 6 * v_sz + 16 > v_left - v_run_text THEN
                v_len := public.file_names_json_string_bytes(v #>> '{}', v_left - v_run_text - 1, v_work_max - v_work);
                IF v_len IS NULL THEN
                  v_work := v_work + 24 * least(6 * v_sz + 16, greatest(v_left - v_run_text, 0) + 6291472);
                  too_large := true;
                  EXIT pieces;
                END IF;
                v_work := v_work + 24 * v_len;
              END IF;
              v_big := v::text;
              v_done := v_k;
              EXIT;
            ELSIF v_how = 3 THEN
              v_work := v_work + 65536;
              IF v_work > v_work_max THEN
                too_large := true;
                EXIT pieces;
              END IF;
              v_seg := (v_i + v_k - 1)::text;
              q_parent := array_append(q_parent, v_next);
              q_seg := array_append(q_seg, v_seg);
              q_kind := array_append(q_kind, v_t);
              q_size := array_append(q_size, v_sz);
              q_plen := array_append(q_plen, q_plen[v_next] + octet_length(v_seg));
              q_depth := array_append(q_depth, q_depth[v_next] + 1);
            END IF;
            IF v_run_text >= 1048576 THEN
              v_done := v_k;
              EXIT;
            END IF;
          END LOOP;
          v := NULL;
          -- As far as the run got. The elements it did not reach were not
          -- looked at; their types (and their strings) were read all the
          -- same, so those stay paid for, and the next run, which reads them
          -- again, is as long as this one got.
          IF v_done < v_run THEN
            v_work := v_work - 512 * (v_run - v_done);
            v_width := greatest(1, v_done);
            v_run := v_done;
          END IF;
        END IF;
        v_types := NULL;
        v_i := v_i + v_run;
        IF v_i >= v_n THEN
          v_open := false;
          v_x := NULL;
        END IF;
      END IF;
      -- The run's pieces, in order: each takes its bytes and a separator. Their
      -- rendering is charged by its length, 24 a byte, now that it is known:
      -- at most this one run is rendered before its charge.
      IF cardinality(v_new) > 0 THEN
        v_txt := array_to_string(v_new, E'\n');
        v_len := octet_length(v_txt) + 1;
        v_work := v_work + 24 * v_len;
        IF v_work > v_work_max THEN
          too_large := true;
          EXIT pieces;
        END IF;
        IF v_len <= v_left AND v_offset >= p_from AND (p_slice IS NULL OR returned + v_len < p_slice) THEN
          -- All of it is returned, and the slice goes on.
          v_buf := array_append(v_buf, v_txt);
          v_buf_bytes := v_buf_bytes + v_len;
          returned := returned + v_len;
          v_offset := v_offset + v_len;
          IF v_buf_bytes >= 1048576 THEN
            v_out := array_append(v_out, array_to_string(v_buf, E'\n'));
            v_buf := '{}';
            v_buf_bytes := 0;
          END IF;
        ELSIF v_len <= v_left AND v_offset + v_len <= p_from THEN
          -- All of it comes before the slice.
          v_offset := v_offset + v_len;
        ELSE
          -- The budget, the slice's start or its end falls inside it: piece
          -- by piece.
          FOREACH v_piece IN ARRAY v_new LOOP
            v_len := octet_length(v_piece) + 1;
            IF v_offset + v_len > p_budget THEN
              too_large := true;
              EXIT pieces;
            END IF;
            IF v_offset >= p_from THEN
              v_buf := array_append(v_buf, v_piece);
              v_buf_bytes := v_buf_bytes + v_len;
              returned := returned + v_len;
            END IF;
            v_offset := v_offset + v_len;
            IF v_buf_bytes >= 1048576 THEN
              v_out := array_append(v_out, array_to_string(v_buf, E'\n'));
              v_buf := '{}';
              v_buf_bytes := 0;
            END IF;
            IF p_slice IS NOT NULL AND returned >= p_slice THEN
              next_from := v_offset;
              EXIT pieces;
            END IF;
          END LOOP;
        END IF;
        v_txt := NULL;
        v_piece := NULL;
      END IF;
      v_new := NULL;
      -- Then a big string, a chunk of its own.
      IF v_big IS NOT NULL THEN
        v_len := octet_length(v_big) + 1;
        v_work := v_work + 24 * v_len;
        IF v_work > v_work_max OR v_offset + v_len > p_budget THEN
          too_large := true;
          EXIT pieces;
        END IF;
        IF v_offset >= p_from THEN
          IF cardinality(v_buf) > 0 THEN
            v_out := array_append(v_out, array_to_string(v_buf, E'\n'));
            v_buf := '{}';
            v_buf_bytes := 0;
          END IF;
          v_out := array_append(v_out, v_big);
          returned := returned + v_len;
        END IF;
        v_big := NULL;
        v_offset := v_offset + v_len;
        IF p_slice IS NOT NULL AND returned >= p_slice THEN
          next_from := v_offset;
          EXIT pieces;
        END IF;
      END IF;
    END LOOP;
  EXCEPTION WHEN program_limit_exceeded OR statement_too_complex THEN
    too_large := true;
  END;
  work := v_work;
  IF too_large THEN
    next_from := NULL;
    RETURN;
  END IF;
  IF cardinality(v_buf) > 0 THEN
    v_out := array_append(v_out, array_to_string(v_buf, E'\n'));
  END IF;
  texts := v_out;
  used := v_offset - coalesce(p_start, 0);
END;
$$;

-- A row's texts. The row is walked in the same order every call: its jsonb
-- columns' pieces, then its text columns, each taking its bytes and a
-- separator.
--   In slices (`p_slice_bytes` set, one id): only the pieces starting at or
--     after `p_from` are returned, until their bytes reach `p_slice_bytes`;
--     `next_from` is where the next slice starts, NULL once the row is done.
--     A piece is never split, so an answer holds up to `p_slice_bytes` - 1
--     bytes and one more piece (at most 3407892 bytes, or one bigger string,
--     key or text column whole, which the cap alone bounds). The walk stops
--     right after the slice.
--   Whole (`p_slice_bytes` NULL, `p_from` 0): every id given, in id order,
--     each row either complete in the answer (`next_from` NULL) or NOT READ
--     (`texts` NULL, not too large, `next_from` 0). A whole call returns
--     under 8388608 bytes of text over all its rows: each row is read on a
--     text budget of what the call may still return (or the cap, if that is
--     less), so a row that does not fit it comes back not read, without its
--     text ever being made (a value bigger than what is left is not walked,
--     a string that might not fit is measured, nothing is rendered more than
--     one run past it); whatever the reason (its text, its shape's work, or
--     a value that holds no text at all but is bigger than what is left).
--     The rows after it are still read, while they fit. Nor is a row read
--     once the call's rows, read or not, have charged 2 GiB of work between
--     them. A row is TOO LARGE in a whole call only when it is stored over
--     the ceiling, or when the budget it did not fit was the cap itself. A
--     row that comes back not read is read on its own, in slices from 0,
--     once its claim holds the one large slot (`file_names_claim_large`):
--     that read says whether it is too large. So no whole call returns 8388608
--     bytes or more, or does more than 2 GiB of work and one row's own
--     budget, however many rows it is asked and whatever they hold. Its
--     memory: one value decompressed at a time (before it can be refused,
--     and twice when it is itself one string), the answer and its copies as
--     it is handed over, and at most one run or one text not used beyond
--     what it returns. Measured, calls of four to six rows whose texts were
--     120 to 280 MB in all: 9 to 47 MB over the backend's own.
-- Every call answers the row's version; the caller holds all of a row's calls
-- to one.
DROP FUNCTION IF EXISTS public.file_names_texts(text, uuid[], bigint);
CREATE OR REPLACE FUNCTION public.file_names_texts(p_place text, p_row_ids uuid[], p_max_text_bytes bigint,
  p_from bigint DEFAULT 0, p_slice_bytes bigint DEFAULT NULL)
RETURNS TABLE(row_id uuid, version text, texts text[], too_large boolean, next_from bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_json integer;
  v_columns text[];
  v_sizes bigint[];
  v_stored bigint;
  v_id uuid;
  v_value text;
  v_chunks text[];
  v_used bigint;
  v_big boolean;
  v_next bigint;
  v_got bigint;
  v_len bigint;
  v_total bigint;
  v_returned bigint;
  v_sliced boolean := p_slice_bytes IS NOT NULL;
  v_from bigint := coalesce(p_from, 0);
  -- What a whole call may still return, over all its rows, and the work its
  -- rows have charged.
  v_call_left bigint := 8388608;
  v_call_work bigint := 0;
  -- The row's text budget, and whether the row passed it.
  v_limit bigint;
  v_over boolean;
  v_work bigint;
  v_i integer;
BEGIN
  SELECT cardinality(s.json_columns), s.json_columns || s.text_columns INTO v_json, v_columns
    FROM public.stored_file_name_sources() AS s WHERE s.place = p_place;
  IF v_columns IS NULL THEN
    RAISE EXCEPTION 'file_names_texts: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_max_text_bytes IS NULL OR p_max_text_bytes < 0 THEN
    RAISE EXCEPTION 'file_names_texts: the text cap must be given' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_sliced AND (p_slice_bytes < 1 OR p_from IS NULL OR p_from < 0
                   OR (SELECT count(DISTINCT x.id) FROM unnest(p_row_ids) AS x(id) WHERE x.id IS NOT NULL) <> 1) THEN
    RAISE EXCEPTION 'file_names_texts: a slice reads one row, from an offset of 0 or more, at least 1 byte at a time'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Whole rows are read from their start: an offset without a slice would
  -- silently answer part of a row's names.
  IF NOT v_sliced AND v_from <> 0 THEN
    RAISE EXCEPTION 'file_names_texts: an offset needs a slice' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- One row at a time, and in it one column at a time. STABLE, so every
  -- read below sees the calling query's snapshot, and the version matches
  -- the texts.
  FOR v_id IN SELECT DISTINCT x.id FROM unnest(p_row_ids) AS x(id) WHERE x.id IS NOT NULL ORDER BY 1 LOOP
    version := NULL;
    -- Its version, and each column's size as stored (nothing read whole).
    EXECUTE format('SELECT s.xmin::text, ARRAY[%s]::bigint[] FROM public.%I AS s WHERE s.id = $1',
                   (SELECT string_agg(format('coalesce(pg_column_size(s.%I), 0)', c), ', ') FROM unnest(v_columns) AS c), p_place)
      INTO version, v_sizes
      USING v_id;
    CONTINUE WHEN version IS NULL;
    row_id := v_id;
    texts := NULL;
    next_from := NULL;
    v_stored := (SELECT sum(z) FROM unnest(v_sizes) AS z);
    -- Over the stored ceiling the row is never read: its text can be tens of
    -- times that.
    too_large := v_stored > 2097152;
    IF NOT too_large AND NOT v_sliced AND v_call_work >= 2147483648 THEN
      -- A whole call whose rows have charged 2 GiB of work between them:
      -- this row is not read.
      next_from := 0;
      RETURN NEXT;
      CONTINUE;
    END IF;
    IF NOT too_large THEN
      -- The row's text budget: the cap, or, in a whole call, what the call
      -- may still return when that is less.
      v_limit := CASE WHEN v_sliced THEN p_max_text_bytes ELSE least(p_max_text_bytes, v_call_left - 1) END;
      v_over := false;
      texts := '{}';
      v_total := 0;
      v_returned := 0;
      v_work := 0;
      FOR v_i IN 1 .. cardinality(v_columns) LOOP
        -- A column whose bytes as stored would alone take the texts past the
        -- cap is not read either. (Its text could in principle be smaller:
        -- too large keeps every name, the safe side. Under the ceiling this
        -- fires only for a cap below 2 MiB.)
        IF v_total + v_sizes[v_i] > p_max_text_bytes THEN
          too_large := true;
          EXIT;
        END IF;
        IF v_i <= v_json THEN
          -- A jsonb column: walked, never cast whole. Decompressed once, in
          -- the query, and handed to the walk, with its keys when it is an
          -- object the walk will read (here the value is not a parameter, so
          -- listing them copies nothing): one array for every 65536 keys.
          EXECUTE format('SELECT t.texts, t.used, t.too_large, t.next_from, t.returned, t.work'
                         ' FROM (SELECT s.%I #> ''{}'' AS doc FROM public.%I AS s WHERE s.id = $1 OFFSET 0) AS d'
                         ' CROSS JOIN LATERAL public.file_names_json_texts(d.doc, $2, $3, $4, $5,'
                         '   CASE WHEN jsonb_typeof(d.doc) = ''object'' AND pg_column_size(d.doc) <= $2 - $3'
                         '        THEN ARRAY(SELECT jsonb_agg(k.key ORDER BY k.o)'
                         '                     FROM jsonb_object_keys(d.doc) WITH ORDINALITY AS k(key, o)'
                         '                    GROUP BY (k.o - 1) / 65536 ORDER BY (k.o - 1) / 65536) END, $6) AS t', v_columns[v_i], p_place)
            INTO v_chunks, v_used, v_big, v_next, v_got, v_work
            USING v_id, v_limit, v_total, v_from, CASE WHEN v_sliced THEN p_slice_bytes - v_returned END, v_work;
          IF v_big THEN
            v_over := true;
            EXIT;
          END IF;
          FOR v_value IN SELECT unnest(v_chunks) LOOP
            texts := array_append(texts, v_value);
          END LOOP;
          v_chunks := NULL;
          v_value := NULL;
          v_returned := v_returned + v_got;
          IF v_next IS NOT NULL THEN
            next_from := v_next;
            EXIT;
          END IF;
          v_total := v_total + v_used;
        ELSE
          -- A text column is one piece, its bytes and a separator: its
          -- length first, and the column itself only when it fits. (A whole
          -- read keeps the place of one that is NULL.)
          EXECUTE format('SELECT octet_length(s.%I), CASE WHEN octet_length(s.%I) < $2 THEN s.%I END FROM public.%I AS s WHERE s.id = $1',
                         v_columns[v_i], v_columns[v_i], v_columns[v_i], p_place)
            INTO v_len, v_value
            USING v_id, v_limit - v_total;
          IF v_len IS NOT NULL THEN
            v_len := v_len + 1;
            IF v_total + v_len > v_limit THEN
              v_over := true;
              EXIT;
            END IF;
            IF v_total >= v_from THEN
              texts := array_append(texts, v_value);
              v_returned := v_returned + v_len;
            END IF;
            v_total := v_total + v_len;
            IF v_sliced AND v_returned >= p_slice_bytes THEN
              next_from := v_total;
              EXIT;
            END IF;
          ELSIF NOT v_sliced THEN
            texts := array_append(texts, NULL);
          END IF;
          v_value := NULL;
        END IF;
      END LOOP;
      IF v_over AND v_limit < p_max_text_bytes THEN
        -- It did not fit what the whole call may still return: not read
        -- here. Read on its own, in slices, it is held to the cap.
        texts := NULL;
        next_from := 0;
      ELSIF v_over THEN
        too_large := true;
      END IF;
      IF too_large THEN
        texts := NULL;
        next_from := NULL;
      END IF;
      IF NOT v_sliced THEN
        IF texts IS NOT NULL THEN
          v_call_left := v_call_left - v_total;
        END IF;
        v_call_work := v_call_work + v_work;
      END IF;
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.file_names_record(p_place text, p_entries jsonb)
RETURNS TABLE(row_id uuid, outcome text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_locked uuid[];
  v_entry record;
  v_exists boolean;
  v_version text;
  v_in_flight boolean;
  v_queued timestamptz;
  v_names text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_file_name_sources() AS s WHERE s.place = p_place) THEN
    RAISE EXCEPTION 'file_names_record: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'file_names_record: the entries must be an array' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_entries) AS x(e)
              WHERE jsonb_typeof(x.e) <> 'object'
                 OR x.e ->> 'row_id' IS NULL
                 OR (coalesce((x.e ->> 'too_large')::boolean, false) = false
                     AND jsonb_typeof(x.e -> 'names') IS DISTINCT FROM 'array')) THEN
    RAISE EXCEPTION 'file_names_record: each entry needs a row_id, and names unless it is too large' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_ids := ARRAY(SELECT DISTINCT (x.e ->> 'row_id')::uuid FROM jsonb_array_elements(p_entries) AS x(e));
  -- Lock, in id order, every row no writer holds. While a row is locked no
  -- write can change it; a row a writer holds is answered stale and left
  -- alone, so this never waits on a writer.
  EXECUTE format($q$
    SELECT coalesce(array_agg(l.id), '{}')
      FROM (SELECT s.id FROM public.%I AS s WHERE s.id = ANY ($1) ORDER BY s.id FOR SHARE SKIP LOCKED) AS l
  $q$, p_place)
  INTO v_locked
  USING v_ids;

  FOR v_entry IN
    SELECT (x.e ->> 'row_id')::uuid AS id,
           x.e ->> 'version' AS version,
           (x.e ->> 'queued_at')::timestamptz AS queued_at,
           x.e -> 'names' AS names,
           coalesce((x.e ->> 'too_large')::boolean, false) AS too_large
      FROM jsonb_array_elements(p_entries) AS x(e)
     ORDER BY 1
  LOOP
    row_id := v_entry.id;
    IF NOT (v_entry.id = ANY (v_locked)) THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I AS s WHERE s.id = $1)', p_place) INTO v_exists USING v_entry.id;
      IF v_exists THEN
        -- A writer holds it: whatever it writes, this read is not to be
        -- recorded. Let go of a large claim, without waiting for anyone.
        UPDATE public.file_names_unread AS u SET claimed_large = false
          FROM (SELECT l.place, l.row_id FROM public.file_names_unread AS l
                 WHERE l.place = p_place AND l.row_id = v_entry.id AND l.claimed_large
                   FOR UPDATE SKIP LOCKED) AS k
         WHERE u.place = k.place AND u.row_id = k.row_id;
        outcome := 'stale';
      ELSE
        DELETE FROM public.file_names_unread AS u
         USING (SELECT l.place, l.row_id FROM public.file_names_unread AS l
                 WHERE l.place = p_place AND l.row_id = v_entry.id
                   FOR UPDATE SKIP LOCKED) AS k
         WHERE u.place = k.place AND u.row_id = k.row_id;
        outcome := 'gone';
      END IF;
      RETURN NEXT;
      CONTINUE;
    END IF;

    EXECUTE format('SELECT s.xmin::text, public.file_names_row_in_flight($2, s.status) FROM public.%I AS s WHERE s.id = $1', p_place)
      INTO v_version, v_in_flight
      USING v_entry.id, p_place;
    IF v_in_flight THEN
      DELETE FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = v_entry.id;
      outcome := 'in_flight';
      RETURN NEXT;
      CONTINUE;
    END IF;

    SELECT u.queued_at INTO v_queued
      FROM public.file_names_unread AS u
     WHERE u.place = p_place AND u.row_id = v_entry.id
       FOR UPDATE;
    IF NOT FOUND THEN
      outcome := 'stale';
    ELSIF v_queued IS DISTINCT FROM v_entry.queued_at OR v_version IS DISTINCT FROM v_entry.version THEN
      -- Written since it was read: nothing recorded. It keeps its lease (not
      -- read twice in one pass) but no longer holds the large slot.
      UPDATE public.file_names_unread AS u SET claimed_large = false
       WHERE u.place = p_place AND u.row_id = v_entry.id AND u.claimed_large;
      outcome := 'stale';
    ELSIF v_entry.too_large THEN
      UPDATE public.file_names_unread AS u
         SET too_large = true, claimed_until = NULL, claimed_large = false
       WHERE u.place = p_place AND u.row_id = v_entry.id;
      outcome := 'too_large';
    ELSE
      v_names := ARRAY(SELECT DISTINCT lower(n.name) FROM jsonb_array_elements_text(v_entry.names) AS n(name)
                        WHERE n.name IS NOT NULL AND n.name <> '' ORDER BY 1);
      INSERT INTO public.stored_file_names AS f (place, row_id, names)
      VALUES (p_place, v_entry.id, v_names)
      ON CONFLICT ON CONSTRAINT stored_file_names_pkey DO UPDATE SET names = excluded.names;
      DELETE FROM public.file_names_unread AS u WHERE u.place = p_place AND u.row_id = v_entry.id;
      outcome := 'stored';
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- A claim is known by its entry's queue time and attempts TOGETHER, both of
-- which the page returns. Every claim counts the attempts up; a write that
-- queues the row again gives it a new queue time and counts from 0, so the
-- next claim of it is at 1 again, under another queue time. The two functions
-- below act only on the claim their caller was handed: a caller whose lease
-- ran out, and whose row another process has claimed since (or a write has
-- queued again), changes nothing.
-- The back-off answers how many rows it backed off: fewer than named means a
-- claim was no longer the caller's (queued again by a write, claimed again,
-- held by a writer, or gone), which its caller can count. (It answered
-- nothing before: a changed return type needs the old function dropped.)
DROP FUNCTION IF EXISTS public.file_names_defer(text, uuid[]);
DROP FUNCTION IF EXISTS public.file_names_defer(text, uuid[], integer[]);
DROP FUNCTION IF EXISTS public.file_names_defer(text, uuid[], timestamptz[], integer[]);
CREATE OR REPLACE FUNCTION public.file_names_defer(p_place text, p_row_ids uuid[], p_queued_ats timestamptz[], p_attempts integer[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deferred integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_file_name_sources() AS s WHERE s.place = p_place) THEN
    RAISE EXCEPTION 'file_names_defer: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(array_ndims(p_row_ids), 1) <> 1 OR coalesce(array_ndims(p_queued_ats), 1) <> 1 OR coalesce(array_ndims(p_attempts), 1) <> 1
     OR coalesce(cardinality(p_row_ids), 0) <> coalesce(cardinality(p_queued_ats), 0)
     OR coalesce(cardinality(p_row_ids), 0) <> coalesce(cardinality(p_attempts), 0) THEN
    RAISE EXCEPTION 'file_names_defer: each row needs the queue time and the attempts of its claim' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- 2, 4, 8 … minutes by the attempts counted when the row was claimed, at
  -- most 6 hours (the exponent capped first, so it never overflows). An entry
  -- a writer is queueing again is skipped: it comes back unclaimed anyway.
  UPDATE public.file_names_unread AS u
     SET claimed_until = now() + least(power(2, least(u.attempts, 9)), 360) * interval '1 minute',
         claimed_large = false
    FROM (SELECT l.place, l.row_id FROM public.file_names_unread AS l
            JOIN unnest(p_row_ids, p_queued_ats, p_attempts) AS c(row_id, queued_at, attempts)
              ON c.row_id = l.row_id AND c.queued_at = l.queued_at AND c.attempts = l.attempts
           WHERE l.place = p_place
           ORDER BY l.row_id
             FOR UPDATE OF l SKIP LOCKED) AS d
   WHERE u.place = d.place AND u.row_id = d.row_id;
  GET DIAGNOSTICS v_deferred = ROW_COUNT;
  RETURN v_deferred;
END;
$$;

-- A read that outlasts its lease keeps its claim: the lease starts again from
-- the clock, for the claim the caller was handed (the queue time and the
-- attempts the page returned) and only while that claim STANDS: the entry
-- still there, not queued again by a write, not claimed again by another
-- process, not too large, and its lease not yet run out. A claim whose lease
-- has run out is no claim any more: it no longer holds the one large slot,
-- which another process may have taken since, so renewing it would make two.
-- Its caller stops reading. A large claim stays large, so the one large row
-- stays the only one. Answers whether it renewed; an entry a writer is
-- queueing again answers false without waiting for the writer. (An entry its
-- own caller has just backed off still answers true, its wait started again
-- as a lease: a caller renews only a row it is still reading.)
--
-- The lease is judged, and set, by the clock (`clock_timestamp()`), never by
-- the transaction's start: a renewal made late in a transaction that began
-- before the lease ran out would otherwise renew a claim a page has judged
-- over (and handed the slot on). And it first takes the one large-row lock,
-- in a statement of its own, WAITING for it (only a page's or an upgrade's
-- short call holds it): a page that judges this claim over and hands the slot
-- on commits before the check below begins, which then sees that the lease is
-- over; a renewal that wins the lock first is committed before any page
-- judges the claim, which then sees it renewed. So a renewal never stands
-- beside another large claim. Like the page, it needs READ COMMITTED (each
-- statement a fresh snapshot).
CREATE OR REPLACE FUNCTION public.file_names_renew_claim(p_place text, p_row_id uuid, p_queued_at timestamptz,
  p_attempts integer, p_lease_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_renewed integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_file_name_sources() AS s WHERE s.place = p_place) THEN
    RAISE EXCEPTION 'file_names_renew_claim: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds < 1 THEN
    RAISE EXCEPTION 'file_names_renew_claim: the lease must be at least 1' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'file_names_renew_claim: needs READ COMMITTED, not %', current_setting('transaction_isolation')
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('file_names_large'));
  UPDATE public.file_names_unread AS u
     SET claimed_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
    FROM (SELECT l.place, l.row_id FROM public.file_names_unread AS l
           WHERE l.place = p_place AND l.row_id = p_row_id
             AND l.queued_at = p_queued_at AND l.attempts = p_attempts
             AND NOT l.too_large AND l.claimed_until > clock_timestamp()
             FOR UPDATE SKIP LOCKED) AS k
   WHERE u.place = k.place AND u.row_id = k.row_id;
  GET DIAGNOSTICS v_renewed = ROW_COUNT;
  RETURN v_renewed > 0;
END;
$$;

-- A row a whole read did not read (`file_names_texts` answered it not read:
-- stored small, its text more than the call could still return) is read on
-- its own, in slices, as a large row is, and so it takes the ONE large slot
-- first: this turns the caller's small claim into the large claim, for
-- `p_lease_seconds` from the clock, under the page's discipline. The lock is
-- tried in a statement of its own and never waited for; a later statement
-- then looks for a live large claim of any other row, of any place. True only
-- when the caller's claim STANDS (the entry there, by the queue time and the
-- attempts the page returned, not too large, no writer holding it, its lease
-- not run out by the clock) AND the lock was got AND no other large claim is
-- live: the caller then reads the row in slices under it (renewing it as for
-- any large row) and lets it go by its record or its back-off, as for any
-- large row.
--
-- A row whose upgrade fails is never read now, never recorded, never backed
-- off for it (an upgrade refused is no failure). The rule:
--   - its claim stands but the slot is taken (or its lock busy): the row is
--     LET GO (unclaimed) and marked `large_text`. From then on the page hands
--     it out only as the one large row, in queue order among the place's
--     large rows, never in the small lane; its reader reads it in slices
--     under the claim the page grants. So a row is refused at most once per
--     queueing (a write queues it anew, unmarked, since its new text may
--     fit): it cannot loop, and it waits for the slot in the same order as
--     every large row, so it cannot starve while the slot is ever free;
--   - its claim's lease has run out (by the clock), the same queueing still
--     (queue time and attempts its caller's): marked `large_text` only (the
--     whole read's answer still holds for this text); the claim is not taken,
--     the slot not touched, and the page hands the row out as large in turn;
--   - otherwise (another queue time or attempts, too large, a writer holding
--     the entry, the entry gone): false, and nothing is changed.
-- The attempts are never counted back: a claim is known by its queue time and
-- its attempts together, and a count that went down would give the next
-- claimant a token its last holder still has. Being handed out again counts
-- one attempt more, as every claim does: a back-off after a refusal waits one
-- step longer, which is the only cost of the refusal.
CREATE OR REPLACE FUNCTION public.file_names_claim_large(p_place text, p_row_id uuid, p_queued_at timestamptz,
  p_attempts integer, p_lease_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_locked boolean;
  v_live boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_file_name_sources() AS s WHERE s.place = p_place) THEN
    RAISE EXCEPTION 'file_names_claim_large: unknown place %', p_place USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds < 1 THEN
    RAISE EXCEPTION 'file_names_claim_large: the lease must be at least 1' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'file_names_claim_large: needs READ COMMITTED, not %', current_setting('transaction_isolation')
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  -- The lock in a statement of its own, never waited for; the checks in the
  -- statements after it, each of which sees every claim committed before it.
  v_locked := pg_try_advisory_xact_lock(hashtext('file_names_large'));
  -- The caller's own claim, held while it is judged. A writer queueing the
  -- row again holds it: false at once, nothing changed.
  SELECT l.claimed_until IS NOT NULL AND l.claimed_until > clock_timestamp() INTO v_live
    FROM public.file_names_unread AS l
   WHERE l.place = p_place AND l.row_id = p_row_id
     AND l.queued_at = p_queued_at AND l.attempts = p_attempts
     AND NOT l.too_large
     FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF NOT v_live THEN
    UPDATE public.file_names_unread AS u SET large_text = true
     WHERE u.place = p_place AND u.row_id = p_row_id;
    RETURN false;
  END IF;
  IF v_locked AND NOT EXISTS (
       SELECT 1 FROM public.file_names_unread AS o
        WHERE o.claimed_large AND o.claimed_until > now()
          AND NOT (o.place = p_place AND o.row_id = p_row_id)) THEN
    UPDATE public.file_names_unread AS u
       SET claimed_large = true, large_text = true, claimed_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
     WHERE u.place = p_place AND u.row_id = p_row_id;
    RETURN true;
  END IF;
  UPDATE public.file_names_unread AS u
     SET large_text = true, claimed_until = NULL, claimed_large = false
   WHERE u.place = p_place AND u.row_id = p_row_id;
  RETURN false;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants: the service role's alone.
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.stored_file_name_sources() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.stored_file_name_sources() FROM anon;
REVOKE EXECUTE ON FUNCTION public.stored_file_name_sources() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.stored_file_name_sources() TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_row_in_flight(text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_row_in_flight(text, text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_row_in_flight(text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_row_in_flight(text, text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.stored_file_names_mark() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.stored_file_names_mark() FROM anon;
REVOKE EXECUTE ON FUNCTION public.stored_file_names_mark() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.stored_file_names_mark() TO service_role;

REVOKE EXECUTE ON FUNCTION public.stored_file_names_forget() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.stored_file_names_forget() FROM anon;
REVOKE EXECUTE ON FUNCTION public.stored_file_names_forget() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.stored_file_names_forget() TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_unread_page(text, integer, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_page(text, integer, integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_page(text, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_unread_page(text, integer, integer) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_json_string_bytes(text, bigint, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_json_string_bytes(text, bigint, bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.file_names_json_string_bytes(text, bigint, bigint) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_json_texts(jsonb, bigint, bigint, bigint, bigint, jsonb[], bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.file_names_json_string_bytes(text, bigint, bigint) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_texts(text, uuid[], bigint, bigint, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_texts(text, uuid[], bigint, bigint, bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_texts(text, uuid[], bigint, bigint, bigint) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_texts(text, uuid[], bigint, bigint, bigint) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_record(text, jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_record(text, jsonb) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_record(text, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_record(text, jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_defer(text, uuid[], timestamptz[], integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_defer(text, uuid[], timestamptz[], integer[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_defer(text, uuid[], timestamptz[], integer[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_defer(text, uuid[], timestamptz[], integer[]) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_renew_claim(text, uuid, timestamptz, integer, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_renew_claim(text, uuid, timestamptz, integer, integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_renew_claim(text, uuid, timestamptz, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_renew_claim(text, uuid, timestamptz, integer, integer) TO service_role;

REVOKE EXECUTE ON FUNCTION public.file_names_claim_large(text, uuid, timestamptz, integer, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_claim_large(text, uuid, timestamptz, integer, integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_claim_large(text, uuid, timestamptz, integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_claim_large(text, uuid, timestamptz, integer, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- The triggers: last, each holding SHARE ROW EXCLUSIVE on its table until
-- this file commits.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE TRIGGER trg_jobs_stored_file_names_mark
  AFTER INSERT OR UPDATE OF input_data, output_data, held_output_data, held_completion_fields, held_objects,
    restricted_output_data, metadata, server_output, video_assembly_recovery, submission_context, cover_url, title, status
  ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_mark();
CREATE OR REPLACE TRIGGER trg_jobs_stored_file_names_forget
  AFTER DELETE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_forget();

CREATE OR REPLACE TRIGGER trg_workflow_executions_stored_file_names_mark
  AFTER INSERT OR UPDATE OF node_states, inline_graph, input_overrides, trigger_data, video_link_files, status
  ON public.workflow_executions
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_mark();
CREATE OR REPLACE TRIGGER trg_workflow_executions_stored_file_names_forget
  AFTER DELETE ON public.workflow_executions
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_forget();

CREATE OR REPLACE TRIGGER trg_app_runs_stored_file_names_mark
  AFTER INSERT OR UPDATE OF node_states, input_values
  ON public.app_runs
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_mark();
CREATE OR REPLACE TRIGGER trg_app_runs_stored_file_names_forget
  AFTER DELETE ON public.app_runs
  FOR EACH ROW EXECUTE FUNCTION public.stored_file_names_forget();
