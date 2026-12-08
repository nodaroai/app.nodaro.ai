-- Song Mashup now sings. By default it reads the two songs' own lyrics (from
-- a song made here, or by transcribing an uploaded file) and sends them with
-- the music; it can also sing one song's lyrics only, none, or the person's
-- own. Each of those Vocals choices has its own price, so an admin can set
-- each one on its own.
--
-- The two songs' own lyrics keep the node's own id, which moves from 30 to 65
-- credits. Only a row still at 30 moves, and an admin-locked price is left
-- alone (seed_model_price).
SELECT public.seed_model_price('suno-mashup', 65, 30);

-- The other four choices are new rows.
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('suno-mashup:song1', 60, true, 'audio'),
  ('suno-mashup:song2', 60, true, 'audio'),
  ('suno-mashup:music-only', 54, true, 'audio'),
  ('suno-mashup:lyrics', 54, true, 'audio')
ON CONFLICT (model_identifier) DO NOTHING;
