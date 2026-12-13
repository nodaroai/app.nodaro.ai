-- VEO Extend is switched off until it can be served again: on 2026-12-09 the
-- provider retired both of its tiers ("fast and quality are no longer
-- available as of 2026-12-09; please use lite"), so every VEO Extend request
-- (`veo-extend`, its default fast tier, and `veo-extend:quality`) now fails
-- there after its credits are held.
--
-- `is_enabled = false` is the admin's model switch (backend/src/lib/model-switch.ts),
-- as migration 902 used it for Runway: it hides the model from /v1/models, MCP
-- list_models and every model menu, and refuses a run with `model_disabled`
-- before any credits are held. Turning these rows on at /admin/models brings
-- VEO Extend back, with no deploy, once it runs on a tier the provider serves.
-- Only these rows are touched: the prices stay, and a rerun is a no-op.
UPDATE public.model_pricing
SET is_enabled = false
WHERE model_identifier IN ('veo-extend', 'veo-extend:quality')
  AND is_enabled IS DISTINCT FROM false;
