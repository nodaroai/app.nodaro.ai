-- A person's own database session reads their app grants and writes none
-- (decided 2026-12-08).
--
-- developer_app_authorizations holds one grant per person and app: the scopes
-- the person approved (scopes_granted), whether the grant is revoked, and its
-- monthly spend cap. What every token of that app may do is read from it. 093
-- gave the signed-in person one FOR ALL policy on their own rows ("users see +
-- revoke own authorizations"), so the person's own session could insert,
-- update and delete them through the database API as well as read them.
--
-- No client writes this table. Every write is the backend's, with the service
-- role:
--   - the consent screen, the plugin connect and the MCP assertion exchange
--     (backend/src/lib/oauth-tokens.ts);
--   - Connected apps' revoke (backend/src/routes/connected-apps.ts);
--   - Connected instances' spend cap and revoke
--     (backend/src/ee/routes/connected-instances.ts).
-- The editor, the SDK and the CLI never read or write the table directly;
-- they call those routes.
--
-- So the browser roles lose every write, as 474 did for jobs. What stays:
--   - the person reads their own rows (the new SELECT policy below);
--   - an app's owner reads who authorized their app (093);
--   - the service role, which the backend uses, is unaffected;
--   - a cascade from developer_apps or profiles still removes rows (a foreign
--     key's action runs as the table's owner, not as the caller).
--
-- Nothing in the code depends on this migration. The backend wrote with the
-- service role before it and does after it, so code running against a
-- database that does not have it yet behaves the same.
--
-- Idempotent: each policy is dropped if it exists before it is created, and
-- the REVOKE is a no-op when repeated.

DROP POLICY IF EXISTS "users see + revoke own authorizations" ON public.developer_app_authorizations;
DROP POLICY IF EXISTS "users see own authorizations" ON public.developer_app_authorizations;

CREATE POLICY "users see own authorizations"
  ON public.developer_app_authorizations
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.developer_app_authorizations FROM anon, authenticated;
