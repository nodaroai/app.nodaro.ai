-- MAGI-2 reprice: 50 credits per second of video at 1080p, its only resolution
-- (was 44 per second, rounded up to the next 10). The new rows are the listed
-- price of a run on the alternate route with no reference video: that route
-- bills per output second (and per reference-video second) at one rate, and a
-- routed run is charged its verified bill (docs/design/alternate-routes.md).
--
-- One plain UPDATE per row, credit_cost only:
--   - never an INSERT or an upsert: the rows exist (migration 732);
--   - never is_enabled: whether the model is offered is an admin's switch at
--     /admin/models, and this migration must never turn it back on or off.
-- Mirrors STATIC_CREDIT_COSTS["magi-2…"] in backend/src/ee/billing/credits.ts
-- (static-costs-match-migrations.test.ts). The bare id is the 5 s price.

UPDATE model_pricing SET credit_cost = 250 WHERE model_identifier = 'magi-2';
UPDATE model_pricing SET credit_cost = 200 WHERE model_identifier = 'magi-2:4s:1080p';
UPDATE model_pricing SET credit_cost = 250 WHERE model_identifier = 'magi-2:5s:1080p';
UPDATE model_pricing SET credit_cost = 300 WHERE model_identifier = 'magi-2:6s:1080p';
UPDATE model_pricing SET credit_cost = 350 WHERE model_identifier = 'magi-2:7s:1080p';
UPDATE model_pricing SET credit_cost = 400 WHERE model_identifier = 'magi-2:8s:1080p';
UPDATE model_pricing SET credit_cost = 450 WHERE model_identifier = 'magi-2:9s:1080p';
UPDATE model_pricing SET credit_cost = 500 WHERE model_identifier = 'magi-2:10s:1080p';
UPDATE model_pricing SET credit_cost = 550 WHERE model_identifier = 'magi-2:11s:1080p';
UPDATE model_pricing SET credit_cost = 600 WHERE model_identifier = 'magi-2:12s:1080p';
UPDATE model_pricing SET credit_cost = 650 WHERE model_identifier = 'magi-2:13s:1080p';
UPDATE model_pricing SET credit_cost = 700 WHERE model_identifier = 'magi-2:14s:1080p';
UPDATE model_pricing SET credit_cost = 750 WHERE model_identifier = 'magi-2:15s:1080p';
UPDATE model_pricing SET credit_cost = 800 WHERE model_identifier = 'magi-2:16s:1080p';
UPDATE model_pricing SET credit_cost = 850 WHERE model_identifier = 'magi-2:17s:1080p';
UPDATE model_pricing SET credit_cost = 900 WHERE model_identifier = 'magi-2:18s:1080p';
UPDATE model_pricing SET credit_cost = 950 WHERE model_identifier = 'magi-2:19s:1080p';
UPDATE model_pricing SET credit_cost = 1000 WHERE model_identifier = 'magi-2:20s:1080p';
UPDATE model_pricing SET credit_cost = 1050 WHERE model_identifier = 'magi-2:21s:1080p';
UPDATE model_pricing SET credit_cost = 1100 WHERE model_identifier = 'magi-2:22s:1080p';
UPDATE model_pricing SET credit_cost = 1150 WHERE model_identifier = 'magi-2:23s:1080p';
UPDATE model_pricing SET credit_cost = 1200 WHERE model_identifier = 'magi-2:24s:1080p';
UPDATE model_pricing SET credit_cost = 1250 WHERE model_identifier = 'magi-2:25s:1080p';
UPDATE model_pricing SET credit_cost = 1300 WHERE model_identifier = 'magi-2:26s:1080p';
UPDATE model_pricing SET credit_cost = 1350 WHERE model_identifier = 'magi-2:27s:1080p';
UPDATE model_pricing SET credit_cost = 1400 WHERE model_identifier = 'magi-2:28s:1080p';
UPDATE model_pricing SET credit_cost = 1450 WHERE model_identifier = 'magi-2:29s:1080p';
UPDATE model_pricing SET credit_cost = 1500 WHERE model_identifier = 'magi-2:30s:1080p';
