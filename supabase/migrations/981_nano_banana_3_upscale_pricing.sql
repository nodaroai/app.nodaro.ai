-- Nano Banana 3 Upscale (KIE) — model pricing seed. Base credits (the admin
-- markup applies at read time), mirroring STATIC_CREDIT_COSTS and the
-- MODEL_CATALOG entry: the target size 2K (the default) is the bare id, 4K and
-- 8K are composites. The same prices as Nano Banana 3's own rows at those
-- sizes (decided 2026-12-19). Idempotent.

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('nano-banana-3-upscale', 22, true, 'image'),
  ('nano-banana-3-upscale:4K', 31, true, 'image'),
  ('nano-banana-3-upscale:8K', 61, true, 'image')
ON CONFLICT (model_identifier) DO NOTHING;
