-- HappyWan and HappyWan Prime reprice (decided 2026-12-10).
--
-- Per-second rates at 480p / 720p / 1080p:
--   happywan        26.6 / 55.6 / 125
--   happywan-prime  49.8 / 103.6 / 233
--   happywan-prime-ref-video (Prime's reference-video seconds)
--                   29.88 / 62.16 / 139.8
-- Each row is rate x seconds, rounded UP to a whole credit; the bare ids are
-- the default render (5s at 720p). The same figures as STATIC_CREDIT_COSTS
-- (static-costs-match-migrations.test.ts).
--
-- seed_model_price moves each row only from the price migration 934 seeded
-- (its third argument): a row an admin repriced or locked since stays as it is.

INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime', 518)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime', 518, 350);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan', 278)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan', 278, 250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:2s:480p', 54)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:2s:480p', 54, 50);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:3s:480p', 80)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:3s:480p', 80, 75);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:4s:480p', 107)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:4s:480p', 107, 100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:5s:480p', 133)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:5s:480p', 133, 125);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:6s:480p', 160)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:6s:480p', 160, 150);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:7s:480p', 187)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:7s:480p', 187, 175);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:8s:480p', 213)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:8s:480p', 213, 200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:9s:480p', 240)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:9s:480p', 240, 225);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:10s:480p', 266)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:10s:480p', 266, 250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:11s:480p', 293)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:11s:480p', 293, 275);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:12s:480p', 320)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:12s:480p', 320, 300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:13s:480p', 346)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:13s:480p', 346, 325);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:14s:480p', 373)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:14s:480p', 373, 350);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:15s:480p', 399)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:15s:480p', 399, 375);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:16s:480p', 426)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:16s:480p', 426, 400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:17s:480p', 453)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:17s:480p', 453, 425);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:18s:480p', 479)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:18s:480p', 479, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:19s:480p', 506)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:19s:480p', 506, 475);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:20s:480p', 532)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:20s:480p', 532, 500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:21s:480p', 559)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:21s:480p', 559, 525);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:22s:480p', 586)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:22s:480p', 586, 550);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:23s:480p', 612)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:23s:480p', 612, 575);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:24s:480p', 639)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:24s:480p', 639, 600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:25s:480p', 665)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:25s:480p', 665, 625);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:26s:480p', 692)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:26s:480p', 692, 650);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:27s:480p', 719)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:27s:480p', 719, 675);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:28s:480p', 745)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:28s:480p', 745, 700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:29s:480p', 772)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:29s:480p', 772, 725);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:30s:480p', 798)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:30s:480p', 798, 750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:31s:480p', 825)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:31s:480p', 825, 775);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:32s:480p', 852)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:32s:480p', 852, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:33s:480p', 878)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:33s:480p', 878, 825);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:34s:480p', 905)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:34s:480p', 905, 850);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:35s:480p', 931)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:35s:480p', 931, 875);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:36s:480p', 958)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:36s:480p', 958, 900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:37s:480p', 985)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:37s:480p', 985, 925);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:38s:480p', 1011)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:38s:480p', 1011, 950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:39s:480p', 1038)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:39s:480p', 1038, 975);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:40s:480p', 1064)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:40s:480p', 1064, 1000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:41s:480p', 1091)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:41s:480p', 1091, 1025);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:42s:480p', 1118)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:42s:480p', 1118, 1050);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:43s:480p', 1144)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:43s:480p', 1144, 1075);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:44s:480p', 1171)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:44s:480p', 1171, 1100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:45s:480p', 1197)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:45s:480p', 1197, 1125);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:2s:720p', 112)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:2s:720p', 112, 100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:3s:720p', 167)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:3s:720p', 167, 150);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:4s:720p', 223)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:4s:720p', 223, 200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:5s:720p', 278)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:5s:720p', 278, 250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:6s:720p', 334)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:6s:720p', 334, 300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:7s:720p', 390)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:7s:720p', 390, 350);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:8s:720p', 445)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:8s:720p', 445, 400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:9s:720p', 501)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:9s:720p', 501, 450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:10s:720p', 556)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:10s:720p', 556, 500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:11s:720p', 612)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:11s:720p', 612, 550);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:12s:720p', 668)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:12s:720p', 668, 600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:13s:720p', 723)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:13s:720p', 723, 650);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:14s:720p', 779)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:14s:720p', 779, 700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:15s:720p', 834)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:15s:720p', 834, 750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:16s:720p', 890)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:16s:720p', 890, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:17s:720p', 946)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:17s:720p', 946, 850);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:18s:720p', 1001)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:18s:720p', 1001, 900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:19s:720p', 1057)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:19s:720p', 1057, 950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:20s:720p', 1112)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:20s:720p', 1112, 1000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:21s:720p', 1168)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:21s:720p', 1168, 1050);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:22s:720p', 1224)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:22s:720p', 1224, 1100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:23s:720p', 1279)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:23s:720p', 1279, 1150);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:24s:720p', 1335)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:24s:720p', 1335, 1200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:25s:720p', 1390)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:25s:720p', 1390, 1250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:26s:720p', 1446)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:26s:720p', 1446, 1300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:27s:720p', 1502)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:27s:720p', 1502, 1350);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:28s:720p', 1557)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:28s:720p', 1557, 1400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:29s:720p', 1613)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:29s:720p', 1613, 1450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:30s:720p', 1668)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:30s:720p', 1668, 1500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:31s:720p', 1724)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:31s:720p', 1724, 1550);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:32s:720p', 1780)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:32s:720p', 1780, 1600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:33s:720p', 1835)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:33s:720p', 1835, 1650);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:34s:720p', 1891)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:34s:720p', 1891, 1700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:35s:720p', 1946)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:35s:720p', 1946, 1750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:36s:720p', 2002)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:36s:720p', 2002, 1800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:37s:720p', 2058)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:37s:720p', 2058, 1850);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:38s:720p', 2113)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:38s:720p', 2113, 1900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:39s:720p', 2169)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:39s:720p', 2169, 1950);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:40s:720p', 2224)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:40s:720p', 2224, 2000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:41s:720p', 2280)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:41s:720p', 2280, 2050);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:42s:720p', 2336)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:42s:720p', 2336, 2100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:43s:720p', 2391)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:43s:720p', 2391, 2150);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:44s:720p', 2447)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:44s:720p', 2447, 2200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:45s:720p', 2502)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:45s:720p', 2502, 2250);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:2s:1080p', 250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:2s:1080p', 250, 200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:3s:1080p', 375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:3s:1080p', 375, 300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:4s:1080p', 500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:4s:1080p', 500, 400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:5s:1080p', 625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:5s:1080p', 625, 500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:6s:1080p', 750)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:6s:1080p', 750, 600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:7s:1080p', 875)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:7s:1080p', 875, 700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:8s:1080p', 1000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:8s:1080p', 1000, 800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:9s:1080p', 1125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:9s:1080p', 1125, 900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:10s:1080p', 1250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:10s:1080p', 1250, 1000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:11s:1080p', 1375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:11s:1080p', 1375, 1100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:12s:1080p', 1500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:12s:1080p', 1500, 1200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:13s:1080p', 1625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:13s:1080p', 1625, 1300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:14s:1080p', 1750)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:14s:1080p', 1750, 1400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:15s:1080p', 1875)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:15s:1080p', 1875, 1500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:16s:1080p', 2000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:16s:1080p', 2000, 1600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:17s:1080p', 2125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:17s:1080p', 2125, 1700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:18s:1080p', 2250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:18s:1080p', 2250, 1800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:19s:1080p', 2375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:19s:1080p', 2375, 1900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:20s:1080p', 2500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:20s:1080p', 2500, 2000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:21s:1080p', 2625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:21s:1080p', 2625, 2100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:22s:1080p', 2750)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:22s:1080p', 2750, 2200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:23s:1080p', 2875)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:23s:1080p', 2875, 2300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:24s:1080p', 3000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:24s:1080p', 3000, 2400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:25s:1080p', 3125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:25s:1080p', 3125, 2500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:26s:1080p', 3250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:26s:1080p', 3250, 2600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:27s:1080p', 3375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:27s:1080p', 3375, 2700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:28s:1080p', 3500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:28s:1080p', 3500, 2800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:29s:1080p', 3625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:29s:1080p', 3625, 2900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:30s:1080p', 3750)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:30s:1080p', 3750, 3000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:31s:1080p', 3875)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:31s:1080p', 3875, 3100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:32s:1080p', 4000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:32s:1080p', 4000, 3200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:33s:1080p', 4125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:33s:1080p', 4125, 3300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:34s:1080p', 4250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:34s:1080p', 4250, 3400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:35s:1080p', 4375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:35s:1080p', 4375, 3500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:36s:1080p', 4500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:36s:1080p', 4500, 3600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:37s:1080p', 4625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:37s:1080p', 4625, 3700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:38s:1080p', 4750)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:38s:1080p', 4750, 3800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:39s:1080p', 4875)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:39s:1080p', 4875, 3900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:40s:1080p', 5000)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:40s:1080p', 5000, 4000);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:41s:1080p', 5125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:41s:1080p', 5125, 4100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:42s:1080p', 5250)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:42s:1080p', 5250, 4200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:43s:1080p', 5375)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:43s:1080p', 5375, 4300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:44s:1080p', 5500)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:44s:1080p', 5500, 4400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan:45s:1080p', 5625)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan:45s:1080p', 5625, 4500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:2s:480p', 100)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:2s:480p', 100, 68);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:3s:480p', 150)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:3s:480p', 150, 102);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:4s:480p', 200)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:4s:480p', 200, 136);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:5s:480p', 249)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:5s:480p', 249, 170);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:6s:480p', 299)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:6s:480p', 299, 204);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:7s:480p', 349)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:7s:480p', 349, 238);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:8s:480p', 399)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:8s:480p', 399, 272);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:9s:480p', 449)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:9s:480p', 449, 306);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:10s:480p', 498)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:10s:480p', 498, 340);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:11s:480p', 548)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:11s:480p', 548, 374);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:12s:480p', 598)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:12s:480p', 598, 408);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:13s:480p', 648)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:13s:480p', 648, 442);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:14s:480p', 698)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:14s:480p', 698, 476);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:15s:480p', 747)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:15s:480p', 747, 510);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:16s:480p', 797)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:16s:480p', 797, 544);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:17s:480p', 847)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:17s:480p', 847, 578);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:18s:480p', 897)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:18s:480p', 897, 612);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:19s:480p', 947)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:19s:480p', 947, 646);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:20s:480p', 996)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:20s:480p', 996, 680);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:21s:480p', 1046)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:21s:480p', 1046, 714);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:22s:480p', 1096)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:22s:480p', 1096, 748);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:23s:480p', 1146)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:23s:480p', 1146, 782);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:24s:480p', 1196)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:24s:480p', 1196, 816);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:25s:480p', 1245)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:25s:480p', 1245, 850);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:26s:480p', 1295)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:26s:480p', 1295, 884);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:27s:480p', 1345)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:27s:480p', 1345, 918);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:28s:480p', 1395)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:28s:480p', 1395, 952);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:29s:480p', 1445)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:29s:480p', 1445, 986);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:30s:480p', 1494)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:30s:480p', 1494, 1020);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:31s:480p', 1544)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:31s:480p', 1544, 1054);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:32s:480p', 1594)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:32s:480p', 1594, 1088);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:33s:480p', 1644)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:33s:480p', 1644, 1122);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:34s:480p', 1694)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:34s:480p', 1694, 1156);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:35s:480p', 1743)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:35s:480p', 1743, 1190);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:36s:480p', 1793)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:36s:480p', 1793, 1224);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:37s:480p', 1843)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:37s:480p', 1843, 1258);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:38s:480p', 1893)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:38s:480p', 1893, 1292);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:39s:480p', 1943)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:39s:480p', 1943, 1326);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:40s:480p', 1992)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:40s:480p', 1992, 1360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:41s:480p', 2042)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:41s:480p', 2042, 1394);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:42s:480p', 2092)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:42s:480p', 2092, 1428);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:43s:480p', 2142)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:43s:480p', 2142, 1462);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:44s:480p', 2192)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:44s:480p', 2192, 1496);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:45s:480p', 2241)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:45s:480p', 2241, 1530);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:2s:720p', 208)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:2s:720p', 208, 140);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:3s:720p', 311)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:3s:720p', 311, 210);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:4s:720p', 415)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:4s:720p', 415, 280);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:5s:720p', 518)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:5s:720p', 518, 350);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:6s:720p', 622)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:6s:720p', 622, 420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:7s:720p', 726)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:7s:720p', 726, 490);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:8s:720p', 829)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:8s:720p', 829, 560);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:9s:720p', 933)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:9s:720p', 933, 630);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:10s:720p', 1036)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:10s:720p', 1036, 700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:11s:720p', 1140)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:11s:720p', 1140, 770);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:12s:720p', 1244)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:12s:720p', 1244, 840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:13s:720p', 1347)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:13s:720p', 1347, 910);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:14s:720p', 1451)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:14s:720p', 1451, 980);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:15s:720p', 1554)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:15s:720p', 1554, 1050);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:16s:720p', 1658)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:16s:720p', 1658, 1120);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:17s:720p', 1762)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:17s:720p', 1762, 1190);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:18s:720p', 1865)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:18s:720p', 1865, 1260);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:19s:720p', 1969)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:19s:720p', 1969, 1330);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:20s:720p', 2072)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:20s:720p', 2072, 1400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:21s:720p', 2176)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:21s:720p', 2176, 1470);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:22s:720p', 2280)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:22s:720p', 2280, 1540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:23s:720p', 2383)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:23s:720p', 2383, 1610);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:24s:720p', 2487)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:24s:720p', 2487, 1680);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:25s:720p', 2590)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:25s:720p', 2590, 1750);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:26s:720p', 2694)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:26s:720p', 2694, 1820);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:27s:720p', 2798)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:27s:720p', 2798, 1890);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:28s:720p', 2901)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:28s:720p', 2901, 1960);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:29s:720p', 3005)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:29s:720p', 3005, 2030);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:30s:720p', 3108)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:30s:720p', 3108, 2100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:31s:720p', 3212)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:31s:720p', 3212, 2170);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:32s:720p', 3316)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:32s:720p', 3316, 2240);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:33s:720p', 3419)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:33s:720p', 3419, 2310);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:34s:720p', 3523)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:34s:720p', 3523, 2380);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:35s:720p', 3626)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:35s:720p', 3626, 2450);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:36s:720p', 3730)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:36s:720p', 3730, 2520);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:37s:720p', 3834)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:37s:720p', 3834, 2590);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:38s:720p', 3937)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:38s:720p', 3937, 2660);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:39s:720p', 4041)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:39s:720p', 4041, 2730);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:40s:720p', 4144)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:40s:720p', 4144, 2800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:41s:720p', 4248)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:41s:720p', 4248, 2870);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:42s:720p', 4352)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:42s:720p', 4352, 2940);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:43s:720p', 4455)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:43s:720p', 4455, 3010);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:44s:720p', 4559)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:44s:720p', 4559, 3080);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:45s:720p', 4662)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:45s:720p', 4662, 3150);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:2s:1080p', 466)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:2s:1080p', 466, 280);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:3s:1080p', 699)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:3s:1080p', 699, 420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:4s:1080p', 932)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:4s:1080p', 932, 560);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:5s:1080p', 1165)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:5s:1080p', 1165, 700);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:6s:1080p', 1398)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:6s:1080p', 1398, 840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:7s:1080p', 1631)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:7s:1080p', 1631, 980);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:8s:1080p', 1864)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:8s:1080p', 1864, 1120);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:9s:1080p', 2097)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:9s:1080p', 2097, 1260);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:10s:1080p', 2330)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:10s:1080p', 2330, 1400);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:11s:1080p', 2563)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:11s:1080p', 2563, 1540);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:12s:1080p', 2796)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:12s:1080p', 2796, 1680);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:13s:1080p', 3029)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:13s:1080p', 3029, 1820);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:14s:1080p', 3262)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:14s:1080p', 3262, 1960);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:15s:1080p', 3495)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:15s:1080p', 3495, 2100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:16s:1080p', 3728)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:16s:1080p', 3728, 2240);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:17s:1080p', 3961)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:17s:1080p', 3961, 2380);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:18s:1080p', 4194)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:18s:1080p', 4194, 2520);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:19s:1080p', 4427)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:19s:1080p', 4427, 2660);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:20s:1080p', 4660)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:20s:1080p', 4660, 2800);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:21s:1080p', 4893)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:21s:1080p', 4893, 2940);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:22s:1080p', 5126)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:22s:1080p', 5126, 3080);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:23s:1080p', 5359)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:23s:1080p', 5359, 3220);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:24s:1080p', 5592)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:24s:1080p', 5592, 3360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:25s:1080p', 5825)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:25s:1080p', 5825, 3500);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:26s:1080p', 6058)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:26s:1080p', 6058, 3640);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:27s:1080p', 6291)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:27s:1080p', 6291, 3780);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:28s:1080p', 6524)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:28s:1080p', 6524, 3920);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:29s:1080p', 6757)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:29s:1080p', 6757, 4060);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:30s:1080p', 6990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:30s:1080p', 6990, 4200);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:31s:1080p', 7223)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:31s:1080p', 7223, 4340);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:32s:1080p', 7456)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:32s:1080p', 7456, 4480);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:33s:1080p', 7689)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:33s:1080p', 7689, 4620);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:34s:1080p', 7922)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:34s:1080p', 7922, 4760);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:35s:1080p', 8155)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:35s:1080p', 8155, 4900);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:36s:1080p', 8388)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:36s:1080p', 8388, 5040);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:37s:1080p', 8621)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:37s:1080p', 8621, 5180);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:38s:1080p', 8854)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:38s:1080p', 8854, 5320);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:39s:1080p', 9087)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:39s:1080p', 9087, 5460);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:40s:1080p', 9320)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:40s:1080p', 9320, 5600);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:41s:1080p', 9553)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:41s:1080p', 9553, 5740);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:42s:1080p', 9786)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:42s:1080p', 9786, 5880);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:43s:1080p', 10019)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:43s:1080p', 10019, 6020);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:44s:1080p', 10252)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:44s:1080p', 10252, 6160);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime:45s:1080p', 10485)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime:45s:1080p', 10485, 6300);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:2s:480p', 60)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:2s:480p', 60, 41);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:3s:480p', 90)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:3s:480p', 90, 62);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:4s:480p', 120)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:4s:480p', 120, 82);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:5s:480p', 150)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:5s:480p', 150, 102);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:6s:480p', 180)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:6s:480p', 180, 123);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:7s:480p', 210)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:7s:480p', 210, 143);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:8s:480p', 240)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:8s:480p', 240, 164);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:9s:480p', 269)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:9s:480p', 269, 184);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:10s:480p', 299)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:10s:480p', 299, 204);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:11s:480p', 329)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:11s:480p', 329, 225);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:12s:480p', 359)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:12s:480p', 359, 245);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:13s:480p', 389)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:13s:480p', 389, 266);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:14s:480p', 419)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:14s:480p', 419, 286);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:15s:480p', 449)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:15s:480p', 449, 306);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:16s:480p', 479)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:16s:480p', 479, 327);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:17s:480p', 508)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:17s:480p', 508, 347);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:18s:480p', 538)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:18s:480p', 538, 368);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:19s:480p', 568)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:19s:480p', 568, 388);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:20s:480p', 598)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:20s:480p', 598, 408);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:21s:480p', 628)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:21s:480p', 628, 429);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:22s:480p', 658)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:22s:480p', 658, 449);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:23s:480p', 688)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:23s:480p', 688, 470);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:24s:480p', 718)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:24s:480p', 718, 490);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:25s:480p', 747)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:25s:480p', 747, 510);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:26s:480p', 777)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:26s:480p', 777, 531);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:27s:480p', 807)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:27s:480p', 807, 551);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:28s:480p', 837)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:28s:480p', 837, 572);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:29s:480p', 867)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:29s:480p', 867, 592);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:30s:480p', 897)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:30s:480p', 897, 612);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:31s:480p', 927)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:31s:480p', 927, 633);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:32s:480p', 957)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:32s:480p', 957, 653);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:33s:480p', 987)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:33s:480p', 987, 674);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:34s:480p', 1016)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:34s:480p', 1016, 694);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:35s:480p', 1046)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:35s:480p', 1046, 714);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:36s:480p', 1076)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:36s:480p', 1076, 735);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:37s:480p', 1106)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:37s:480p', 1106, 755);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:38s:480p', 1136)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:38s:480p', 1136, 776);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:39s:480p', 1166)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:39s:480p', 1166, 796);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:40s:480p', 1196)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:40s:480p', 1196, 816);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:41s:480p', 1226)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:41s:480p', 1226, 837);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:42s:480p', 1255)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:42s:480p', 1255, 857);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:43s:480p', 1285)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:43s:480p', 1285, 878);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:44s:480p', 1315)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:44s:480p', 1315, 898);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:45s:480p', 1345)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:45s:480p', 1345, 918);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:2s:720p', 125)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:2s:720p', 125, 84);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:3s:720p', 187)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:3s:720p', 187, 126);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:4s:720p', 249)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:4s:720p', 249, 168);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:5s:720p', 311)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:5s:720p', 311, 210);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:6s:720p', 373)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:6s:720p', 373, 252);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:7s:720p', 436)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:7s:720p', 436, 294);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:8s:720p', 498)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:8s:720p', 498, 336);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:9s:720p', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:9s:720p', 560, 378);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:10s:720p', 622)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:10s:720p', 622, 420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:11s:720p', 684)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:11s:720p', 684, 462);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:12s:720p', 746)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:12s:720p', 746, 504);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:13s:720p', 809)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:13s:720p', 809, 546);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:14s:720p', 871)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:14s:720p', 871, 588);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:15s:720p', 933)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:15s:720p', 933, 630);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:16s:720p', 995)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:16s:720p', 995, 672);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:17s:720p', 1057)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:17s:720p', 1057, 714);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:18s:720p', 1119)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:18s:720p', 1119, 756);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:19s:720p', 1182)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:19s:720p', 1182, 798);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:20s:720p', 1244)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:20s:720p', 1244, 840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:21s:720p', 1306)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:21s:720p', 1306, 882);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:22s:720p', 1368)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:22s:720p', 1368, 924);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:23s:720p', 1430)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:23s:720p', 1430, 966);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:24s:720p', 1492)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:24s:720p', 1492, 1008);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:25s:720p', 1554)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:25s:720p', 1554, 1050);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:26s:720p', 1617)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:26s:720p', 1617, 1092);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:27s:720p', 1679)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:27s:720p', 1679, 1134);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:28s:720p', 1741)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:28s:720p', 1741, 1176);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:29s:720p', 1803)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:29s:720p', 1803, 1218);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:30s:720p', 1865)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:30s:720p', 1865, 1260);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:31s:720p', 1927)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:31s:720p', 1927, 1302);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:32s:720p', 1990)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:32s:720p', 1990, 1344);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:33s:720p', 2052)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:33s:720p', 2052, 1386);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:34s:720p', 2114)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:34s:720p', 2114, 1428);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:35s:720p', 2176)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:35s:720p', 2176, 1470);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:36s:720p', 2238)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:36s:720p', 2238, 1512);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:37s:720p', 2300)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:37s:720p', 2300, 1554);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:38s:720p', 2363)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:38s:720p', 2363, 1596);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:39s:720p', 2425)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:39s:720p', 2425, 1638);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:40s:720p', 2487)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:40s:720p', 2487, 1680);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:41s:720p', 2549)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:41s:720p', 2549, 1722);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:42s:720p', 2611)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:42s:720p', 2611, 1764);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:43s:720p', 2673)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:43s:720p', 2673, 1806);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:44s:720p', 2736)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:44s:720p', 2736, 1848);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:45s:720p', 2798)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:45s:720p', 2798, 1890);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:2s:1080p', 280)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:2s:1080p', 280, 168);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:3s:1080p', 420)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:3s:1080p', 420, 252);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:4s:1080p', 560)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:4s:1080p', 560, 336);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:5s:1080p', 699)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:5s:1080p', 699, 420);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:6s:1080p', 839)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:6s:1080p', 839, 504);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:7s:1080p', 979)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:7s:1080p', 979, 588);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:8s:1080p', 1119)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:8s:1080p', 1119, 672);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:9s:1080p', 1259)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:9s:1080p', 1259, 756);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:10s:1080p', 1398)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:10s:1080p', 1398, 840);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:11s:1080p', 1538)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:11s:1080p', 1538, 924);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:12s:1080p', 1678)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:12s:1080p', 1678, 1008);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:13s:1080p', 1818)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:13s:1080p', 1818, 1092);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:14s:1080p', 1958)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:14s:1080p', 1958, 1176);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:15s:1080p', 2097)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:15s:1080p', 2097, 1260);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:16s:1080p', 2237)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:16s:1080p', 2237, 1344);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:17s:1080p', 2377)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:17s:1080p', 2377, 1428);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:18s:1080p', 2517)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:18s:1080p', 2517, 1512);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:19s:1080p', 2657)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:19s:1080p', 2657, 1596);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:20s:1080p', 2796)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:20s:1080p', 2796, 1680);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:21s:1080p', 2936)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:21s:1080p', 2936, 1764);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:22s:1080p', 3076)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:22s:1080p', 3076, 1848);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:23s:1080p', 3216)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:23s:1080p', 3216, 1932);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:24s:1080p', 3356)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:24s:1080p', 3356, 2016);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:25s:1080p', 3495)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:25s:1080p', 3495, 2100);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:26s:1080p', 3635)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:26s:1080p', 3635, 2184);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:27s:1080p', 3775)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:27s:1080p', 3775, 2268);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:28s:1080p', 3915)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:28s:1080p', 3915, 2352);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:29s:1080p', 4055)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:29s:1080p', 4055, 2436);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:30s:1080p', 4194)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:30s:1080p', 4194, 2520);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:31s:1080p', 4334)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:31s:1080p', 4334, 2604);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:32s:1080p', 4474)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:32s:1080p', 4474, 2688);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:33s:1080p', 4614)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:33s:1080p', 4614, 2772);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:34s:1080p', 4754)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:34s:1080p', 4754, 2856);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:35s:1080p', 4893)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:35s:1080p', 4893, 2940);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:36s:1080p', 5033)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:36s:1080p', 5033, 3024);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:37s:1080p', 5173)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:37s:1080p', 5173, 3108);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:38s:1080p', 5313)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:38s:1080p', 5313, 3192);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:39s:1080p', 5453)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:39s:1080p', 5453, 3276);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:40s:1080p', 5592)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:40s:1080p', 5592, 3360);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:41s:1080p', 5732)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:41s:1080p', 5732, 3444);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:42s:1080p', 5872)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:42s:1080p', 5872, 3528);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:43s:1080p', 6012)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:43s:1080p', 6012, 3612);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:44s:1080p', 6152)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:44s:1080p', 6152, 3696);
INSERT INTO model_pricing (model_identifier, credit_cost) VALUES ('happywan-prime-ref-video:45s:1080p', 6291)
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('happywan-prime-ref-video:45s:1080p', 6291, 3780);
