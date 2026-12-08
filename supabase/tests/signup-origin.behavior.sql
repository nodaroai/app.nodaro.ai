-- ============================================================================
-- Behavioral proof: where an account signed up (migration 912).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000091201 upward).
--
-- What it pins:
--   the account funnel files an account with no project under the tool it
--   signed up on, else the site, else 'unknown'; an account with a project
--   stays under its project's product whatever it signed up on;
--   the products list and the product filter follow;
--   the browser cannot write the new columns, and nobody but the server may
--   ask the funnel.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/signup-origin.behavior.sql mig-test:/tmp/t.sql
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

-- G: no project, signed up on a tool of tools.nodaro.ai.
-- H: no project, signed up on a page of studio.nodaro.ai about no one tool.
-- I: no project, nothing written about where it signed up.
-- J: a recast project, though it signed up on a tool.
-- K: a project with no slug (the app itself), signed up on a site.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000091201', 'so-g@so.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091202', 'so-h@so.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091203', 'so-i@so.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091204', 'so-j@so.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091205', 'so-k@so.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2025-03-04T12:00:00Z', signup_site = 'tools.nodaro.ai', signup_page_kind = 'tool', signup_tool = 'image-upscaler', signup_origin_at = '2025-03-04T12:01:00Z'
  WHERE id = '00000000-0000-4000-8000-000000091201';
UPDATE public.profiles SET created_at = '2025-03-04T13:00:00Z', signup_site = 'studio.nodaro.ai', signup_page_kind = 'home', signup_origin_at = '2025-03-04T13:01:00Z'
  WHERE id = '00000000-0000-4000-8000-000000091202';
UPDATE public.profiles SET created_at = '2025-03-05T12:00:00Z'
  WHERE id = '00000000-0000-4000-8000-000000091203';
UPDATE public.profiles SET created_at = '2025-03-05T13:00:00Z', signup_site = 'tools.nodaro.ai', signup_page_kind = 'tool', signup_tool = 'image-upscaler', signup_origin_at = '2025-03-05T13:01:00Z'
  WHERE id = '00000000-0000-4000-8000-000000091204';
UPDATE public.profiles SET created_at = '2025-03-06T12:00:00Z', signup_site = 'nodaro.ai', signup_page_kind = 'pricing', signup_origin_at = '2025-03-06T12:01:00Z'
  WHERE id = '00000000-0000-4000-8000-000000091205';

INSERT INTO public.projects (user_id, name, is_default, app_slug, created_at) VALUES
  ('00000000-0000-4000-8000-000000091204', 'so recast', false, 'recast', '2025-03-05T13:05:00Z'),
  ('00000000-0000-4000-8000-000000091205', 'so native', false, NULL, '2025-03-06T12:05:00Z'),
  -- A default project names no product: G stays without one.
  ('00000000-0000-4000-8000-000000091201', 'so default', true, NULL, '2025-03-04T12:00:01Z');

CREATE FUNCTION pg_temp.f(p_product text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.funnel_accounts('2025-03-03T00:00:00Z', '2025-03-10T00:00:00Z', 7, '{}', p_product)
$$;

-- ── The product of each account ─────────────────────────────────────────────
SELECT pg_temp.assert_eq('no project: the tool, else the site, else unknown; a project wins over both',
  (SELECT string_agg(f.product, ' ' ORDER BY f.user_id)
   FROM public.funnel_account_facts('2025-03-03T00:00:00Z', '2025-03-10T00:00:00Z', 7, '{}') f),
  'image-upscaler studio.nodaro.ai unknown recast app');

-- ── The products list and the filter follow ─────────────────────────────────
SELECT pg_temp.assert_eq('the products of the range name the tools and sites signed up on',
  (pg_temp.f() -> 'products')::text, '["app", "image-upscaler", "recast", "studio.nodaro.ai", "unknown"]');
SELECT pg_temp.assert_eq('the filter counts by the same product',
  concat_ws(' ', pg_temp.f() ->> 'signed_up', pg_temp.f('image-upscaler') ->> 'signed_up', pg_temp.f('studio.nodaro.ai') ->> 'signed_up',
                 pg_temp.f('unknown') ->> 'signed_up', pg_temp.f('recast') ->> 'signed_up', pg_temp.f('app') ->> 'signed_up'),
  '5 1 1 1 1 1');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('the browser cannot write where it signed up',
  (SELECT concat_ws(' ',
     has_column_privilege('authenticated', 'public.profiles', 'signup_site', 'UPDATE'),
     has_column_privilege('authenticated', 'public.profiles', 'signup_page_kind', 'UPDATE'),
     has_column_privilege('authenticated', 'public.profiles', 'signup_tool', 'UPDATE'),
     has_column_privilege('authenticated', 'public.profiles', 'signup_origin_at', 'UPDATE'),
     has_column_privilege('anon', 'public.profiles', 'signup_site', 'UPDATE'))), 'f f f f f');
SELECT pg_temp.assert_eq('nobody but the server may ask the facts',
  (SELECT concat_ws(' ',
     has_function_privilege('anon', 'public.funnel_account_facts(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.funnel_account_facts(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_account_facts(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'))), 'f f t');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
