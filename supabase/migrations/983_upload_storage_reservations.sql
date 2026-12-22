-- A file's storage is reserved and returned once.
--
-- The large-upload lane (backend/src/lib/large-upload-complete.ts) reserves a
-- file's storage before it records the file, and a completion that stopped
-- can be taken over by a second one. Both runs must count the file once, and
-- only a run whose file was never recorded may give the storage back. The
-- account's running total (`profiles.storage_used_bytes`) cannot say which file
-- a byte belongs to, so each reservation is kept here, under the Media id the
-- file is recorded with.
--
-- LIFECYCLE OF A ROW
--   reserved  `reserve_upload_storage` counted the bytes (or, under a deployment
--             payer, counted them without refusing). A second reserve for the
--             same id counts nothing and answers `held`.
--   recorded  set by the `assets` insert trigger below, in the same
--             transaction as the Media row. From here the Media row owns the
--             bytes: deleting the file subtracts its `size_bytes` as it always
--             did, and the reservation can never be returned (a return of a
--             recorded reservation counts nothing), so nothing is subtracted
--             twice.
--   refunded  `refund_upload_storage` gave the bytes back: only from
--             `reserved`, only while no Media row has the id. An insert of a
--             Media row under a refunded id is refused (its file was given up).
-- Rows do not stay. A row older than two days (a token lives 7 hours) is
-- removed, and a `reserved` row that old, never recorded or returned, gives
-- its bytes back as it goes: up to 20 of the account's own at each
-- `reserve_upload_storage` call, and every account's, a bounded batch at a
-- time, by `return_stale_upload_reservations` (called daily by the server's
-- cleanup job). The table holds about the last two days of large uploads.
--
-- Lock order everywhere: the account's `profiles` row (FOR UPDATE) first,
-- then the reservation row. The insert trigger does the same, and only for an
-- id that has a `reserved` row: it looks the id up once without locking, and
-- every other Media insert stops there. (The insert's own foreign-key check
-- then takes a weaker lock on the same `profiles` row, already held.)
--
-- Applying it: the trigger is created with CREATE OR REPLACE (SHARE ROW
-- EXCLUSIVE on `assets` for a moment: reads go on), under a 2 s lock_timeout,
-- so a long transaction on `assets` at release makes this migration fail
-- rather than stall the table behind it. Every statement can run again, so a
-- run that timed out is simply applied again.
--
-- Server-only: RLS on, no policies; the functions are closed to PUBLIC, anon
-- and authenticated and granted to service_role.

SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.upload_storage_reservations (
  asset_id   uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  bytes      bigint NOT NULL CHECK (bytes > 0),
  state      text NOT NULL CHECK (state IN ('reserved', 'recorded', 'refunded')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS upload_storage_reservations_user_created_idx
  ON public.upload_storage_reservations (user_id, created_at);

ALTER TABLE public.upload_storage_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.upload_storage_reservations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.upload_storage_reservations TO service_role;

-- Reserve `p_bytes` for the file recorded as `p_asset_id`, once.
-- Answers: 'reserved' (counted now), 'held' (already reserved, nothing counted),
-- 'recorded' (the file is already a Media file, nothing counted),
-- 'refunded' (the file was given up: nothing counted, do not record it),
-- 'refused' (it does not fit; nothing counted). With p_enforce false (a
-- deployment payer) the bytes are counted without the quota check.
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
  v_stale record;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 THEN
    RETURN 'refused';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;

  -- The account's old rows (a bounded batch): returned when never recorded, then removed.
  FOR v_stale IN
    SELECT asset_id, bytes, state FROM public.upload_storage_reservations
     WHERE user_id = p_user_id AND created_at < now() - interval '2 days'
       AND asset_id <> p_asset_id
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

  SELECT state INTO v_state FROM public.upload_storage_reservations
   WHERE asset_id = p_asset_id AND user_id = p_user_id FOR UPDATE;
  IF FOUND THEN
    RETURN CASE v_state WHEN 'reserved' THEN 'held' ELSE v_state END;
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

-- Give back the reservation of `p_asset_id`, once, and only while no Media
-- row has the id. True when the bytes were given back (the caller may then
-- remove the file: nothing names it); false otherwise.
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

-- Every account's old rows, at most `p_limit` a call (the server's daily
-- cleanup): a `reserved` row older than two days with no Media row gives its
-- bytes back; every row that old is removed. Answers how many were removed.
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
    SELECT asset_id, user_id FROM public.upload_storage_reservations
     WHERE created_at < now() - interval '2 days'
     ORDER BY created_at
     LIMIT GREATEST(0, LEAST(COALESCE(p_limit, 500), 5000))
  LOOP
    -- The one lock order: the account first, then the row (read again under the lock).
    PERFORM 1 FROM public.profiles WHERE id = v_candidate.user_id FOR UPDATE;
    SELECT asset_id, user_id, bytes, state INTO v_row FROM public.upload_storage_reservations
     WHERE asset_id = v_candidate.asset_id AND created_at < now() - interval '2 days'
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

-- The Media row takes the reservation over, in its own insert: `reserved`
-- becomes `recorded`; an insert under a refunded id is refused. An id with no
-- reservation (every other upload path) costs one lookup and takes no lock.
CREATE OR REPLACE FUNCTION public.assets_take_upload_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_state text;
BEGIN
  SELECT user_id, state INTO v_user, v_state FROM public.upload_storage_reservations WHERE asset_id = NEW.id;
  IF NOT FOUND OR v_state = 'recorded' THEN
    RETURN NEW;
  END IF;
  IF v_state = 'reserved' THEN
    -- The one lock order: the account first, then the reservation row.
    PERFORM 1 FROM public.profiles WHERE id = v_user FOR UPDATE;
    UPDATE public.upload_storage_reservations
       SET state = 'recorded'
     WHERE asset_id = NEW.id AND state = 'reserved';
    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;
  -- Returned (now, or while this insert waited for the lock): the file was given up.
  IF EXISTS (SELECT 1 FROM public.upload_storage_reservations WHERE asset_id = NEW.id AND state = 'refunded') THEN
    RAISE EXCEPTION 'upload storage for % was given back; the file is not recorded', NEW.id
      USING ERRCODE = 'P0001', HINT = 'upload_storage_refunded';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER assets_take_upload_reservation
  BEFORE INSERT ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.assets_take_upload_reservation();

REVOKE ALL ON FUNCTION
  public.reserve_upload_storage(uuid, uuid, bigint, boolean),
  public.refund_upload_storage(uuid, uuid),
  public.return_stale_upload_reservations(integer),
  public.assets_take_upload_reservation()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.reserve_upload_storage(uuid, uuid, bigint, boolean),
  public.refund_upload_storage(uuid, uuid),
  public.return_stale_upload_reservations(integer)
  TO service_role;
