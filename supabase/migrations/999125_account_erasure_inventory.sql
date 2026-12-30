-- ============================================================================
-- 999125 — what the database holds of one account, for erasing it (Admin →
-- user → Access & risk → Delete account permanently; ee/lib/account-erasure/).
--
-- An account is erased through the Auth admin API: deleting the auth user
-- cascades to profiles and from there to every table that hangs off either.
-- What the cascade does NOT reach has to be found and handled by hand, and the
-- only list of it that cannot go stale is the catalog itself. So this function
-- reads the catalog when it is called, not a list written today:
--
--   1. every single-column foreign key to auth.users(id) or public.profiles(id),
--      outside the auth schema, with what deleting the account does to it
--      (cascade, set_null, no_action, restrict, set_default);
--   2. every uuid column of a base table in public whose name says it holds an
--      account (user_id, owner_id, runner_id, creator_id anywhere in the name)
--      and that has no such foreign key (link = 'name'): nothing deletes those
--      rows with the account unless a parent row or a trigger does.
--
-- For each it counts the rows that name this account. A count that cannot be
-- read is returned as NULL with its error, never as zero: the caller treats it
-- as a failure, because a broken read must not look like a clean account.
--
-- Read-only. Service role only. Proven by
-- supabase/tests/account-erasure-inventory.behavior.sql.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_user_erasure_inventory(p_user_id uuid)
RETURNS TABLE (
  table_schema text,
  table_name text,
  column_name text,
  link text,
  on_delete text,
  row_count bigint,
  error text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
  v_count bigint;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;

  FOR r IN
    WITH fk AS (
      SELECT n.nspname::text AS s, cl.relname::text AS t, a.attname::text AS c,
             CASE WHEN con.confrelid = 'auth.users'::regclass THEN 'auth.users' ELSE 'profiles' END AS l,
             CASE con.confdeltype
               WHEN 'c' THEN 'cascade'
               WHEN 'n' THEN 'set_null'
               WHEN 'd' THEN 'set_default'
               WHEN 'r' THEN 'restrict'
               ELSE 'no_action'
             END AS od
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
      WHERE con.contype = 'f'
        AND pg_catalog.array_length(con.conkey, 1) = 1
        AND con.confrelid IN ('auth.users'::regclass, 'public.profiles'::regclass)
        AND n.nspname <> 'auth'
    ),
    named AS (
      SELECT n.nspname::text AS s, cl.relname::text AS t, a.attname::text AS c,
             'name'::text AS l, NULL::text AS od
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class cl ON cl.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public'
        AND cl.relkind IN ('r', 'p')
        AND NOT cl.relispartition
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.atttypid = 'uuid'::regtype
        AND a.attname ~ '(user_id|owner_id|runner_id|creator_id)'
        AND NOT EXISTS (
          SELECT 1 FROM fk WHERE fk.s = n.nspname::text AND fk.t = cl.relname::text AND fk.c = a.attname::text
        )
    )
    SELECT * FROM fk
    UNION ALL
    SELECT * FROM named
    ORDER BY 1, 2, 3
  LOOP
    BEGIN
      EXECUTE pg_catalog.format('SELECT count(*) FROM %I.%I WHERE %I = $1', r.s, r.t, r.c)
        INTO v_count USING p_user_id;
      table_schema := r.s; table_name := r.t; column_name := r.c;
      link := r.l; on_delete := r.od; row_count := v_count; error := NULL;
    EXCEPTION WHEN OTHERS THEN
      table_schema := r.s; table_name := r.t; column_name := r.c;
      link := r.l; on_delete := r.od; row_count := NULL; error := SQLERRM;
    END;
    RETURN NEXT;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.admin_user_erasure_inventory(uuid) IS
  'Every table column that names this account (foreign keys to auth.users/profiles, and account-named uuid columns without one), with its rows for the account; a count that could not be read is NULL with its error. Read-only. Service role only. Migration 999125.';

REVOKE ALL ON FUNCTION public.admin_user_erasure_inventory(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_user_erasure_inventory(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.admin_user_erasure_inventory(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_user_erasure_inventory(uuid) TO service_role;
