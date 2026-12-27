-- 999004: Remove FX, the node that returns one audio track dry (its reverb,
-- delay and other effects removed). Flat: one run, two dry files, one row.
--
-- The value MUST match the unit's backend/src/nodes/suno-remove-fx/price.ee.ts
-- (static-costs-match-migrations.test.ts holds the two together).
--
-- ON CONFLICT DO NOTHING: an administrator's retune survives re-application.

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('suno-remove-fx', 30, true, 'audio')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
