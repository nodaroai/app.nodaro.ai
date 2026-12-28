-- Wan 2.7 image-to-video and text-to-video are priced per second at the size
-- they render, and Wan 2.7 VideoEdit gets a 720p rate of its own. Values MUST
-- match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
--
-- - wan-2.7-i2v / wan-2.7-t2v: one new row per second, 2-15 s, at 720p and
--   1080p (`<id>:<N>s:<720p|1080p>`), one price on both ids.
-- - The two bare ids stay, repriced to the default render (5 s at 1080p): a run
--   that names no length and no size renders exactly that.
-- - wan-videoedit:720p:per-4s: the price of FOUR seconds at 720p, beside the
--   1080p row; a 720p run is priced here. The flat `wan-videoedit` row, the
--   least a run costs, stays as it is.
--
-- WHY A SELECT AND NOT A PLAIN VALUES LIST: see 590. The credit check reads the
-- switches of the row a run is priced on, so a plan limit or a switch-off an
-- administrator set must not be lost because the run now has a new row. Each
-- new row takes `is_enabled`, `tier_restriction` and `category` from the row
-- that priced the same run before: the bare id for the per-second rows, the
-- 1080p rate for the 720p rate. An earlier row this deployment does not have
-- gives the defaults a row-less id prices with (enabled, unrestricted) in
-- 'video'. The ids and prices are literals, never read from an earlier row.
-- Proven by supabase/tests/wan-2-7-video-per-second.behavior.sql.
--
-- ON CONFLICT DO NOTHING keeps any admin override, and makes a second run a
-- no-op.

SELECT public.seed_model_price('wan-2.7-i2v', 300);
SELECT public.seed_model_price('wan-2.7-t2v', 300);

INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  priced.model_identifier,
  priced.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('wan-2.7-i2v:2s:720p', 80, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:3s:720p', 120, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:4s:720p', 160, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:5s:720p', 200, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:6s:720p', 240, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:7s:720p', 280, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:8s:720p', 320, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:9s:720p', 360, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:10s:720p', 400, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:11s:720p', 440, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:12s:720p', 480, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:13s:720p', 520, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:14s:720p', 560, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:15s:720p', 600, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:2s:1080p', 120, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:3s:1080p', 180, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:4s:1080p', 240, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:5s:1080p', 300, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:6s:1080p', 360, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:7s:1080p', 420, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:8s:1080p', 480, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:9s:1080p', 540, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:10s:1080p', 600, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:11s:1080p', 660, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:12s:1080p', 720, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:13s:1080p', 780, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:14s:1080p', 840, 'wan-2.7-i2v'),
  ('wan-2.7-i2v:15s:1080p', 900, 'wan-2.7-i2v'),
  ('wan-2.7-t2v:2s:720p', 80, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:3s:720p', 120, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:4s:720p', 160, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:5s:720p', 200, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:6s:720p', 240, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:7s:720p', 280, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:8s:720p', 320, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:9s:720p', 360, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:10s:720p', 400, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:11s:720p', 440, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:12s:720p', 480, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:13s:720p', 520, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:14s:720p', 560, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:15s:720p', 600, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:2s:1080p', 120, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:3s:1080p', 180, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:4s:1080p', 240, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:5s:1080p', 300, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:6s:1080p', 360, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:7s:1080p', 420, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:8s:1080p', 480, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:9s:1080p', 540, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:10s:1080p', 600, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:11s:1080p', 660, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:12s:1080p', 720, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:13s:1080p', 780, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:14s:1080p', 840, 'wan-2.7-t2v'),
  ('wan-2.7-t2v:15s:1080p', 900, 'wan-2.7-t2v'),
  ('wan-videoedit:720p:per-4s', 160, 'wan-videoedit:1080p:per-4s')
) AS priced(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = priced.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
