INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('longcat-avatar-1-6:480p:per-second', 15, true, 'lip-sync'),
  ('longcat-avatar-1-6:720p:per-second', 30, true, 'lip-sync')
ON CONFLICT (model_identifier) DO NOTHING;
