-- Hailuo 2.3, 2.3 Pro, 02 Pro and 02 Standard reprice (decided 2026-12-02).
--
-- Hailuo 2.3, 2.3 Pro and 02 Standard are priced per clip by length AND
-- resolution. `:6s` / `:10s` alone is 768P, the default; another size is named:
--   hailuo-2.3:6s:1080p, hailuo-2.3-pro:6s:1080p   1080P renders 6 s only
--   hailuo-standard:{6,10}s:512p                   image-to-video only
-- The bare id is the default render (6 s at 768P). `minimax` is Hailuo 02 Pro,
-- one price per clip. The same figures as STATIC_CREDIT_COSTS
-- (static-costs-match-migrations.test.ts).

SELECT public.seed_model_price('minimax', 150);

SELECT public.seed_model_price('hailuo-2.3', 80);

SELECT public.seed_model_price('hailuo-2.3-pro', 120);
SELECT public.seed_model_price('hailuo-2.3-pro:6s', 120);
SELECT public.seed_model_price('hailuo-2.3-pro:10s', 230);

SELECT public.seed_model_price('hailuo-standard', 80);

-- The new rows. A run is refused by the switches of the row it is priced on, so
-- each new row takes `is_enabled` and `tier_restriction`, and the category when
-- there is one, from the row that priced that run before (the third column): a
-- clip an administrator switched off, or kept to a tier, does not come back on
-- through its new row (migration 590's rule). An earlier row that is missing
-- gives the defaults. Proven by supabase/tests/hailuo-reprice.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  COALESCE(earlier.category, 'video')
FROM (VALUES
  ('hailuo-2.3:6s:1080p', 130, 'hailuo-2.3:6s'),
  ('hailuo-2.3-pro:6s:1080p', 200, 'hailuo-2.3-pro:6s'),
  ('hailuo-standard:6s:512p', 30, 'hailuo-standard:6s'),
  ('hailuo-standard:10s:512p', 50, 'hailuo-standard:10s')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
