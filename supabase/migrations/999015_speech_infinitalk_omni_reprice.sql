-- 999015: Speech to Video, InfiniTalk and Gemini Omni Video follow their current rates.
--
-- Speech to Video is priced by the length of the clip it renders: one row per
-- resolution and whole second (`speech-to-video:<resolution>:<N>s`, 3 to 10 s).
-- The ids with no length stay for saved work: the default 5 s run's price.
-- InfiniTalk's rows are the longest audio it takes (15 s).
-- Gemini Omni Video gets 1080p rows of its own; the ids with no resolution are
-- 720p, the bare id its default run (8 s at 720p). Its video edits get one row
-- per resolution and second of the source clip (`:vref:<N>s`, 1 to 10 s);
-- `:vref` alone is the longest edit's price, for a clip nobody could read.
--
-- Values match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
-- A row an administrator locked keeps its price (seed_model_price).

SELECT public.seed_model_price('speech-to-video', 150);
SELECT public.seed_model_price('speech-to-video:580p', 230);
SELECT public.seed_model_price('speech-to-video:720p', 300);
SELECT public.seed_model_price('infinitalk', 450);
SELECT public.seed_model_price('infinitalk:480p', 120);
SELECT public.seed_model_price('infinitalk:720p', 450);
SELECT public.seed_model_price('gemini-omni-video', 180);
SELECT public.seed_model_price('gemini-omni-video:4', 90);
SELECT public.seed_model_price('gemini-omni-video:6', 140);
SELECT public.seed_model_price('gemini-omni-video:8', 180);
SELECT public.seed_model_price('gemini-omni-video:10', 230);
SELECT public.seed_model_price('gemini-omni-video:4k:4', 220);
SELECT public.seed_model_price('gemini-omni-video:4k:6', 330);
SELECT public.seed_model_price('gemini-omni-video:4k:8', 440);
SELECT public.seed_model_price('gemini-omni-video:4k:10', 550);
SELECT public.seed_model_price('gemini-omni-video:vref', 230);
SELECT public.seed_model_price('gemini-omni-video:4k:vref', 550);

-- The new rows. A run is refused by the switches of the row it is priced on, so
-- each new row takes `is_enabled`, `tier_restriction` and `category` from the
-- row that priced that run before (the third column): a model an administrator
-- switched off, or kept to a tier, does not come back on through a new row
-- (migration 590's rule). An earlier row that is missing gives the defaults, and
-- one that was seeded with no category (Speech to Video's) gives 'video'.
-- Proven by supabase/tests/speech-infinitalk-omni-reprice.behavior.sql.
INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  COALESCE(earlier.category, 'video')
FROM (VALUES
  ('speech-to-video:480p:3s', 90, 'speech-to-video'),
  ('speech-to-video:480p:4s', 120, 'speech-to-video'),
  ('speech-to-video:480p:5s', 150, 'speech-to-video'),
  ('speech-to-video:480p:6s', 180, 'speech-to-video'),
  ('speech-to-video:480p:7s', 210, 'speech-to-video'),
  ('speech-to-video:480p:8s', 240, 'speech-to-video'),
  ('speech-to-video:480p:9s', 270, 'speech-to-video'),
  ('speech-to-video:480p:10s', 300, 'speech-to-video'),
  ('speech-to-video:580p:3s', 140, 'speech-to-video:580p'),
  ('speech-to-video:580p:4s', 180, 'speech-to-video:580p'),
  ('speech-to-video:580p:5s', 230, 'speech-to-video:580p'),
  ('speech-to-video:580p:6s', 270, 'speech-to-video:580p'),
  ('speech-to-video:580p:7s', 320, 'speech-to-video:580p'),
  ('speech-to-video:580p:8s', 360, 'speech-to-video:580p'),
  ('speech-to-video:580p:9s', 410, 'speech-to-video:580p'),
  ('speech-to-video:580p:10s', 450, 'speech-to-video:580p'),
  ('speech-to-video:720p:3s', 180, 'speech-to-video:720p'),
  ('speech-to-video:720p:4s', 240, 'speech-to-video:720p'),
  ('speech-to-video:720p:5s', 300, 'speech-to-video:720p'),
  ('speech-to-video:720p:6s', 360, 'speech-to-video:720p'),
  ('speech-to-video:720p:7s', 420, 'speech-to-video:720p'),
  ('speech-to-video:720p:8s', 480, 'speech-to-video:720p'),
  ('speech-to-video:720p:9s', 540, 'speech-to-video:720p'),
  ('speech-to-video:720p:10s', 600, 'speech-to-video:720p'),
  ('gemini-omni-video:1080p:4', 100, 'gemini-omni-video:4'),
  ('gemini-omni-video:1080p:6', 150, 'gemini-omni-video:6'),
  ('gemini-omni-video:1080p:8', 200, 'gemini-omni-video:8'),
  ('gemini-omni-video:1080p:10', 250, 'gemini-omni-video:10'),
  ('gemini-omni-video:1080p:vref', 250, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:1s', 30, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:2s', 50, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:3s', 70, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:4s', 90, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:5s', 120, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:6s', 140, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:7s', 160, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:8s', 180, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:9s', 210, 'gemini-omni-video:vref'),
  ('gemini-omni-video:vref:10s', 230, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:1s', 30, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:2s', 50, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:3s', 80, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:4s', 100, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:5s', 130, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:6s', 150, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:7s', 180, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:8s', 200, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:9s', 230, 'gemini-omni-video:vref'),
  ('gemini-omni-video:1080p:vref:10s', 250, 'gemini-omni-video:vref'),
  ('gemini-omni-video:4k:vref:1s', 60, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:2s', 110, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:3s', 170, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:4s', 220, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:5s', 280, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:6s', 330, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:7s', 390, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:8s', 440, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:9s', 500, 'gemini-omni-video:4k:vref'),
  ('gemini-omni-video:4k:vref:10s', 550, 'gemini-omni-video:4k:vref')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
