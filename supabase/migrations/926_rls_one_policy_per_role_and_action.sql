-- 926 — one row-security policy per role and action on nine tables, each
-- asking auth.uid() / auth.role() once per statement.
--
-- A performance change only: every role reads and writes exactly the rows it
-- did before.
--
-- WHY. The database's performance advisor reports two things on these tables:
--   - multiple_permissive_policies: two or three PERMISSIVE policies apply to
--     the same role and action (usually an owner or admin policy FOR ALL beside
--     a read policy FOR SELECT, all with no TO clause, so every role gets
--     both), and Postgres evaluates each of them for every row it considers;
--   - auth_rls_initplan: a policy calls auth.uid() or auth.role() bare, which
--     Postgres evaluates again for every row. Written (SELECT auth.uid()) it is
--     an InitPlan, evaluated once per statement (both functions are STABLE:
--     they read the request's JWT settings, which do not change mid-statement).
--
-- WHAT. Each table's policies are replaced by one policy per action (SELECT,
-- INSERT, UPDATE, DELETE), whose condition is the OR of the conditions the old
-- policies applied to that action. That is the condition Postgres already
-- built for the action: it ORs every permissive policy that applies to the
-- role and command, and a FOR ALL or FOR UPDATE policy with no WITH CHECK
-- checks new rows with its USING expression. So for every table:
--   SELECT  USING      = OR of the SELECT and ALL policies' USING;
--   INSERT  WITH CHECK = OR of the ALL policies' WITH CHECK (else USING);
--   UPDATE  USING      = OR of the ALL policies' USING,
--           WITH CHECK = OR of the ALL policies' WITH CHECK (else USING);
--   DELETE  USING      = OR of the ALL policies' USING.
-- An action no old policy covered gets no policy (workflow_executions keeps
-- its writes refused, 474). No policy here is RESTRICTIVE, and none was.
--
--   table                         SELECT                                    INSERT / UPDATE / DELETE
--   cine_shots                    public visibility, or the owner           the owner
--   community_listings            active and signed in, or an admin         an admin
--   developer_apps                the owner, the service role, or an admin  the owner, or the service role
--   developer_app_authorizations  see below                                 the service role
--   developer_app_tokens          own token (via its grant), service role   the service role
--   tutorial_categories           enabled, or an admin                      an admin
--   tutorials                     enabled, or an admin                      an admin
--   workflow_executions           own run, or an admin                      (no policy: refused)
--   workflow_templates            active, or the creator                    the creator
--
-- Every policy keeps the old roles (none named = every role), except one:
-- developer_app_authorizations' SELECT. There 914 gave the signed-in person a
-- policy of their own (TO authenticated: their own grants) beside two that
-- apply to every role (the service role; an app's owner reading who authorized
-- their app). One policy cannot give authenticated three conditions and every
-- other role two, so the read is written for the roles that can read the
-- table, by name:
--   TO authenticated               own grant, or the service role, or an
--                                  app's owner;
--   TO anon, pg_read_all_data      the service role, or an app's owner.
-- Those three are the only roles that hold SELECT on the table and are
-- subject to row security; every other role that holds it bypasses row
-- security (postgres, service_role and the platform's own), and a role
-- without the privilege is refused before any policy is asked, as it was.
-- pg_read_all_data cannot log in and its members all bypass row security, so
-- only a SET ROLE to it reads through its policy; it is named so that even
-- that reads exactly what it read before. A role granted SELECT on the table
-- later reads no rows until a policy names it (before, it would have read
-- through the two policies for every role). The writes stay refused to people
-- by privilege (914) and keep the service-role policy they had, one per
-- action.
--
-- Left as it was: public.is_admin() is still called per row. It is VOLATILE, so
-- asking it once per statement could differ, in principle, from asking it per
-- row; this change keeps every result identical. Within each condition the
-- cheaper tests come first and is_admin() last, so it is asked only for rows
-- the other tests did not already admit.
--
-- Locks: DROP and CREATE POLICY take ACCESS EXCLUSIVE on each table for a
-- moment, bounded by the lock_timeout; no row is read or written. Everything
-- runs in the migration's one transaction, so no table is ever seen without
-- its policies. Safe to re-run: every policy, old name and new, is dropped if
-- it exists before the new ones are created.
--
-- Proof: supabase/tests/rls-one-policy-per-action.behavior.sql.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- cine_shots
-- Was: cine_shots_owner_all (ALL, owner) + cine_shots_public_read (SELECT).
DROP POLICY IF EXISTS cine_shots_owner_all ON public.cine_shots;
DROP POLICY IF EXISTS cine_shots_public_read ON public.cine_shots;
DROP POLICY IF EXISTS cine_shots_select ON public.cine_shots;
DROP POLICY IF EXISTS cine_shots_insert ON public.cine_shots;
DROP POLICY IF EXISTS cine_shots_update ON public.cine_shots;
DROP POLICY IF EXISTS cine_shots_delete ON public.cine_shots;

CREATE POLICY cine_shots_select ON public.cine_shots
  FOR SELECT TO public
  USING (visibility = 'public' OR owner_id = (SELECT auth.uid()));
CREATE POLICY cine_shots_insert ON public.cine_shots
  FOR INSERT TO public
  WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY cine_shots_update ON public.cine_shots
  FOR UPDATE TO public
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()));
CREATE POLICY cine_shots_delete ON public.cine_shots
  FOR DELETE TO public
  USING (owner_id = (SELECT auth.uid()));

-- -------------------------------------------------------- community_listings
-- Was: community_listings_admin_all (ALL, admin) +
--      community_listings_authed_read (SELECT, active and signed in).
DROP POLICY IF EXISTS community_listings_admin_all ON public.community_listings;
DROP POLICY IF EXISTS community_listings_authed_read ON public.community_listings;
DROP POLICY IF EXISTS community_listings_select ON public.community_listings;
DROP POLICY IF EXISTS community_listings_insert ON public.community_listings;
DROP POLICY IF EXISTS community_listings_update ON public.community_listings;
DROP POLICY IF EXISTS community_listings_delete ON public.community_listings;

CREATE POLICY community_listings_select ON public.community_listings
  FOR SELECT TO public
  USING ((is_active = true AND (SELECT auth.uid()) IS NOT NULL) OR public.is_admin());
CREATE POLICY community_listings_insert ON public.community_listings
  FOR INSERT TO public
  WITH CHECK (public.is_admin());
CREATE POLICY community_listings_update ON public.community_listings
  FOR UPDATE TO public
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
CREATE POLICY community_listings_delete ON public.community_listings
  FOR DELETE TO public
  USING (public.is_admin());

-- ------------------------------------------------------------ developer_apps
-- Was: "owner can manage own apps" (ALL, owner, WITH CHECK owner) +
--      "service role has full access" (ALL, service role, no WITH CHECK) +
--      "Admins can view all developer apps" (SELECT, admin).
DROP POLICY IF EXISTS "owner can manage own apps" ON public.developer_apps;
DROP POLICY IF EXISTS "service role has full access" ON public.developer_apps;
DROP POLICY IF EXISTS "Admins can view all developer apps" ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_select ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_insert ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_update ON public.developer_apps;
DROP POLICY IF EXISTS developer_apps_delete ON public.developer_apps;

CREATE POLICY developer_apps_select ON public.developer_apps
  FOR SELECT TO public
  USING (
    owner_user_id = (SELECT auth.uid())
    OR (SELECT auth.role()) = 'service_role'
    OR public.is_admin()
  );
CREATE POLICY developer_apps_insert ON public.developer_apps
  FOR INSERT TO public
  WITH CHECK (owner_user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role');
CREATE POLICY developer_apps_update ON public.developer_apps
  FOR UPDATE TO public
  USING (owner_user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role')
  WITH CHECK (owner_user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role');
CREATE POLICY developer_apps_delete ON public.developer_apps
  FOR DELETE TO public
  USING (owner_user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role');

-- ---------------------------------------------- developer_app_authorizations
-- Was: "users see own authorizations" (SELECT TO authenticated, own grant; 914) +
--      "app owners see who authorized their app" (SELECT, an app's owner) +
--      "service role has full access on authorizations" (ALL, service role,
--      no WITH CHECK). People hold no write privilege on the table (914).
DROP POLICY IF EXISTS "users see own authorizations" ON public.developer_app_authorizations;
DROP POLICY IF EXISTS "app owners see who authorized their app" ON public.developer_app_authorizations;
DROP POLICY IF EXISTS "service role has full access on authorizations" ON public.developer_app_authorizations;
DROP POLICY IF EXISTS developer_app_authorizations_select_authenticated ON public.developer_app_authorizations;
DROP POLICY IF EXISTS developer_app_authorizations_select_other_roles ON public.developer_app_authorizations;
DROP POLICY IF EXISTS developer_app_authorizations_insert ON public.developer_app_authorizations;
DROP POLICY IF EXISTS developer_app_authorizations_update ON public.developer_app_authorizations;
DROP POLICY IF EXISTS developer_app_authorizations_delete ON public.developer_app_authorizations;

CREATE POLICY developer_app_authorizations_select_authenticated ON public.developer_app_authorizations
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT auth.role()) = 'service_role'
    OR EXISTS (
      SELECT 1 FROM public.developer_apps
       WHERE developer_apps.id = developer_app_authorizations.app_id
         AND developer_apps.owner_user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY developer_app_authorizations_select_other_roles ON public.developer_app_authorizations
  FOR SELECT TO anon, pg_read_all_data
  USING (
    (SELECT auth.role()) = 'service_role'
    OR EXISTS (
      SELECT 1 FROM public.developer_apps
       WHERE developer_apps.id = developer_app_authorizations.app_id
         AND developer_apps.owner_user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY developer_app_authorizations_insert ON public.developer_app_authorizations
  FOR INSERT TO public
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_app_authorizations_update ON public.developer_app_authorizations
  FOR UPDATE TO public
  USING ((SELECT auth.role()) = 'service_role')
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_app_authorizations_delete ON public.developer_app_authorizations
  FOR DELETE TO public
  USING ((SELECT auth.role()) = 'service_role');

-- ------------------------------------------------------ developer_app_tokens
-- Was: "users see own tokens via authorization" (SELECT, a token of the
--      reader's own grant) + "service role has full access on tokens" (ALL,
--      service role, no WITH CHECK).
DROP POLICY IF EXISTS "users see own tokens via authorization" ON public.developer_app_tokens;
DROP POLICY IF EXISTS "service role has full access on tokens" ON public.developer_app_tokens;
DROP POLICY IF EXISTS developer_app_tokens_select ON public.developer_app_tokens;
DROP POLICY IF EXISTS developer_app_tokens_insert ON public.developer_app_tokens;
DROP POLICY IF EXISTS developer_app_tokens_update ON public.developer_app_tokens;
DROP POLICY IF EXISTS developer_app_tokens_delete ON public.developer_app_tokens;

CREATE POLICY developer_app_tokens_select ON public.developer_app_tokens
  FOR SELECT TO public
  USING (
    (SELECT auth.role()) = 'service_role'
    OR EXISTS (
      SELECT 1 FROM public.developer_app_authorizations
       WHERE developer_app_authorizations.id = developer_app_tokens.authorization_id
         AND developer_app_authorizations.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY developer_app_tokens_insert ON public.developer_app_tokens
  FOR INSERT TO public
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_app_tokens_update ON public.developer_app_tokens
  FOR UPDATE TO public
  USING ((SELECT auth.role()) = 'service_role')
  WITH CHECK ((SELECT auth.role()) = 'service_role');
CREATE POLICY developer_app_tokens_delete ON public.developer_app_tokens
  FOR DELETE TO public
  USING ((SELECT auth.role()) = 'service_role');

-- ------------------------------------------------------- tutorial_categories
-- Was: "Admins can manage tutorial categories" (ALL, admin, no WITH CHECK) +
--      "Anyone can read enabled tutorial categories" (SELECT).
DROP POLICY IF EXISTS "Admins can manage tutorial categories" ON public.tutorial_categories;
DROP POLICY IF EXISTS "Anyone can read enabled tutorial categories" ON public.tutorial_categories;
DROP POLICY IF EXISTS tutorial_categories_select ON public.tutorial_categories;
DROP POLICY IF EXISTS tutorial_categories_insert ON public.tutorial_categories;
DROP POLICY IF EXISTS tutorial_categories_update ON public.tutorial_categories;
DROP POLICY IF EXISTS tutorial_categories_delete ON public.tutorial_categories;

CREATE POLICY tutorial_categories_select ON public.tutorial_categories
  FOR SELECT TO public
  USING (is_enabled = true OR public.is_admin());
CREATE POLICY tutorial_categories_insert ON public.tutorial_categories
  FOR INSERT TO public
  WITH CHECK (public.is_admin());
CREATE POLICY tutorial_categories_update ON public.tutorial_categories
  FOR UPDATE TO public
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
CREATE POLICY tutorial_categories_delete ON public.tutorial_categories
  FOR DELETE TO public
  USING (public.is_admin());

-- ----------------------------------------------------------------- tutorials
-- Was: "Admins can manage tutorials" (ALL, admin, no WITH CHECK) +
--      "Anyone can read enabled tutorials" (SELECT).
DROP POLICY IF EXISTS "Admins can manage tutorials" ON public.tutorials;
DROP POLICY IF EXISTS "Anyone can read enabled tutorials" ON public.tutorials;
DROP POLICY IF EXISTS tutorials_select ON public.tutorials;
DROP POLICY IF EXISTS tutorials_insert ON public.tutorials;
DROP POLICY IF EXISTS tutorials_update ON public.tutorials;
DROP POLICY IF EXISTS tutorials_delete ON public.tutorials;

CREATE POLICY tutorials_select ON public.tutorials
  FOR SELECT TO public
  USING (is_enabled = true OR public.is_admin());
CREATE POLICY tutorials_insert ON public.tutorials
  FOR INSERT TO public
  WITH CHECK (public.is_admin());
CREATE POLICY tutorials_update ON public.tutorials
  FOR UPDATE TO public
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
CREATE POLICY tutorials_delete ON public.tutorials
  FOR DELETE TO public
  USING (public.is_admin());

-- ------------------------------------------------------- workflow_executions
-- Was: "Users can select own workflow executions" (SELECT, own run) +
--      "Admins can view all workflow executions" (SELECT, admin). Writes have
--      no policy and no privilege for people (474), and still have none.
DROP POLICY IF EXISTS "Users can select own workflow executions" ON public.workflow_executions;
DROP POLICY IF EXISTS "Admins can view all workflow executions" ON public.workflow_executions;
DROP POLICY IF EXISTS workflow_executions_select ON public.workflow_executions;

CREATE POLICY workflow_executions_select ON public.workflow_executions
  FOR SELECT TO public
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

-- -------------------------------------------------------- workflow_templates
-- Was: "Creator can manage own templates" (ALL, creator, no WITH CHECK) +
--      "Anyone can read active templates" (SELECT).
DROP POLICY IF EXISTS "Creator can manage own templates" ON public.workflow_templates;
DROP POLICY IF EXISTS "Anyone can read active templates" ON public.workflow_templates;
DROP POLICY IF EXISTS workflow_templates_select ON public.workflow_templates;
DROP POLICY IF EXISTS workflow_templates_insert ON public.workflow_templates;
DROP POLICY IF EXISTS workflow_templates_update ON public.workflow_templates;
DROP POLICY IF EXISTS workflow_templates_delete ON public.workflow_templates;

CREATE POLICY workflow_templates_select ON public.workflow_templates
  FOR SELECT TO public
  USING (is_active = true OR creator_id = (SELECT auth.uid()));
CREATE POLICY workflow_templates_insert ON public.workflow_templates
  FOR INSERT TO public
  WITH CHECK (creator_id = (SELECT auth.uid()));
CREATE POLICY workflow_templates_update ON public.workflow_templates
  FOR UPDATE TO public
  USING (creator_id = (SELECT auth.uid()))
  WITH CHECK (creator_id = (SELECT auth.uid()));
CREATE POLICY workflow_templates_delete ON public.workflow_templates
  FOR DELETE TO public
  USING (creator_id = (SELECT auth.uid()));
