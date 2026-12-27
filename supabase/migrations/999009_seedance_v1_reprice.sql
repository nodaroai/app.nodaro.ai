-- Seedance v1 (bytedance-lite, bytedance-pro, bytedance-pro-fast): priced by
-- the clip's length and resolution.
--
-- New ids: <model>:<5|10>s:<resolution>, the same price from text and from an
-- image. Lite and Pro render 480p, 720p and 1080p, Pro Fast 720p and 1080p.
-- The bare ids stay, for saved work and older clients: they are the default
-- render from an image (5 s at 480p on Lite and Pro, 5 s at 720p on Pro Fast).
-- Values MUST match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).

SELECT public.seed_model_price('bytedance-lite', 30);
SELECT public.seed_model_price('bytedance-pro', 60);
SELECT public.seed_model_price('bytedance-pro-fast', 60);

-- WHY A SELECT AND NOT A PLAIN VALUES LIST. A reservation reads the switches of
-- the row it reserves (`is_enabled`, `tier_restriction`: readPricingRow in
-- backend/src/ee/billing/credits.ts), and the bare row is the one that carries
-- a model's switches. So each new row takes `is_enabled`, `tier_restriction`
-- and `category` from it: a model an administrator switched off, or limited to a
-- plan, must not come back on through its new rows. A bare row this deployment
-- does not have gives the defaults (enabled, unrestricted, in 'video'). The ids
-- and prices are literals, never read from the bare rows. Proven by
-- supabase/tests/seedance-v1-reprice.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  clip.model_identifier,
  clip.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('bytedance-lite:5s:480p', 30, 'bytedance-lite'),
  ('bytedance-lite:10s:480p', 50, 'bytedance-lite'),
  ('bytedance-lite:5s:720p', 60, 'bytedance-lite'),
  ('bytedance-lite:10s:720p', 120, 'bytedance-lite'),
  ('bytedance-lite:5s:1080p', 130, 'bytedance-lite'),
  ('bytedance-lite:10s:1080p', 250, 'bytedance-lite'),
  ('bytedance-pro:5s:480p', 60, 'bytedance-pro'),
  ('bytedance-pro:10s:480p', 120, 'bytedance-pro'),
  ('bytedance-pro:5s:720p', 130, 'bytedance-pro'),
  ('bytedance-pro:10s:720p', 260, 'bytedance-pro'),
  ('bytedance-pro:5s:1080p', 300, 'bytedance-pro'),
  ('bytedance-pro:10s:1080p', 590, 'bytedance-pro'),
  ('bytedance-pro-fast:5s:720p', 60, 'bytedance-pro-fast'),
  ('bytedance-pro-fast:10s:720p', 110, 'bytedance-pro-fast'),
  ('bytedance-pro-fast:5s:1080p', 120, 'bytedance-pro-fast'),
  ('bytedance-pro-fast:10s:1080p', 240, 'bytedance-pro-fast')
) AS clip(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = clip.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
