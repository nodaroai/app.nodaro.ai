-- 901: The price list keeps its history, an admin's price stays put, and the
-- backend's price caches follow a save made in any process.
--
-- 1. model_pricing.admin_locked: set when an admin changes a row's price
--    (Admin -> Models, a plugin's save for an admin, a revert), cleared only
--    by the explicit "follow the seeded price again". A seed never moves a
--    locked row (4). Every row starts unlocked, whatever an admin saved
--    before this migration: only a price change made from now on locks one.
-- 2. model_pricing_changes: one row per change of a row's price, switch, tier
--    restriction or lock, and per row created or deleted, written by a
--    trigger whoever writes: who, when, why, and the source (an admin edit, a
--    revert, an unlock, a seed, or anything else as 'system'). Admins read it
--    (RLS, is_admin()) and the service reads it; no role the app uses may
--    insert, update, delete or truncate it, so only the trigger writes it (the
--    database owner aside). A TRUNCATE of model_pricing itself fires no row
--    trigger: it is not recorded row by row (the version, 5, still moves).
-- 3. admin_write_model_pricing(...): the one write of the admin routes. It
--    names the write's source, actor, reason and the change it reverts for
--    the trigger, and applies the lock rule. An undo names, per column, the
--    value the undone change left: a column changed again since is kept.
-- 4. seed_model_price(id, credits[, only_if_current]): the one way a migration
--    reprices an existing row from now on (the migration linter fails any
--    other write of credit_cost). It leaves a locked row alone; given
--    only_if_current, it moves the row only from that price (the older guard
--    that kept a price somebody set by hand). A brand-new id is still
--    seeded by INSERT ... ON CONFLICT (model_identifier) DO NOTHING, which
--    never touches a row that exists.
-- 5. model_pricing_version: one number the database moves on every statement
--    that writes model_pricing (a trigger, as app_settings_version in 605).
--    Each backend process keeps the price list in memory and reads it again
--    once the number moved, so a save made through one process reaches the
--    others within about a second instead of their 60 s cache.
--
-- The trigger and the version read every writer's statement, so no writer can
-- forget them. Re-runnable: CI re-applies the newest migration.

-- 1 ---------------------------------------------------------------------------
ALTER TABLE public.model_pricing ADD COLUMN IF NOT EXISTS admin_locked BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.model_pricing.admin_locked IS
  'An admin set this price: seed_model_price leaves the row alone until an admin '
  'chooses to follow the seeded price again.';

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.model_pricing_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  model_identifier TEXT NOT NULL,
  change_kind TEXT NOT NULL CHECK (change_kind IN ('created', 'updated', 'deleted')),
  old_credit_cost INTEGER,
  new_credit_cost INTEGER,
  old_is_enabled BOOLEAN,
  new_is_enabled BOOLEAN,
  old_tier_restriction TEXT,
  new_tier_restriction TEXT,
  old_admin_locked BOOLEAN,
  new_admin_locked BOOLEAN,
  -- The row's category, so a revert of a delete can create the row again.
  category TEXT,
  source TEXT NOT NULL CHECK (source IN ('admin', 'revert', 'unlock', 'seed', 'system')),
  -- No foreign keys: history must never be the reason a price save fails.
  changed_by UUID,
  reason TEXT,
  reverts UUID,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_model_pricing_changes_model
  ON public.model_pricing_changes (model_identifier, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_model_pricing_changes_at
  ON public.model_pricing_changes (changed_at DESC);

ALTER TABLE public.model_pricing_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.model_pricing_changes FROM PUBLIC;
REVOKE ALL ON public.model_pricing_changes FROM anon;
-- Every right the platform's default privileges gave first, then reading alone: the
-- trigger (SECURITY DEFINER, owned by the table's owner) is the only writer,
-- whoever writes model_pricing.
REVOKE ALL ON public.model_pricing_changes FROM authenticated;
REVOKE ALL ON public.model_pricing_changes FROM service_role;
-- An admin's session reads it through the policy below; the backend reads it as the service.
GRANT SELECT ON public.model_pricing_changes TO authenticated;
GRANT SELECT ON public.model_pricing_changes TO service_role;

DROP POLICY IF EXISTS "Admins read model pricing changes" ON public.model_pricing_changes;
CREATE POLICY "Admins read model pricing changes" ON public.model_pricing_changes
  FOR SELECT USING (public.is_admin());

COMMENT ON TABLE public.model_pricing_changes IS
  'One row per change of a model_pricing row (trigger model_pricing_record_change). '
  'Read by admins and the service; written only by the trigger (no app role may write it). '
  'A TRUNCATE of model_pricing is not recorded row by row.';

-- The trigger reads the write's attribution from four transaction-local
-- settings the functions below set (admin_write_model_pricing,
-- seed_model_price). A write that sets none (a plain migration statement, a
-- hand edit, a sweep) is recorded as 'system' with no actor.
CREATE OR REPLACE FUNCTION public.model_pricing_record_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source TEXT := COALESCE(NULLIF(current_setting('nodaro.model_pricing_source', true), ''), 'system');
  v_actor UUID := NULLIF(current_setting('nodaro.model_pricing_actor', true), '')::uuid;
  v_reason TEXT := NULLIF(current_setting('nodaro.model_pricing_reason', true), '');
  v_reverts UUID := NULLIF(current_setting('nodaro.model_pricing_reverts', true), '')::uuid;
  v_created TEXT := 'created';
  v_updated TEXT := 'updated';
  v_deleted TEXT := 'deleted';
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.model_pricing_changes (
      model_identifier, change_kind, new_credit_cost, new_is_enabled, new_tier_restriction,
      new_admin_locked, category, source, changed_by, reason, reverts
    ) VALUES (
      NEW.model_identifier, v_created, NEW.credit_cost, NEW.is_enabled, NEW.tier_restriction,
      NEW.admin_locked, NEW.category, v_source, v_actor, v_reason, v_reverts
    );
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.model_pricing_changes (
      model_identifier, change_kind, old_credit_cost, old_is_enabled, old_tier_restriction,
      old_admin_locked, category, source, changed_by, reason, reverts
    ) VALUES (
      OLD.model_identifier, v_deleted, OLD.credit_cost, OLD.is_enabled, OLD.tier_restriction,
      OLD.admin_locked, OLD.category, v_source, v_actor, v_reason, v_reverts
    );
  ELSE
    -- A write that changed nothing tracked (only updated_at, a display name) is not history.
    IF (OLD.model_identifier, OLD.credit_cost, OLD.is_enabled, OLD.tier_restriction, OLD.admin_locked)
       IS NOT DISTINCT FROM
       (NEW.model_identifier, NEW.credit_cost, NEW.is_enabled, NEW.tier_restriction, NEW.admin_locked) THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.model_pricing_changes (
      model_identifier, change_kind,
      old_credit_cost, new_credit_cost, old_is_enabled, new_is_enabled,
      old_tier_restriction, new_tier_restriction, old_admin_locked, new_admin_locked,
      category, source, changed_by, reason, reverts
    ) VALUES (
      NEW.model_identifier, v_updated,
      OLD.credit_cost, NEW.credit_cost, OLD.is_enabled, NEW.is_enabled,
      OLD.tier_restriction, NEW.tier_restriction, OLD.admin_locked, NEW.admin_locked,
      NEW.category, v_source, v_actor, v_reason, v_reverts
    );
  END IF;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.model_pricing_record_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.model_pricing_record_change() FROM anon;
REVOKE ALL ON FUNCTION public.model_pricing_record_change() FROM authenticated;

DROP TRIGGER IF EXISTS model_pricing_record_change ON public.model_pricing;
CREATE TRIGGER model_pricing_record_change
  AFTER INSERT OR UPDATE OR DELETE ON public.model_pricing
  FOR EACH ROW
  EXECUTE FUNCTION public.model_pricing_record_change();

-- Clears the attribution, so a later statement of the same transaction is not
-- filed under this one's source.
CREATE OR REPLACE FUNCTION public.model_pricing_clear_attribution()
RETURNS VOID
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM set_config('nodaro.model_pricing_source', '', true);
  PERFORM set_config('nodaro.model_pricing_actor', '', true);
  PERFORM set_config('nodaro.model_pricing_reason', '', true);
  PERFORM set_config('nodaro.model_pricing_reverts', '', true);
END
$$;

REVOKE ALL ON FUNCTION public.model_pricing_clear_attribution() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.model_pricing_clear_attribution() FROM anon;
REVOKE ALL ON FUNCTION public.model_pricing_clear_attribution() FROM authenticated;
-- admin_write_model_pricing (3) runs with its caller's rights, the service's,
-- and calls this: granted here, never left to a default privilege.
GRANT EXECUTE ON FUNCTION public.model_pricing_clear_attribution() TO service_role;

-- 3 ---------------------------------------------------------------------------
-- p_op: 'update' (an existing row; none: answers NULL), 'upsert' (created when
-- absent), 'insert' (created only when absent; a row that exists is left as it
-- is and answers NULL) or 'delete'. The row is named by p_row_id when given,
-- else by p_identifier ('upsert' and 'insert' take the identifier only).
-- p_fields: the columns to set, by name: credit_cost, is_enabled,
-- tier_restriction, category, display_name (where the column exists),
-- admin_locked. A key that is absent leaves its column as it is.
-- p_lock_on_price_change: the row is locked when this write changes its price
-- (a created row counts as changed). An explicit admin_locked wins.
-- Answers the row after the write (the deleted row for 'delete'), or NULL.
-- An 'upsert' UPDATEs first and INSERTs only when no row matched: the row lock
-- is taken in the same order as every other writer's (an UPDATE), so two
-- writers never wait on each other in opposite orders.
-- p_expected (an undo): for each column it names, the value the change being
-- undone left there. Under the row's lock, a column of p_fields that no longer
-- holds it (changed again since) is left as it is; the answer then carries
-- "_kept", the names of the columns left (an empty list when none was). When
-- every column is left, nothing is written at all: the row as it is answers.
DROP FUNCTION IF EXISTS public.admin_write_model_pricing(TEXT, TEXT, UUID, JSONB, BOOLEAN, UUID, TEXT, TEXT, UUID);
CREATE OR REPLACE FUNCTION public.admin_write_model_pricing(
  p_op TEXT,
  p_identifier TEXT,
  p_row_id UUID,
  p_fields JSONB,
  p_lock_on_price_change BOOLEAN,
  p_actor UUID,
  p_source TEXT,
  p_reason TEXT DEFAULT NULL,
  p_reverts UUID DEFAULT NULL,
  p_expected JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_fields JSONB := COALESCE(p_fields, '{}'::jsonb);
  v_lock BOOLEAN := COALESCE(p_lock_on_price_change, false);
  v_row public.model_pricing;
  v_current public.model_pricing;
  v_found BOOLEAN := false;
  v_has_display_name BOOLEAN;
  v_key TEXT;
  v_kept JSONB := '[]'::jsonb;
BEGIN
  IF p_op IS NULL OR p_op NOT IN ('update', 'upsert', 'insert', 'delete') THEN
    RAISE EXCEPTION 'admin_write_model_pricing: unknown op' USING ERRCODE = '22023';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('admin', 'revert', 'unlock') THEN
    RAISE EXCEPTION 'admin_write_model_pricing: unknown source' USING ERRCODE = '22023';
  END IF;
  IF p_row_id IS NULL AND (p_identifier IS NULL OR p_identifier = '') THEN
    RAISE EXCEPTION 'admin_write_model_pricing: no row named' USING ERRCODE = '22023';
  END IF;
  IF p_op IN ('upsert', 'insert') AND (p_identifier IS NULL OR p_identifier = '') THEN
    RAISE EXCEPTION 'admin_write_model_pricing: an upsert or an insert names its identifier' USING ERRCODE = '22023';
  END IF;
  IF v_fields ? 'credit_cost' AND ((v_fields ->> 'credit_cost') IS NULL OR (v_fields ->> 'credit_cost')::integer < 0) THEN
    RAISE EXCEPTION 'admin_write_model_pricing: credit_cost must be a whole number, 0 or more' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('nodaro.model_pricing_source', p_source, true);
  PERFORM set_config('nodaro.model_pricing_actor', COALESCE(p_actor::text, ''), true);
  PERFORM set_config('nodaro.model_pricing_reason', COALESCE(p_reason, ''), true);
  PERFORM set_config('nodaro.model_pricing_reverts', COALESCE(p_reverts::text, ''), true);

  IF p_op = 'delete' THEN
    DELETE FROM public.model_pricing AS mp
     WHERE (p_row_id IS NOT NULL AND mp.id = p_row_id)
        OR (p_row_id IS NULL AND mp.model_identifier = p_identifier)
    RETURNING mp.* INTO v_row;
    v_found := FOUND;
    PERFORM public.model_pricing_clear_attribution();
    RETURN CASE WHEN v_found THEN to_jsonb(v_row) ELSE NULL END;
  END IF;

  -- An undo leaves a column that changed again since it: read under the row's
  -- lock (taken here, as the UPDATE below would), so no writer slips between.
  IF p_expected IS NOT NULL THEN
    SELECT mp.* INTO v_current FROM public.model_pricing AS mp
     WHERE (p_row_id IS NOT NULL AND mp.id = p_row_id)
        OR (p_row_id IS NULL AND mp.model_identifier = p_identifier)
     FOR UPDATE;
    IF FOUND THEN
      FOR v_key IN SELECT jsonb_object_keys(p_expected) LOOP
        IF v_fields ? v_key AND (to_jsonb(v_current) -> v_key) IS DISTINCT FROM (p_expected -> v_key) THEN
          v_fields := v_fields - v_key;
          v_kept := v_kept || to_jsonb(v_key);
        END IF;
      END LOOP;
      -- Every column changed again since: nothing to write.
      IF v_fields = '{}'::jsonb AND jsonb_array_length(v_kept) > 0 THEN
        PERFORM public.model_pricing_clear_attribution();
        RETURN to_jsonb(v_current) || jsonb_build_object('_kept', v_kept);
      END IF;
    END IF;
  END IF;

  -- 'update' and 'upsert' UPDATE the row first; an 'upsert' that matched none
  -- INSERTs it, and when another writer created it in between (the INSERT did
  -- nothing), UPDATEs it on the second turn. An 'insert' only INSERTs: a row
  -- that exists is never updated by it.
  FOR v_try IN 1..2 LOOP
    IF p_op <> 'insert' THEN
    UPDATE public.model_pricing AS mp SET
      credit_cost = CASE WHEN v_fields ? 'credit_cost' THEN (v_fields ->> 'credit_cost')::integer ELSE mp.credit_cost END,
      is_enabled = CASE WHEN v_fields ? 'is_enabled' THEN (v_fields ->> 'is_enabled')::boolean ELSE mp.is_enabled END,
      tier_restriction = CASE WHEN v_fields ? 'tier_restriction' THEN v_fields ->> 'tier_restriction' ELSE mp.tier_restriction END,
      category = CASE WHEN v_fields ? 'category' THEN v_fields ->> 'category' ELSE mp.category END,
      admin_locked = CASE
        WHEN v_fields ? 'admin_locked' THEN COALESCE((v_fields ->> 'admin_locked')::boolean, false)
        WHEN v_lock AND v_fields ? 'credit_cost'
             AND (v_fields ->> 'credit_cost')::integer IS DISTINCT FROM mp.credit_cost THEN true
        ELSE mp.admin_locked
      END,
      updated_at = now()
     WHERE (p_row_id IS NOT NULL AND mp.id = p_row_id)
        OR (p_row_id IS NULL AND mp.model_identifier = p_identifier)
    RETURNING mp.* INTO v_row;
    v_found := FOUND;
    EXIT WHEN v_found OR p_op <> 'upsert' OR v_try = 2;
    END IF;

    INSERT INTO public.model_pricing AS mp (
      model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked
    ) VALUES (
      p_identifier,
      COALESCE((v_fields ->> 'credit_cost')::integer, 0),
      CASE WHEN v_fields ? 'is_enabled' THEN (v_fields ->> 'is_enabled')::boolean ELSE true END,
      v_fields ->> 'tier_restriction',
      v_fields ->> 'category',
      CASE
        WHEN v_fields ? 'admin_locked' THEN COALESCE((v_fields ->> 'admin_locked')::boolean, false)
        ELSE v_lock AND v_fields ? 'credit_cost'
      END
    )
    ON CONFLICT (model_identifier) DO NOTHING
    RETURNING mp.* INTO v_row;
    v_found := FOUND;
    EXIT WHEN v_found OR p_op = 'insert';
  END LOOP;

  -- display_name is not created by any migration; a database that has it keeps it current.
  IF v_found AND v_fields ? 'display_name' THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'model_pricing' AND column_name = 'display_name'
    ) INTO v_has_display_name;
    IF v_has_display_name THEN
      EXECUTE 'UPDATE public.model_pricing SET display_name = $1 WHERE id = $2 RETURNING *'
        INTO v_row
        USING v_fields ->> 'display_name', v_row.id;
    END IF;
  END IF;

  PERFORM public.model_pricing_clear_attribution();
  IF NOT v_found THEN
    RETURN NULL;
  END IF;
  IF p_expected IS NOT NULL THEN
    RETURN to_jsonb(v_row) || jsonb_build_object('_kept', v_kept);
  END IF;
  RETURN to_jsonb(v_row);
END
$$;

REVOKE ALL ON FUNCTION public.admin_write_model_pricing(TEXT, TEXT, UUID, JSONB, BOOLEAN, UUID, TEXT, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_write_model_pricing(TEXT, TEXT, UUID, JSONB, BOOLEAN, UUID, TEXT, TEXT, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.admin_write_model_pricing(TEXT, TEXT, UUID, JSONB, BOOLEAN, UUID, TEXT, TEXT, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_write_model_pricing(TEXT, TEXT, UUID, JSONB, BOOLEAN, UUID, TEXT, TEXT, UUID, JSONB) TO service_role;

-- 4 ---------------------------------------------------------------------------
-- Reprices an existing row to the credits a release seeds, unless an admin
-- locked it; given p_only_if_current, only a row whose price is that now.
-- Answers whether it wrote. An id with no row is left absent (seed a new id
-- with INSERT ... ON CONFLICT (model_identifier) DO NOTHING). A row it leaves
-- at another price (locked, or not at p_only_if_current) is said in a NOTICE,
-- so the migration's own output names every row it skipped.
-- The two-argument form of an earlier draft of this migration is replaced.

-- The NOTICE's words for a row a seed skipped, kept apart so the behavioral
-- proof can hold them (a NOTICE itself cannot be read back in SQL).
CREATE OR REPLACE FUNCTION public.model_pricing_seed_skip_note(p_identifier TEXT, p_kept_at INTEGER, p_locked BOOLEAN, p_only_if_current INTEGER)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT format('seed_model_price: %s skipped, kept at %s credits (%s)', p_identifier, p_kept_at,
    CASE WHEN p_locked THEN 'an admin locked it' ELSE format('not at %s', p_only_if_current) END)
$$;

REVOKE ALL ON FUNCTION public.model_pricing_seed_skip_note(TEXT, INTEGER, BOOLEAN, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.model_pricing_seed_skip_note(TEXT, INTEGER, BOOLEAN, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.model_pricing_seed_skip_note(TEXT, INTEGER, BOOLEAN, INTEGER) FROM authenticated;

DROP FUNCTION IF EXISTS public.seed_model_price(TEXT, INTEGER);
CREATE OR REPLACE FUNCTION public.seed_model_price(p_identifier TEXT, p_credits INTEGER, p_only_if_current INTEGER DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_written BOOLEAN;
  v_row public.model_pricing;
BEGIN
  IF p_identifier IS NULL OR p_identifier = '' OR p_credits IS NULL OR p_credits < 0 THEN
    RAISE EXCEPTION 'seed_model_price: an identifier and a whole number of credits, 0 or more' USING ERRCODE = '22023';
  END IF;
  PERFORM public.model_pricing_clear_attribution();
  PERFORM set_config('nodaro.model_pricing_source', 'seed', true);
  UPDATE public.model_pricing AS mp
     SET credit_cost = p_credits, updated_at = now()
   WHERE mp.model_identifier = p_identifier
     AND mp.admin_locked IS NOT TRUE
     AND (p_only_if_current IS NULL OR mp.credit_cost = p_only_if_current)
     AND mp.credit_cost IS DISTINCT FROM p_credits;
  v_written := FOUND;
  PERFORM public.model_pricing_clear_attribution();
  IF NOT v_written THEN
    SELECT mp.* INTO v_row FROM public.model_pricing AS mp WHERE mp.model_identifier = p_identifier;
    IF FOUND AND v_row.credit_cost IS DISTINCT FROM p_credits THEN
      RAISE NOTICE '%', public.model_pricing_seed_skip_note(p_identifier, v_row.credit_cost, v_row.admin_locked, p_only_if_current);
    END IF;
  END IF;
  RETURN v_written;
END
$$;

REVOKE ALL ON FUNCTION public.seed_model_price(TEXT, INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.seed_model_price(TEXT, INTEGER, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.seed_model_price(TEXT, INTEGER, INTEGER) FROM authenticated;

-- 5 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.model_pricing_version (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version BIGINT NOT NULL DEFAULT 0
);

INSERT INTO public.model_pricing_version (id, version) VALUES (1, 0)
  ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.model_pricing_version ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.model_pricing_version FROM PUBLIC;
REVOKE ALL ON public.model_pricing_version FROM anon;
REVOKE ALL ON public.model_pricing_version FROM authenticated;
GRANT SELECT ON public.model_pricing_version TO service_role;

COMMENT ON TABLE public.model_pricing_version IS
  'One row: a number every write to model_pricing moves (trigger model_pricing_bump_version). '
  'Backend processes compare it with the number their in-memory prices were read at.';

-- An upsert, so a deleted version row comes back on the next write.
CREATE OR REPLACE FUNCTION public.bump_model_pricing_version()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.model_pricing_version AS v (id, version) VALUES (1, 1)
    ON CONFLICT (id) DO UPDATE SET version = v.version + 1;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.bump_model_pricing_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bump_model_pricing_version() FROM anon;
REVOKE ALL ON FUNCTION public.bump_model_pricing_version() FROM authenticated;

DROP TRIGGER IF EXISTS model_pricing_bump_version ON public.model_pricing;
CREATE TRIGGER model_pricing_bump_version
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.model_pricing
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.bump_model_pricing_version();
