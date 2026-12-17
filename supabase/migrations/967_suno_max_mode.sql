INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('suno-generate:max', 60, true, 'audio'),
  ('suno-cover:max', 60, true, 'audio'),
  ('suno-extend:max', 60, true, 'audio'),
  ('suno-mashup:max', 95, true, 'audio'),
  ('suno-add-vocals:max', 60, true, 'audio'),
  ('suno-add-instrumental:max', 60, true, 'audio'),
  ('suno-upload-extend:max', 60, true, 'audio'),
  ('suno-replace-section:max', 33, true, 'audio'),
  ('suno-mashup:song1:max', 90, true, 'audio'),
  ('suno-mashup:song2:max', 90, true, 'audio'),
  ('suno-mashup:lyrics:max', 84, true, 'audio'),
  ('suno-mashup:music-only:max', 84, true, 'audio')
ON CONFLICT (model_identifier) DO NOTHING;
