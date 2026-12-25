-- An upload is never joined over a file another Media record names.
--
-- Migration 988 lets a large upload take over a reservation left under its Media id. Three of its functions are
-- replaced here, with the same parameters (988's grants stay):
--
--   reserve_upload_storage_for      answers 'taken' when another Media row names the object the upload would join at,
--                                   or, for a recorded row whose own Media row is gone, that row's object. Nothing is
--                                   reserved and the server ends the upload: a join there would write over that file.
--   reserve_upload_storage (983's)  answers 'busy' for the same recorded row: its callers know no 'taken'.
--   assets_take_upload_reservation  refuses a Media insert that names no upload under a row another upload reserved by
--                                   name, and reads the row again under the account's lock whenever one exists.
--
-- Lock order unchanged: the account's `profiles` row (FOR UPDATE) first, then the reservation row. Every statement can
-- run again. "The header" in the comments below is migration 988's.

SET LOCAL lock_timeout = '2s';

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
