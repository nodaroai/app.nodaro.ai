-- MiniMax H3 video (minimax-h3) reprice: every length costs less, at both sizes.
-- An 8 s video is charged 286 credits at 2K (was 803) and 176 at 768P (was 495).
-- Each row is its size's price per second times its length, rounded up to the
-- next 10. The ids do not change: `minimax-h3:<N>s` is 2K (4-15 s),
-- `minimax-h3:<N>s:768p` is 768P, and the bare id is the default render, 6 s at
-- 2K. Input images past the first five and reference-video seconds are added by
-- the run's own price function, not here.
--
-- Every row through seed_model_price (migration 901): an existing row only,
-- credit_cost only, and a row an admin locked is left alone.
-- Mirrors STATIC_CREDIT_COSTS in backend/src/ee/billing/credits.ts
-- (static-costs-match-migrations.test.ts).

SELECT public.seed_model_price('minimax-h3', 200);
SELECT public.seed_model_price('minimax-h3:4s', 130);
SELECT public.seed_model_price('minimax-h3:5s', 170);
SELECT public.seed_model_price('minimax-h3:6s', 200);
SELECT public.seed_model_price('minimax-h3:7s', 230);
SELECT public.seed_model_price('minimax-h3:8s', 260);
SELECT public.seed_model_price('minimax-h3:9s', 300);
SELECT public.seed_model_price('minimax-h3:10s', 330);
SELECT public.seed_model_price('minimax-h3:11s', 360);
SELECT public.seed_model_price('minimax-h3:12s', 390);
SELECT public.seed_model_price('minimax-h3:13s', 430);
SELECT public.seed_model_price('minimax-h3:14s', 460);
SELECT public.seed_model_price('minimax-h3:15s', 490);
SELECT public.seed_model_price('minimax-h3:4s:768p', 80);
SELECT public.seed_model_price('minimax-h3:5s:768p', 100);
SELECT public.seed_model_price('minimax-h3:6s:768p', 120);
SELECT public.seed_model_price('minimax-h3:7s:768p', 140);
SELECT public.seed_model_price('minimax-h3:8s:768p', 160);
SELECT public.seed_model_price('minimax-h3:9s:768p', 180);
SELECT public.seed_model_price('minimax-h3:10s:768p', 200);
SELECT public.seed_model_price('minimax-h3:11s:768p', 220);
SELECT public.seed_model_price('minimax-h3:12s:768p', 240);
SELECT public.seed_model_price('minimax-h3:13s:768p', 260);
SELECT public.seed_model_price('minimax-h3:14s:768p', 280);
SELECT public.seed_model_price('minimax-h3:15s:768p', 300);
