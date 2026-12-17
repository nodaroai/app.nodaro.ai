INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('suno-v6_1', 30, true, 'audio'),
  ('suno-v6_1_wild', 30, true, 'audio')
ON CONFLICT (model_identifier) DO NOTHING;
