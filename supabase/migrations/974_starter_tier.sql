-- 974: the Starter plan's tier.
--
-- A tier of its own, between Basic and Standard by its credits (7,000 a month),
-- with Standard's entitlements. Basic is not renamed: its subscribers keep their
-- price and their 4,500 credits. tier_config DUPLICATES TIER_CREDITS in
-- backend/src/ee/billing/stripe-config.ts; both move in this change. Nothing is
-- sold by this file: Starter is on sale once the Stripe catalogue names its price.

-- Give up rather than queue every read of profiles behind a long transaction; the push is run again.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_tier_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_tier_check
  CHECK (tier IN ('free', 'basic', 'starter', 'standard', 'pro', 'business', 'enterprise'));

-- price_usd is stale and read by nothing (migration 287); it is NOT NULL on some databases.
INSERT INTO tier_config (tier, monthly_credits, daily_credit_limit, price_usd, features)
SELECT 'starter', 7000, NULL, 19, t.features FROM tier_config AS t WHERE t.tier = 'standard'
ON CONFLICT (tier) DO NOTHING;

-- The lanes an admin set for Standard, so the two start equal.
INSERT INTO public.lane_plan_sizes (tier, provider, llm, local, run)
SELECT 'starter', provider, llm, local, run FROM public.lane_plan_sizes WHERE tier = 'standard'
ON CONFLICT (tier) DO NOTHING;
