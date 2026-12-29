-- 999112: Texture a Mesh (Seed3D 3.0) — model pricing seed (decided 2026-12-27).
-- A 3D model (a GLB file) and one to six photos of the same object become the
-- model textured. A run is priced by its texture size alone: one row per size,
-- `texture-a-mesh:<size>`, the size `4k` or `8k`. The file format, the UV
-- setting and the number of photos do not change the price. A run holds the
-- row of its texture size and is charged it; a run that fails is refunded. The
-- bare `texture-a-mesh` row is the default run's (a 4K texture).
--
-- Values MUST match the unit's backend/src/nodes/texture-a-mesh/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together).
--
-- New ids: ON CONFLICT DO NOTHING (an administrator's retune survives re-application).

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('texture-a-mesh', 130, true, 'other'),
  ('texture-a-mesh:4k', 130, true, 'other'),
  ('texture-a-mesh:8k', 195, true, 'other')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
