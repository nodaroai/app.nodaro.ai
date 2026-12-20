-- Muse Video 2.0 (KIE muse/video-2-0) — one video model id, one task model
-- for text and references alike (a start frame rides as a reference image).
-- One row per whole second 4-30 at 720p, the only resolution; the same price
-- whatever references a run carries, sound always on. Base credits = 15 ×
-- seconds. The bare id is the default render (10s 720p). Values MUST match
-- STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
-- ON CONFLICT DO NOTHING keeps any admin override.
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES
  ('muse-video-2', 150, true, 'video'),
  ('muse-video-2:4s:720p', 60, true, 'video'),
  ('muse-video-2:5s:720p', 75, true, 'video'),
  ('muse-video-2:6s:720p', 90, true, 'video'),
  ('muse-video-2:7s:720p', 105, true, 'video'),
  ('muse-video-2:8s:720p', 120, true, 'video'),
  ('muse-video-2:9s:720p', 135, true, 'video'),
  ('muse-video-2:10s:720p', 150, true, 'video'),
  ('muse-video-2:11s:720p', 165, true, 'video'),
  ('muse-video-2:12s:720p', 180, true, 'video'),
  ('muse-video-2:13s:720p', 195, true, 'video'),
  ('muse-video-2:14s:720p', 210, true, 'video'),
  ('muse-video-2:15s:720p', 225, true, 'video'),
  ('muse-video-2:16s:720p', 240, true, 'video'),
  ('muse-video-2:17s:720p', 255, true, 'video'),
  ('muse-video-2:18s:720p', 270, true, 'video'),
  ('muse-video-2:19s:720p', 285, true, 'video'),
  ('muse-video-2:20s:720p', 300, true, 'video'),
  ('muse-video-2:21s:720p', 315, true, 'video'),
  ('muse-video-2:22s:720p', 330, true, 'video'),
  ('muse-video-2:23s:720p', 345, true, 'video'),
  ('muse-video-2:24s:720p', 360, true, 'video'),
  ('muse-video-2:25s:720p', 375, true, 'video'),
  ('muse-video-2:26s:720p', 390, true, 'video'),
  ('muse-video-2:27s:720p', 405, true, 'video'),
  ('muse-video-2:28s:720p', 420, true, 'video'),
  ('muse-video-2:29s:720p', 435, true, 'video'),
  ('muse-video-2:30s:720p', 450, true, 'video')
ON CONFLICT (model_identifier) DO NOTHING;
