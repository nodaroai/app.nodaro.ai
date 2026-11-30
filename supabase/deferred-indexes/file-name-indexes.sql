-- ============================================================================
-- The file-name indexes the migrations defer (decided 2026-11-29), built
-- without blocking writes.
--
-- A job deleted for good asks `public.file_tokens_named_anywhere` (861, then
-- 866) which of its files a place still names. The lookup asks 60 places, each
-- with one `public.named_file_tokens(...)` expression. Seven places get their
-- GIN index from a migration (800 to 806). The other 53 do not: on
-- production-sized tables their builds exceeded the migration statement
-- limit, so 807 to 857, the GIN halves of 859 and 860, and 865 build nothing.
-- This file is those 53 indexes, one statement each, built later by
-- `backend/scripts/build-deferred-indexes.mjs` (the "Build Deferred Indexes"
-- workflow on the cloud database). Removing a deleted job's files
-- (DELETED_JOB_FILE_REMOVAL) stays off until every one of them is built and
-- valid. See docs/design/deleted-job-files.md.
--
-- NOT A MIGRATION. `supabase db push`, the Supabase integration and the
-- self-host runner read `supabase/migrations/` only, and a migration file runs
-- in one transaction, where CONCURRENTLY is refused. Each statement here runs
-- on its own, outside any transaction (psql's autocommit, or the runner):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SET statement_timeout = 0" \
--     -c "SET lock_timeout = '15min'" -f supabase/deferred-indexes/file-name-indexes.sql
--
-- THE RULES (tools/__tests__/deferred-file-name-indexes.test.mjs holds them):
--   - one statement per deferred place: every place the lookup asks whose
--     index no migration builds, and no other;
--   - each one exactly its place's probe in the newest definition of the
--     lookup: the same `named_file_tokens(...)` arguments without the place's
--     alias, and for jobs and runs the same status condition (settled rows
--     only), so the planner can match the probe to the index;
--   - named `idx_<table>_named_file_tokens` (assets: the name 866 gives the
--     index with its companions column);
--   - `CREATE INDEX CONCURRENTLY IF NOT EXISTS` and nothing else: no
--     transaction, no other statement. A CONCURRENTLY build takes a lock that
--     lets reads and writes go on; one that is interrupted leaves an INVALID
--     index of that name, which IF NOT EXISTS would skip, so the runner drops
--     it (DROP INDEX CONCURRENTLY) and builds it again.
--
-- A change to a place's probe in a later lookup changes its statement here in
-- the same PR; the index built from the old one must then be dropped and built
-- again (the runner reports it as one whose definition differs).
-- ============================================================================

-- workflow_executions (807) — settled rows only, as the lookup asks
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workflow_executions_named_file_tokens
  ON public.workflow_executions USING gin (public.named_file_tokens(ARRAY[node_states, inline_graph, input_overrides, trigger_data, video_link_files], ARRAY[]::text[]))
  WHERE status NOT IN ('pending', 'running', 'stopping');

-- app_runs (808)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_app_runs_named_file_tokens
  ON public.app_runs USING gin (public.named_file_tokens(ARRAY[node_states, input_values], ARRAY[]::text[]));

-- jobs (809) — settled rows only, as the lookup asks
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_jobs_named_file_tokens
  ON public.jobs USING gin (public.named_file_tokens(ARRAY[input_data, output_data, held_output_data, held_completion_fields, held_objects, restricted_output_data, metadata, server_output, video_assembly_recovery, submission_context], ARRAY[cover_url, title]))
  WHERE status NOT IN ('pending', 'queued', 'processing', 'pending_review');

-- assets (810) — with the companions column, as 866 asks (865 deferred too; this is the name 866 gives it)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_assets_named_file_tokens
  ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url]));

-- characters (811)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_characters_named_file_tokens
  ON public.characters USING gin (public.named_file_tokens(ARRAY[visual_traits, character_sheet, expressions, poses, lighting_variations, angles, motions, voice, personality, reference_photos, real_life_refs_by_variant, body_angles, reference_videos_by_variant, sheets, detail_closeups, outfit_variations, selected_asset_by_variant, boards, person, wardrobe], ARRAY[reference_image_url, source_image_url, description, canonical_description, seed_prompt, base_outfit, style]));

-- creatures (812)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_creatures_named_file_tokens
  ON public.creatures USING gin (public.named_file_tokens(ARRAY[angles, poses, variations, custom_variations, motion_clips, reference_photos, sheets, detail_closeups, selected_asset_by_variant, boards, voice], ARRAY[main_image_url, source_image_url, description, canonical_description, species, style]));

-- locations (813)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_locations_named_file_tokens
  ON public.locations USING gin (public.named_file_tokens(ARRAY[time_of_day, weather, angles, custom_variations, lighting, seasons, atmosphere_motions, reference_photos, sheets, detail_closeups, selected_asset_by_variant, boards], ARRAY[main_image_url, source_image_url, description, canonical_description, style]));

-- objects (814)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_objects_named_file_tokens
  ON public.objects USING gin (public.named_file_tokens(ARRAY[angles, materials, variations, custom_variations, motion_clips, reference_photos, sheets, detail_closeups, selected_asset_by_variant, boards], ARRAY[main_image_url, source_image_url, description, canonical_description, style]));

-- faces (815)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_faces_named_file_tokens
  ON public.faces USING gin (public.named_file_tokens(ARRAY[expressions], ARRAY[source_image_url, description, style]));

-- collection_records (816)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_collection_records_named_file_tokens
  ON public.collection_records USING gin (public.named_file_tokens(ARRAY[media, fields, source, used_by], ARRAY[url, text, title]));

-- moodboards (817)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_moodboards_named_file_tokens
  ON public.moodboards USING gin (public.named_file_tokens(ARRAY[images], ARRAY[description]));

-- saved_posts (818)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_saved_posts_named_file_tokens
  ON public.saved_posts USING gin (public.named_file_tokens(ARRAY[post], ARRAY[url, thumbnail_url, note]));

-- scheduled_posts (819)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_scheduled_posts_named_file_tokens
  ON public.scheduled_posts USING gin (public.named_file_tokens(ARRAY[payload, media], ARRAY[]::text[]));

-- node_presets (820)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_node_presets_named_file_tokens
  ON public.node_presets USING gin (public.named_file_tokens(ARRAY[data, tags], ARRAY[preview_url, description]));

-- style_presets (821)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_style_presets_named_file_tokens
  ON public.style_presets USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[thumbnail_url]));

-- prompt_snippets (822)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_prompt_snippets_named_file_tokens
  ON public.prompt_snippets USING gin (public.named_file_tokens(ARRAY[]::jsonb[], (media || ARRAY[text, description])));

-- pipelines (823)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pipelines_named_file_tokens
  ON public.pipelines USING gin (public.named_file_tokens(ARRAY[config, style_directives, trigger_payload], ARRAY[input_prompt]));

-- pipeline_entities (824)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pipeline_entities_named_file_tokens
  ON public.pipeline_entities USING gin (public.named_file_tokens(ARRAY[metadata], ARRAY[]::text[]));

-- pipeline_stages (825)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pipeline_stages_named_file_tokens
  ON public.pipeline_stages USING gin (public.named_file_tokens(ARRAY[output, critic_feedback, user_edits], ARRAY[]::text[]));

-- pipeline_stage_attempts (826)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pipeline_stage_attempts_named_file_tokens
  ON public.pipeline_stage_attempts USING gin (public.named_file_tokens(ARRAY[output, critic_feedback], ARRAY[]::text[]));

-- pipeline_chat_turns (827)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_pipeline_chat_turns_named_file_tokens
  ON public.pipeline_chat_turns USING gin (public.named_file_tokens(ARRAY[proposed_change], ARRAY[content]));

-- cine_shots (828)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cine_shots_named_file_tokens
  ON public.cine_shots USING gin (public.named_file_tokens(ARRAY[selection_state, per_model_prompts, models, entity_refs, result_urls], ARRAY[free_text, negative_prompt, assembled_prompt]));

-- copilot_messages (829)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_copilot_messages_named_file_tokens
  ON public.copilot_messages USING gin (public.named_file_tokens(ARRAY[content], ARRAY[text_preview, context_preamble]));

-- copilot_memories (830)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_copilot_memories_named_file_tokens
  ON public.copilot_memories USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[content]));

-- trend_versions (831)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_trend_versions_named_file_tokens
  ON public.trend_versions USING gin (public.named_file_tokens(ARRAY[data], ARRAY[]::text[]));

-- profiles (832)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_profiles_named_file_tokens
  ON public.profiles USING gin (public.named_file_tokens(ARRAY[prompt_templates, mcp_preferences, text_templates], ARRAY[avatar_url]));

-- projects (833)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_projects_named_file_tokens
  ON public.projects USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[description]));

-- workspaces (834)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspaces_named_file_tokens
  ON public.workspaces USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[description]));

-- organizations (835)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_organizations_named_file_tokens
  ON public.organizations USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[]::text[]));

-- admin_messages (836)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_messages_named_file_tokens
  ON public.admin_messages USING gin (public.named_file_tokens(ARRAY[variables], ARRAY[image_url, rendered_body]));

-- tutorials (837)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tutorials_named_file_tokens
  ON public.tutorials USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[video_url, thumbnail_url, title, description]));

-- voice_clones (838)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_voice_clones_named_file_tokens
  ON public.voice_clones USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[sample_audio_url, preview_url, description]));

-- voice_favorites (839)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_voice_favorites_named_file_tokens
  ON public.voice_favorites USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[preview_url]));

-- developer_apps (840)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_developer_apps_named_file_tokens
  ON public.developer_apps USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[logo_url, description]));

-- lane_requeue_payloads (841)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_lane_requeue_payloads_named_file_tokens
  ON public.lane_requeue_payloads USING gin (public.named_file_tokens(ARRAY[data, opts], ARRAY[]::text[]));

-- webhook_deliveries (842)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_webhook_deliveries_named_file_tokens
  ON public.webhook_deliveries USING gin (public.named_file_tokens(ARRAY[payload], ARRAY[]::text[]));

-- scene3d_revisions (843)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_scene3d_revisions_named_file_tokens
  ON public.scene3d_revisions USING gin (public.named_file_tokens(ARRAY[plan], ARRAY[]::text[]));

-- nodaro_motion_settings_sets (844)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_nodaro_motion_settings_sets_named_file_tokens
  ON public.nodaro_motion_settings_sets USING gin (public.named_file_tokens(ARRAY[settings], ARRAY[]::text[]));

-- app_settings (845)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_app_settings_named_file_tokens
  ON public.app_settings USING gin (public.named_file_tokens(ARRAY[value], ARRAY[]::text[]));

-- app_reports (846)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_app_reports_named_file_tokens
  ON public.app_reports USING gin (public.named_file_tokens(ARRAY[payload], ARRAY[title]));

-- workflow_triggers (847)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workflow_triggers_named_file_tokens
  ON public.workflow_triggers USING gin (public.named_file_tokens(ARRAY[config], ARRAY[]::text[]));

-- retained_image_copies (848)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_retained_image_copies_named_file_tokens
  ON public.retained_image_copies USING gin (public.named_file_tokens(ARRAY[source_context, origin_submission_context, context], ARRAY[]::text[]));

-- retained_video_copies (849)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_retained_video_copies_named_file_tokens
  ON public.retained_video_copies USING gin (public.named_file_tokens(ARRAY[source_context, origin_submission_context, context], ARRAY[]::text[]));

-- retained_job_images (850)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_retained_job_images_named_file_tokens
  ON public.retained_job_images USING gin (public.named_file_tokens(ARRAY[submission_context], ARRAY[]::text[]));

-- retained_job_videos (851)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_retained_job_videos_named_file_tokens
  ON public.retained_job_videos USING gin (public.named_file_tokens(ARRAY[submission_context], ARRAY[]::text[]));

-- collections (852)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_collections_named_file_tokens
  ON public.collections USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[description]));

-- color_palettes (853)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_color_palettes_named_file_tokens
  ON public.color_palettes USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[description]));

-- generation_sessions (854)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_generation_sessions_named_file_tokens
  ON public.generation_sessions USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[title]));

-- tutorial_categories (855)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tutorial_categories_named_file_tokens
  ON public.tutorial_categories USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[description]));

-- webhooks (856)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_webhooks_named_file_tokens
  ON public.webhooks USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[description]));

-- llm_prompt_versions (857)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_llm_prompt_versions_named_file_tokens
  ON public.llm_prompt_versions USING gin (public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[system_prompt, user_prompt_template, notes]));

-- editor_projects (859)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_editor_projects_named_file_tokens
  ON public.editor_projects USING gin (public.named_file_tokens(ARRAY[]::jsonb[], named_files));

-- editor_project_versions (860)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_editor_project_versions_named_file_tokens
  ON public.editor_project_versions USING gin (public.named_file_tokens(ARRAY[]::jsonb[], named_files));
