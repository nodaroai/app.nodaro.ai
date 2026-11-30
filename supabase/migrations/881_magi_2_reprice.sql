-- MAGI-2 reprice: 40 credits per second of output video at 1080p, its only
-- resolution (was 44 per second, rounded up to the next 10). The new rows are
-- the listed price of a run on the alternate route: that route bills a run's
-- output seconds only (reference images, videos and audio add nothing), and a
-- routed run is charged its verified bill (docs/design/alternate-routes.md).
--
-- One plain UPDATE per row, credit_cost only:
--   - never an INSERT or an upsert: the rows exist (migration 732);
--   - never is_enabled: whether the model is offered is an admin's switch at
--     /admin/models, and this migration must never turn it back on or off.
-- Mirrors STATIC_CREDIT_COSTS["magi-2…"] in backend/src/ee/billing/credits.ts
-- (static-costs-match-migrations.test.ts). The bare id is the 5 s price.

UPDATE model_pricing SET credit_cost = 200 WHERE model_identifier = 'magi-2';
UPDATE model_pricing SET credit_cost = 160 WHERE model_identifier = 'magi-2:4s:1080p';
UPDATE model_pricing SET credit_cost = 200 WHERE model_identifier = 'magi-2:5s:1080p';
UPDATE model_pricing SET credit_cost = 240 WHERE model_identifier = 'magi-2:6s:1080p';
UPDATE model_pricing SET credit_cost = 280 WHERE model_identifier = 'magi-2:7s:1080p';
UPDATE model_pricing SET credit_cost = 320 WHERE model_identifier = 'magi-2:8s:1080p';
UPDATE model_pricing SET credit_cost = 360 WHERE model_identifier = 'magi-2:9s:1080p';
UPDATE model_pricing SET credit_cost = 400 WHERE model_identifier = 'magi-2:10s:1080p';
UPDATE model_pricing SET credit_cost = 440 WHERE model_identifier = 'magi-2:11s:1080p';
UPDATE model_pricing SET credit_cost = 480 WHERE model_identifier = 'magi-2:12s:1080p';
UPDATE model_pricing SET credit_cost = 520 WHERE model_identifier = 'magi-2:13s:1080p';
UPDATE model_pricing SET credit_cost = 560 WHERE model_identifier = 'magi-2:14s:1080p';
UPDATE model_pricing SET credit_cost = 600 WHERE model_identifier = 'magi-2:15s:1080p';
UPDATE model_pricing SET credit_cost = 640 WHERE model_identifier = 'magi-2:16s:1080p';
UPDATE model_pricing SET credit_cost = 680 WHERE model_identifier = 'magi-2:17s:1080p';
UPDATE model_pricing SET credit_cost = 720 WHERE model_identifier = 'magi-2:18s:1080p';
UPDATE model_pricing SET credit_cost = 760 WHERE model_identifier = 'magi-2:19s:1080p';
UPDATE model_pricing SET credit_cost = 800 WHERE model_identifier = 'magi-2:20s:1080p';
UPDATE model_pricing SET credit_cost = 840 WHERE model_identifier = 'magi-2:21s:1080p';
UPDATE model_pricing SET credit_cost = 880 WHERE model_identifier = 'magi-2:22s:1080p';
UPDATE model_pricing SET credit_cost = 920 WHERE model_identifier = 'magi-2:23s:1080p';
UPDATE model_pricing SET credit_cost = 960 WHERE model_identifier = 'magi-2:24s:1080p';
UPDATE model_pricing SET credit_cost = 1000 WHERE model_identifier = 'magi-2:25s:1080p';
UPDATE model_pricing SET credit_cost = 1040 WHERE model_identifier = 'magi-2:26s:1080p';
UPDATE model_pricing SET credit_cost = 1080 WHERE model_identifier = 'magi-2:27s:1080p';
UPDATE model_pricing SET credit_cost = 1120 WHERE model_identifier = 'magi-2:28s:1080p';
UPDATE model_pricing SET credit_cost = 1160 WHERE model_identifier = 'magi-2:29s:1080p';
UPDATE model_pricing SET credit_cost = 1200 WHERE model_identifier = 'magi-2:30s:1080p';
