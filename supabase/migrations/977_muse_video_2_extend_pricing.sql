-- Muse Video 2.0 Extend (extend-video node, provider muse-video-2-extend),
-- decided 2026-12-20: charged per second of video ADDED, 15 credits a second
-- at 720p, its only resolution, the same rate as a Muse Video 2.0 generation.
-- The source's last seconds it is sent are not charged. Its row has the shape
-- of the other tail-recipe extends: the price of TWO seconds added; a run is
-- the row x (seconds sent x 0 + seconds added) / 2. The same figure as
-- STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
--
-- A new id only: ON CONFLICT DO NOTHING makes a second run a no-op.
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('muse-video-2-extend:720p:per-2s', 30, true, 'video')
ON CONFLICT (model_identifier) DO NOTHING;
