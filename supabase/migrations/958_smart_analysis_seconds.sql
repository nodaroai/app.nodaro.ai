-- Smart is priced per started second. The legacy minute rows stay readable.
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES
  ('video-analysis:smart:1s', 235),
  ('video-analysis:smart:20s', 408),
  ('video-analysis:smart:30s', 453)
ON CONFLICT (model_identifier) DO NOTHING;

SELECT public.seed_model_price(v.id, v.credits, v.was) FROM (VALUES
  ('video-analysis:smart:60s', 544, 416),
  ('video-analysis:smart:180s', 726, 508),
  ('video-analysis:smart:360s', 1389, 1280),
  ('video-analysis:smart:600s', 2271, 2097),
  ('video-analysis:smart', 2271, 2097),
  ('video-analysis', 2271, 2097)
) AS v(id, credits, was);
