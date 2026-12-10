-- HappyWan Extend and HappyWan Prime Extend (extend-video node, providers
-- happywan-extend and happywan-prime-extend) are charged like Seedance 2.5
-- Extend: per second of video they send and add (the source's last 10
-- seconds, or all of a shorter source, plus the seconds added). Each
-- resolution's row is the price of TWO seconds added; a run is the row x
-- (seconds sent x weight + seconds added) / 2, rounded up once, the weight
-- 1 on HappyWan and 0.6 on HappyWan Prime. 480p, 720p and 1080p. The same
-- figures as STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
--
-- New ids only: ON CONFLICT DO NOTHING makes a second run a no-op.
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('happywan-extend:480p:per-2s', 50, true, 'video'),
  ('happywan-extend:720p:per-2s', 100, true, 'video'),
  ('happywan-extend:1080p:per-2s', 200, true, 'video'),
  ('happywan-prime-extend:480p:per-2s', 100, true, 'video'),
  ('happywan-prime-extend:720p:per-2s', 201, true, 'video'),
  ('happywan-prime-extend:1080p:per-2s', 402, true, 'video')
ON CONFLICT (model_identifier) DO NOTHING;
