-- Voice Changer Pro: a speech-to-speech voice is 60 base credits per minute
-- of its stem (was 40), prorated per second as before. The six-second floor
-- follows the unit.
--
-- Through seed_model_price (migration 901): the existing row only,
-- credit_cost only, and a row an admin locked is left alone.
-- Mirrors STATIC_CREDIT_COSTS in backend/src/ee/billing/credits.ts
-- (static-costs-match-migrations.test.ts).

SELECT public.seed_model_price('voice-changer-pro', 60);

-- The analyze step is priced by the length of its clip: the row becomes a
-- per-minute unit of 12 base credits (was a flat 10), prorated per second,
-- with a floor of fifty seconds at the unit.
SELECT public.seed_model_price('voice-changer-pro-analyze', 12);
