-- 999016: Seedance 2, Seedance 2 Fast and Seedance 2 Mini have one price for every
-- second of length, 4 to 15.
--
-- Each length has its own row at each resolution, with and without a reference
-- video (`-ref`), beside the rows for 4, 8, 12 and 15 seconds the three already
-- had. Fast and Mini also follow their current rates. Seedance 2's own 4, 8, 12
-- and 15 second rows already did, so they keep their prices.
--
-- Fast and Mini also get the price of 2,000 seconds at each resolution
-- (`:per-2000s`), with and without a reference video. A run priced by the
-- second (a reference video's seconds with its own, Generate Video Pro, Edit
-- Video Pro) takes its rate from there: the rows for each length are rounded
-- up, and a rate read from one of them would charge that rounding every second.
--
-- The earlier ids stay, for saved work and older clients that still ask for
-- them. The ids with no length are what a run renders when nothing is set: 8
-- seconds at 720p, with no reference video.
--
-- Values match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
-- A row an administrator locked keeps its price (seed_model_price).

SELECT public.seed_model_price('seedance-2', 820);
SELECT public.seed_model_price('seedance-2-fast', 500);
SELECT public.seed_model_price('seedance-2-mini', 170);

SELECT public.seed_model_price('seedance-2-fast:4s:480p', 120);
SELECT public.seed_model_price('seedance-2-fast:8s:480p', 240);
SELECT public.seed_model_price('seedance-2-fast:12s:480p', 360);
SELECT public.seed_model_price('seedance-2-fast:15s:480p', 440);
SELECT public.seed_model_price('seedance-2-fast:4s:480p-ref', 70);
SELECT public.seed_model_price('seedance-2-fast:8s:480p-ref', 140);
SELECT public.seed_model_price('seedance-2-fast:12s:480p-ref', 210);
SELECT public.seed_model_price('seedance-2-fast:15s:480p-ref', 260);
SELECT public.seed_model_price('seedance-2-fast:4s:720p', 250);
SELECT public.seed_model_price('seedance-2-fast:8s:720p', 500);
SELECT public.seed_model_price('seedance-2-fast:12s:720p', 750);
SELECT public.seed_model_price('seedance-2-fast:15s:720p', 930);
SELECT public.seed_model_price('seedance-2-fast:4s:720p-ref', 150);
SELECT public.seed_model_price('seedance-2-fast:8s:720p-ref', 300);
SELECT public.seed_model_price('seedance-2-fast:12s:720p-ref', 450);
SELECT public.seed_model_price('seedance-2-fast:15s:720p-ref', 570);

SELECT public.seed_model_price('seedance-2-mini:4s:480p', 40);
SELECT public.seed_model_price('seedance-2-mini:8s:480p', 80);
SELECT public.seed_model_price('seedance-2-mini:12s:480p', 120);
SELECT public.seed_model_price('seedance-2-mini:15s:480p', 150);
SELECT public.seed_model_price('seedance-2-mini:4s:480p-ref', 30);
SELECT public.seed_model_price('seedance-2-mini:8s:480p-ref', 50);
SELECT public.seed_model_price('seedance-2-mini:12s:480p-ref', 80);
SELECT public.seed_model_price('seedance-2-mini:15s:480p-ref', 90);
SELECT public.seed_model_price('seedance-2-mini:4s:720p', 90);
SELECT public.seed_model_price('seedance-2-mini:8s:720p', 170);
SELECT public.seed_model_price('seedance-2-mini:12s:720p', 250);
SELECT public.seed_model_price('seedance-2-mini:15s:720p', 310);
SELECT public.seed_model_price('seedance-2-mini:4s:720p-ref', 50);
SELECT public.seed_model_price('seedance-2-mini:8s:720p-ref', 100);
SELECT public.seed_model_price('seedance-2-mini:12s:720p-ref', 150);
SELECT public.seed_model_price('seedance-2-mini:15s:720p-ref', 190);

-- The new rows. A run is refused by the switches of the row it is priced on, so
-- each new row takes `is_enabled`, `tier_restriction` and `category` from the
-- row that priced that run before (the third column): a model an administrator
-- switched off, or kept to a tier, does not come back on through a new row
-- (migration 590's rule). An earlier row that is missing gives the defaults.
-- Proven by supabase/tests/seedance-2-per-second-rows.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('seedance-2:5s:480p', 240, 'seedance-2:8s:480p'),
  ('seedance-2:6s:480p', 290, 'seedance-2:8s:480p'),
  ('seedance-2:7s:480p', 340, 'seedance-2:8s:480p'),
  ('seedance-2:9s:480p', 430, 'seedance-2:12s:480p'),
  ('seedance-2:10s:480p', 480, 'seedance-2:12s:480p'),
  ('seedance-2:11s:480p', 530, 'seedance-2:12s:480p'),
  ('seedance-2:13s:480p', 620, 'seedance-2:15s:480p'),
  ('seedance-2:14s:480p', 670, 'seedance-2:15s:480p'),
  ('seedance-2:5s:480p-ref', 150, 'seedance-2:8s:480p-ref'),
  ('seedance-2:6s:480p-ref', 180, 'seedance-2:8s:480p-ref'),
  ('seedance-2:7s:480p-ref', 210, 'seedance-2:8s:480p-ref'),
  ('seedance-2:9s:480p-ref', 260, 'seedance-2:12s:480p-ref'),
  ('seedance-2:10s:480p-ref', 290, 'seedance-2:12s:480p-ref'),
  ('seedance-2:11s:480p-ref', 320, 'seedance-2:12s:480p-ref'),
  ('seedance-2:13s:480p-ref', 380, 'seedance-2:15s:480p-ref'),
  ('seedance-2:14s:480p-ref', 410, 'seedance-2:15s:480p-ref'),
  ('seedance-2:5s:720p', 520, 'seedance-2:8s:720p'),
  ('seedance-2:6s:720p', 620, 'seedance-2:8s:720p'),
  ('seedance-2:7s:720p', 720, 'seedance-2:8s:720p'),
  ('seedance-2:9s:720p', 930, 'seedance-2:12s:720p'),
  ('seedance-2:10s:720p', 1030, 'seedance-2:12s:720p'),
  ('seedance-2:11s:720p', 1130, 'seedance-2:12s:720p'),
  ('seedance-2:13s:720p', 1340, 'seedance-2:15s:720p'),
  ('seedance-2:14s:720p', 1440, 'seedance-2:15s:720p'),
  ('seedance-2:5s:720p-ref', 320, 'seedance-2:8s:720p-ref'),
  ('seedance-2:6s:720p-ref', 380, 'seedance-2:8s:720p-ref'),
  ('seedance-2:7s:720p-ref', 440, 'seedance-2:8s:720p-ref'),
  ('seedance-2:9s:720p-ref', 570, 'seedance-2:12s:720p-ref'),
  ('seedance-2:10s:720p-ref', 630, 'seedance-2:12s:720p-ref'),
  ('seedance-2:11s:720p-ref', 690, 'seedance-2:12s:720p-ref'),
  ('seedance-2:13s:720p-ref', 820, 'seedance-2:15s:720p-ref'),
  ('seedance-2:14s:720p-ref', 880, 'seedance-2:15s:720p-ref'),
  ('seedance-2:5s:1080p', 1280, 'seedance-2:8s:1080p'),
  ('seedance-2:6s:1080p', 1530, 'seedance-2:8s:1080p'),
  ('seedance-2:7s:1080p', 1790, 'seedance-2:8s:1080p'),
  ('seedance-2:9s:1080p', 2300, 'seedance-2:12s:1080p'),
  ('seedance-2:10s:1080p', 2550, 'seedance-2:12s:1080p'),
  ('seedance-2:11s:1080p', 2810, 'seedance-2:12s:1080p'),
  ('seedance-2:13s:1080p', 3320, 'seedance-2:15s:1080p'),
  ('seedance-2:14s:1080p', 3570, 'seedance-2:15s:1080p'),
  ('seedance-2:5s:1080p-ref', 780, 'seedance-2:8s:1080p-ref'),
  ('seedance-2:6s:1080p-ref', 930, 'seedance-2:8s:1080p-ref'),
  ('seedance-2:7s:1080p-ref', 1090, 'seedance-2:8s:1080p-ref'),
  ('seedance-2:9s:1080p-ref', 1400, 'seedance-2:12s:1080p-ref'),
  ('seedance-2:10s:1080p-ref', 1550, 'seedance-2:12s:1080p-ref'),
  ('seedance-2:11s:1080p-ref', 1710, 'seedance-2:12s:1080p-ref'),
  ('seedance-2:13s:1080p-ref', 2020, 'seedance-2:15s:1080p-ref'),
  ('seedance-2:14s:1080p-ref', 2170, 'seedance-2:15s:1080p-ref'),
  ('seedance-2:5s:4k', 2600, 'seedance-2:8s:4k'),
  ('seedance-2:6s:4k', 3120, 'seedance-2:8s:4k'),
  ('seedance-2:7s:4k', 3640, 'seedance-2:8s:4k'),
  ('seedance-2:9s:4k', 4680, 'seedance-2:12s:4k'),
  ('seedance-2:10s:4k', 5200, 'seedance-2:12s:4k'),
  ('seedance-2:11s:4k', 5720, 'seedance-2:12s:4k'),
  ('seedance-2:13s:4k', 6760, 'seedance-2:15s:4k'),
  ('seedance-2:14s:4k', 7280, 'seedance-2:15s:4k'),
  ('seedance-2:5s:4k-ref', 1600, 'seedance-2:8s:4k-ref'),
  ('seedance-2:6s:4k-ref', 1920, 'seedance-2:8s:4k-ref'),
  ('seedance-2:7s:4k-ref', 2240, 'seedance-2:8s:4k-ref'),
  ('seedance-2:9s:4k-ref', 2880, 'seedance-2:12s:4k-ref'),
  ('seedance-2:10s:4k-ref', 3200, 'seedance-2:12s:4k-ref'),
  ('seedance-2:11s:4k-ref', 3520, 'seedance-2:12s:4k-ref'),
  ('seedance-2:13s:4k-ref', 4160, 'seedance-2:15s:4k-ref'),
  ('seedance-2:14s:4k-ref', 4480, 'seedance-2:15s:4k-ref'),
  ('seedance-2-fast:5s:480p', 150, 'seedance-2-fast:8s:480p'),
  ('seedance-2-fast:6s:480p', 180, 'seedance-2-fast:8s:480p'),
  ('seedance-2-fast:7s:480p', 210, 'seedance-2-fast:8s:480p'),
  ('seedance-2-fast:9s:480p', 270, 'seedance-2-fast:12s:480p'),
  ('seedance-2-fast:10s:480p', 300, 'seedance-2-fast:12s:480p'),
  ('seedance-2-fast:11s:480p', 330, 'seedance-2-fast:12s:480p'),
  ('seedance-2-fast:13s:480p', 390, 'seedance-2-fast:15s:480p'),
  ('seedance-2-fast:14s:480p', 410, 'seedance-2-fast:15s:480p'),
  ('seedance-2-fast:5s:480p-ref', 90, 'seedance-2-fast:8s:480p-ref'),
  ('seedance-2-fast:6s:480p-ref', 110, 'seedance-2-fast:8s:480p-ref'),
  ('seedance-2-fast:7s:480p-ref', 120, 'seedance-2-fast:8s:480p-ref'),
  ('seedance-2-fast:9s:480p-ref', 160, 'seedance-2-fast:12s:480p-ref'),
  ('seedance-2-fast:10s:480p-ref', 170, 'seedance-2-fast:12s:480p-ref'),
  ('seedance-2-fast:11s:480p-ref', 190, 'seedance-2-fast:12s:480p-ref'),
  ('seedance-2-fast:13s:480p-ref', 230, 'seedance-2-fast:15s:480p-ref'),
  ('seedance-2-fast:14s:480p-ref', 240, 'seedance-2-fast:15s:480p-ref'),
  ('seedance-2-fast:5s:720p', 310, 'seedance-2-fast:8s:720p'),
  ('seedance-2-fast:6s:720p', 380, 'seedance-2-fast:8s:720p'),
  ('seedance-2-fast:7s:720p', 440, 'seedance-2-fast:8s:720p'),
  ('seedance-2-fast:9s:720p', 560, 'seedance-2-fast:12s:720p'),
  ('seedance-2-fast:10s:720p', 620, 'seedance-2-fast:12s:720p'),
  ('seedance-2-fast:11s:720p', 690, 'seedance-2-fast:12s:720p'),
  ('seedance-2-fast:13s:720p', 810, 'seedance-2-fast:15s:720p'),
  ('seedance-2-fast:14s:720p', 870, 'seedance-2-fast:15s:720p'),
  ('seedance-2-fast:5s:720p-ref', 190, 'seedance-2-fast:8s:720p-ref'),
  ('seedance-2-fast:6s:720p-ref', 230, 'seedance-2-fast:8s:720p-ref'),
  ('seedance-2-fast:7s:720p-ref', 270, 'seedance-2-fast:8s:720p-ref'),
  ('seedance-2-fast:9s:720p-ref', 340, 'seedance-2-fast:12s:720p-ref'),
  ('seedance-2-fast:10s:720p-ref', 380, 'seedance-2-fast:12s:720p-ref'),
  ('seedance-2-fast:11s:720p-ref', 420, 'seedance-2-fast:12s:720p-ref'),
  ('seedance-2-fast:13s:720p-ref', 490, 'seedance-2-fast:15s:720p-ref'),
  ('seedance-2-fast:14s:720p-ref', 530, 'seedance-2-fast:15s:720p-ref'),
  ('seedance-2-mini:5s:480p', 50, 'seedance-2-mini:8s:480p'),
  ('seedance-2-mini:6s:480p', 60, 'seedance-2-mini:8s:480p'),
  ('seedance-2-mini:7s:480p', 70, 'seedance-2-mini:8s:480p'),
  ('seedance-2-mini:9s:480p', 90, 'seedance-2-mini:12s:480p'),
  ('seedance-2-mini:10s:480p', 100, 'seedance-2-mini:12s:480p'),
  ('seedance-2-mini:11s:480p', 110, 'seedance-2-mini:12s:480p'),
  ('seedance-2-mini:13s:480p', 130, 'seedance-2-mini:15s:480p'),
  ('seedance-2-mini:14s:480p', 140, 'seedance-2-mini:15s:480p'),
  ('seedance-2-mini:5s:480p-ref', 30, 'seedance-2-mini:8s:480p-ref'),
  ('seedance-2-mini:6s:480p-ref', 40, 'seedance-2-mini:8s:480p-ref'),
  ('seedance-2-mini:7s:480p-ref', 50, 'seedance-2-mini:8s:480p-ref'),
  ('seedance-2-mini:9s:480p-ref', 60, 'seedance-2-mini:12s:480p-ref'),
  ('seedance-2-mini:10s:480p-ref', 60, 'seedance-2-mini:12s:480p-ref'),
  ('seedance-2-mini:11s:480p-ref', 70, 'seedance-2-mini:12s:480p-ref'),
  ('seedance-2-mini:13s:480p-ref', 80, 'seedance-2-mini:15s:480p-ref'),
  ('seedance-2-mini:14s:480p-ref', 90, 'seedance-2-mini:15s:480p-ref'),
  ('seedance-2-mini:5s:720p', 110, 'seedance-2-mini:8s:720p'),
  ('seedance-2-mini:6s:720p', 130, 'seedance-2-mini:8s:720p'),
  ('seedance-2-mini:7s:720p', 150, 'seedance-2-mini:8s:720p'),
  ('seedance-2-mini:9s:720p', 190, 'seedance-2-mini:12s:720p'),
  ('seedance-2-mini:10s:720p', 210, 'seedance-2-mini:12s:720p'),
  ('seedance-2-mini:11s:720p', 230, 'seedance-2-mini:12s:720p'),
  ('seedance-2-mini:13s:720p', 270, 'seedance-2-mini:15s:720p'),
  ('seedance-2-mini:14s:720p', 290, 'seedance-2-mini:15s:720p'),
  ('seedance-2-mini:5s:720p-ref', 70, 'seedance-2-mini:8s:720p-ref'),
  ('seedance-2-mini:6s:720p-ref', 80, 'seedance-2-mini:8s:720p-ref'),
  ('seedance-2-mini:7s:720p-ref', 90, 'seedance-2-mini:8s:720p-ref'),
  ('seedance-2-mini:9s:720p-ref', 120, 'seedance-2-mini:12s:720p-ref'),
  ('seedance-2-mini:10s:720p-ref', 130, 'seedance-2-mini:12s:720p-ref'),
  ('seedance-2-mini:11s:720p-ref', 140, 'seedance-2-mini:12s:720p-ref'),
  ('seedance-2-mini:13s:720p-ref', 170, 'seedance-2-mini:15s:720p-ref'),
  ('seedance-2-mini:14s:720p-ref', 180, 'seedance-2-mini:15s:720p-ref'),
  ('seedance-2-fast:480p:per-2000s', 58500, 'seedance-2-fast:8s:480p'),
  ('seedance-2-fast:480p-ref:per-2000s', 34000, 'seedance-2-fast:8s:480p-ref'),
  ('seedance-2-fast:720p:per-2000s', 124000, 'seedance-2-fast:8s:720p'),
  ('seedance-2-fast:720p-ref:per-2000s', 75000, 'seedance-2-fast:8s:720p-ref'),
  ('seedance-2-mini:480p:per-2000s', 19000, 'seedance-2-mini:8s:480p'),
  ('seedance-2-mini:480p-ref:per-2000s', 12000, 'seedance-2-mini:8s:480p-ref'),
  ('seedance-2-mini:720p:per-2000s', 41000, 'seedance-2-mini:8s:720p'),
  ('seedance-2-mini:720p-ref:per-2000s', 25000, 'seedance-2-mini:8s:720p-ref')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
