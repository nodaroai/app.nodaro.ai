-- 999111: the price row of the Merge Layers node (credit id `merge-layers`).
--
-- Merge Layers draws a split picture's layers back on its base, locally (no
-- external provider). It is flat-priced, at the same base price as Image
-- Overlay, the other local compositing step (decided 2026-12-28): a small
-- picture and a large one, two layers and a hundred, cost the same to merge.
--
-- The value MUST match `staticCosts["merge-layers"]` in
-- backend/src/nodes/merge-layers/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together). The admin
-- models page reads model_pricing and nothing else, so without this row the
-- node is invisible there.
--
-- A new id: ON CONFLICT DO NOTHING, so a price an administrator set is kept.

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('merge-layers', 10, true, 'image')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
