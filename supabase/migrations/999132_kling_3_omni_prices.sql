-- Kling 3 Omni costs less for a run from its frames (a start frame, or a start
-- and an end frame) or from reference images alone:
--
--   kling-3-omni:<N>s:<720p|1080p>[:audio]              3-15 s, with and
--                                                       without sound
--
-- A run with frames AND reference images keeps its price, on the rows of its own
-- that migration 999118 added (kling-3-omni:frame-refs:...).
--
-- Each row is rounded UP to the next 10. The bare id, and kling-3-omni:<5|10|15>s
-- (which name neither resolution nor sound, for clients that still build them),
-- are the default render: 720p with sound. The same figures as
-- STATIC_CREDIT_COSTS (ee/billing/kling-pricing.ts;
-- static-costs-match-migrations.test.ts).
--
-- seed_model_price moves an existing row only from the price it was seeded at
-- (its third argument): a row an admin repriced or locked stays as it is. Proven
-- by supabase/tests/kling-3-omni-prices.behavior.sql.

SELECT public.seed_model_price('kling-3-omni', 260, 560);
SELECT public.seed_model_price('kling-3-omni:5s', 260, 560);
SELECT public.seed_model_price('kling-3-omni:10s', 510, 1120);
SELECT public.seed_model_price('kling-3-omni:15s', 760, 1680);
SELECT public.seed_model_price('kling-3-omni:3s:720p', 120, 260);
SELECT public.seed_model_price('kling-3-omni:3s:720p:audio', 160, 340);
SELECT public.seed_model_price('kling-3-omni:3s:1080p', 160, 340);
SELECT public.seed_model_price('kling-3-omni:3s:1080p:audio', 190, 420);
SELECT public.seed_model_price('kling-3-omni:4s:720p', 160, 340);
SELECT public.seed_model_price('kling-3-omni:4s:720p:audio', 210, 450);
SELECT public.seed_model_price('kling-3-omni:4s:1080p', 210, 450);
SELECT public.seed_model_price('kling-3-omni:4s:1080p:audio', 260, 560);
SELECT public.seed_model_price('kling-3-omni:5s:720p', 190, 420);
SELECT public.seed_model_price('kling-3-omni:5s:720p:audio', 260, 560);
SELECT public.seed_model_price('kling-3-omni:5s:1080p', 260, 560);
SELECT public.seed_model_price('kling-3-omni:5s:1080p:audio', 320, 700);
SELECT public.seed_model_price('kling-3-omni:6s:720p', 230, 510);
SELECT public.seed_model_price('kling-3-omni:6s:720p:audio', 310, 680);
SELECT public.seed_model_price('kling-3-omni:6s:1080p', 310, 680);
SELECT public.seed_model_price('kling-3-omni:6s:1080p:audio', 380, 840);
SELECT public.seed_model_price('kling-3-omni:7s:720p', 270, 590);
SELECT public.seed_model_price('kling-3-omni:7s:720p:audio', 360, 790);
SELECT public.seed_model_price('kling-3-omni:7s:1080p', 360, 790);
SELECT public.seed_model_price('kling-3-omni:7s:1080p:audio', 450, 980);
SELECT public.seed_model_price('kling-3-omni:8s:720p', 310, 680);
SELECT public.seed_model_price('kling-3-omni:8s:720p:audio', 410, 900);
SELECT public.seed_model_price('kling-3-omni:8s:1080p', 410, 900);
SELECT public.seed_model_price('kling-3-omni:8s:1080p:audio', 510, 1120);
SELECT public.seed_model_price('kling-3-omni:9s:720p', 340, 760);
SELECT public.seed_model_price('kling-3-omni:9s:720p:audio', 460, 1010);
SELECT public.seed_model_price('kling-3-omni:9s:1080p', 460, 1010);
SELECT public.seed_model_price('kling-3-omni:9s:1080p:audio', 570, 1260);
SELECT public.seed_model_price('kling-3-omni:10s:720p', 380, 840);
SELECT public.seed_model_price('kling-3-omni:10s:720p:audio', 510, 1120);
SELECT public.seed_model_price('kling-3-omni:10s:1080p', 510, 1120);
SELECT public.seed_model_price('kling-3-omni:10s:1080p:audio', 630, 1400);
SELECT public.seed_model_price('kling-3-omni:11s:720p', 420, 930);
SELECT public.seed_model_price('kling-3-omni:11s:720p:audio', 560, 1240);
SELECT public.seed_model_price('kling-3-omni:11s:1080p', 560, 1240);
SELECT public.seed_model_price('kling-3-omni:11s:1080p:audio', 700, 1540);
SELECT public.seed_model_price('kling-3-omni:12s:720p', 460, 1010);
SELECT public.seed_model_price('kling-3-omni:12s:720p:audio', 610, 1350);
SELECT public.seed_model_price('kling-3-omni:12s:1080p', 610, 1350);
SELECT public.seed_model_price('kling-3-omni:12s:1080p:audio', 760, 1680);
SELECT public.seed_model_price('kling-3-omni:13s:720p', 500, 1100);
SELECT public.seed_model_price('kling-3-omni:13s:720p:audio', 660, 1460);
SELECT public.seed_model_price('kling-3-omni:13s:1080p', 660, 1460);
SELECT public.seed_model_price('kling-3-omni:13s:1080p:audio', 820, 1820);
SELECT public.seed_model_price('kling-3-omni:14s:720p', 530, 1180);
SELECT public.seed_model_price('kling-3-omni:14s:720p:audio', 710, 1570);
SELECT public.seed_model_price('kling-3-omni:14s:1080p', 710, 1570);
SELECT public.seed_model_price('kling-3-omni:14s:1080p:audio', 890, 1960);
SELECT public.seed_model_price('kling-3-omni:15s:720p', 570, 1260);
SELECT public.seed_model_price('kling-3-omni:15s:720p:audio', 760, 1680);
SELECT public.seed_model_price('kling-3-omni:15s:1080p', 760, 1680);
SELECT public.seed_model_price('kling-3-omni:15s:1080p:audio', 950, 2100);
