-- Rows of their own for a Kling 3 Omni run with frames and reference images
-- together, which is made by another provider than a run with one of them:
--
--   kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]   a start or end frame AND
--                                                       reference images: 3-15 s,
--                                                       with and without sound
--
-- The same figures as STATIC_CREDIT_COSTS (ee/billing/kling-pricing.ts;
-- static-costs-match-migrations.test.ts).
--
-- Such a run was priced on the row of the same clip without `frame-refs`, so
-- each new row holds that row's price and takes `is_enabled`,
-- `tier_restriction` and `category` from it (the third column): a model an
-- administrator switched off, or kept to a tier, does not come back on through a
-- new row (migration 590's rule). An earlier row that is missing gives the
-- defaults. Proven by supabase/tests/kling-3-omni-frame-refs.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('kling-3-omni:frame-refs:3s:720p', 260, 'kling-3-omni:3s:720p'),
  ('kling-3-omni:frame-refs:3s:720p:audio', 340, 'kling-3-omni:3s:720p:audio'),
  ('kling-3-omni:frame-refs:3s:1080p', 340, 'kling-3-omni:3s:1080p'),
  ('kling-3-omni:frame-refs:3s:1080p:audio', 420, 'kling-3-omni:3s:1080p:audio'),
  ('kling-3-omni:frame-refs:4s:720p', 340, 'kling-3-omni:4s:720p'),
  ('kling-3-omni:frame-refs:4s:720p:audio', 450, 'kling-3-omni:4s:720p:audio'),
  ('kling-3-omni:frame-refs:4s:1080p', 450, 'kling-3-omni:4s:1080p'),
  ('kling-3-omni:frame-refs:4s:1080p:audio', 560, 'kling-3-omni:4s:1080p:audio'),
  ('kling-3-omni:frame-refs:5s:720p', 420, 'kling-3-omni:5s:720p'),
  ('kling-3-omni:frame-refs:5s:720p:audio', 560, 'kling-3-omni:5s:720p:audio'),
  ('kling-3-omni:frame-refs:5s:1080p', 560, 'kling-3-omni:5s:1080p'),
  ('kling-3-omni:frame-refs:5s:1080p:audio', 700, 'kling-3-omni:5s:1080p:audio'),
  ('kling-3-omni:frame-refs:6s:720p', 510, 'kling-3-omni:6s:720p'),
  ('kling-3-omni:frame-refs:6s:720p:audio', 680, 'kling-3-omni:6s:720p:audio'),
  ('kling-3-omni:frame-refs:6s:1080p', 680, 'kling-3-omni:6s:1080p'),
  ('kling-3-omni:frame-refs:6s:1080p:audio', 840, 'kling-3-omni:6s:1080p:audio'),
  ('kling-3-omni:frame-refs:7s:720p', 590, 'kling-3-omni:7s:720p'),
  ('kling-3-omni:frame-refs:7s:720p:audio', 790, 'kling-3-omni:7s:720p:audio'),
  ('kling-3-omni:frame-refs:7s:1080p', 790, 'kling-3-omni:7s:1080p'),
  ('kling-3-omni:frame-refs:7s:1080p:audio', 980, 'kling-3-omni:7s:1080p:audio'),
  ('kling-3-omni:frame-refs:8s:720p', 680, 'kling-3-omni:8s:720p'),
  ('kling-3-omni:frame-refs:8s:720p:audio', 900, 'kling-3-omni:8s:720p:audio'),
  ('kling-3-omni:frame-refs:8s:1080p', 900, 'kling-3-omni:8s:1080p'),
  ('kling-3-omni:frame-refs:8s:1080p:audio', 1120, 'kling-3-omni:8s:1080p:audio'),
  ('kling-3-omni:frame-refs:9s:720p', 760, 'kling-3-omni:9s:720p'),
  ('kling-3-omni:frame-refs:9s:720p:audio', 1010, 'kling-3-omni:9s:720p:audio'),
  ('kling-3-omni:frame-refs:9s:1080p', 1010, 'kling-3-omni:9s:1080p'),
  ('kling-3-omni:frame-refs:9s:1080p:audio', 1260, 'kling-3-omni:9s:1080p:audio'),
  ('kling-3-omni:frame-refs:10s:720p', 840, 'kling-3-omni:10s:720p'),
  ('kling-3-omni:frame-refs:10s:720p:audio', 1120, 'kling-3-omni:10s:720p:audio'),
  ('kling-3-omni:frame-refs:10s:1080p', 1120, 'kling-3-omni:10s:1080p'),
  ('kling-3-omni:frame-refs:10s:1080p:audio', 1400, 'kling-3-omni:10s:1080p:audio'),
  ('kling-3-omni:frame-refs:11s:720p', 930, 'kling-3-omni:11s:720p'),
  ('kling-3-omni:frame-refs:11s:720p:audio', 1240, 'kling-3-omni:11s:720p:audio'),
  ('kling-3-omni:frame-refs:11s:1080p', 1240, 'kling-3-omni:11s:1080p'),
  ('kling-3-omni:frame-refs:11s:1080p:audio', 1540, 'kling-3-omni:11s:1080p:audio'),
  ('kling-3-omni:frame-refs:12s:720p', 1010, 'kling-3-omni:12s:720p'),
  ('kling-3-omni:frame-refs:12s:720p:audio', 1350, 'kling-3-omni:12s:720p:audio'),
  ('kling-3-omni:frame-refs:12s:1080p', 1350, 'kling-3-omni:12s:1080p'),
  ('kling-3-omni:frame-refs:12s:1080p:audio', 1680, 'kling-3-omni:12s:1080p:audio'),
  ('kling-3-omni:frame-refs:13s:720p', 1100, 'kling-3-omni:13s:720p'),
  ('kling-3-omni:frame-refs:13s:720p:audio', 1460, 'kling-3-omni:13s:720p:audio'),
  ('kling-3-omni:frame-refs:13s:1080p', 1460, 'kling-3-omni:13s:1080p'),
  ('kling-3-omni:frame-refs:13s:1080p:audio', 1820, 'kling-3-omni:13s:1080p:audio'),
  ('kling-3-omni:frame-refs:14s:720p', 1180, 'kling-3-omni:14s:720p'),
  ('kling-3-omni:frame-refs:14s:720p:audio', 1570, 'kling-3-omni:14s:720p:audio'),
  ('kling-3-omni:frame-refs:14s:1080p', 1570, 'kling-3-omni:14s:1080p'),
  ('kling-3-omni:frame-refs:14s:1080p:audio', 1960, 'kling-3-omni:14s:1080p:audio'),
  ('kling-3-omni:frame-refs:15s:720p', 1260, 'kling-3-omni:15s:720p'),
  ('kling-3-omni:frame-refs:15s:720p:audio', 1680, 'kling-3-omni:15s:720p:audio'),
  ('kling-3-omni:frame-refs:15s:1080p', 1680, 'kling-3-omni:15s:1080p'),
  ('kling-3-omni:frame-refs:15s:1080p:audio', 2100, 'kling-3-omni:15s:1080p:audio')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
