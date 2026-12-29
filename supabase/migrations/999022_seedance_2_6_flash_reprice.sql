-- Seedance 2.6 Flash and Seedance 2.6 Flash Extend cost less (decided 2026-12-27).
--
-- The same rule as before at lower rates: one row per second, 4-30s, seconds x
-- 34.715 base credits at 720p and x 69.8 at 1080p (43.15 and 86.5 before),
-- rounded UP. A run with a reference video, and an extend, are priced per
-- exact second on rows of 2,000 seconds: 41,360 at 720p and 83,090 at 1080p
-- (51,409 and 102,970 before), so 20.68 and 41.545 credits a second; each
-- `<N>s:<res>-ref` run id is ceil(N x that rate). The bare id is the default
-- render (8s 720p). The same figures as STATIC_CREDIT_COSTS
-- (static-costs-match-migrations.test.ts).
--
-- seed_model_price moves each row only from the price migration 984 seeded
-- (its third argument): a row an admin repriced or locked since stays as it is.

SELECT public.seed_model_price('seedance-2-6-flash', 278, 346);
SELECT public.seed_model_price('seedance-2-6-flash:4s:720p', 139, 173);
SELECT public.seed_model_price('seedance-2-6-flash:5s:720p', 174, 216);
SELECT public.seed_model_price('seedance-2-6-flash:6s:720p', 209, 259);
SELECT public.seed_model_price('seedance-2-6-flash:7s:720p', 244, 303);
SELECT public.seed_model_price('seedance-2-6-flash:8s:720p', 278, 346);
SELECT public.seed_model_price('seedance-2-6-flash:9s:720p', 313, 389);
SELECT public.seed_model_price('seedance-2-6-flash:10s:720p', 348, 432);
SELECT public.seed_model_price('seedance-2-6-flash:11s:720p', 382, 475);
SELECT public.seed_model_price('seedance-2-6-flash:12s:720p', 417, 518);
SELECT public.seed_model_price('seedance-2-6-flash:13s:720p', 452, 561);
SELECT public.seed_model_price('seedance-2-6-flash:14s:720p', 487, 605);
SELECT public.seed_model_price('seedance-2-6-flash:15s:720p', 521, 648);
SELECT public.seed_model_price('seedance-2-6-flash:16s:720p', 556, 691);
SELECT public.seed_model_price('seedance-2-6-flash:17s:720p', 591, 734);
SELECT public.seed_model_price('seedance-2-6-flash:18s:720p', 625, 777);
SELECT public.seed_model_price('seedance-2-6-flash:19s:720p', 660, 820);
SELECT public.seed_model_price('seedance-2-6-flash:20s:720p', 695, 863);
SELECT public.seed_model_price('seedance-2-6-flash:21s:720p', 730, 907);
SELECT public.seed_model_price('seedance-2-6-flash:22s:720p', 764, 950);
SELECT public.seed_model_price('seedance-2-6-flash:23s:720p', 799, 993);
SELECT public.seed_model_price('seedance-2-6-flash:24s:720p', 834, 1036);
SELECT public.seed_model_price('seedance-2-6-flash:25s:720p', 868, 1079);
SELECT public.seed_model_price('seedance-2-6-flash:26s:720p', 903, 1122);
SELECT public.seed_model_price('seedance-2-6-flash:27s:720p', 938, 1166);
SELECT public.seed_model_price('seedance-2-6-flash:28s:720p', 973, 1209);
SELECT public.seed_model_price('seedance-2-6-flash:29s:720p', 1007, 1252);
SELECT public.seed_model_price('seedance-2-6-flash:30s:720p', 1042, 1295);
SELECT public.seed_model_price('seedance-2-6-flash:4s:720p-ref', 83, 103);
SELECT public.seed_model_price('seedance-2-6-flash:5s:720p-ref', 104, 129);
SELECT public.seed_model_price('seedance-2-6-flash:6s:720p-ref', 125, 155);
SELECT public.seed_model_price('seedance-2-6-flash:7s:720p-ref', 145, 180);
SELECT public.seed_model_price('seedance-2-6-flash:8s:720p-ref', 166, 206);
SELECT public.seed_model_price('seedance-2-6-flash:9s:720p-ref', 187, 232);
SELECT public.seed_model_price('seedance-2-6-flash:10s:720p-ref', 207, 258);
SELECT public.seed_model_price('seedance-2-6-flash:11s:720p-ref', 228, 283);
SELECT public.seed_model_price('seedance-2-6-flash:12s:720p-ref', 249, 309);
SELECT public.seed_model_price('seedance-2-6-flash:13s:720p-ref', 269, 335);
SELECT public.seed_model_price('seedance-2-6-flash:14s:720p-ref', 290, 360);
SELECT public.seed_model_price('seedance-2-6-flash:15s:720p-ref', 311, 386);
SELECT public.seed_model_price('seedance-2-6-flash:16s:720p-ref', 331, 412);
SELECT public.seed_model_price('seedance-2-6-flash:17s:720p-ref', 352, 437);
SELECT public.seed_model_price('seedance-2-6-flash:18s:720p-ref', 373, 463);
SELECT public.seed_model_price('seedance-2-6-flash:19s:720p-ref', 393, 489);
SELECT public.seed_model_price('seedance-2-6-flash:20s:720p-ref', 414, 515);
SELECT public.seed_model_price('seedance-2-6-flash:21s:720p-ref', 435, 540);
SELECT public.seed_model_price('seedance-2-6-flash:22s:720p-ref', 455, 566);
SELECT public.seed_model_price('seedance-2-6-flash:23s:720p-ref', 476, 592);
SELECT public.seed_model_price('seedance-2-6-flash:24s:720p-ref', 497, 617);
SELECT public.seed_model_price('seedance-2-6-flash:25s:720p-ref', 517, 643);
SELECT public.seed_model_price('seedance-2-6-flash:26s:720p-ref', 538, 669);
SELECT public.seed_model_price('seedance-2-6-flash:27s:720p-ref', 559, 695);
SELECT public.seed_model_price('seedance-2-6-flash:28s:720p-ref', 580, 720);
SELECT public.seed_model_price('seedance-2-6-flash:29s:720p-ref', 600, 746);
SELECT public.seed_model_price('seedance-2-6-flash:30s:720p-ref', 621, 772);
SELECT public.seed_model_price('seedance-2-6-flash:4s:1080p', 280, 346);
SELECT public.seed_model_price('seedance-2-6-flash:5s:1080p', 349, 433);
SELECT public.seed_model_price('seedance-2-6-flash:6s:1080p', 419, 519);
SELECT public.seed_model_price('seedance-2-6-flash:7s:1080p', 489, 606);
SELECT public.seed_model_price('seedance-2-6-flash:8s:1080p', 559, 692);
SELECT public.seed_model_price('seedance-2-6-flash:9s:1080p', 629, 779);
SELECT public.seed_model_price('seedance-2-6-flash:10s:1080p', 698, 865);
SELECT public.seed_model_price('seedance-2-6-flash:11s:1080p', 768, 952);
SELECT public.seed_model_price('seedance-2-6-flash:12s:1080p', 838, 1038);
SELECT public.seed_model_price('seedance-2-6-flash:13s:1080p', 908, 1125);
SELECT public.seed_model_price('seedance-2-6-flash:14s:1080p', 978, 1211);
SELECT public.seed_model_price('seedance-2-6-flash:15s:1080p', 1047, 1298);
SELECT public.seed_model_price('seedance-2-6-flash:16s:1080p', 1117, 1384);
SELECT public.seed_model_price('seedance-2-6-flash:17s:1080p', 1187, 1471);
SELECT public.seed_model_price('seedance-2-6-flash:18s:1080p', 1257, 1557);
SELECT public.seed_model_price('seedance-2-6-flash:19s:1080p', 1327, 1644);
SELECT public.seed_model_price('seedance-2-6-flash:20s:1080p', 1396, 1730);
SELECT public.seed_model_price('seedance-2-6-flash:21s:1080p', 1466, 1817);
SELECT public.seed_model_price('seedance-2-6-flash:22s:1080p', 1536, 1903);
SELECT public.seed_model_price('seedance-2-6-flash:23s:1080p', 1606, 1990);
SELECT public.seed_model_price('seedance-2-6-flash:24s:1080p', 1676, 2076);
SELECT public.seed_model_price('seedance-2-6-flash:25s:1080p', 1745, 2163);
SELECT public.seed_model_price('seedance-2-6-flash:26s:1080p', 1815, 2249);
SELECT public.seed_model_price('seedance-2-6-flash:27s:1080p', 1885, 2336);
SELECT public.seed_model_price('seedance-2-6-flash:28s:1080p', 1955, 2422);
SELECT public.seed_model_price('seedance-2-6-flash:29s:1080p', 2025, 2509);
SELECT public.seed_model_price('seedance-2-6-flash:30s:1080p', 2094, 2595);
SELECT public.seed_model_price('seedance-2-6-flash:4s:1080p-ref', 167, 206);
SELECT public.seed_model_price('seedance-2-6-flash:5s:1080p-ref', 208, 258);
SELECT public.seed_model_price('seedance-2-6-flash:6s:1080p-ref', 250, 309);
SELECT public.seed_model_price('seedance-2-6-flash:7s:1080p-ref', 291, 361);
SELECT public.seed_model_price('seedance-2-6-flash:8s:1080p-ref', 333, 412);
SELECT public.seed_model_price('seedance-2-6-flash:9s:1080p-ref', 374, 464);
SELECT public.seed_model_price('seedance-2-6-flash:10s:1080p-ref', 416, 515);
SELECT public.seed_model_price('seedance-2-6-flash:11s:1080p-ref', 457, 567);
SELECT public.seed_model_price('seedance-2-6-flash:12s:1080p-ref', 499, 618);
SELECT public.seed_model_price('seedance-2-6-flash:13s:1080p-ref', 541, 670);
SELECT public.seed_model_price('seedance-2-6-flash:14s:1080p-ref', 582, 721);
SELECT public.seed_model_price('seedance-2-6-flash:15s:1080p-ref', 624, 773);
SELECT public.seed_model_price('seedance-2-6-flash:16s:1080p-ref', 665, 824);
SELECT public.seed_model_price('seedance-2-6-flash:17s:1080p-ref', 707, 876);
SELECT public.seed_model_price('seedance-2-6-flash:18s:1080p-ref', 748, 927);
SELECT public.seed_model_price('seedance-2-6-flash:19s:1080p-ref', 790, 979);
SELECT public.seed_model_price('seedance-2-6-flash:20s:1080p-ref', 831, 1030);
SELECT public.seed_model_price('seedance-2-6-flash:21s:1080p-ref', 873, 1082);
SELECT public.seed_model_price('seedance-2-6-flash:22s:1080p-ref', 914, 1133);
SELECT public.seed_model_price('seedance-2-6-flash:23s:1080p-ref', 956, 1185);
SELECT public.seed_model_price('seedance-2-6-flash:24s:1080p-ref', 998, 1236);
SELECT public.seed_model_price('seedance-2-6-flash:25s:1080p-ref', 1039, 1288);
SELECT public.seed_model_price('seedance-2-6-flash:26s:1080p-ref', 1081, 1339);
SELECT public.seed_model_price('seedance-2-6-flash:27s:1080p-ref', 1122, 1391);
SELECT public.seed_model_price('seedance-2-6-flash:28s:1080p-ref', 1164, 1442);
SELECT public.seed_model_price('seedance-2-6-flash:29s:1080p-ref', 1205, 1494);
SELECT public.seed_model_price('seedance-2-6-flash:30s:1080p-ref', 1247, 1545);
SELECT public.seed_model_price('seedance-2-6-flash:720p-ref:per-2000s', 41360, 51409);
SELECT public.seed_model_price('seedance-2-6-flash:1080p-ref:per-2000s', 83090, 102970);
SELECT public.seed_model_price('seedance-2-6-flash-extend:720p:per-2000s', 41360, 51409);
SELECT public.seed_model_price('seedance-2-6-flash-extend:1080p:per-2000s', 83090, 102970);
