-- Wan 2.7 and Wan 2.7 Pro (image) reprice (decided 2026-12-24).
--
-- One price per image at every size, as the provider charges: 12 base credits
-- for wan-2.7 and 30 for wan-2.7-pro. The rows before were estimates that rose
-- with the size (and Pro's 1K row cost twice its 2K row). The same figures as
-- STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
--
-- seed_model_price moves each row only from the price migration 288 seeded
-- (its third argument): a row an admin repriced or locked since stays as it is.

SELECT public.seed_model_price('wan-2.7', 12, 20);
SELECT public.seed_model_price('wan-2.7:2K', 12, 40);
SELECT public.seed_model_price('wan-2.7:4K', 12, 80);
SELECT public.seed_model_price('wan-2.7-pro', 30, 120);
SELECT public.seed_model_price('wan-2.7-pro:2K', 30, 60);
SELECT public.seed_model_price('wan-2.7-pro:4K', 30, 120);
