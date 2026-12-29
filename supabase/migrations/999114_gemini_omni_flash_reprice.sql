-- Gemini Omni Flash is priced as Gemini Omni Video is: the same clip costs the
-- same on both. Values MUST match STATIC_CREDIT_COSTS
-- (static-costs-match-migrations.test.ts).
--
-- - 1080p gets rows of its own (`:1080p:<N>`). An id with no resolution is 720p,
--   and the bare id is the default run (8 s at 720p).
-- - A video edit gets one row per resolution and second of the clip it edits
--   (`:vref:<N>s`, 1 to 10 s). `:vref` alone is the longest edit's price, for a
--   clip nobody could read.
--
-- WHY A SELECT AND NOT A PLAIN VALUES LIST: see 590. The credit check reads the
-- switches of the row a run is priced on, so a plan limit or a switch-off an
-- administrator set must not be lost because the run now has a new row. Each new
-- row takes `is_enabled`, `tier_restriction` and `category` from the row that
-- priced the same run before (the third column): 720p and 1080p shared their
-- rows, and an edit had one row at 4K and one below it. An earlier row this
-- deployment does not have gives the defaults a row-less id prices with
-- (enabled, unrestricted) in 'video'. The ids and prices are literals, never
-- read from an earlier row.
-- Proven by supabase/tests/gemini-omni-flash-reprice.behavior.sql.
--
-- A row an administrator locked keeps its price (seed_model_price). ON CONFLICT
-- DO NOTHING keeps any admin override of a new row, and makes a second run a
-- no-op.

SELECT public.seed_model_price('gemini-omni-flash', 180);
SELECT public.seed_model_price('gemini-omni-flash:4', 90);
SELECT public.seed_model_price('gemini-omni-flash:6', 140);
SELECT public.seed_model_price('gemini-omni-flash:8', 180);
SELECT public.seed_model_price('gemini-omni-flash:10', 230);
SELECT public.seed_model_price('gemini-omni-flash:4k:4', 220);
SELECT public.seed_model_price('gemini-omni-flash:4k:6', 330);
SELECT public.seed_model_price('gemini-omni-flash:4k:8', 440);
SELECT public.seed_model_price('gemini-omni-flash:4k:10', 550);
SELECT public.seed_model_price('gemini-omni-flash:vref', 230);
SELECT public.seed_model_price('gemini-omni-flash:4k:vref', 550);

INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  priced.model_identifier,
  priced.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('gemini-omni-flash:1080p:4', 100, 'gemini-omni-flash:4'),
  ('gemini-omni-flash:1080p:6', 150, 'gemini-omni-flash:6'),
  ('gemini-omni-flash:1080p:8', 200, 'gemini-omni-flash:8'),
  ('gemini-omni-flash:1080p:10', 250, 'gemini-omni-flash:10'),
  ('gemini-omni-flash:1080p:vref', 250, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:1s', 30, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:2s', 50, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:3s', 70, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:4s', 90, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:5s', 120, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:6s', 140, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:7s', 160, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:8s', 180, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:9s', 210, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:vref:10s', 230, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:1s', 30, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:2s', 50, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:3s', 80, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:4s', 100, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:5s', 130, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:6s', 150, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:7s', 180, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:8s', 200, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:9s', 230, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:1080p:vref:10s', 250, 'gemini-omni-flash:vref'),
  ('gemini-omni-flash:4k:vref:1s', 60, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:2s', 110, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:3s', 170, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:4s', 220, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:5s', 280, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:6s', 330, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:7s', 390, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:8s', 440, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:9s', 500, 'gemini-omni-flash:4k:vref'),
  ('gemini-omni-flash:4k:vref:10s', 550, 'gemini-omni-flash:4k:vref')
) AS priced(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = priced.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
