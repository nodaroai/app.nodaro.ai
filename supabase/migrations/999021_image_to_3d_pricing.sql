-- 999021: Image to 3D (Seed3D 3.0) — model pricing seed (decided 2026-12-27).
-- One to six photos of an object become a 3D model file. A run is priced by
-- its geometry quality and its texture alone: one row per pair,
-- `image-to-3d:<quality>:<texture>`, the texture `none`, `4k` or `8k`. The file
-- format, the face count, the geometry detail and the number of photos do not
-- change the price. A run holds the row of its settings and is charged it; a
-- run that fails is refunded. The bare `image-to-3d` row is the default run's
-- (medium quality, a 4K texture).
--
-- Values MUST match the unit's backend/src/nodes/image-to-3d/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together).
--
-- New ids: ON CONFLICT DO NOTHING (an administrator's retune survives re-application).

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('image-to-3d', 227, true, 'other'),
  ('image-to-3d:low:none', 76, true, 'other'),
  ('image-to-3d:low:4k', 206, true, 'other'),
  ('image-to-3d:low:8k', 270, true, 'other'),
  ('image-to-3d:medium:none', 98, true, 'other'),
  ('image-to-3d:medium:4k', 227, true, 'other'),
  ('image-to-3d:medium:8k', 292, true, 'other'),
  ('image-to-3d:high:none', 184, true, 'other'),
  ('image-to-3d:high:4k', 314, true, 'other'),
  ('image-to-3d:high:8k', 378, true, 'other'),
  ('image-to-3d:xhigh:none', 227, true, 'other'),
  ('image-to-3d:xhigh:4k', 357, true, 'other'),
  ('image-to-3d:xhigh:8k', 422, true, 'other'),
  ('image-to-3d:ultra:none', 983, true, 'other'),
  ('image-to-3d:ultra:4k', 1113, true, 'other'),
  ('image-to-3d:ultra:8k', 1178, true, 'other')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
