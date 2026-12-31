-- Migration 999125: admin_user_erasure_inventory answers, from the catalog,
-- every column that names an account, with its rows and what the account's
-- deletion does to it; and after the deletion the cascade leaves zero rows in
-- what it removes and in what it unlinks. Run after the migration chain.
-- Fixture rows, roles and grants roll back.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    CREATE ROLE supabase_auth_admin;
  END IF;
END $$;
GRANT USAGE ON SCHEMA auth, public TO supabase_auth_admin;
GRANT SELECT, DELETE ON auth.users TO supabase_auth_admin;

INSERT INTO auth.users(id, email) VALUES
 ('00000000-0000-4000-8000-00000000e501', 'erase-me@example.test'),
 ('00000000-0000-4000-8000-00000000e502', 'stays@example.test');
INSERT INTO public.profiles(id, email)
 SELECT u.id, u.email FROM auth.users u
 WHERE u.id IN ('00000000-0000-4000-8000-00000000e501', '00000000-0000-4000-8000-00000000e502')
 ON CONFLICT (id) DO NOTHING;
INSERT INTO public.jobs(id, user_id, status) VALUES
 ('00000000-0000-4000-8000-00000000e511', '00000000-0000-4000-8000-00000000e501', 'completed'),
 ('00000000-0000-4000-8000-00000000e512', '00000000-0000-4000-8000-00000000e501', 'failed'),
 ('00000000-0000-4000-8000-00000000e513', '00000000-0000-4000-8000-00000000e502', 'completed');
INSERT INTO public.admin_messages(user_id, recipient_email, template_id, rendered_subject, rendered_body) VALUES
 ('00000000-0000-4000-8000-00000000e501', 'erase-me@example.test', 'fixture', 'Hello', 'Body');

DO $$
DECLARE
  r record;
  n int;
BEGIN
  -- The cascade root, a cascading table, a set-null table and a name-only column are all found.
  SELECT * INTO r FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'id';
  ASSERT r.link = 'auth.users' AND r.on_delete = 'cascade' AND r.row_count = 1, 'ASSERT FAIL: profiles.id is not the cascade root with one row';
  RAISE NOTICE 'ok profiles is the cascade root';

  SELECT * INTO r FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'user_id';
  ASSERT r.on_delete = 'cascade' AND r.row_count = 2 AND r.error IS NULL, 'ASSERT FAIL: the account''s two jobs were not counted';
  RAISE NOTICE 'ok jobs are counted per account';

  SELECT * INTO r FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE table_schema = 'public' AND table_name = 'admin_messages' AND column_name = 'user_id';
  ASSERT r.on_delete = 'set_null' AND r.row_count = 1, 'ASSERT FAIL: a set-null column was not reported as one';
  RAISE NOTICE 'ok set-null columns are reported';

  SELECT * INTO r FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE table_schema = 'public' AND table_name = 'app_earnings' AND column_name = 'runner_id';
  ASSERT r.on_delete = 'no_action', 'ASSERT FAIL: a column that refuses the deletion was not reported as no_action';
  RAISE NOTICE 'ok refusing columns are reported';

  SELECT count(*) INTO n FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE link = 'name' AND table_schema = 'public' AND table_name = 'retained_images' AND column_name = 'user_id';
  ASSERT n = 1, 'ASSERT FAIL: an account-named column without a foreign key was not found';
  RAISE NOTICE 'ok account-named columns without a foreign key are found';

  -- Nothing is listed twice, and every count was read.
  SELECT count(*) INTO n FROM (
    SELECT table_schema, table_name, column_name FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
    GROUP BY 1, 2, 3 HAVING count(*) > 1) d;
  ASSERT n = 0, 'ASSERT FAIL: a column is listed twice';
  SELECT count(*) INTO n FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501') WHERE error IS NOT NULL OR row_count IS NULL;
  ASSERT n = 0, 'ASSERT FAIL: a count could not be read on the migrated schema';
  RAISE NOTICE 'ok every column once, every count read';

  -- The other account's rows are not counted for this one.
  SELECT row_count INTO n FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e502')
   WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'user_id';
  ASSERT n = 1, 'ASSERT FAIL: another account''s jobs were miscounted';
  RAISE NOTICE 'ok counts are per account';

  -- Service role only, confined search path.
  ASSERT NOT has_function_privilege('anon', 'public.admin_user_erasure_inventory(uuid)', 'execute'), 'ASSERT FAIL: anon may run the inventory';
  ASSERT NOT has_function_privilege('authenticated', 'public.admin_user_erasure_inventory(uuid)', 'execute'), 'ASSERT FAIL: authenticated may run the inventory';
  ASSERT has_function_privilege('service_role', 'public.admin_user_erasure_inventory(uuid)', 'execute'), 'ASSERT FAIL: service_role may not run the inventory';
  ASSERT (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid = 'public.admin_user_erasure_inventory(uuid)'::regprocedure),
    'ASSERT FAIL: the inventory is not a confined security definer';
  RAISE NOTICE 'ok service role only';
END $$;

-- The deletion the erase makes: through the Auth service's own role.
SET LOCAL ROLE supabase_auth_admin;
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-00000000e501';
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
DECLARE
  n int;
BEGIN
  SELECT coalesce(sum(row_count), 0) INTO n FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e501')
   WHERE on_delete IN ('cascade', 'set_null');
  ASSERT n = 0, 'ASSERT FAIL: rows still name the deleted account in a cascading or set-null column';
  RAISE NOTICE 'ok the cascade leaves nothing naming the account';

  ASSERT EXISTS (SELECT FROM public.admin_messages WHERE recipient_email = 'erase-me@example.test' AND user_id IS NULL),
    'ASSERT FAIL: the set-null fixture changed meaning (the erase deletes these rows itself, columns.ts)';
  RAISE NOTICE 'ok a set-null row stays unlinked, which is why the erase deletes admin messages first';

  SELECT row_count INTO n FROM public.admin_user_erasure_inventory('00000000-0000-4000-8000-00000000e502')
   WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'user_id';
  ASSERT n = 1, 'ASSERT FAIL: the other account lost its jobs';
  RAISE NOTICE 'ok the other account is untouched';

  RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED';
END $$;
ROLLBACK;
