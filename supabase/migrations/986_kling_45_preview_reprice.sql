-- Kling 4.5 Preview reprice (decided 2026-12-23).
--
-- Base credits a second: 29.5 at 480p and 110.5 at 1080p (the 1080p rate also
-- prices a draft's 1080p finish, kling-4-5-preview-hd). Each row is its rate
-- x seconds, rounded UP to the next 10 (a per-second ladder):
--   kling-4-5-preview:{N}s:480p    3-45 s
--   kling-4-5-preview:{N}s:1080p   3-45 s
--   kling-4-5-preview-hd:{N}s      4-45 s, the 1080p row of the draft's length
-- The bare ids are the default render (5 s at 1080p). The same figures as
-- STATIC_CREDIT_COSTS (ee/billing/kling-45-preview-pricing.ts;
-- static-costs-match-migrations.test.ts).
--
-- seed_model_price moves each row only from the price migration 968 seeded
-- (its third argument): a row an admin repriced or locked since stays as it is.

INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview', 560, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd', 560, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:3s:480p', 90)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:3s:480p', 90, 70);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:3s:1080p', 340)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:3s:1080p', 340, 270);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:4s:480p', 120)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:4s:480p', 120, 90);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:4s:1080p', 450)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:4s:1080p', 450, 360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:4s', 450)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:4s', 450, 360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:5s:480p', 150)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:5s:480p', 150, 110);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:5s:1080p', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:5s:1080p', 560, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:5s', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:5s', 560, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:6s:480p', 180)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:6s:480p', 180, 140);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:6s:1080p', 670)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:6s:1080p', 670, 540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:6s', 670)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:6s', 670, 540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:7s:480p', 210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:7s:480p', 210, 160);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:7s:1080p', 780)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:7s:1080p', 780, 620);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:7s', 780)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:7s', 780, 620);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:8s:480p', 240)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:8s:480p', 240, 180);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:8s:1080p', 890)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:8s:1080p', 890, 710);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:8s', 890)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:8s', 890, 710);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:9s:480p', 270)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:9s:480p', 270, 200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:9s:1080p', 1000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:9s:1080p', 1000, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:9s', 1000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:9s', 1000, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:10s:480p', 300)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:10s:480p', 300, 220);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:10s:1080p', 1110)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:10s:1080p', 1110, 890);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:10s', 1110)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:10s', 1110, 890);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:11s:480p', 330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:11s:480p', 330, 250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:11s:1080p', 1220)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:11s:1080p', 1220, 980);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:11s', 1220)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:11s', 1220, 980);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:12s:480p', 360)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:12s:480p', 360, 270);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:12s:1080p', 1330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:12s:1080p', 1330, 1070);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:12s', 1330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:12s', 1330, 1070);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:13s:480p', 390)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:13s:480p', 390, 290);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:13s:1080p', 1440)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:13s:1080p', 1440, 1160);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:13s', 1440)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:13s', 1440, 1160);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:14s:480p', 420)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:14s:480p', 420, 310);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:14s:1080p', 1550)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:14s:1080p', 1550, 1240);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:14s', 1550)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:14s', 1550, 1240);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:15s:480p', 450)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:15s:480p', 450, 330);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:15s:1080p', 1660)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:15s:1080p', 1660, 1330);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:15s', 1660)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:15s', 1660, 1330);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:16s:480p', 480)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:16s:480p', 480, 360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:16s:1080p', 1770)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:16s:1080p', 1770, 1420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:16s', 1770)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:16s', 1770, 1420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:17s:480p', 510)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:17s:480p', 510, 380);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:17s:1080p', 1880)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:17s:1080p', 1880, 1510);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:17s', 1880)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:17s', 1880, 1510);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:18s:480p', 540)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:18s:480p', 540, 400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:18s:1080p', 1990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:18s:1080p', 1990, 1600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:18s', 1990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:18s', 1990, 1600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:19s:480p', 570)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:19s:480p', 570, 420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:19s:1080p', 2100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:19s:1080p', 2100, 1690);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:19s', 2100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:19s', 2100, 1690);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:20s:480p', 590)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:20s:480p', 590, 440);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:20s:1080p', 2210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:20s:1080p', 2210, 1770);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:20s', 2210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:20s', 2210, 1770);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:21s:480p', 620)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:21s:480p', 620, 470);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:21s:1080p', 2330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:21s:1080p', 2330, 1860);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:21s', 2330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:21s', 2330, 1860);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:22s:480p', 650)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:22s:480p', 650, 490);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:22s:1080p', 2440)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:22s:1080p', 2440, 1950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:22s', 2440)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:22s', 2440, 1950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:23s:480p', 680)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:23s:480p', 680, 510);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:23s:1080p', 2550)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:23s:1080p', 2550, 2040);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:23s', 2550)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:23s', 2550, 2040);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:24s:480p', 710)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:24s:480p', 710, 530);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:24s:1080p', 2660)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:24s:1080p', 2660, 2130);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:24s', 2660)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:24s', 2660, 2130);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:25s:480p', 740)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:25s:480p', 740, 550);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:25s:1080p', 2770)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:25s:1080p', 2770, 2220);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:25s', 2770)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:25s', 2770, 2220);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:26s:480p', 770)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:26s:480p', 770, 580);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:26s:1080p', 2880)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:26s:1080p', 2880, 2310);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:26s', 2880)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:26s', 2880, 2310);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:27s:480p', 800)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:27s:480p', 800, 600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:27s:1080p', 2990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:27s:1080p', 2990, 2390);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:27s', 2990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:27s', 2990, 2390);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:28s:480p', 830)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:28s:480p', 830, 620);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:28s:1080p', 3100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:28s:1080p', 3100, 2480);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:28s', 3100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:28s', 3100, 2480);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:29s:480p', 860)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:29s:480p', 860, 640);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:29s:1080p', 3210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:29s:1080p', 3210, 2570);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:29s', 3210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:29s', 3210, 2570);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:30s:480p', 890)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:30s:480p', 890, 660);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:30s:1080p', 3320)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:30s:1080p', 3320, 2660);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:30s', 3320)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:30s', 3320, 2660);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:31s:480p', 920)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:31s:480p', 920, 690);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:31s:1080p', 3430)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:31s:1080p', 3430, 2750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:31s', 3430)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:31s', 3430, 2750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:32s:480p', 950)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:32s:480p', 950, 710);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:32s:1080p', 3540)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:32s:1080p', 3540, 2840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:32s', 3540)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:32s', 3540, 2840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:33s:480p', 980)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:33s:480p', 980, 730);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:33s:1080p', 3650)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:33s:1080p', 3650, 2930);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:33s', 3650)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:33s', 3650, 2930);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:34s:480p', 1010)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:34s:480p', 1010, 750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:34s:1080p', 3760)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:34s:1080p', 3760, 3010);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:34s', 3760)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:34s', 3760, 3010);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:35s:480p', 1040)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:35s:480p', 1040, 770);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:35s:1080p', 3870)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:35s:1080p', 3870, 3100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:35s', 3870)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:35s', 3870, 3100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:36s:480p', 1070)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:36s:480p', 1070, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:36s:1080p', 3980)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:36s:1080p', 3980, 3190);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:36s', 3980)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:36s', 3980, 3190);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:37s:480p', 1100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:37s:480p', 1100, 820);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:37s:1080p', 4090)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:37s:1080p', 4090, 3280);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:37s', 4090)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:37s', 4090, 3280);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:38s:480p', 1130)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:38s:480p', 1130, 840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:38s:1080p', 4200)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:38s:1080p', 4200, 3370);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:38s', 4200)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:38s', 4200, 3370);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:39s:480p', 1160)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:39s:480p', 1160, 860);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:39s:1080p', 4310)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:39s:1080p', 4310, 3460);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:39s', 4310)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:39s', 4310, 3460);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:40s:480p', 1180)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:40s:480p', 1180, 880);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:40s:1080p', 4420)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:40s:1080p', 4420, 3540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:40s', 4420)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:40s', 4420, 3540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:41s:480p', 1210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:41s:480p', 1210, 910);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:41s:1080p', 4540)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:41s:1080p', 4540, 3630);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:41s', 4540)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:41s', 4540, 3630);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:42s:480p', 1240)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:42s:480p', 1240, 930);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:42s:1080p', 4650)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:42s:1080p', 4650, 3720);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:42s', 4650)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:42s', 4650, 3720);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:43s:480p', 1270)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:43s:480p', 1270, 950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:43s:1080p', 4760)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:43s:1080p', 4760, 3810);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:43s', 4760)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:43s', 4760, 3810);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:44s:480p', 1300)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:44s:480p', 1300, 970);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:44s:1080p', 4870)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:44s:1080p', 4870, 3900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:44s', 4870)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:44s', 4870, 3900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:45s:480p', 1330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:45s:480p', 1330, 990);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview:45s:1080p', 4980)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview:45s:1080p', 4980, 3990);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('kling-4-5-preview-hd:45s', 4980)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('kling-4-5-preview-hd:45s', 4980, 3990);
