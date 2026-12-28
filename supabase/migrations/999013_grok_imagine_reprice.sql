-- Grok Imagine video (from text or an image) priced by length AND size.
--
-- One row per length it renders (6 or 10 s) at each size. Base credits a second:
-- 6 at 480p, 11.25 at 720p, 20 at 1080p, each row rounded up to the next 10.
--
-- The ids without a size (saved work, older clients) stay, at what a run from
-- an image renders when it names none: 480p. The 15 s one is the 10 s clip: it
-- is the longest length offered, so a longer request renders and pays 10 s.
-- Values MUST match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).

-- The new rows. A run is refused by the switches of the row it is priced on, so
-- each new row takes `is_enabled`, `tier_restriction` and `category` from the
-- row that priced that run before, its length's (the third column): a length an
-- administrator switched off, or kept to a tier, does not come back on through
-- its new rows (migration 590's rule). An earlier row that is missing gives the
-- defaults, and one that was seeded with no category gives 'video'.
-- Proven by supabase/tests/grok-imagine-reprice.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  COALESCE(earlier.category, 'video')
FROM (VALUES
  ('grok-i2v:6s:480p', 40, 'grok-i2v:6s'),
  ('grok-i2v:6s:720p', 70, 'grok-i2v:6s'),
  ('grok-i2v:6s:1080p', 120, 'grok-i2v:6s'),
  ('grok-i2v:10s:480p', 60, 'grok-i2v:10s'),
  ('grok-i2v:10s:720p', 120, 'grok-i2v:10s'),
  ('grok-i2v:10s:1080p', 200, 'grok-i2v:10s')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;

SELECT public.seed_model_price('grok-i2v', 40);
SELECT public.seed_model_price('grok-i2v:6s', 40);
SELECT public.seed_model_price('grok-i2v:10s', 60);
SELECT public.seed_model_price('grok-i2v:15s', 60);
