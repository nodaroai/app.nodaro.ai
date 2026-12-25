-- 992: developer apps are written only through the API.
--
-- developer_apps is the registry of OAuth client apps. An app's owner creates,
-- edits, rotates the secret of and deletes it on Settings > Developer apps,
-- through the API, which checks each value. No client writes the table
-- directly. Every write is the backend's, with the service role:
--   - the developer-app routes (backend/src/routes/developer-apps.ts);
--   - client registration (backend/src/routes/oauth-register.ts);
--   - the consent screen, which records a registered app's owner
--     (backend/src/routes/oauth.ts);
--   - the sweep of registrations nobody used (backend/src/lib/oauth-dcr-sweep.ts).
-- So the browser roles keep their read and hold no write, as 914 did for
-- developer_app_authorizations.
--
-- What stays:
--   - an owner reads their own apps, an admin reads every app, and the service
--     role reads every app (developer_apps_select, 926, not touched here);
--   - the service role, which the backend uses, writes as before;
--   - cascades: deleting a profile still removes its apps, and deleting an app
--     still removes its grants and their tokens (a foreign key's action runs as
--     the table's owner, not as the caller).
--
-- The three write policies keep 926's shape: one per action, with the service
-- role asked once per statement.
--
-- Nothing in the code depends on this migration: the backend wrote with the
-- service role before it and does after it.
--
-- Locks: DROP and CREATE POLICY take ACCESS EXCLUSIVE for a moment, bounded by
-- the lock_timeout; no row is read or written. Safe to re-run: each policy is
-- dropped if it exists before it is created, and the REVOKE is a no-op when
-- repeated.
--
-- Proof: supabase/tests/developer-apps-read-only.behavior.sql.
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS developer_apps_insert ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_update ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_delete ON public.developer_apps;

CREATE POLICY developer_apps_insert ON public.developer_apps
  FOR INSERT TO public
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_apps_update ON public.developer_apps
  FOR UPDATE TO public
  USING ((SELECT auth.role()) = 'service_role')
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_apps_delete ON public.developer_apps
  FOR DELETE TO public
  USING ((SELECT auth.role()) = 'service_role');

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.developer_apps FROM anon, authenticated;
