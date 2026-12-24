-- An unfinished upload's storage can be released, and a given-up file id used again.
--
-- Migration 983 keeps each large upload's storage reservation under the Media
-- id the file is recorded with. Two things it could not do:
--
--   * An MCP upload link and a signed-in `Idempotency-Key` send every upload to
--     ONE Media id (and one object key). Once a reservation under that id was
--     returned (`refunded`), no later upload could be recorded under it: a link
--     whose upload stopped mid-completion could never take a file again.
--   * A file joined in storage whose completion stopped before recording it (an
--     "unfinished join": an object at the key, a `reserved` row, no Media row)
--     was never deleted. The old-row cleanup gave its bytes back and removed
--     the row, and the object stayed, stored and no longer counted.
--
-- WHAT THIS ADDS
--   upload_id, object_key  which upload reserved the row and where its file is
--                          stored. Written by `reserve_upload_storage_for`; null
--                          on rows written by `reserve_upload_storage` (983).
--   object_tag             the tag that upload wrote on its stored object (a
--                          random value of that upload's own). A release deletes
--                          the object only when the stored one still carries this
--                          tag (the key is shared by every upload of a link: a
--                          later upload's file is never deleted for an earlier
--                          one's row). With no tag on either side, nothing is
--                          deleted. When nothing is stored at the key, the
--                          release simply finishes.
--   state 'releasing'      the file is being deleted: still counted, and no Media
--                          row can be written under the id. Set by
--                          `begin_upload_storage_release`, ended (bytes given
--                          back once) by `finish_upload_storage_release`.
--
-- RELEASING AN UNFINISHED FILE, in this order (backend/src/lib/large-upload-release.ts):
--   1. begin   reserved -> releasing (still counted; Media inserts refused);
--   2. delete  the object (and its poster) from storage;
--   3. finish  releasing -> refunded, the bytes given back once.
-- Every step is bound to the upload that left the file: `begin` answers
-- 'other' and changes nothing for another upload's row, and `finish` ends only
-- that upload's release.
-- A stop after 1 or 2 leaves a `releasing` row: still counted, nothing can be
-- recorded under it, and `claim_unfinished_upload_reservations` hands it to the
-- server's hourly cleanup, which deletes again (deleting twice is harmless) and
-- finishes. So a file with a row is never deleted while recorded, and never
-- left stored once its bytes are given back.
-- RESERVE, THEN JOIN. With this migration in the database the server reserves
-- an upload's storage (its declared size, through `reserve_upload_storage_for`,
-- naming the upload, its key and its tag) BEFORE it joins the parts in storage:
-- every joined object then has a row naming it. A file that does not fit is
-- refused before anything is joined (its parts are dropped). A join that is
-- refused gives the reservation back once (`refund_upload_storage_for`); a
-- joined file refused afterwards (its stored size differs from the declared
-- one, or its length) is released in the order above. A completion that stops
-- between the reserve and the join leaves a `reserved` row with nothing at its
-- key: the cleanup finishes it (nothing to delete) and gives the bytes back
-- once. One that stops after the join leaves its object and row to the same
-- cleanup. (Without this migration the server keeps the older order: join,
-- check, then reserve. On a key uploads share it then asks for the key's
-- record again just before the join, which narrows the moment in which
-- another upload's record could land first but cannot close it; only the
-- reservation taken here does.)
--
-- RECORDING ONLY UNDER ITS OWN RESERVATION. A Media insert from an upload that
-- reserved this way names that upload (the metadata key `upload_reservation`).
-- The insert trigger records it only while a `reserved` row of exactly that
-- upload holds the id (or one written by 983's reserve, which names no
-- upload), and removes the key before the row is stored. So a
-- completion that lost its claim and stalled can never record after its
-- reservation was released (or the id handed to another upload). Inserts that
-- name no upload are decided as before.
--
-- The database cannot see the server's completion claims (Redis). A release
-- asked by a request runs only while that request holds the link (or key) and
-- the completion claim of the upload that left the file; the cleanup takes a
-- `reserved` row only once it is older than the server says (an upload token's
-- life, 7 hours, plus an hour; never under an hour), so after any completion of
-- that upload could start. Which upload is a link's (or key's) newest is read
-- from Redis too: the only way two uploads can both read as current is a Redis
-- failover that loses writes.
--
-- USING A GIVEN-UP ID AGAIN
--   `reserve_upload_storage_for` lets a NEW upload (another upload_id) under the
--   same Media id take a `refunded` row over when no Media row has the id, and
--   counts the new file. Another upload's `reserved` row is never taken over
--   (that upload may still be completing): the reserve answers `busy` until the
--   row is released (above). The upload whose own reservation was returned
--   still answers `refunded`, as before. A `recorded` row whose Media row was
--   since deleted (its bytes went with it) is taken over the same way, by
--   either reserve, and the new file counted (within the limit when enforced),
--   so a key or link whose file was deleted takes a file again; but never
--   while another Media row still names the row's object (or the object the
--   upload would join at): a join there would write over that row's file.
--   `reserve_upload_storage_for` then answers 'taken' (the server ends the
--   upload with nothing joined), and 983's reserve 'busy' (its callers know no
--   'taken'). `reserve_upload_storage_for` answers 'taken' the same way on
--   every path that would reserve anew while another Media row names
--   `p_object_key`: the take-over of a returned row, and a fresh reserve with
--   no row (none yet, or one the stale cleanup removed).
--
-- BINDING A RESERVATION TO ITS FILE
--   The Media insert trigger takes a `reserved` row that names its upload only
--   for that upload's file: the row's object key and byte count must be the
--   inserted row's (`r2_key`, `size_bytes`), or the insert is refused
--   (P0001, hint `upload_storage_other_file`). Rows written by 983's reserve
--   (no upload named) are taken as before; when a named upload records under
--   one, the account's count moves by the difference between the row's bytes
--   and the recorded file's size, and the row keeps that size (the storage used
--   is the stored file's). That correction applies no limit check when the
--   recorded file is the larger: such rows exist only while servers built
--   before this migration still run beside it (a rolling deploy).
--   `reopen_upload_reservation` removes a `refunded` row of a named upload (one
--   whose completion the caller knows has ended), so the link can be started
--   again before any file is sent.
--
-- The old-row cleanups (`reserve_upload_storage`'s own batch and
-- `return_stale_upload_reservations`) no longer give back or remove a
-- `releasing` row, nor a `reserved` row that names its object while no Media
-- row has its id or its object: those are released by the server, which deletes
-- the object first. A `reserved` row that names its object and has such a Media
-- row is removed as 983 removes any old row (its bytes given back unless a
-- Media row has its id, which then holds the count), and its object is kept.
--
-- Lock order unchanged: the account's `profiles` row (FOR UPDATE) first, then
-- the reservation row. One change from 983: the insert trigger takes the
-- account's lock whenever a reservation row exists for the id (any state),
-- then reads the row again under it, so an insert never decides on a state a
-- take-over has since changed; a Media insert under an id with no reservation
-- row still stops at the first, unlocked look-up. The cleanup batches take
-- accounts in one order. Every statement can run again. Server-only, as in 983.

SET LOCAL lock_timeout = '2s';

ALTER TABLE public.upload_storage_reservations
  ADD COLUMN IF NOT EXISTS upload_id text,
  ADD COLUMN IF NOT EXISTS object_key text,
  ADD COLUMN IF NOT EXISTS releasing_at timestamptz,
  ADD COLUMN IF NOT EXISTS object_tag text;

DROP FUNCTION IF EXISTS public.reserve_upload_storage_for(uuid, uuid, bigint, boolean, text, text);
DROP FUNCTION IF EXISTS public.finish_upload_storage_release(uuid, uuid);
DROP FUNCTION IF EXISTS public.claim_unfinished_upload_reservations(integer);

ALTER TABLE public.upload_storage_reservations
  DROP CONSTRAINT IF EXISTS upload_storage_reservations_state_check;
ALTER TABLE public.upload_storage_reservations
  ADD CONSTRAINT upload_storage_reservations_state_check
  CHECK (state IN ('reserved', 'recorded', 'refunded', 'releasing'));

-- 983's reserve, unchanged but for two things: its batch of the account's old
-- rows leaves alone the rows the server releases itself, and a row an upload
-- reserved under its own name (this migration's reserve), still holding its
-- bytes or being released, answers 'busy'. A caller of this function cannot
-- tell whether that row is its own, so it is never told 'held' (it would record
-- a file the row is not for) nor 'refunded' (it would give the id up): a server
-- built before this migration knows no 'busy' and fails the complete, which is
-- asked again; a later server answers it as busy (asked again). A returned
-- named row answers 'refunded', a recorded one 'recorded', as 983 did. A
-- recorded row whose Media row is gone while another Media row names its
-- object answers 'busy' too: never taken over (a join would write over that
-- file), and a later server's own reserve ends such an upload.
CREATE OR REPLACE FUNCTION public.reserve_upload_storage(
  p_user_id uuid,
  p_asset_id uuid,
  p_bytes bigint,
  p_enforce boolean DEFAULT true
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_state text;
  v_named text;
  v_key text;
  v_stale record;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 THEN
    RETURN 'refused';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;

  FOR v_stale IN
    SELECT asset_id, bytes, state FROM public.upload_storage_reservations
     WHERE user_id = p_user_id AND created_at < now() - interval '2 days'
       AND asset_id <> p_asset_id
       AND state <> 'releasing'
       AND NOT (state = 'reserved' AND object_key IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM public.assets a
                                 WHERE a.id = upload_storage_reservations.asset_id
                                    OR a.r2_key = upload_storage_reservations.object_key))
     ORDER BY created_at
     LIMIT 20
     FOR UPDATE
  LOOP
    IF v_stale.state = 'reserved'
       AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = v_stale.asset_id) THEN
      UPDATE public.profiles
         SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_stale.bytes)
       WHERE id = p_user_id;
    END IF;
    DELETE FROM public.upload_storage_reservations WHERE asset_id = v_stale.asset_id;
  END LOOP;

  SELECT state, upload_id, object_key INTO v_state, v_named, v_key FROM public.upload_storage_reservations
   WHERE asset_id = p_asset_id AND user_id = p_user_id FOR UPDATE;
  IF FOUND THEN
    IF v_state = 'recorded' AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id) THEN
      IF v_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.r2_key = v_key) THEN
        RETURN 'busy';
      END IF;
      -- Recorded, and its Media row since deleted (its bytes left with it): this file takes the row's place,
      -- counted like a new reservation.
      IF p_enforce THEN
        IF NOT public.reserve_storage_if_within_limit(p_user_id, p_bytes) THEN
          RETURN 'refused';
        END IF;
      ELSE
        UPDATE public.profiles
           SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) + p_bytes)
         WHERE id = p_user_id;
      END IF;
      UPDATE public.upload_storage_reservations
         SET bytes = p_bytes, state = 'reserved', upload_id = NULL, object_key = NULL, object_tag = NULL,
             releasing_at = NULL, created_at = now()
       WHERE asset_id = p_asset_id;
      RETURN 'reserved';
    END IF;
    IF v_state IN ('reserved', 'releasing') AND v_named IS NOT NULL THEN
      RETURN 'busy';
    END IF;
    RETURN CASE v_state WHEN 'reserved' THEN 'held' WHEN 'releasing' THEN 'busy' ELSE v_state END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id) THEN
    RETURN 'recorded';
  END IF;

  IF p_enforce THEN
    IF NOT public.reserve_storage_if_within_limit(p_user_id, p_bytes) THEN
      RETURN 'refused';
    END IF;
  ELSE
    UPDATE public.profiles
       SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) + p_bytes)
     WHERE id = p_user_id;
  END IF;

  INSERT INTO public.upload_storage_reservations (asset_id, user_id, bytes, state)
  VALUES (p_asset_id, p_user_id, p_bytes, 'reserved');
  RETURN 'reserved';
END;
$$;

-- 983's refund, unchanged but for one thing: it gives back only a row no
-- upload named (written by 983's reserve). A named row is given back only by
-- `refund_upload_storage_for`, bound to its upload, or released by the server,
-- so a caller that cannot name its upload never returns another upload's bytes.
CREATE OR REPLACE FUNCTION public.refund_upload_storage(p_user_id uuid, p_asset_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bytes bigint;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.upload_storage_reservations r
     SET state = 'refunded'
   WHERE r.asset_id = p_asset_id AND r.user_id = p_user_id AND r.state = 'reserved'
     AND r.upload_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id)
  RETURNING r.bytes INTO v_bytes;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
     SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_bytes)
   WHERE id = p_user_id;
  RETURN true;
END;
$$;

-- Reserve `p_bytes` for upload `p_upload_id`'s file, stored at `p_object_key`
-- and recorded as `p_asset_id`, once. The answers of `reserve_upload_storage`,
-- plus 'releasing' (the id's earlier file is being deleted: ask again) and
-- 'busy' (another upload's reservation still holds the id: it may still be
-- completing; ask again), and 'taken' (another Media row names `p_object_key`,
-- or, for a recorded row whose Media row is gone, the row's own object: never
-- joined over; the upload ends). A row another upload left RETURNED under the id,
-- with no Media row, is taken over (see the header). With p_enforce false (a deployment payer) the bytes are counted
-- without the quota check. `p_object_tag` is the tag the upload wrote on its stored object: a
-- release deletes the object only when the stored one still carries it.
CREATE OR REPLACE FUNCTION public.reserve_upload_storage_for(
  p_user_id uuid,
  p_asset_id uuid,
  p_bytes bigint,
  p_enforce boolean,
  p_upload_id text,
  p_object_key text,
  p_object_tag text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row record;
  v_stale record;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 OR p_upload_id IS NULL OR p_object_key IS NULL THEN
    RETURN 'refused';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;

  FOR v_stale IN
    SELECT asset_id, bytes, state FROM public.upload_storage_reservations
     WHERE user_id = p_user_id AND created_at < now() - interval '2 days'
       AND asset_id <> p_asset_id
       AND state <> 'releasing'
       AND NOT (state = 'reserved' AND object_key IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM public.assets a
                                 WHERE a.id = upload_storage_reservations.asset_id
                                    OR a.r2_key = upload_storage_reservations.object_key))
     ORDER BY created_at
     LIMIT 20
     FOR UPDATE
  LOOP
    IF v_stale.state = 'reserved'
       AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = v_stale.asset_id) THEN
      UPDATE public.profiles
         SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_stale.bytes)
       WHERE id = p_user_id;
    END IF;
    DELETE FROM public.upload_storage_reservations WHERE asset_id = v_stale.asset_id;
  END LOOP;

  SELECT asset_id, user_id, bytes, state, upload_id, object_key INTO v_row FROM public.upload_storage_reservations
   WHERE asset_id = p_asset_id FOR UPDATE;
  IF FOUND THEN
    IF v_row.user_id <> p_user_id THEN
      RETURN 'refused';
    END IF;
    IF v_row.state = 'recorded' AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id) THEN
      RETURN 'recorded';
    END IF;
    IF v_row.state = 'releasing' THEN
      RETURN 'releasing';
    END IF;
    -- Recorded, its Media row gone, and another Media row still names its object (or the key this upload would join
    -- at): a join would write over that row's file. Never taken over, never asked again: the upload ends.
    IF v_row.state = 'recorded' AND EXISTS (SELECT 1 FROM public.assets a
                                             WHERE a.r2_key = v_row.object_key OR a.r2_key = p_object_key) THEN
      RETURN 'taken';
    END IF;
    -- (A recorded row whose Media row was since deleted goes on below: its bytes left with that row, and this
    -- upload's file takes its place, counted, like another upload's returned row.)
    IF v_row.state <> 'recorded' AND (v_row.upload_id IS NULL OR v_row.upload_id = p_upload_id
       OR EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id)) THEN
      -- This upload's own row (or one written before uploads were named): as before.
      RETURN CASE v_row.state WHEN 'reserved' THEN 'held' ELSE v_row.state END;
    END IF;
    -- Another upload's row that still holds its bytes: that upload may still be completing, so its row is never
    -- taken here (`busy`: asked again). It is released first (begin/finish below, by a start that shut that
    -- upload's completion, or by the hourly cleanup), and only then taken over.
    IF v_row.state = 'reserved' THEN
      RETURN 'busy';
    END IF;
    -- Another upload's returned row, or a recorded row whose Media row is gone, and no Media row: this upload's
    -- file takes its place, unless another Media row names the object this upload would join at.
    IF p_object_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.r2_key = p_object_key) THEN
      RETURN 'taken';
    END IF;
    IF p_enforce THEN
      IF NOT public.reserve_storage_if_within_limit(p_user_id, p_bytes) THEN
        -- Does not fit: the earlier row stays exactly as it was.
        RETURN 'refused';
      END IF;
    ELSE
      UPDATE public.profiles
         SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) + p_bytes)
       WHERE id = p_user_id;
    END IF;
    UPDATE public.upload_storage_reservations
       SET bytes = p_bytes, state = 'reserved', upload_id = p_upload_id, object_key = p_object_key,
           object_tag = p_object_tag, releasing_at = NULL, created_at = now()
     WHERE asset_id = p_asset_id;
    RETURN 'reserved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id) THEN
    RETURN 'recorded';
  END IF;
  -- No row (none yet, or one the stale cleanup removed): another Media row naming the object this upload would join
  -- at is never written over.
  IF p_object_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.r2_key = p_object_key) THEN
    RETURN 'taken';
  END IF;

  IF p_enforce THEN
    IF NOT public.reserve_storage_if_within_limit(p_user_id, p_bytes) THEN
      RETURN 'refused';
    END IF;
  ELSE
    UPDATE public.profiles
       SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) + p_bytes)
     WHERE id = p_user_id;
  END IF;

  INSERT INTO public.upload_storage_reservations (asset_id, user_id, bytes, state, upload_id, object_key, object_tag)
  VALUES (p_asset_id, p_user_id, p_bytes, 'reserved', p_upload_id, p_object_key, p_object_tag);
  RETURN 'reserved';
END;
$$;

-- 983's refund, bound to the upload giving its bytes back: only a `reserved`
-- row of `p_upload_id` (or one written before uploads were named), so an
-- upload that stopped never returns another upload's reservation under the
-- same id. True when this call gave the bytes back.
CREATE OR REPLACE FUNCTION public.refund_upload_storage_for(p_user_id uuid, p_asset_id uuid, p_upload_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bytes bigint;
BEGIN
  IF p_upload_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.upload_storage_reservations r
     SET state = 'refunded', upload_id = COALESCE(r.upload_id, p_upload_id)
   WHERE r.asset_id = p_asset_id AND r.user_id = p_user_id AND r.state = 'reserved'
     AND (r.upload_id IS NULL OR r.upload_id = p_upload_id)
     AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id)
  RETURNING r.bytes INTO v_bytes;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.profiles
     SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_bytes)
   WHERE id = p_user_id;
  RETURN true;
END;
$$;

-- Remove the `refunded` row upload `p_upload_id` left under `p_asset_id`, so
-- the id can take a file again. Only while no Media row has the id, and only
-- that upload's row: the caller knows that upload's completion has ended.
-- Answers 'reopened' (removed), 'none' (no row: the id is free), 'recorded'
-- (a Media row has the id), or the row's state when it is kept ('reserved',
-- 'releasing', or 'refunded' by another upload or before uploads were named).
CREATE OR REPLACE FUNCTION public.reopen_upload_reservation(p_user_id uuid, p_asset_id uuid, p_upload_id text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row record;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'none';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id) THEN
    RETURN 'recorded';
  END IF;
  SELECT state, upload_id INTO v_row FROM public.upload_storage_reservations
   WHERE asset_id = p_asset_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'none';
  END IF;
  IF v_row.state = 'refunded' AND p_upload_id IS NOT NULL AND v_row.upload_id = p_upload_id THEN
    DELETE FROM public.upload_storage_reservations WHERE asset_id = p_asset_id;
    RETURN 'reopened';
  END IF;
  RETURN v_row.state;
END;
$$;

-- Step 1 of releasing an unfinished file: `reserved` -> `releasing` (still
-- counted; a Media insert under the id is refused from here on). Only while no
-- Media row has the id, nor (when `p_object_key` is given) names the object.
-- Answers 'releasing' (now, or already), 'none' (no row: nothing is counted
-- for the file), 'recorded', 'refunded' (already given back), or 'other' (the
-- row is another upload's: nothing is changed, and nothing may be deleted).
-- `p_upload_id` names the upload that left the file, and only that upload's
-- row is released. A row reserved before this migration (no upload named)
-- takes the name, so that once given back the row is that upload's, and
-- another upload's reserve takes it over (a released id is never left
-- refusing every later upload).
CREATE OR REPLACE FUNCTION public.begin_upload_storage_release(p_user_id uuid, p_asset_id uuid, p_object_key text, p_upload_id text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_state text;
  v_upload text;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'recorded';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id)
     OR (p_object_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.assets a WHERE a.r2_key = p_object_key)) THEN
    RETURN 'recorded';
  END IF;
  SELECT state, upload_id INTO v_state, v_upload FROM public.upload_storage_reservations
   WHERE asset_id = p_asset_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'none';
  END IF;
  IF v_upload IS NOT NULL AND v_upload IS DISTINCT FROM p_upload_id THEN
    RETURN 'other';
  END IF;
  IF v_state = 'reserved' THEN
    UPDATE public.upload_storage_reservations
       SET state = 'releasing', releasing_at = now(),
           upload_id = COALESCE(upload_id, p_upload_id),
           object_key = COALESCE(object_key, p_object_key)
     WHERE asset_id = p_asset_id;
    RETURN 'releasing';
  END IF;
  RETURN v_state;
END;
$$;

-- Step 3, once the file is deleted: `releasing` -> `refunded`, its bytes given
-- back, once. Only the release of upload `p_upload_id`. True when this call
-- gave them back.
CREATE OR REPLACE FUNCTION public.finish_upload_storage_release(p_user_id uuid, p_asset_id uuid, p_upload_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bytes bigint;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.upload_storage_reservations r
     SET state = 'refunded', releasing_at = NULL
   WHERE r.asset_id = p_asset_id AND r.user_id = p_user_id AND r.state = 'releasing'
     AND r.upload_id IS NOT DISTINCT FROM p_upload_id
     AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = p_asset_id)
  RETURNING r.bytes INTO v_bytes;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.profiles
     SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_bytes)
   WHERE id = p_user_id;
  RETURN true;
END;
$$;

-- The server's hourly cleanup, at most `p_limit` rows a call: every unfinished
-- file whose upload can no longer complete (a `reserved` row that names its
-- object, older than `p_reserved_age_seconds`, never taken under an hour; with
-- no Media row by id or by object) is moved to `releasing`, and is answered
-- with every such row left `releasing` for more than ten minutes (a release
-- that stopped; handed out again at most every ten minutes). Each row comes
-- with the upload that left it, its byte count and its object's tag: the caller
-- deletes the object only when the stored one still carries that tag, then
-- finishes each release (bound to that upload). The oldest rows are picked, and locked
-- in one order (account, then id), so two cleanups never wait on each other.
CREATE OR REPLACE FUNCTION public.claim_unfinished_upload_reservations(
  p_limit integer DEFAULT 100,
  p_reserved_age_seconds integer DEFAULT 86400
)
RETURNS TABLE (asset_id uuid, user_id uuid, object_key text, upload_id text, bytes bigint, object_tag text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_candidate record;
  v_row record;
  v_age interval := make_interval(secs => GREATEST(COALESCE(p_reserved_age_seconds, 86400), 3600));
BEGIN
  FOR v_candidate IN
    SELECT c.asset_id, c.user_id FROM (
      SELECT r.asset_id, r.user_id FROM public.upload_storage_reservations r
       WHERE r.object_key IS NOT NULL
         AND ((r.state = 'reserved' AND r.created_at < now() - v_age)
           OR (r.state = 'releasing' AND COALESCE(r.releasing_at, r.created_at) < now() - interval '10 minutes'))
         AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = r.asset_id OR a.r2_key = r.object_key)
       ORDER BY r.created_at
       LIMIT GREATEST(0, LEAST(COALESCE(p_limit, 100), 500))
    ) c
    ORDER BY c.user_id, c.asset_id
  LOOP
    -- The one lock order: the account first, then the row (read again under the lock).
    PERFORM 1 FROM public.profiles p WHERE p.id = v_candidate.user_id FOR UPDATE;
    SELECT r.asset_id, r.user_id, r.state, r.object_key, r.upload_id, r.bytes, r.object_tag,
           r.created_at, r.releasing_at INTO v_row
      FROM public.upload_storage_reservations r
     WHERE r.asset_id = v_candidate.asset_id AND r.object_key IS NOT NULL
     FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    IF EXISTS (SELECT 1 FROM public.assets a WHERE a.id = v_row.asset_id OR a.r2_key = v_row.object_key) THEN
      CONTINUE;
    END IF;
    IF v_row.state = 'reserved' AND v_row.created_at < now() - v_age THEN
      UPDATE public.upload_storage_reservations r
         SET state = 'releasing', releasing_at = now()
       WHERE r.asset_id = v_row.asset_id;
    ELSIF v_row.state = 'releasing'
          AND COALESCE(v_row.releasing_at, v_row.created_at) < now() - interval '10 minutes' THEN
      -- Handed out again now: not again for another ten minutes.
      UPDATE public.upload_storage_reservations r
         SET releasing_at = now()
       WHERE r.asset_id = v_row.asset_id;
    ELSE
      CONTINUE;
    END IF;
    asset_id := v_row.asset_id;
    user_id := v_row.user_id;
    object_key := v_row.object_key;
    upload_id := v_row.upload_id;
    bytes := v_row.bytes;
    object_tag := v_row.object_tag;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- 983's daily batch, leaving alone the rows the server releases itself, and
-- taking the accounts in one order. A `reserved` row that names its object but
-- has a Media row (by id or by object) is not the server's to release: it is
-- removed here as any old row is (bytes given back unless a Media row has its
-- id), and its object is never touched.
CREATE OR REPLACE FUNCTION public.return_stale_upload_reservations(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_candidate record;
  v_row record;
  v_removed integer := 0;
BEGIN
  FOR v_candidate IN
    SELECT c.asset_id, c.user_id FROM (
      SELECT r.asset_id, r.user_id FROM public.upload_storage_reservations r
       WHERE r.created_at < now() - interval '2 days'
         AND r.state <> 'releasing'
         AND NOT (r.state = 'reserved' AND r.object_key IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = r.asset_id OR a.r2_key = r.object_key))
       ORDER BY r.created_at
       LIMIT GREATEST(0, LEAST(COALESCE(p_limit, 500), 5000))
    ) c
    -- Locked in one order (account, then id), as the server's release claim does.
    ORDER BY c.user_id, c.asset_id
  LOOP
    PERFORM 1 FROM public.profiles WHERE id = v_candidate.user_id FOR UPDATE;
    SELECT asset_id, user_id, bytes, state INTO v_row FROM public.upload_storage_reservations
     WHERE asset_id = v_candidate.asset_id AND created_at < now() - interval '2 days'
       AND state <> 'releasing'
       AND NOT (state = 'reserved' AND object_key IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM public.assets a
                                 WHERE a.id = upload_storage_reservations.asset_id
                                    OR a.r2_key = upload_storage_reservations.object_key))
     FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    IF v_row.state = 'reserved'
       AND NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = v_row.asset_id) THEN
      UPDATE public.profiles
         SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) - v_row.bytes)
       WHERE id = v_row.user_id;
    END IF;
    DELETE FROM public.upload_storage_reservations WHERE asset_id = v_row.asset_id;
    v_removed := v_removed + 1;
  END LOOP;
  RETURN v_removed;
END;
$$;

-- 983's insert trigger: a Media row under an id being released is refused, as
-- one under a returned id is, and a reservation an upload made under its own
-- name takes only that upload's file. An insert that names its upload (the
-- `upload_reservation` metadata key, removed from the stored row) is recorded
-- only under a `reserved` row of exactly that upload; one that names none is
-- refused under another upload's named `reserved` row. Whenever a row exists
-- for the id it is read again under the account's lock before anything is
-- decided: while the insert waited, the row may have been released, returned,
-- or taken over by another upload's file. With no row, nothing is locked.
CREATE OR REPLACE FUNCTION public.assets_take_upload_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_state text;
  v_bytes bigint;
  v_key text;
  v_upload text;
  v_named text;
BEGIN
  -- An insert that names the upload it was reserved by (see the header): taken off the row before it is stored.
  IF jsonb_typeof(NEW.metadata) = 'object' AND NEW.metadata ? 'upload_reservation' THEN
    v_named := NEW.metadata ->> 'upload_reservation';
    NEW.metadata := NEW.metadata - 'upload_reservation';
  END IF;
  SELECT user_id INTO v_user FROM public.upload_storage_reservations WHERE asset_id = NEW.id;
  IF NOT FOUND THEN
    IF v_named IS NOT NULL THEN
      RAISE EXCEPTION 'no upload storage is reserved under % for this upload; the file is not recorded', NEW.id
        USING ERRCODE = 'P0001', HINT = 'upload_storage_not_reserved';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = v_user FOR UPDATE;
  SELECT state, bytes, object_key, upload_id INTO v_state, v_bytes, v_key, v_upload
    FROM public.upload_storage_reservations WHERE asset_id = NEW.id FOR UPDATE;
  IF NOT FOUND AND v_named IS NOT NULL THEN
    RAISE EXCEPTION 'no upload storage is reserved under % for this upload; the file is not recorded', NEW.id
      USING ERRCODE = 'P0001', HINT = 'upload_storage_not_reserved';
  END IF;
  IF v_state = 'recorded' AND v_named IS NOT NULL AND v_upload IS NOT NULL
     AND (v_upload <> v_named OR NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = NEW.id)) THEN
    -- Recorded by another upload, or recorded and since deleted: nothing of this upload holds a count here. (Its own
    -- Media row still there: the insert goes on and meets that row's id, the duplicate the server reads. A row
    -- written by 983's reserve names no upload and is decided as before.)
    RAISE EXCEPTION 'no upload storage is reserved under % for this upload; the file is not recorded', NEW.id
      USING ERRCODE = 'P0001', HINT = 'upload_storage_not_reserved';
  END IF;
  IF NOT FOUND OR v_state = 'recorded' THEN
    RETURN NEW;
  END IF;
  -- A reserved row of another upload, or of a named upload while this insert names none. (One written by 983's
  -- reserve names no upload: taken as before.)
  IF v_state = 'reserved' AND v_upload IS NOT NULL AND (v_named IS NULL OR v_upload <> v_named) THEN
    RAISE EXCEPTION 'the upload storage reserved under % is another upload''s; the file is not recorded', NEW.id
      USING ERRCODE = 'P0001', HINT = 'upload_storage_other_file';
  END IF;
  IF v_state = 'reserved' THEN
    -- A reservation an upload made under its own name (this migration's reserve) holds exactly that upload's
    -- file: the Media row must be that file (its object, its size). Anything else is refused, so a file is never
    -- recorded under another file's reservation, nor a larger file under a smaller count.
    IF v_upload IS NOT NULL
       AND ((v_key IS NOT NULL AND NEW.r2_key IS DISTINCT FROM v_key)
            OR (NEW.size_bytes IS NOT NULL AND NEW.size_bytes <> v_bytes)) THEN
      RAISE EXCEPTION 'the upload storage reserved under % is for another file; the file is not recorded', NEW.id
        USING ERRCODE = 'P0001', HINT = 'upload_storage_other_file';
    END IF;
    -- A named upload recording under a row 983's reserve wrote (no upload named, held for it by the named reserve):
    -- that row counts the size its own upload declared. The count follows the file recorded, under the profile lock
    -- taken above, so the storage used is the stored file's.
    IF v_upload IS NULL AND v_named IS NOT NULL AND NEW.size_bytes IS NOT NULL AND NEW.size_bytes <> v_bytes THEN
      UPDATE public.profiles
         SET storage_used_bytes = GREATEST(0, COALESCE(storage_used_bytes, 0) + (NEW.size_bytes - v_bytes))
       WHERE id = v_user;
      UPDATE public.upload_storage_reservations SET bytes = NEW.size_bytes WHERE asset_id = NEW.id;
    END IF;
    UPDATE public.upload_storage_reservations SET state = 'recorded' WHERE asset_id = NEW.id;
    RETURN NEW;
  END IF;
  -- Returned or being released (now, or while this insert waited for the lock): the file was given up.
  RAISE EXCEPTION 'upload storage for % was given back; the file is not recorded', NEW.id
    USING ERRCODE = 'P0001', HINT = 'upload_storage_refunded';
END;
$$;

REVOKE ALL ON FUNCTION
  public.reserve_upload_storage_for(uuid, uuid, bigint, boolean, text, text, text),
  public.refund_upload_storage_for(uuid, uuid, text),
  public.reopen_upload_reservation(uuid, uuid, text),
  public.begin_upload_storage_release(uuid, uuid, text, text),
  public.finish_upload_storage_release(uuid, uuid, text),
  public.claim_unfinished_upload_reservations(integer, integer),
  public.reserve_upload_storage(uuid, uuid, bigint, boolean),
  public.refund_upload_storage(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.reserve_upload_storage_for(uuid, uuid, bigint, boolean, text, text, text),
  public.refund_upload_storage_for(uuid, uuid, text),
  public.reopen_upload_reservation(uuid, uuid, text),
  public.begin_upload_storage_release(uuid, uuid, text, text),
  public.finish_upload_storage_release(uuid, uuid, text),
  public.claim_unfinished_upload_reservations(integer, integer),
  public.reserve_upload_storage(uuid, uuid, bigint, boolean),
  public.refund_upload_storage(uuid, uuid)
  TO service_role;
