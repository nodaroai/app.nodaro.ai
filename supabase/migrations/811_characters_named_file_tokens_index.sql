-- 811 — the names of our stored files that `public.characters` holds, indexed
-- (decided 2026-11-23): one of the places a job's file can still be named after
-- the job is deleted for good, asked before that file is removed
-- (`file_tokens_named_anywhere`; the names are `named_file_tokens`, the first
-- migration of this set).
--
-- A character's pictures, sheets, variants and clips.
--
-- THE BUILD, alone in its own file (379's, 519's, 569's, 662's and 738's
-- reasoning: each migration file runs in one transaction, so a CREATE INDEX
-- beside another would hold SHARE on both tables across both full reads).
-- Not CONCURRENTLY: `supabase db push` wraps the file in a transaction. The
-- build reads `characters` once and holds SHARE on it while it does: reads go
-- on, writes to `characters` wait until it finishes. Apply off-peak. The
-- lock_timeout bounds the wait for SHARE behind a long writer (a re-run takes
-- the lock before IF NOT EXISTS is checked), so a busy table fails the
-- migration, safely retried, instead of queueing its writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_characters_named_file_tokens
  ON public.characters USING gin (public.named_file_tokens(ARRAY[visual_traits, character_sheet, expressions, poses, lighting_variations, angles, motions, voice, personality, reference_photos, real_life_refs_by_variant, body_angles, reference_videos_by_variant, sheets, detail_closeups, outfit_variations, selected_asset_by_variant, boards, person, wardrobe], ARRAY[reference_image_url, source_image_url, description, canonical_description, seed_prompt, base_outfit, style]));
