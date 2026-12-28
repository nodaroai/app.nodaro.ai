-- Wan 2.6 (image, text and video to video), Wan 2.6 Flash and Wan 2.2 Turbo:
-- one row per length and resolution, and with and without audio on Wan 2.6
-- Flash.
--
-- The bare ids are each model's default render. `wan-i2v:<5|10|15>s` (720p)
-- keep their prices for requests made before the resolution was priced.
--
-- A reservation reads `is_enabled` and `tier_restriction` from the row it is
-- priced on, so each new row takes them, and its category, from the row that
-- priced the same run before: a model an administrator switched off or limited
-- to a plan stays so. An earlier row a deployment lacks gives the defaults.
-- Values MUST match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts);
-- proven on a database by supabase/tests/wan-2-6-and-turbo-prices.behavior.sql.

SELECT public.seed_model_price('wan-i2v', 180);    -- 5 s 720p
SELECT public.seed_model_price('wan', 270);        -- video to video, 5 s 1080p
SELECT public.seed_model_price('wan-flash', 80);   -- 5 s 1080p, no audio

INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  run.model_identifier,
  run.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  COALESCE(earlier.category, 'video')
FROM (VALUES
  ('wan-i2v:5s:720p', 180, 'wan-i2v:5s'),
  ('wan-i2v:10s:720p', 350, 'wan-i2v:10s'),
  ('wan-i2v:15s:720p', 530, 'wan-i2v:15s'),
  ('wan-i2v:5s:1080p', 270, 'wan-i2v:5s'),
  ('wan-i2v:10s:1080p', 530, 'wan-i2v:10s'),
  ('wan-i2v:15s:1080p', 790, 'wan-i2v:15s'),
  ('wan-t2v:5s:720p', 180, 'wan-t2v'),
  ('wan-t2v:10s:720p', 350, 'wan-t2v'),
  ('wan-t2v:15s:720p', 530, 'wan-t2v'),
  ('wan-t2v:5s:1080p', 270, 'wan-t2v'),
  ('wan-t2v:10s:1080p', 530, 'wan-t2v'),
  ('wan-t2v:15s:1080p', 790, 'wan-t2v'),
  ('wan:5s:720p', 180, 'wan'),
  ('wan:10s:720p', 350, 'wan'),
  ('wan:5s:1080p', 270, 'wan'),
  ('wan:10s:1080p', 530, 'wan'),
  ('wan-flash:5s:720p', 50, 'wan-flash'),
  ('wan-flash:10s:720p', 100, 'wan-flash'),
  ('wan-flash:5s:1080p', 80, 'wan-flash'),
  ('wan-flash:10s:1080p', 150, 'wan-flash'),
  ('wan-flash:5s:720p:audio', 100, 'wan-flash'),
  ('wan-flash:10s:720p:audio', 200, 'wan-flash'),
  ('wan-flash:5s:1080p:audio', 150, 'wan-flash'),
  ('wan-flash:10s:1080p:audio', 300, 'wan-flash'),
  ('wan-turbo:5s:480p', 100, 'wan-turbo'),
  ('wan-turbo:5s:720p', 200, 'wan-turbo'),
  ('wan-turbo-t2v:5s:480p', 100, 'wan-turbo-t2v'),
  ('wan-turbo-t2v:5s:720p', 200, 'wan-turbo-t2v')
) AS run(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = run.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
