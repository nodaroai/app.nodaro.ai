-- 866 — every writer of a Library row's companions onto the private column
-- (864), and the lookup of what still names a file reading it: the third of
-- three files.
--
-- 1. THE LOOKUP. A job deleted for good asks `file_tokens_named_anywhere`
--    (861) which of its files any place still names, and keeps those. A
--    Library row's place now reads its `companions` column beside its
--    `metadata`, so a companion a row records keeps its file until the row's
--    own delete releases it, as it did from `metadata`. The function is
--    861's, word for word, but for its `assets` probes. It needs no index:
--    the place's index, on exactly this probe's expression, is built later
--    by a method that does not block writes (865 states it), and until then
--    the probe reads `assets` without it, with the same answers. An earlier
--    shape of that index, on a database that built one before the builds
--    were deferred, is settled below so the later build finds the name free
--    or already right.
--
-- 2. ONE WAY IN. `assets_keep_companions_private`, BEFORE INSERT and BEFORE
--    UPDATE OF metadata: a row written with `metadata.companions` has them
--    moved into the column (`asset_companions_lifted`: appended after what
--    the column already holds, a reader keeping the first entry of a key) and
--    the key taken out of `metadata`, whatever its value. So no writer can
--    leave them where a browser role reads them: the platform's worker (which
--    writes the row's metadata as before, and keeps doing so on a database
--    without this column), a server still running the release before this
--    one while these files apply, or any later writer. Its name sorts before
--    `file_recovered_video_primary`, which fires after it on the same insert
--    and sets the recovered list itself.
--
-- 3. THE CLIP ASSEMBLY (722). `finish_video_assembly` records the assembled
--    video's companions in the column, and `file_recovered_video_primary`
--    files a late Library row with them there; both take `companions` out of
--    the row's `metadata`. Their signatures, grants and every other statement
--    are 722's. The job's own copy (`jobs.video_assembly_recovery`) stays
--    where it is: `jobs` grants browser roles four columns only (347, 598),
--    and 723 revokes this one by name.
--
-- Locks: the trigger takes SHARE ROW EXCLUSIVE on `assets` for a moment; on
-- a database holding an earlier index shape, its drop or rename takes ACCESS
-- EXCLUSIVE for a moment. Each is bounded by the lock_timeout, and no
-- statement reads or rewrites the table or builds an index. Safe to re-run:
-- an index already in its final shape is kept.
SET LOCAL lock_timeout = '2s';

-- ---------------------------------------------------------------------------
-- 1. The lookup, and any earlier shape of its index.
-- ---------------------------------------------------------------------------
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
     AND EXISTS (SELECT 1 FROM public.assets AS a WHERE public.named_file_tokens(ARRAY[a.metadata, a.companions], ARRAY[a.r2_key, a.r2_url]) && v_left) THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.assets AS a WHERE public.named_file_tokens(ARRAY[a.metadata, a.companions], ARRAY[a.r2_key, a.r2_url]) @> ARRAY[n.token]));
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

-- The `assets` place's index, `idx_assets_named_file_tokens` on the probe's
-- expression above, is built later (865); nothing here needs it, and nothing
-- here fails without it. A database that built an earlier shape before the
-- builds were deferred is brought to the same state:
--   - 865's, under its own name (the probe's expression): it takes 810's name,
--     810's index dropped first;
--   - 810's alone, which reads `metadata` only and which the probe never
--     asks: dropped, so the later build does not find its name taken and
--     skip. Matched by its exact expression (the schema left out, which
--     pg_get_expr writes only when `public` is not on the search path), so
--     the probe's own index under that name is kept.
DO $$
BEGIN
  IF to_regclass('public.idx_assets_named_file_tokens_with_companions') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_assets_named_file_tokens;
    ALTER INDEX public.idx_assets_named_file_tokens_with_companions RENAME TO idx_assets_named_file_tokens;
  ELSIF EXISTS (SELECT 1 FROM pg_index AS i
                 WHERE i.indexrelid = to_regclass('public.idx_assets_named_file_tokens')
                   AND replace(pg_get_expr(i.indexprs, i.indrelid), 'public.', '')
                       = 'named_file_tokens(ARRAY[metadata], ARRAY[r2_key, r2_url])') THEN
    DROP INDEX public.idx_assets_named_file_tokens;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. One way in: `metadata.companions` written by any writer lands in the column.
-- ---------------------------------------------------------------------------
-- The column's entries, then the ones `metadata` holds (an array; anything
-- else holds none). IMMUTABLE: the trigger reads it, and so will the later
-- move of the rows that still hold them in `metadata`.
CREATE OR REPLACE FUNCTION public.asset_companions_lifted(p_companions jsonb, p_metadata jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_metadata) = 'object' AND jsonb_typeof(p_metadata -> 'companions') = 'array'
         AND jsonb_array_length(p_metadata -> 'companions') > 0
      THEN (CASE WHEN jsonb_typeof(p_companions) = 'array' THEN p_companions ELSE '[]'::jsonb END) || (p_metadata -> 'companions')
    ELSE p_companions
  END
$$;
REVOKE ALL ON FUNCTION public.asset_companions_lifted(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.asset_companions_lifted(jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.assets_keep_companions_private()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF jsonb_typeof(NEW.metadata) = 'object' AND NEW.metadata ? 'companions' THEN
    NEW.companions := public.asset_companions_lifted(NEW.companions, NEW.metadata);
    NEW.metadata := NEW.metadata - 'companions';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assets_keep_companions_private() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assets_keep_companions_private() TO service_role;

CREATE OR REPLACE TRIGGER assets_keep_companions_private
  BEFORE INSERT OR UPDATE OF metadata ON public.assets
  FOR EACH ROW WHEN (NEW.metadata ? 'companions')
  EXECUTE FUNCTION public.assets_keep_companions_private();

-- ---------------------------------------------------------------------------
-- 3. The clip assembly (722), writing the column.
-- ---------------------------------------------------------------------------
-- The attempt id fences off an expired worker. Checking the approved output
-- again keeps a reaper, review, restriction or expunge from being reversed.
-- The Library row is changed in the same transaction, retaining its visibility.
CREATE OR REPLACE FUNCTION public.finish_video_assembly(p_job_id uuid, p_attempt_id uuid, p_state text,
  p_expected_output jsonb DEFAULT NULL, p_video_url text DEFAULT NULL, p_key text DEFAULT NULL,
  p_size bigint DEFAULT NULL, p_source_keys text[] DEFAULT NULL, p_companions jsonb DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  j public.jobs%ROWTYPE;
  m jsonb;
  n integer;
  a record;
BEGIN
  SELECT * INTO j FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  m := j.video_assembly_recovery;
  IF m->>'state' IS DISTINCT FROM 'leased' OR m->>'attemptId' IS DISTINCT FROM p_attempt_id::text THEN RETURN FALSE; END IF;
  n := (m->>'attempts')::integer;
  IF p_state = 'retry' AND n < 4 THEN
    UPDATE public.jobs SET video_assembly_recovery = m || jsonb_build_object('state','pending',
      'due', floor(extract(epoch FROM now()) * 1000)::bigint + (60000 * power(4,n))::bigint) WHERE id = j.id;
    RETURN TRUE;
  ELSIF p_state IN ('retry','discard') THEN
    UPDATE public.jobs SET video_assembly_recovery = jsonb_build_object('state', CASE WHEN p_state='retry' THEN 'exhausted' ELSE 'discarded' END,
      'attempts',n,'env',m->>'env'),
      output_data = CASE WHEN j.status='completed' AND j.restricted_at IS NULL AND j.deleted_at IS NULL
        AND output_data->>'deliveryMode'='separate_clips' AND output_data->>'videoUrl'=m->>'primary'
        THEN output_data || '{"assemblyRetryFinished":true}'::jsonb ELSE output_data END WHERE id = j.id;
    RETURN TRUE;
  ELSIF p_state IS DISTINCT FROM 'publish' THEN RAISE EXCEPTION 'Unknown assembly outcome'; END IF;
  IF j.status <> 'completed' OR j.restricted_at IS NOT NULL OR j.deleted_at IS NOT NULL
    OR j.user_id::text IS DISTINCT FROM m->>'owner' OR j.job_type IS DISTINCT FROM m->>'jobType'
    OR coalesce(j.should_watermark,false) IS DISTINCT FROM (m->>'watermark')::boolean
    OR j.output_data IS DISTINCT FROM p_expected_output OR j.output_data->>'deliveryMode' IS DISTINCT FROM 'separate_clips'
    OR j.output_data->>'videoUrl' IS DISTINCT FROM m->>'primary'
    OR j.output_data->'unassembledClips' IS DISTINCT FROM m->'delivered'
    OR p_key IS DISTINCT FROM 'videos/' || j.id::text || '-assembly-' || p_attempt_id::text || '.mp4'
    OR p_video_url IS NULL OR p_size IS NULL OR p_size <= 0 OR p_source_keys IS NULL
    OR EXISTS (SELECT 1 FROM public.content_restrictions r WHERE r.lifted_at IS NULL AND (r.r2_keys && p_source_keys OR p_key = ANY(r.r2_keys)))
    OR EXISTS (SELECT 1 FROM public.account_blocks b WHERE b.user_id = j.user_id)
    OR EXISTS (SELECT 1 FROM public.account_sanctions s WHERE s.user_id = j.user_id AND s.kind = 'suspended' AND s.lifted_at IS NULL AND s.ends_at > now())
    OR EXISTS (SELECT 1 FROM public.quiet_stops q JOIN public.profiles p ON p.id = q.user_id WHERE q.user_id = j.user_id
       AND lower(coalesce(p.tier,'free')) = 'free' AND coalesce(p.topup_credits,0) <= 0) THEN
    UPDATE public.jobs SET video_assembly_recovery = NULL WHERE id = j.id;
    RETURN FALSE;
  END IF;
  -- A restricted or expired result must never gain a replacement address.
  FOR a IN SELECT id, restricted_at, expires_at FROM public.assets WHERE job_id=j.id AND user_id=j.user_id AND type='video' AND r2_url=m->>'primary' FOR UPDATE LOOP
    IF a.restricted_at IS NOT NULL OR a.expires_at <= now() THEN
      UPDATE public.jobs SET video_assembly_recovery = NULL WHERE id = j.id;
      RETURN FALSE;
    END IF;
  END LOOP;
  UPDATE public.jobs SET output_data = (output_data - 'assemblyInputsPending') || jsonb_build_object('videoUrl',p_video_url,'deliveryMode','simple_cuts'),
    video_assembly_recovery = jsonb_build_object('state','done','env',m->>'env','attempts',n,'attemptId',p_attempt_id,
      'size',p_size,'companions',coalesce(p_companions,'[]'::jsonb))
    WHERE id=j.id;
  UPDATE public.assets SET r2_url=p_video_url, r2_key=p_key, filename=split_part(p_key,'/',2), size_bytes=p_size,
    companions = coalesce(p_companions,'[]'::jsonb), metadata = coalesce(metadata,'{}'::jsonb) - 'companions'
    WHERE job_id=j.id AND user_id=j.user_id AND type='video' AND r2_url=m->>'primary';
  IF j.workflow_execution_id IS NOT NULL THEN
    -- Take the execution lock even when its worker has not filed this output
    -- yet. A concurrent or later snapshot also runs the trigger above.
    UPDATE public.workflow_executions SET node_states=node_states WHERE id=j.workflow_execution_id;
  END IF;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_video_assembly(uuid,uuid,text,jsonb,text,text,bigint,text[],jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_video_assembly(uuid,uuid,text,jsonb,text,text,bigint,text[],jsonb) TO service_role;

-- The initial asset filing can straddle recovery (e.g. a slow storage HEAD).
-- Serialize with the publisher's job lock. A late insert files the new primary;
-- an earlier committed insert will be upgraded by finish_video_assembly.
CREATE OR REPLACE FUNCTION public.file_recovered_video_primary() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE j record;
BEGIN
  IF current_user IN ('anon','authenticated') THEN RETURN NEW; END IF;
  SELECT user_id, output_data, video_assembly_recovery AS m INTO j FROM public.jobs WHERE id=NEW.job_id FOR SHARE;
  IF FOUND AND j.user_id=NEW.user_id AND j.m->>'state'='done'
    AND NEW.r2_url=j.output_data->'unassembledClips'->0->>'url' THEN
    NEW.r2_key := 'videos/' || NEW.job_id::text || '-assembly-' || (j.m->>'attemptId') || '.mp4';
    NEW.r2_url := j.output_data->>'videoUrl';
    NEW.filename := split_part(NEW.r2_key,'/',2);
    NEW.size_bytes := (j.m->>'size')::bigint;
    NEW.companions := j.m->'companions';
    NEW.metadata := coalesce(NEW.metadata,'{}'::jsonb) - 'companions';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.file_recovered_video_primary() FROM PUBLIC,anon,authenticated;
