-- 886 — The deleted-job lookup reads the stored file names of jobs, runs and
-- app runs, in one snapshot (decided 2026-11-30).
--
-- A job deleted for good asks which of its files anything still names, and
-- keeps those. It asked jobs, workflow_executions and app_runs like every
-- other place, through 798's regular expression over each row; their names
-- are now kept beside them (884, every settled row queued by 885, read by the
-- backend's filler). This file moves the lookup onto them:
--
--   `file_names_kept(tokens)` is the one call a deletion makes. Each token
--     comes back at most once, lower-cased, with why it is kept, asked in
--     this order:
--       `in-flight`: an unfinished job or a running run names the job it is
--         of (its first 36 characters, the job id; `in_flight_rows_naming`,
--         861's, now reading a job's title too);
--       `names-unread`: a job, run or app run exists whose names will not be
--         read (`too_large`), that is stored over 2097152 bytes (never cast
--         here), that is marked `large_text` (read by the filler only in
--         slices, under the one large-row slot), or that the one bounded
--         whole read below cannot read: every token left;
--       `named-elsewhere`: `file_tokens_named_anywhere` answers it.
--   `file_tokens_named_anywhere(tokens)`: 866's, without its jobs,
--     workflow_executions and app_runs probes, and with three steps before
--     the 57 other places: the same keep-all rule; every other row not read
--     yet (a settled job or run, any app run), searched for the file names
--     themselves, never for a bare job id (a run that only mentions a job
--     keeps none of its files), through `file_names_unread_naming`; then the
--     stored names, one GIN probe per name, stopping at the first row. (A
--     probe for all the names at once, `names && …`, is planned as a scan of
--     the whole table, as an index on 798's function was: measured, 1.3 s on
--     100,000 rows for 200 names; one probe per name reads the index in every
--     plan, about 1 ms for 200.) Code from before this release that calls it
--     stays correct.
--   `file_names_unread_naming(tokens)`: reads each row not read yet in ONE
--     bounded whole read, as the filler first reads a row (884's
--     `file_names_texts` of that row alone, whole: under 8388608 bytes of
--     text, its jsonb walked, never cast whole, within the row's work
--     budget), never in slices, which can hold hundreds of megabytes for one
--     string and are read only by the filler, under the one large-row slot.
--     A row that is too large, marked `large_text` or stored over the
--     ceiling is never read; one that the one read cannot hold (its text
--     longer, or past the work budget) comes back from it not read, its text
--     never made. Either way the answer is NULL and every token left is
--     kept, the safe side.
--   `file_names_unread_load()`: how many rows are not read yet, their bytes
--     as stored, and how many are too large. The lookup reads every row not
--     read yet, so the backend asks only while that is small: at most 500
--     rows. Past 500 the bytes are not summed (0): the count alone says the
--     lookup must wait, and a sum over a queue of many thousands, while every
--     settled row is still being read, would not finish in time.
--   `file_names_unread_keeps_all()`: the keep-all rule both lookups share.
--
-- ONE SNAPSHOT. Every one of these is STABLE, and so is every function they
-- call: Postgres gives every statement in them the calling query's snapshot,
-- so a row that settles, is written or is filled meanwhile is seen in exactly
-- one of its states, and a name moving between the queue and the stored names
-- is never missed by both.
--
-- LAST, the three indexes no lookup asks any more, each named once in
-- supabase/deferred-indexes/file-name-indexes.sql until now: jobs' may be
-- INVALID (a build that did not finish), runs' and app runs' may be built. A
-- drop of one that exists takes ACCESS EXCLUSIVE on its table until this
-- file commits (measured; nothing before them takes more than ACCESS SHARE),
-- each wait bounded by the lock_timeout; a drop of one that does not exist
-- locks nothing. Jobs' comes last, so the busiest table is held only for the
-- moment before the commit. They come after the lookup, in a transaction of
-- their own (not 885's), so the lookup has switched before they go.
--
-- A reader of one of those tables (a long read of a row's text, say) can hold
-- its lock past the lock_timeout, and a session that holds one of them and
-- then asks for another a try holds closes a cycle in which the try, which
-- waited first, is the one aborted (deadlock_detected). So the drops never
-- fail this file: under a 2 s lock_timeout of their own, they are tried
-- together, up to five times, half a second apart, each try that meets a busy
-- lock or a deadlock letting go of every drop it made (no table stays locked
-- while another is waited for, and the other session goes on); then each
-- once on its own. One still busy is left in place, with a notice naming it,
-- and this file commits all the same. A left index is harmless to the lookup, which asks it no more,
-- and to the deferred-index runner, which reads, drops and builds only the
-- indexes its file names. What it costs depends on its state: an INVALID
-- index whose build never finished its first scan (`indisready` false) is
-- not kept up by writes, so it costs only its disk; a valid one (or an
-- INVALID one that is ready) is still kept up by every write of its table
-- until it is dropped, by hand, with DROP INDEX CONCURRENTLY IF EXISTS.
--
-- Safe to re-run: CREATE OR REPLACE, DROP INDEX IF EXISTS.
SET LOCAL lock_timeout = '2s';

-- ---------------------------------------------------------------------------
-- The in-flight lookup: 861's, with a job's title read too.
-- ---------------------------------------------------------------------------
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
      j.server_output::text, j.video_assembly_recovery::text, j.submission_context::text, j.cover_url, j.title)) AS body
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

-- ---------------------------------------------------------------------------
-- Whether a row not read yet keeps every name.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.file_names_unread_keeps_all()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_place record;
  v_over boolean;
BEGIN
  -- Too large (never read), or marked large_text (a whole read could not fit
  -- its text: read by the filler in slices, under the one large-row slot,
  -- which the lookup never does).
  IF EXISTS (SELECT 1 FROM public.file_names_unread AS u WHERE u.too_large OR u.large_text) THEN
    RETURN true;
  END IF;
  -- A settled job or run, or any app run, stored over the ceiling: its size
  -- is read off the row as stored, never its value.
  FOR v_place IN SELECT s.place, s.json_columns || s.text_columns AS columns FROM public.stored_file_name_sources() AS s LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM public.file_names_unread AS u JOIN public.%I AS s ON s.id = u.row_id'
      ' WHERE u.place = $1 AND NOT u.too_large AND NOT public.file_names_row_in_flight($1, s.status) AND (%s) > 2097152)',
      v_place.place,
      (SELECT string_agg(format('coalesce(pg_column_size(s.%I), 0)::bigint', c), ' + ') FROM unnest(v_place.columns) AS c))
      INTO v_over
      USING v_place.place;
    IF v_over THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_names_unread_keeps_all() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_keeps_all() FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_keeps_all() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_unread_keeps_all() TO service_role;

-- ---------------------------------------------------------------------------
-- The rows not read yet, searched for the names: each in ONE bounded whole
-- read, never in slices.
-- ---------------------------------------------------------------------------
-- Which of `p_tokens` a job, run or app run not read yet names (a settled job
-- or run, any app run; one in flight is asked by its job id instead): or NULL
-- when one of them cannot be read in one bounded whole read, so that every
-- name left is kept (the safe side; the callers answer `names-unread`). Each
-- row is read as the filler first reads a row: `file_names_texts` of that row
-- alone, whole, under 8388608 bytes of text over its columns, its jsonb
-- walked within the row's work budget. Slices are never asked for: they can
-- hold hundreds of megabytes for one string, and are read only by the filler,
-- under the one large-row slot. A row is not read here (NULL) when it is too
-- large, marked `large_text`, stored over 2097152 bytes, or does not fit that
-- one read (its text over it, or past the walk's work budget). The names are
-- searched for themselves, never a bare job id: a run that only mentions a
-- job keeps none of its files. With names to find, the reading stops once all
-- are found; with none (`'{}'`), every row is read, and the answer says only
-- whether one cannot be.
CREATE OR REPLACE FUNCTION public.file_names_unread_naming(p_tokens text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_left text[];
  v_found text[] := '{}';
  v_hit text[];
  v_place record;
  v_row record;
  v_texts text[];
  v_too_large boolean;
  v_body text;
BEGIN
  SELECT coalesce(array_agg(DISTINCT lower(x.token)), '{}')
    INTO v_left
    FROM unnest(p_tokens) AS x(token)
   WHERE x.token IS NOT NULL AND x.token <> '';
  FOR v_place IN SELECT s.place, s.json_columns || s.text_columns AS columns FROM public.stored_file_name_sources() AS s LOOP
    FOR v_row IN EXECUTE format(
        'SELECT u.row_id AS id, (u.too_large OR u.large_text OR (%s) > 2097152) AS unreadable'
        ' FROM public.file_names_unread AS u JOIN public.%I AS s ON s.id = u.row_id'
        ' WHERE u.place = $1 AND NOT public.file_names_row_in_flight($1, s.status)',
        (SELECT string_agg(format('coalesce(pg_column_size(s.%I), 0)::bigint', c), ' + ') FROM unnest(v_place.columns) AS c),
        v_place.place)
        USING v_place.place LOOP
      IF v_row.unreadable THEN
        RETURN NULL;
      END IF;
      SELECT t.texts, t.too_large INTO v_texts, v_too_large
        FROM public.file_names_texts(v_place.place, ARRAY[v_row.id], 67108864) AS t;
      CONTINUE WHEN NOT FOUND;
      IF v_too_large OR v_texts IS NULL THEN
        RETURN NULL;
      END IF;
      IF cardinality(v_left) > 0 THEN
        FOR v_body IN SELECT lower(c.chunk) FROM unnest(v_texts) AS c(chunk) WHERE c.chunk IS NOT NULL LOOP
          v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token) WHERE strpos(v_body, n.token) > 0);
          IF cardinality(v_hit) > 0 THEN
            v_found := v_found || v_hit;
            v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
            IF cardinality(v_left) = 0 THEN
              RETURN v_found;
            END IF;
          END IF;
        END LOOP;
      END IF;
      v_body := NULL;
      v_texts := NULL;
    END LOOP;
  END LOOP;
  RETURN v_found;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_names_unread_naming(text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_naming(text[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_naming(text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_unread_naming(text[]) TO service_role;

-- ---------------------------------------------------------------------------
-- The lookup: the rows not read yet, the stored names, then the other 57
-- places (866's probes, word for word).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.file_tokens_named_anywhere(p_tokens text[])
RETURNS SETOF text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- Handed in among the tokens by `file_names_kept`, which has searched the
  -- rows not read yet itself (once, as the keep-all rule and the search
  -- below would): this call then asks only the stored names and the other
  -- places. It has a space and a colon, which no file name the platform
  -- reads has, so no caller passes it as a name.
  v_searched constant text := 'rows not read yet: searched';
  -- (coalesce: a NULL among the tokens makes `= ANY` NULL, never false.)
  v_unread_searched boolean := coalesce(v_searched = ANY (p_tokens), false);
  v_left text[];
  v_found text[] := '{}';
  v_hit text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT lower(x.token)), '{}')
    INTO v_left
    FROM unnest(p_tokens) AS x(token)
   WHERE x.token IS NOT NULL AND x.token <> '' AND x.token <> v_searched;
  -- Jobs, runs and app runs whose names are not stored yet (884's queue). One
  -- that will not be read (too large), or that is stored over 2097152 bytes
  -- (never cast here: its text can be tens of times that), keeps every name.
  IF cardinality(v_left) > 0 AND NOT v_unread_searched AND public.file_names_unread_keeps_all() THEN
    v_found := v_found || v_left;
    v_left := '{}';
  END IF;
  -- Every other one (a settled job or run, any app run): each read in one
  -- bounded whole read and searched for the names themselves
  -- (`file_names_unread_naming`); one that cannot be read so keeps every
  -- name left.
  IF cardinality(v_left) > 0 AND NOT v_unread_searched THEN
    v_hit := public.file_names_unread_naming(v_left);
    IF v_hit IS NULL THEN
      v_hit := v_left;
    END IF;
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
  -- The names read off a job, run or app run and kept beside it (884). One
  -- probe per name through the GIN index, stopping at the first row; a probe
  -- for all the names at once is planned as a scan of the whole table.
  IF cardinality(v_left) > 0 THEN
    v_hit := ARRAY(SELECT n.token FROM unnest(v_left) AS n(token)
                   WHERE EXISTS (SELECT 1 FROM public.stored_file_names AS sfn WHERE sfn.names @> ARRAY[n.token]));
    v_found := v_found || v_hit;
    v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  END IF;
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

-- ---------------------------------------------------------------------------
-- How much is not read yet.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.file_names_unread_load()
RETURNS TABLE(unread bigint, unread_stored_bytes bigint, too_large bigint)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_place record;
  v_bytes bigint;
BEGIN
  -- The counts first: one pass over the queue alone.
  SELECT count(*) FILTER (WHERE NOT u.too_large), count(*) FILTER (WHERE u.too_large)
    INTO unread, too_large
    FROM public.file_names_unread AS u;
  unread_stored_bytes := 0;
  -- Their bytes as stored, read off each row without reading its values (a
  -- row that is gone counts none), only while the rows are at most 500 (the
  -- backend's limit for asking the lookup): past it the count has already
  -- answered, and the sum would read every queued row's header.
  IF unread <= 500 THEN
    FOR v_place IN SELECT s.place, s.json_columns || s.text_columns AS columns FROM public.stored_file_name_sources() AS s LOOP
      EXECUTE format(
        'SELECT coalesce(sum(%s), 0)::bigint FROM public.file_names_unread AS u JOIN public.%I AS s ON s.id = u.row_id'
        ' WHERE u.place = $1 AND NOT u.too_large',
        (SELECT string_agg(format('coalesce(pg_column_size(s.%I), 0)::bigint', c), ' + ') FROM unnest(v_place.columns) AS c),
        v_place.place)
        INTO v_bytes
        USING v_place.place;
      unread_stored_bytes := unread_stored_bytes + v_bytes;
    END LOOP;
  END IF;
  RETURN NEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_names_unread_load() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_load() FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_unread_load() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_unread_load() TO service_role;

-- ---------------------------------------------------------------------------
-- The one call a deletion makes.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.file_names_kept(p_tokens text[])
RETURNS TABLE(token text, kept_because text)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- `file_tokens_named_anywhere`'s marker (the rows not read yet searched here).
  v_searched constant text := 'rows not read yet: searched';
  v_left text[];
  v_job_ids text[];
  v_in_flight text[];
  v_hit text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT lower(x.token)), '{}')
    INTO v_left
    FROM unnest(p_tokens) AS x(token)
   WHERE x.token IS NOT NULL AND x.token <> '';
  IF cardinality(v_left) = 0 THEN
    RETURN;
  END IF;
  -- 1. An unfinished job or a running run that names the job a file is of
  --    (the file name's first 36 characters, the job id).
  v_job_ids := ARRAY(SELECT public.in_flight_rows_naming(ARRAY(SELECT DISTINCT left(t.token, 36) FROM unnest(v_left) AS t(token))));
  v_in_flight := ARRAY(SELECT t.token FROM unnest(v_left) AS t(token) WHERE left(t.token, 36) = ANY (v_job_ids));
  RETURN QUERY SELECT t.token, 'in-flight'::text FROM unnest(v_in_flight) AS t(token);
  v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_in_flight));
  IF cardinality(v_left) = 0 THEN
    RETURN;
  END IF;
  -- 2. A job, run or app run whose names will not be read, or are too large
  --    to read here (too large, marked large_text, stored over the ceiling):
  --    every name left.
  IF public.file_names_unread_keeps_all() THEN
    RETURN QUERY SELECT t.token, 'names-unread'::text FROM unnest(v_left) AS t(token);
    RETURN;
  END IF;
  -- 3. A job, run or app run not read yet, each read once, in one bounded
  --    whole read (`file_names_unread_naming`): one that cannot be read so
  --    keeps every name left (names-unread); a name one of them holds is
  --    named elsewhere.
  v_hit := public.file_names_unread_naming(v_left);
  IF v_hit IS NULL THEN
    RETURN QUERY SELECT t.token, 'names-unread'::text FROM unnest(v_left) AS t(token);
    RETURN;
  END IF;
  RETURN QUERY SELECT t.token, 'named-elsewhere'::text FROM unnest(v_hit) AS t(token);
  v_left := ARRAY(SELECT unnest(v_left) EXCEPT SELECT unnest(v_hit));
  -- 4. A row's stored names, or one of the 57 places: the lookup, told the
  --    rows not read yet were searched (they are not searched again).
  IF cardinality(v_left) > 0 THEN
    RETURN QUERY SELECT n.t, 'named-elsewhere'::text FROM public.file_tokens_named_anywhere(v_left || ARRAY[v_searched]) AS n(t);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.file_names_kept(text[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.file_names_kept(text[]) FROM anon;
REVOKE EXECUTE ON FUNCTION public.file_names_kept(text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.file_names_kept(text[]) TO service_role;

-- ---------------------------------------------------------------------------
-- Last: the indexes no lookup asks any more (see the header: tried together
-- a few times, then each on its own; one still busy is left in place).
-- ---------------------------------------------------------------------------
-- old-index-drops:begin
DO $$
DECLARE
  v_indexes constant text[] := ARRAY['idx_workflow_executions_named_file_tokens', 'idx_app_runs_named_file_tokens',
                                     'idx_jobs_named_file_tokens'];
  v_index text;
  v_try integer;
  v_dropped boolean := false;
BEGIN
  -- The block's own lock timeout, whatever the session running it set: a
  -- drop never queues on a busy table for long.
  PERFORM set_config('lock_timeout', '2s', true);
  FOR v_try IN 1 .. 5 LOOP
    BEGIN
      FOREACH v_index IN ARRAY v_indexes LOOP
        EXECUTE format('DROP INDEX IF EXISTS public.%I', v_index);
      END LOOP;
      v_dropped := true;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      -- Every drop of this try is undone, and its locks let go (a session
      -- that waited on one of them goes on).
      PERFORM pg_sleep(0.5);
    END;
    EXIT WHEN v_dropped;
  END LOOP;
  IF NOT v_dropped THEN
    FOREACH v_index IN ARRAY v_indexes LOOP
      BEGIN
        EXECUTE format('DROP INDEX IF EXISTS public.%I', v_index);
      EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
        RAISE NOTICE 'public.% is left in place: its table stayed busy. No lookup asks it; drop it later with DROP INDEX CONCURRENTLY IF EXISTS public.%', v_index, v_index;
      END;
    END LOOP;
  END IF;
END;
$$;
-- old-index-drops:end
