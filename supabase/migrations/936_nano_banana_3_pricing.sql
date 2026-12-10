-- Nano Banana 3 (KIE) — model pricing seed. Base credits (the admin markup
-- applies at read time), mirroring STATIC_CREDIT_COSTS and the MODEL_CATALOG
-- entry: 1K is the bare id, 2K / 4K / 8K are composites. t2i and i2i bill the
-- same ids; input images and the background setting carry no surcharge.
-- Idempotent.

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('nano-banana-3', 20, true, 'image'),
  ('nano-banana-3:2K', 22, true, 'image'),
  ('nano-banana-3:4K', 31, true, 'image'),
  ('nano-banana-3:8K', 61, true, 'image')
ON CONFLICT (model_identifier) DO NOTHING;
