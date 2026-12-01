-- ============================================================================
-- 887 — the admin Jobs list's preview of a Read Collection job that stores no
-- text.
--
-- A Read Collection job (`POST /v1/collection-read`) now stores its records
-- and the digest format, `{ json, count, since, usage, collectionName,
-- textFormat }`, and no longer the digest itself (`text` / `generatedText`,
-- a second and third copy of every record): every reader derives the text
-- from the records. The admin list reads `output_data` through
-- `public.admin_job_output_preview` (584), which kept the start of
-- `generatedText` / `text` / `result`, so such a job's tile would show no text.
--
-- `public.admin_job_output_preview(output)` again, with the same signature
-- and one addition: an output of that shape (`json` an array, `textFormat` a
-- string, a `collectionName`, and neither `text` nor `generatedText` a string)
-- gains a `text`: its first record's title (whitespace trimmed the way
-- JavaScript's trim() does, its first 1000 characters), else the record count
-- ("1 record", "N records"). A row written before the change keeps the text it
-- stored, as before. Pinned to supabase/tests/fixtures/admin-job-output-preview-cases.json,
-- which the editor's tile (`tileMedia`, the same rule) is tested against: the
-- tile a preview makes is the tile the full output makes.
--
-- A function only: no table, index or data change. Server-only, as in 584.
-- ============================================================================

SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.admin_job_output_preview(p_output JSONB)
RETURNS JSONB
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_output IS NULL THEN NULL
    WHEN jsonb_typeof(p_output) <> 'object' THEN public.admin_job_url_skeleton(p_output)
    ELSE coalesce(public.admin_job_url_skeleton(p_output), '{}'::jsonb) || coalesce((
      SELECT jsonb_object_agg(
               f.key,
               CASE WHEN f.key IN ('thumbnailUrl', 'imageUrl') OR (f.value #>> '{}') ~* '^https?://'
                    THEN f.value
                    -- JavaScript's trim() whitespace, so a text that opens
                    -- with a long run of it still shows.
                    ELSE to_jsonb(left(ltrim(f.value #>> '{}',
                           U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),
                           1000)) END)
        FROM jsonb_each(p_output) AS f
       WHERE f.key IN ('thumbnailUrl', 'imageUrl', 'generatedText', 'text', 'result')
         AND jsonb_typeof(f.value) = 'string'
    ), '{}'::jsonb) || (
      -- A Read Collection job that stores no text: its first record's title,
      -- else how many records it read.
      CASE WHEN jsonb_typeof(p_output->'json') = 'array'
                AND jsonb_typeof(p_output->'textFormat') = 'string'
                AND p_output ? 'collectionName'
                AND jsonb_typeof(p_output->'text') IS DISTINCT FROM 'string'
                AND jsonb_typeof(p_output->'generatedText') IS DISTINCT FROM 'string'
           THEN jsonb_build_object('text', coalesce(
                  nullif(left(btrim(
                    CASE WHEN jsonb_typeof(p_output->'json'->0->'title') = 'string' THEN p_output->'json'->0->>'title' END,
                    U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),
                    1000), ''),
                  jsonb_array_length(p_output->'json')::text
                    || CASE WHEN jsonb_array_length(p_output->'json') = 1 THEN ' record' ELSE ' records' END))
           ELSE '{}'::jsonb
      END)
  END
$$;

-- CREATE OR REPLACE keeps 584's grants; restated so this file reads whole.
REVOKE ALL ON FUNCTION public.admin_job_output_preview(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_job_output_preview(JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.admin_job_output_preview(JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_job_output_preview(JSONB) TO service_role;
