-- Migration 925: row-security policies ask for the signed-in user once per query
--
-- Addresses the Supabase performance advisor warning `auth_rls_initplan`: a
-- policy that calls auth.uid() directly in USING / WITH CHECK re-evaluates the
-- call for every row a query touches. Written as `(select auth.uid())`, Postgres
-- plans it as an InitPlan and evaluates it once per query.
--
-- Behaviour does not change. Each statement is ALTER POLICY, which keeps the
-- policy's name, command, roles and permissive/restrictive mode, and restates
-- the same USING / WITH CHECK logic with only the auth.uid() calls wrapped. A
-- policy for ALL or UPDATE restates both clauses (an omitted clause would keep
-- its per-row call); SELECT and DELETE take USING only, INSERT WITH CHECK only.
-- No policy on profiles queries profiles (the UPDATE guard is the existing
-- SECURITY DEFINER check_profiles_update_allowed()).
--
-- Re-running the file is safe: ALTER POLICY sets the same expressions again.

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

ALTER POLICY "Users can update own safe columns" ON public.profiles
  USING ((select auth.uid()) = id)
  WITH CHECK (
    (select auth.uid()) = id
    AND check_profiles_update_allowed(
      id, role, tier, subscription_tier,
      subscription_credits, topup_credits, daily_spent_credits,
      credits_balance, storage_limit_bytes,
      lifetime_topup_credits, last_topup_at,
      auto_recharge_enabled, auto_recharge_threshold_credits,
      auto_recharge_amount_usd, auto_recharge_failure_count,
      auto_recharge_last_attempt_at, auto_recharge_daily_count,
      auto_recharge_daily_date, free_grant_state, email,
      welcome_consent_pending, credits_reset_at
    )
  );

-- ---------------------------------------------------------------------------
-- Favorites
-- ---------------------------------------------------------------------------

ALTER POLICY "Users can read own favorites" ON public.gallery_favorites
  USING ((select auth.uid()) = user_id);

ALTER POLICY "Users can read own app favorites" ON public.app_favorites
  USING ((select auth.uid()) = user_id);
ALTER POLICY "Users can insert own app favorites" ON public.app_favorites
  WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "Users can delete own app favorites" ON public.app_favorites
  USING ((select auth.uid()) = user_id);

ALTER POLICY "Users can read own template favorites" ON public.template_favorites
  USING ((select auth.uid()) = user_id);
ALTER POLICY "Users can insert own template favorites" ON public.template_favorites
  WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "Users can delete own template favorites" ON public.template_favorites
  USING ((select auth.uid()) = user_id);

ALTER POLICY "Users can read own preset favorites" ON public.node_preset_favorites
  USING ((select auth.uid()) = user_id);
ALTER POLICY "Users can insert own preset favorites" ON public.node_preset_favorites
  WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "Users can delete own preset favorites" ON public.node_preset_favorites
  USING ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- App earnings and community sharing
-- ---------------------------------------------------------------------------

ALTER POLICY "Creator can read own earnings" ON public.app_earnings
  USING (creator_id = (select auth.uid()));

ALTER POLICY community_favorites_own ON public.community_listing_favorites
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

ALTER POLICY community_reports_insert ON public.community_listing_reports
  WITH CHECK (reporter_id = (select auth.uid()));

ALTER POLICY community_clones_own ON public.community_clones
  USING (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Per-user editor data
-- ---------------------------------------------------------------------------

ALTER POLICY node_presets_own ON public.node_presets
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY node_preset_groups_own ON public.node_preset_groups
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY prompt_snippets_own ON public.prompt_snippets
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY node_cursors_owner ON public.node_cursors
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY sp_owner ON public.scheduled_posts
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY copilot_memories_owner_select ON public.copilot_memories
  USING ((select auth.uid()) = user_id);
ALTER POLICY copilot_memories_owner_delete ON public.copilot_memories
  USING ((select auth.uid()) = user_id);

ALTER POLICY editor_projects_owner_select ON public.editor_projects
  USING (user_id = (select auth.uid()));

ALTER POLICY editor_project_versions_owner_select ON public.editor_project_versions
  USING (EXISTS (
    SELECT 1 FROM public.editor_projects p
    WHERE p.id = editor_project_versions.project_id AND p.user_id = (select auth.uid())
  ));

-- ---------------------------------------------------------------------------
-- Pipelines
-- ---------------------------------------------------------------------------

ALTER POLICY pipelines_owner ON public.pipelines
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

ALTER POLICY llm_calls_owner ON public.llm_calls
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

ALTER POLICY pipeline_stages_owner ON public.pipeline_stages
  USING (EXISTS (
    SELECT 1 FROM public.pipelines
    WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipelines
    WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = (select auth.uid())
  ));

ALTER POLICY pipeline_entities_owner ON public.pipeline_entities
  USING (EXISTS (
    SELECT 1 FROM public.pipelines
    WHERE pipelines.id = pipeline_entities.pipeline_id AND pipelines.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipelines
    WHERE pipelines.id = pipeline_entities.pipeline_id AND pipelines.user_id = (select auth.uid())
  ));

ALTER POLICY pipeline_stage_attempts_owner ON public.pipeline_stage_attempts
  USING (EXISTS (
    SELECT 1 FROM public.pipeline_stages ps JOIN public.pipelines p ON p.id = ps.pipeline_id
    WHERE ps.id = pipeline_stage_attempts.pipeline_stage_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipeline_stages ps JOIN public.pipelines p ON p.id = ps.pipeline_id
    WHERE ps.id = pipeline_stage_attempts.pipeline_stage_id AND p.user_id = (select auth.uid())
  ));

ALTER POLICY pipeline_chat_turns_owner ON public.pipeline_chat_turns
  USING (EXISTS (
    SELECT 1 FROM public.pipeline_stages ps JOIN public.pipelines p ON p.id = ps.pipeline_id
    WHERE ps.id = pipeline_chat_turns.pipeline_stage_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipeline_stages ps JOIN public.pipelines p ON p.id = ps.pipeline_id
    WHERE ps.id = pipeline_chat_turns.pipeline_stage_id AND p.user_id = (select auth.uid())
  ));

ALTER POLICY pipeline_entity_variants_owner ON public.pipeline_entity_variants
  USING (EXISTS (
    SELECT 1 FROM public.pipeline_entities pe JOIN public.pipelines p ON p.id = pe.pipeline_id
    WHERE pe.id = pipeline_entity_variants.entity_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipeline_entities pe JOIN public.pipelines p ON p.id = pe.pipeline_id
    WHERE pe.id = pipeline_entity_variants.entity_id AND p.user_id = (select auth.uid())
  ));

ALTER POLICY pipeline_entity_nodes_owner ON public.pipeline_entity_nodes
  USING (EXISTS (
    SELECT 1 FROM public.pipeline_entities pe JOIN public.pipelines p ON p.id = pe.pipeline_id
    WHERE pe.id = pipeline_entity_nodes.entity_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipeline_entities pe JOIN public.pipelines p ON p.id = pe.pipeline_id
    WHERE pe.id = pipeline_entity_nodes.entity_id AND p.user_id = (select auth.uid())
  ));

ALTER POLICY image_critic_verdicts_owner ON public.image_critic_verdicts
  USING (EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = image_critic_verdicts.pipeline_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = image_critic_verdicts.pipeline_id AND p.user_id = (select auth.uid())
  ));

ALTER POLICY editor_decisions_owner ON public.editor_decisions
  USING (EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = editor_decisions.pipeline_id AND p.user_id = (select auth.uid())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.pipelines p
    WHERE p.id = editor_decisions.pipeline_id AND p.user_id = (select auth.uid())
  ));
