-- 985: Segment Objects (Nano Banana 3 Segment on KIE) — model pricing seed.
-- One transparent PNG per object, so a run is charged per cutout returned, at
-- Nano Banana 3's per-image price for the resolution (decided 2026-12-19): it
-- holds the row for the cutouts it asks for (one per object named, else 6 when
-- a marked image alone says what to cut) and settles on the row for the
-- cutouts it really stored, never above the hold.
--
-- `segment-objects:<resolution>` prices ONE cutout; `…:x<N>` prices N, and is
-- N times the one-cutout row. The bare `segment-objects` row is the default
-- hold (no names at 1K: 6 cutouts).
--
-- Values MUST match the unit's backend/src/nodes/segment-objects/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together).
--
-- New ids: ON CONFLICT DO NOTHING (an administrator's retune survives re-application).

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('segment-objects', 120, true, 'image'),
  ('segment-objects:1K', 20, true, 'image'),
  ('segment-objects:1K:x2', 40, true, 'image'),
  ('segment-objects:1K:x3', 60, true, 'image'),
  ('segment-objects:1K:x4', 80, true, 'image'),
  ('segment-objects:1K:x5', 100, true, 'image'),
  ('segment-objects:1K:x6', 120, true, 'image'),
  ('segment-objects:2K', 22, true, 'image'),
  ('segment-objects:2K:x2', 44, true, 'image'),
  ('segment-objects:2K:x3', 66, true, 'image'),
  ('segment-objects:2K:x4', 88, true, 'image'),
  ('segment-objects:2K:x5', 110, true, 'image'),
  ('segment-objects:2K:x6', 132, true, 'image'),
  ('segment-objects:4K', 31, true, 'image'),
  ('segment-objects:4K:x2', 62, true, 'image'),
  ('segment-objects:4K:x3', 93, true, 'image'),
  ('segment-objects:4K:x4', 124, true, 'image'),
  ('segment-objects:4K:x5', 155, true, 'image'),
  ('segment-objects:4K:x6', 186, true, 'image'),
  ('segment-objects:8K', 61, true, 'image'),
  ('segment-objects:8K:x2', 122, true, 'image'),
  ('segment-objects:8K:x3', 183, true, 'image'),
  ('segment-objects:8K:x4', 244, true, 'image'),
  ('segment-objects:8K:x5', 305, true, 'image'),
  ('segment-objects:8K:x6', 366, true, 'image')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
