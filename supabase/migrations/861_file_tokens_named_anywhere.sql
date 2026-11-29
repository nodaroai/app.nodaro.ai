-- 861 — Which of our stored files anything still names, and which deleted
-- jobs an unfinished job or run still names (decided 2026-11-23).
--
-- The two questions a job deleted for good asks before it removes a file of
-- its own (backend/src/lib/deleted-job-deliverables.ts), service-role only.
--
-- `file_tokens_named_anywhere(p_tokens)` answers which of the file names
-- (798's `named_file_tokens`) any row of any place that can hold one of our
-- stored files' addresses still names. Each place is asked with exactly its
-- index's expression (the `*_named_file_tokens_index` migrations; for a
-- video-editor project and its versions, whose content no index can read, the
-- names the backend recorded with it, `named_files`, migrations 858 to 860: a
-- row not read yet keeps every name), so the
-- planner reads that index, in two steps: one probe for ALL the names still
-- unanswered (`&&`), and only when a row names any of them, one probe per name
-- (`@>`, stopping at the first row) to tell which. A name nothing holds — the
-- common case for a deleted job's files — costs one probe per place however
-- many are asked at once, and a name a thousand rows hold costs one probe per
-- place too. A name one place answers is not asked of the places after it.
-- Any owner's row counts: the question is whether anything would lose the
-- file. A place whose rows the first probe matched but no name of which the
-- second finds (which an IMMUTABLE function cannot do) answers them all: keep
-- when unsure. The places, and why every other column of the schema is not
-- one, are listed and held to the live schema in
-- supabase/tests/job-delete-deliverables.behavior.sql: a new table or column
-- that can hold an address fails that proof until it is indexed or given a
-- reason.
--
-- Two places index only their settled rows (`jobs` and `workflow_executions`):
-- an unfinished job and a running run are rewritten many times, and indexing
-- them would read their whole value on every write.
-- `in_flight_rows_naming(p_needles)` reads those rows instead: which of the
-- strings (the deleted jobs' ids, which every file name of theirs carries) an
-- unfinished job (the columns the jobs index reads) or a running run (the
-- columns the runs index reads) names anywhere. It reads them through the
-- status indexes (`idx_jobs_status`; `idx_workflow_executions_active_status`
-- and `workflow_executions_reconcile_idx`), the statuses written out: the
-- backend's `IN_FLIGHT_JOB_STATUSES` and `ACTIVE_EXECUTION_STATUSES`, which a
-- test holds equal to these lists and to the two indexes' predicates (the
-- exact complements). Asked BEFORE the settled indexes: a job or run settles
-- by writing its status, so one that settles between the two questions is
-- seen by the second.
--
-- Both SECURITY INVOKER (service_role reads every row), STABLE, and revoked
-- from every other role. Safe to re-run.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.file_tokens_named_anywhere(p_tokens text[])
RETURNS SETOF text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_left text[];
  v_found text[] := '{}';
  v_hit text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT lower(x.token)), '{}')
    INTO v_left
    FROM unnest(p_tokens) AS x(token)
   WHERE x.token IS NOT NULL AND x.token <> '';
  -- workflows
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflows AS w WHERE public.named_file_tokens(ARRAY[w.nodes, w.edges, w.settings], ARRAY[w.thumbnail_url, w.description, w.source_prompt]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflows AS w WHERE public.named_file_tokens(ARRAY[w.nodes, w.edges, w.settings], ARRAY[w.thumbnail_url, w.description, w.source_prompt]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workflow_history
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflow_history AS wh WHERE public.named_file_tokens(ARRAY[wh.nodes, wh.edges], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflow_history AS wh WHERE public.named_file_tokens(ARRAY[wh.nodes, wh.edges], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workflow_templates
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflow_templates AS wt WHERE public.named_file_tokens(ARRAY[wt.snapshot_nodes, wt.snapshot_edges, wt.snapshot_settings], ARRAY[wt.preview_media_url, wt.description, wt.markdown_description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflow_templates AS wt WHERE public.named_file_tokens(ARRAY[wt.snapshot_nodes, wt.snapshot_edges, wt.snapshot_settings], ARRAY[wt.preview_media_url, wt.description, wt.markdown_description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- published_apps
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.published_apps AS pa WHERE public.named_file_tokens(ARRAY[pa.snapshot_nodes, pa.snapshot_edges, pa.snapshot_settings, pa.component_metadata], ARRAY[pa.icon_url, pa.preview_media_url, pa.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.published_apps AS pa WHERE public.named_file_tokens(ARRAY[pa.snapshot_nodes, pa.snapshot_edges, pa.snapshot_settings, pa.component_metadata], ARRAY[pa.icon_url, pa.preview_media_url, pa.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- community_listings
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.community_listings AS cl WHERE public.named_file_tokens(ARRAY[cl.preview_images], ARRAY[cl.preview_media_url, cl.title, cl.description, cl.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.community_listings AS cl WHERE public.named_file_tokens(ARRAY[cl.preview_images], ARRAY[cl.preview_media_url, cl.title, cl.description, cl.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- community_listing_snapshots
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.community_listing_snapshots AS cls WHERE public.named_file_tokens(ARRAY[cls.snapshot], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.community_listing_snapshots AS cls WHERE public.named_file_tokens(ARRAY[cls.snapshot], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workflow_view_links
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflow_view_links AS vl WHERE public.named_file_tokens(ARRAY[vl.export_snapshot], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflow_view_links AS vl WHERE public.named_file_tokens(ARRAY[vl.export_snapshot], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workflow_executions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflow_executions AS we WHERE public.named_file_tokens(ARRAY[we.node_states, we.inline_graph, we.input_overrides, we.trigger_data, we.video_link_files], ARRAY[]::text[]) && v_left AND we.status NOT IN ('pending', 'running', 'stopping')) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflow_executions AS we WHERE public.named_file_tokens(ARRAY[we.node_states, we.inline_graph, we.input_overrides, we.trigger_data, we.video_link_files], ARRAY[]::text[]) @> ARRAY[n.token] AND we.status NOT IN ('pending', 'running', 'stopping')));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- app_runs
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.app_runs AS ar WHERE public.named_file_tokens(ARRAY[ar.node_states, ar.input_values], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.app_runs AS ar WHERE public.named_file_tokens(ARRAY[ar.node_states, ar.input_values], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- jobs
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.jobs AS j WHERE public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.held_output_data, j.held_completion_fields, j.held_objects, j.restricted_output_data, j.metadata, j.server_output, j.video_assembly_recovery, j.submission_context], ARRAY[j.cover_url, j.title]) && v_left AND j.status NOT IN ('pending', 'queued', 'processing', 'pending_review')) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.jobs AS j WHERE public.named_file_tokens(ARRAY[j.input_data, j.output_data, j.held_output_data, j.held_completion_fields, j.held_objects, j.restricted_output_data, j.metadata, j.server_output, j.video_assembly_recovery, j.submission_context], ARRAY[j.cover_url, j.title]) @> ARRAY[n.token] AND j.status NOT IN ('pending', 'queued', 'processing', 'pending_review')));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- assets
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.assets AS a WHERE public.named_file_tokens(ARRAY[a.metadata], ARRAY[a.r2_key, a.r2_url]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.assets AS a WHERE public.named_file_tokens(ARRAY[a.metadata], ARRAY[a.r2_key, a.r2_url]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- characters
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.characters AS ch WHERE public.named_file_tokens(ARRAY[ch.visual_traits, ch.character_sheet, ch.expressions, ch.poses, ch.lighting_variations, ch.angles, ch.motions, ch.voice, ch.personality, ch.reference_photos, ch.real_life_refs_by_variant, ch.body_angles, ch.reference_videos_by_variant, ch.sheets, ch.detail_closeups, ch.outfit_variations, ch.selected_asset_by_variant, ch.boards, ch.person, ch.wardrobe], ARRAY[ch.reference_image_url, ch.source_image_url, ch.description, ch.canonical_description, ch.seed_prompt, ch.base_outfit, ch.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.characters AS ch WHERE public.named_file_tokens(ARRAY[ch.visual_traits, ch.character_sheet, ch.expressions, ch.poses, ch.lighting_variations, ch.angles, ch.motions, ch.voice, ch.personality, ch.reference_photos, ch.real_life_refs_by_variant, ch.body_angles, ch.reference_videos_by_variant, ch.sheets, ch.detail_closeups, ch.outfit_variations, ch.selected_asset_by_variant, ch.boards, ch.person, ch.wardrobe], ARRAY[ch.reference_image_url, ch.source_image_url, ch.description, ch.canonical_description, ch.seed_prompt, ch.base_outfit, ch.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- creatures
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.creatures AS cr WHERE public.named_file_tokens(ARRAY[cr.angles, cr.poses, cr.variations, cr.custom_variations, cr.motion_clips, cr.reference_photos, cr.sheets, cr.detail_closeups, cr.selected_asset_by_variant, cr.boards, cr.voice], ARRAY[cr.main_image_url, cr.source_image_url, cr.description, cr.canonical_description, cr.species, cr.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.creatures AS cr WHERE public.named_file_tokens(ARRAY[cr.angles, cr.poses, cr.variations, cr.custom_variations, cr.motion_clips, cr.reference_photos, cr.sheets, cr.detail_closeups, cr.selected_asset_by_variant, cr.boards, cr.voice], ARRAY[cr.main_image_url, cr.source_image_url, cr.description, cr.canonical_description, cr.species, cr.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- locations
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.locations AS lo WHERE public.named_file_tokens(ARRAY[lo.time_of_day, lo.weather, lo.angles, lo.custom_variations, lo.lighting, lo.seasons, lo.atmosphere_motions, lo.reference_photos, lo.sheets, lo.detail_closeups, lo.selected_asset_by_variant, lo.boards], ARRAY[lo.main_image_url, lo.source_image_url, lo.description, lo.canonical_description, lo.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.locations AS lo WHERE public.named_file_tokens(ARRAY[lo.time_of_day, lo.weather, lo.angles, lo.custom_variations, lo.lighting, lo.seasons, lo.atmosphere_motions, lo.reference_photos, lo.sheets, lo.detail_closeups, lo.selected_asset_by_variant, lo.boards], ARRAY[lo.main_image_url, lo.source_image_url, lo.description, lo.canonical_description, lo.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- objects
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.objects AS ob WHERE public.named_file_tokens(ARRAY[ob.angles, ob.materials, ob.variations, ob.custom_variations, ob.motion_clips, ob.reference_photos, ob.sheets, ob.detail_closeups, ob.selected_asset_by_variant, ob.boards], ARRAY[ob.main_image_url, ob.source_image_url, ob.description, ob.canonical_description, ob.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.objects AS ob WHERE public.named_file_tokens(ARRAY[ob.angles, ob.materials, ob.variations, ob.custom_variations, ob.motion_clips, ob.reference_photos, ob.sheets, ob.detail_closeups, ob.selected_asset_by_variant, ob.boards], ARRAY[ob.main_image_url, ob.source_image_url, ob.description, ob.canonical_description, ob.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- faces
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.faces AS fa WHERE public.named_file_tokens(ARRAY[fa.expressions], ARRAY[fa.source_image_url, fa.description, fa.style]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.faces AS fa WHERE public.named_file_tokens(ARRAY[fa.expressions], ARRAY[fa.source_image_url, fa.description, fa.style]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- collection_records
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.collection_records AS cre WHERE public.named_file_tokens(ARRAY[cre.media, cre.fields, cre.source, cre.used_by], ARRAY[cre.url, cre.text, cre.title]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.collection_records AS cre WHERE public.named_file_tokens(ARRAY[cre.media, cre.fields, cre.source, cre.used_by], ARRAY[cre.url, cre.text, cre.title]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- moodboards
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.moodboards AS mb WHERE public.named_file_tokens(ARRAY[mb.images], ARRAY[mb.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.moodboards AS mb WHERE public.named_file_tokens(ARRAY[mb.images], ARRAY[mb.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- saved_posts
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.saved_posts AS sp WHERE public.named_file_tokens(ARRAY[sp.post], ARRAY[sp.url, sp.thumbnail_url, sp.note]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.saved_posts AS sp WHERE public.named_file_tokens(ARRAY[sp.post], ARRAY[sp.url, sp.thumbnail_url, sp.note]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- scheduled_posts
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.scheduled_posts AS sch WHERE public.named_file_tokens(ARRAY[sch.payload, sch.media], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.scheduled_posts AS sch WHERE public.named_file_tokens(ARRAY[sch.payload, sch.media], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- node_presets
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.node_presets AS np WHERE public.named_file_tokens(ARRAY[np.data, np.tags], ARRAY[np.preview_url, np.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.node_presets AS np WHERE public.named_file_tokens(ARRAY[np.data, np.tags], ARRAY[np.preview_url, np.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- style_presets
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.style_presets AS stp WHERE public.named_file_tokens(ARRAY[stp.settings], ARRAY[stp.thumbnail_url]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.style_presets AS stp WHERE public.named_file_tokens(ARRAY[stp.settings], ARRAY[stp.thumbnail_url]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- prompt_snippets
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.prompt_snippets AS ps WHERE public.named_file_tokens(ARRAY[]::jsonb[], (ps.media || ARRAY[ps.text, ps.description])) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.prompt_snippets AS ps WHERE public.named_file_tokens(ARRAY[]::jsonb[], (ps.media || ARRAY[ps.text, ps.description])) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- pipelines
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.pipelines AS pl WHERE public.named_file_tokens(ARRAY[pl.config, pl.style_directives, pl.trigger_payload], ARRAY[pl.input_prompt]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.pipelines AS pl WHERE public.named_file_tokens(ARRAY[pl.config, pl.style_directives, pl.trigger_payload], ARRAY[pl.input_prompt]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- pipeline_entities
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.pipeline_entities AS pe WHERE public.named_file_tokens(ARRAY[pe.metadata], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.pipeline_entities AS pe WHERE public.named_file_tokens(ARRAY[pe.metadata], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- pipeline_stages
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.pipeline_stages AS pst WHERE public.named_file_tokens(ARRAY[pst.output, pst.critic_feedback, pst.user_edits], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.pipeline_stages AS pst WHERE public.named_file_tokens(ARRAY[pst.output, pst.critic_feedback, pst.user_edits], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- pipeline_stage_attempts
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.pipeline_stage_attempts AS psa WHERE public.named_file_tokens(ARRAY[psa.output, psa.critic_feedback], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.pipeline_stage_attempts AS psa WHERE public.named_file_tokens(ARRAY[psa.output, psa.critic_feedback], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- pipeline_chat_turns
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.pipeline_chat_turns AS pct WHERE public.named_file_tokens(ARRAY[pct.proposed_change], ARRAY[pct.content]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.pipeline_chat_turns AS pct WHERE public.named_file_tokens(ARRAY[pct.proposed_change], ARRAY[pct.content]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- cine_shots
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.cine_shots AS cs WHERE public.named_file_tokens(ARRAY[cs.selection_state, cs.per_model_prompts, cs.models, cs.entity_refs, cs.result_urls], ARRAY[cs.free_text, cs.negative_prompt, cs.assembled_prompt]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.cine_shots AS cs WHERE public.named_file_tokens(ARRAY[cs.selection_state, cs.per_model_prompts, cs.models, cs.entity_refs, cs.result_urls], ARRAY[cs.free_text, cs.negative_prompt, cs.assembled_prompt]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- copilot_messages
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.copilot_messages AS cm WHERE public.named_file_tokens(ARRAY[cm.content], ARRAY[cm.text_preview, cm.context_preamble]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.copilot_messages AS cm WHERE public.named_file_tokens(ARRAY[cm.content], ARRAY[cm.text_preview, cm.context_preamble]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- copilot_memories
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.copilot_memories AS cmm WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[cmm.content]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.copilot_memories AS cmm WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[cmm.content]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- trend_versions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.trend_versions AS tv WHERE public.named_file_tokens(ARRAY[tv.data], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.trend_versions AS tv WHERE public.named_file_tokens(ARRAY[tv.data], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- profiles
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.profiles AS pr WHERE public.named_file_tokens(ARRAY[pr.prompt_templates, pr.mcp_preferences, pr.text_templates], ARRAY[pr.avatar_url]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.profiles AS pr WHERE public.named_file_tokens(ARRAY[pr.prompt_templates, pr.mcp_preferences, pr.text_templates], ARRAY[pr.avatar_url]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- projects
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.projects AS pj WHERE public.named_file_tokens(ARRAY[pj.settings], ARRAY[pj.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.projects AS pj WHERE public.named_file_tokens(ARRAY[pj.settings], ARRAY[pj.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workspaces
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workspaces AS ws WHERE public.named_file_tokens(ARRAY[ws.settings], ARRAY[ws.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workspaces AS ws WHERE public.named_file_tokens(ARRAY[ws.settings], ARRAY[ws.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- organizations
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.organizations AS org WHERE public.named_file_tokens(ARRAY[org.settings], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.organizations AS org WHERE public.named_file_tokens(ARRAY[org.settings], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- admin_messages
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.admin_messages AS am WHERE public.named_file_tokens(ARRAY[am.variables], ARRAY[am.image_url, am.rendered_body]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.admin_messages AS am WHERE public.named_file_tokens(ARRAY[am.variables], ARRAY[am.image_url, am.rendered_body]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- tutorials
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.tutorials AS tu WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[tu.video_url, tu.thumbnail_url, tu.title, tu.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.tutorials AS tu WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[tu.video_url, tu.thumbnail_url, tu.title, tu.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- voice_clones
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.voice_clones AS vc WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[vc.sample_audio_url, vc.preview_url, vc.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.voice_clones AS vc WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[vc.sample_audio_url, vc.preview_url, vc.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- voice_favorites
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.voice_favorites AS vf WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[vf.preview_url]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.voice_favorites AS vf WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[vf.preview_url]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- developer_apps
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.developer_apps AS da WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[da.logo_url, da.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.developer_apps AS da WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[da.logo_url, da.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- lane_requeue_payloads
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.lane_requeue_payloads AS lrp WHERE public.named_file_tokens(ARRAY[lrp.data, lrp.opts], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.lane_requeue_payloads AS lrp WHERE public.named_file_tokens(ARRAY[lrp.data, lrp.opts], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- webhook_deliveries
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.webhook_deliveries AS wd WHERE public.named_file_tokens(ARRAY[wd.payload], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.webhook_deliveries AS wd WHERE public.named_file_tokens(ARRAY[wd.payload], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- scene3d_revisions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.scene3d_revisions AS s3r WHERE public.named_file_tokens(ARRAY[s3r.plan], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.scene3d_revisions AS s3r WHERE public.named_file_tokens(ARRAY[s3r.plan], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- nodaro_motion_settings_sets
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.nodaro_motion_settings_sets AS nms WHERE public.named_file_tokens(ARRAY[nms.settings], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.nodaro_motion_settings_sets AS nms WHERE public.named_file_tokens(ARRAY[nms.settings], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- app_settings
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.app_settings AS aps WHERE public.named_file_tokens(ARRAY[aps.value], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.app_settings AS aps WHERE public.named_file_tokens(ARRAY[aps.value], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- app_reports
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.app_reports AS apr WHERE public.named_file_tokens(ARRAY[apr.payload], ARRAY[apr.title]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.app_reports AS apr WHERE public.named_file_tokens(ARRAY[apr.payload], ARRAY[apr.title]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- workflow_triggers
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.workflow_triggers AS wtr WHERE public.named_file_tokens(ARRAY[wtr.config], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.workflow_triggers AS wtr WHERE public.named_file_tokens(ARRAY[wtr.config], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- retained_image_copies
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.retained_image_copies AS ric WHERE public.named_file_tokens(ARRAY[ric.source_context, ric.origin_submission_context, ric.context], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.retained_image_copies AS ric WHERE public.named_file_tokens(ARRAY[ric.source_context, ric.origin_submission_context, ric.context], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- retained_video_copies
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.retained_video_copies AS rvc WHERE public.named_file_tokens(ARRAY[rvc.source_context, rvc.origin_submission_context, rvc.context], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.retained_video_copies AS rvc WHERE public.named_file_tokens(ARRAY[rvc.source_context, rvc.origin_submission_context, rvc.context], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- retained_job_images
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.retained_job_images AS rji WHERE public.named_file_tokens(ARRAY[rji.submission_context], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.retained_job_images AS rji WHERE public.named_file_tokens(ARRAY[rji.submission_context], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- retained_job_videos
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.retained_job_videos AS rjv WHERE public.named_file_tokens(ARRAY[rjv.submission_context], ARRAY[]::text[]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.retained_job_videos AS rjv WHERE public.named_file_tokens(ARRAY[rjv.submission_context], ARRAY[]::text[]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- collections
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.collections AS col WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[col.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.collections AS col WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[col.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- color_palettes
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.color_palettes AS cp WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[cp.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.color_palettes AS cp WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[cp.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- generation_sessions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.generation_sessions AS gs WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[gs.title]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.generation_sessions AS gs WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[gs.title]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- tutorial_categories
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.tutorial_categories AS tc WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[tc.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.tutorial_categories AS tc WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[tc.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- webhooks
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.webhooks AS wh2 WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[wh2.description]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.webhooks AS wh2 WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[wh2.description]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- llm_prompt_versions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.llm_prompt_versions AS lpv WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[lpv.system_prompt, lpv.user_prompt_template, lpv.notes]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.llm_prompt_versions AS lpv WHERE public.named_file_tokens(ARRAY[]::jsonb[], ARRAY[lpv.system_prompt, lpv.user_prompt_template, lpv.notes]) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- A video-editor project with content, or a version, whose names are not
  -- read yet keeps every name (a project never saved holds nothing: 858's rule).
  IF cardinality(v_left) > 0
     AND (EXISTS (SELECT 1 FROM public.editor_projects AS ep WHERE ep.named_files IS NULL AND ep.blob_key IS NOT NULL)
          OR EXISTS (SELECT 1 FROM public.editor_project_versions AS epv WHERE epv.named_files IS NULL)) THEN
    v_found := v_found || v_left;
    v_left := '{}';
  END IF;
  -- editor_projects
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.editor_projects AS ep WHERE public.named_file_tokens(ARRAY[]::jsonb[], ep.named_files) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.editor_projects AS ep WHERE public.named_file_tokens(ARRAY[]::jsonb[], ep.named_files) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- editor_project_versions
  IF cardinality(v_left) > 0
     AND EXISTS (SELECT 1 FROM public.editor_project_versions AS epv WHERE public.named_file_tokens(ARRAY[]::jsonb[], epv.named_files) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.editor_project_versions AS epv WHERE public.named_file_tokens(ARRAY[]::jsonb[], epv.named_files) @> ARRAY[n.token]));
    IF cardinality(v_hit) = 0 THEN v_hit := v_left; END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  RETURN QUERY SELECT unnest(v_found);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_tokens_named_anywhere(text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_tokens_named_anywhere(text[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_tokens_named_anywhere(text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_tokens_named_anywhere(text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.in_flight_rows_naming(p_needles text[])
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH needles AS (
    SELECT DISTINCT lower(n.needle) AS needle
    FROM unnest(p_needles) AS n(needle)
    WHERE n.needle IS NOT NULL
      AND n.needle <> ''
  ), bodies AS MATERIALIZED (
    SELECT lower(concat_ws(' ', j.input_data::text, j.output_data::text, j.held_output_data::text,
      j.held_completion_fields::text, j.held_objects::text, j.restricted_output_data::text, j.metadata::text,
      j.server_output::text, j.video_assembly_recovery::text, j.submission_context::text, j.cover_url)) AS body
    FROM public.jobs AS j
    WHERE j.status IN ('pending', 'queued', 'processing', 'pending_review')
    UNION ALL
    SELECT lower(concat_ws(' ', we.node_states::text, we.inline_graph::text, we.input_overrides::text,
      we.trigger_data::text, we.video_link_files::text)) AS body
    FROM public.workflow_executions AS we
    WHERE we.status IN ('pending', 'running')
    UNION ALL
    SELECT lower(concat_ws(' ', we.node_states::text, we.inline_graph::text, we.input_overrides::text,
      we.trigger_data::text, we.video_link_files::text)) AS body
    FROM public.workflow_executions AS we
    WHERE we.status = 'stopping'
  )
  SELECT n.needle
  FROM needles AS n
  WHERE EXISTS (SELECT 1 FROM bodies AS b WHERE strpos(b.body, n.needle) > 0)
$$;

REVOKE EXECUTE ON FUNCTION public.in_flight_rows_naming(text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.in_flight_rows_naming(text[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.in_flight_rows_naming(text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.in_flight_rows_naming(text[]) TO service_role;
