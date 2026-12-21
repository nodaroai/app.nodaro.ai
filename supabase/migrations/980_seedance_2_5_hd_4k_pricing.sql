-- Seedance 2.5 HD (from draft) at 4K (decided 2026-12-19): the Video Upscale
-- provider `seedance-2-5-hd` finishes a Seedance 2.5 draft at 1080p (the
-- default, its rows unchanged) or at 4K, chosen with `targetResolution`.
--
-- A 4K finish costs what a 4K Seedance 2.5 generation of the same length
-- costs: each `seedance-2-5-hd:<N>s:4k` row (4-30 s) is the
-- `seedance-2-5:<N>s:4k` row, and each `-ref` twin (the per-second rate of a
-- draft made with a reference video, billed on input + output seconds, like
-- the 1080p `-ref` rows) is the `seedance-2-5:<N>s:4k-ref` row.
--
-- Values MUST match STATIC_CREDIT_COSTS in backend/src/ee/billing/credits.ts
-- (SEEDANCE_25_HD_4K_ROWS, derived from the 4K generation rows;
-- static-costs-match-migrations.test.ts) and the `pricing` rows on the
-- MODEL_CATALOG entry.
--
-- Per CLAUDE.md Provider Enum Sync step 9: new ids only, ON CONFLICT DO NOTHING
-- (a second run is a no-op, and no existing row moves).

BEGIN;

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('seedance-2-5-hd:4s:4k', 2510, true, 'video'),
  ('seedance-2-5-hd:5s:4k', 3140, true, 'video'),
  ('seedance-2-5-hd:6s:4k', 3770, true, 'video'),
  ('seedance-2-5-hd:7s:4k', 4400, true, 'video'),
  ('seedance-2-5-hd:8s:4k', 5020, true, 'video'),
  ('seedance-2-5-hd:9s:4k', 5650, true, 'video'),
  ('seedance-2-5-hd:10s:4k', 6280, true, 'video'),
  ('seedance-2-5-hd:11s:4k', 6910, true, 'video'),
  ('seedance-2-5-hd:12s:4k', 7530, true, 'video'),
  ('seedance-2-5-hd:13s:4k', 8160, true, 'video'),
  ('seedance-2-5-hd:14s:4k', 8790, true, 'video'),
  ('seedance-2-5-hd:15s:4k', 9420, true, 'video'),
  ('seedance-2-5-hd:16s:4k', 10040, true, 'video'),
  ('seedance-2-5-hd:17s:4k', 10670, true, 'video'),
  ('seedance-2-5-hd:18s:4k', 11300, true, 'video'),
  ('seedance-2-5-hd:19s:4k', 11930, true, 'video'),
  ('seedance-2-5-hd:20s:4k', 12550, true, 'video'),
  ('seedance-2-5-hd:21s:4k', 13180, true, 'video'),
  ('seedance-2-5-hd:22s:4k', 13810, true, 'video'),
  ('seedance-2-5-hd:23s:4k', 14440, true, 'video'),
  ('seedance-2-5-hd:24s:4k', 15060, true, 'video'),
  ('seedance-2-5-hd:25s:4k', 15690, true, 'video'),
  ('seedance-2-5-hd:26s:4k', 16320, true, 'video'),
  ('seedance-2-5-hd:27s:4k', 16950, true, 'video'),
  ('seedance-2-5-hd:28s:4k', 17570, true, 'video'),
  ('seedance-2-5-hd:29s:4k', 18200, true, 'video'),
  ('seedance-2-5-hd:30s:4k', 18830, true, 'video'),
  ('seedance-2-5-hd:4s:4k-ref', 1550, true, 'video'),
  ('seedance-2-5-hd:5s:4k-ref', 1940, true, 'video'),
  ('seedance-2-5-hd:6s:4k-ref', 2330, true, 'video'),
  ('seedance-2-5-hd:7s:4k-ref', 2720, true, 'video'),
  ('seedance-2-5-hd:8s:4k-ref', 3100, true, 'video'),
  ('seedance-2-5-hd:9s:4k-ref', 3490, true, 'video'),
  ('seedance-2-5-hd:10s:4k-ref', 3880, true, 'video'),
  ('seedance-2-5-hd:11s:4k-ref', 4270, true, 'video'),
  ('seedance-2-5-hd:12s:4k-ref', 4650, true, 'video'),
  ('seedance-2-5-hd:13s:4k-ref', 5040, true, 'video'),
  ('seedance-2-5-hd:14s:4k-ref', 5430, true, 'video'),
  ('seedance-2-5-hd:15s:4k-ref', 5820, true, 'video'),
  ('seedance-2-5-hd:16s:4k-ref', 6200, true, 'video'),
  ('seedance-2-5-hd:17s:4k-ref', 6590, true, 'video'),
  ('seedance-2-5-hd:18s:4k-ref', 6980, true, 'video'),
  ('seedance-2-5-hd:19s:4k-ref', 7370, true, 'video'),
  ('seedance-2-5-hd:20s:4k-ref', 7750, true, 'video'),
  ('seedance-2-5-hd:21s:4k-ref', 8140, true, 'video'),
  ('seedance-2-5-hd:22s:4k-ref', 8530, true, 'video'),
  ('seedance-2-5-hd:23s:4k-ref', 8920, true, 'video'),
  ('seedance-2-5-hd:24s:4k-ref', 9300, true, 'video'),
  ('seedance-2-5-hd:25s:4k-ref', 9690, true, 'video'),
  ('seedance-2-5-hd:26s:4k-ref', 10080, true, 'video'),
  ('seedance-2-5-hd:27s:4k-ref', 10470, true, 'video'),
  ('seedance-2-5-hd:28s:4k-ref', 10850, true, 'video'),
  ('seedance-2-5-hd:29s:4k-ref', 11240, true, 'video'),
  ('seedance-2-5-hd:30s:4k-ref', 11630, true, 'video')
ON CONFLICT (model_identifier) DO NOTHING;

COMMIT;
