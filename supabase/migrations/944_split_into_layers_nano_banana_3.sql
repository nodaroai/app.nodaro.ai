-- 944: Split into Layers on Nano Banana 3. The model decides how many images
-- it returns (a background with the elements removed, then one transparent
-- layer per element), so a run is charged per image returned: it holds the row
-- for 10 images (the background plus 9 layers) at its resolution and settles on
-- the row for the images it really stored, never above the hold.
--
-- `nano-banana-3-layers:<resolution>` prices ONE image; `…:x<N>` prices N, and
-- is N times the one-image row. Placeholder prices until the pricing session.
--
-- Values MUST match the unit's backend/src/nodes/split-into-layers/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together).
--
-- New ids: ON CONFLICT DO NOTHING (an administrator's retune survives re-application).

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('nano-banana-3-layers:1K', 20, true, 'image'),
  ('nano-banana-3-layers:1K:x2', 40, true, 'image'),
  ('nano-banana-3-layers:1K:x3', 60, true, 'image'),
  ('nano-banana-3-layers:1K:x4', 80, true, 'image'),
  ('nano-banana-3-layers:1K:x5', 100, true, 'image'),
  ('nano-banana-3-layers:1K:x6', 120, true, 'image'),
  ('nano-banana-3-layers:1K:x7', 140, true, 'image'),
  ('nano-banana-3-layers:1K:x8', 160, true, 'image'),
  ('nano-banana-3-layers:1K:x9', 180, true, 'image'),
  ('nano-banana-3-layers:1K:x10', 200, true, 'image'),
  ('nano-banana-3-layers:2K', 22, true, 'image'),
  ('nano-banana-3-layers:2K:x2', 44, true, 'image'),
  ('nano-banana-3-layers:2K:x3', 66, true, 'image'),
  ('nano-banana-3-layers:2K:x4', 88, true, 'image'),
  ('nano-banana-3-layers:2K:x5', 110, true, 'image'),
  ('nano-banana-3-layers:2K:x6', 132, true, 'image'),
  ('nano-banana-3-layers:2K:x7', 154, true, 'image'),
  ('nano-banana-3-layers:2K:x8', 176, true, 'image'),
  ('nano-banana-3-layers:2K:x9', 198, true, 'image'),
  ('nano-banana-3-layers:2K:x10', 220, true, 'image'),
  ('nano-banana-3-layers:4K', 31, true, 'image'),
  ('nano-banana-3-layers:4K:x2', 62, true, 'image'),
  ('nano-banana-3-layers:4K:x3', 93, true, 'image'),
  ('nano-banana-3-layers:4K:x4', 124, true, 'image'),
  ('nano-banana-3-layers:4K:x5', 155, true, 'image'),
  ('nano-banana-3-layers:4K:x6', 186, true, 'image'),
  ('nano-banana-3-layers:4K:x7', 217, true, 'image'),
  ('nano-banana-3-layers:4K:x8', 248, true, 'image'),
  ('nano-banana-3-layers:4K:x9', 279, true, 'image'),
  ('nano-banana-3-layers:4K:x10', 310, true, 'image'),
  ('nano-banana-3-layers:8K', 61, true, 'image'),
  ('nano-banana-3-layers:8K:x2', 122, true, 'image'),
  ('nano-banana-3-layers:8K:x3', 183, true, 'image'),
  ('nano-banana-3-layers:8K:x4', 244, true, 'image'),
  ('nano-banana-3-layers:8K:x5', 305, true, 'image'),
  ('nano-banana-3-layers:8K:x6', 366, true, 'image'),
  ('nano-banana-3-layers:8K:x7', 427, true, 'image'),
  ('nano-banana-3-layers:8K:x8', 488, true, 'image'),
  ('nano-banana-3-layers:8K:x9', 549, true, 'image'),
  ('nano-banana-3-layers:8K:x10', 610, true, 'image')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
