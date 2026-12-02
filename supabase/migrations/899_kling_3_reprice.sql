-- Kling 3.0 (KIE kling-3.0/video) reprice to KIE's current rates, priced per
-- second at each mode. KIE cr/s (kie.ai/kling-3-0, read 2026-12-02; a 5 s
-- 1080p run without audio billed 101): std (720p) 15.1 without audio / 22.7
-- with it, pro (1080p) 20.2 / 30.2, 4K 75.5 either way. Base credits = KIE
-- cr/s x seconds x 2.5, rounded up to the next 10.
--
-- The new ids are one row per second across 3-15 s at each mode, each with an
-- `:audio` twin: kling-3.0:<N>s:<720p|1080p|4k>[:audio]. They replace the
-- 5 / 10 / 15 s tiers (kling-3.0:<5|10|15>s[:audio]), which priced every mode
-- at 1080p and rounded each length up to the next tier. Nothing builds those
-- ids any more, so their rows are removed (the code that ran before this
-- release still prices them from STATIC_CREDIT_COSTS until it is replaced).
--
-- The bare id is the default render (5 s 1080p with audio): one plain UPDATE,
-- credit_cost only, never is_enabled (whether the model is offered is an
-- admin's switch at /admin/models).
-- Values MUST match STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).

UPDATE model_pricing SET credit_cost = 380 WHERE model_identifier = 'kling-3.0';

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('kling-3.0:3s:720p', 120, true, 'video'),
  ('kling-3.0:4s:720p', 160, true, 'video'),
  ('kling-3.0:5s:720p', 190, true, 'video'),
  ('kling-3.0:6s:720p', 230, true, 'video'),
  ('kling-3.0:7s:720p', 270, true, 'video'),
  ('kling-3.0:8s:720p', 310, true, 'video'),
  ('kling-3.0:9s:720p', 340, true, 'video'),
  ('kling-3.0:10s:720p', 380, true, 'video'),
  ('kling-3.0:11s:720p', 420, true, 'video'),
  ('kling-3.0:12s:720p', 460, true, 'video'),
  ('kling-3.0:13s:720p', 500, true, 'video'),
  ('kling-3.0:14s:720p', 530, true, 'video'),
  ('kling-3.0:15s:720p', 570, true, 'video'),
  ('kling-3.0:3s:720p:audio', 180, true, 'video'),
  ('kling-3.0:4s:720p:audio', 230, true, 'video'),
  ('kling-3.0:5s:720p:audio', 290, true, 'video'),
  ('kling-3.0:6s:720p:audio', 350, true, 'video'),
  ('kling-3.0:7s:720p:audio', 400, true, 'video'),
  ('kling-3.0:8s:720p:audio', 460, true, 'video'),
  ('kling-3.0:9s:720p:audio', 520, true, 'video'),
  ('kling-3.0:10s:720p:audio', 570, true, 'video'),
  ('kling-3.0:11s:720p:audio', 630, true, 'video'),
  ('kling-3.0:12s:720p:audio', 690, true, 'video'),
  ('kling-3.0:13s:720p:audio', 740, true, 'video'),
  ('kling-3.0:14s:720p:audio', 800, true, 'video'),
  ('kling-3.0:15s:720p:audio', 860, true, 'video'),
  ('kling-3.0:3s:1080p', 160, true, 'video'),
  ('kling-3.0:4s:1080p', 210, true, 'video'),
  ('kling-3.0:5s:1080p', 260, true, 'video'),
  ('kling-3.0:6s:1080p', 310, true, 'video'),
  ('kling-3.0:7s:1080p', 360, true, 'video'),
  ('kling-3.0:8s:1080p', 410, true, 'video'),
  ('kling-3.0:9s:1080p', 460, true, 'video'),
  ('kling-3.0:10s:1080p', 510, true, 'video'),
  ('kling-3.0:11s:1080p', 560, true, 'video'),
  ('kling-3.0:12s:1080p', 610, true, 'video'),
  ('kling-3.0:13s:1080p', 660, true, 'video'),
  ('kling-3.0:14s:1080p', 710, true, 'video'),
  ('kling-3.0:15s:1080p', 760, true, 'video'),
  ('kling-3.0:3s:1080p:audio', 230, true, 'video'),
  ('kling-3.0:4s:1080p:audio', 310, true, 'video'),
  ('kling-3.0:5s:1080p:audio', 380, true, 'video'),
  ('kling-3.0:6s:1080p:audio', 460, true, 'video'),
  ('kling-3.0:7s:1080p:audio', 530, true, 'video'),
  ('kling-3.0:8s:1080p:audio', 610, true, 'video'),
  ('kling-3.0:9s:1080p:audio', 680, true, 'video'),
  ('kling-3.0:10s:1080p:audio', 760, true, 'video'),
  ('kling-3.0:11s:1080p:audio', 840, true, 'video'),
  ('kling-3.0:12s:1080p:audio', 910, true, 'video'),
  ('kling-3.0:13s:1080p:audio', 990, true, 'video'),
  ('kling-3.0:14s:1080p:audio', 1060, true, 'video'),
  ('kling-3.0:15s:1080p:audio', 1140, true, 'video'),
  ('kling-3.0:3s:4k', 570, true, 'video'),
  ('kling-3.0:4s:4k', 760, true, 'video'),
  ('kling-3.0:5s:4k', 950, true, 'video'),
  ('kling-3.0:6s:4k', 1140, true, 'video'),
  ('kling-3.0:7s:4k', 1330, true, 'video'),
  ('kling-3.0:8s:4k', 1510, true, 'video'),
  ('kling-3.0:9s:4k', 1700, true, 'video'),
  ('kling-3.0:10s:4k', 1890, true, 'video'),
  ('kling-3.0:11s:4k', 2080, true, 'video'),
  ('kling-3.0:12s:4k', 2270, true, 'video'),
  ('kling-3.0:13s:4k', 2460, true, 'video'),
  ('kling-3.0:14s:4k', 2650, true, 'video'),
  ('kling-3.0:15s:4k', 2840, true, 'video'),
  ('kling-3.0:3s:4k:audio', 570, true, 'video'),
  ('kling-3.0:4s:4k:audio', 760, true, 'video'),
  ('kling-3.0:5s:4k:audio', 950, true, 'video'),
  ('kling-3.0:6s:4k:audio', 1140, true, 'video'),
  ('kling-3.0:7s:4k:audio', 1330, true, 'video'),
  ('kling-3.0:8s:4k:audio', 1510, true, 'video'),
  ('kling-3.0:9s:4k:audio', 1700, true, 'video'),
  ('kling-3.0:10s:4k:audio', 1890, true, 'video'),
  ('kling-3.0:11s:4k:audio', 2080, true, 'video'),
  ('kling-3.0:12s:4k:audio', 2270, true, 'video'),
  ('kling-3.0:13s:4k:audio', 2460, true, 'video'),
  ('kling-3.0:14s:4k:audio', 2650, true, 'video'),
  ('kling-3.0:15s:4k:audio', 2840, true, 'video')
ON CONFLICT (model_identifier) DO NOTHING;

DELETE FROM public.model_pricing WHERE model_identifier IN (
  'kling-3.0:5s', 'kling-3.0:10s', 'kling-3.0:15s',
  'kling-3.0:5s:audio', 'kling-3.0:10s:audio', 'kling-3.0:15s:audio'
);
