-- The three Runway models are switched off until Runway can be served again:
-- on 2026-12-04 the provider they run through no longer served Runway, and
-- every request failed there. Runway (text and image to video), Runway Aleph
-- (video to video) and Runway Extend. Runway Aleph's row may already be off.
--
-- `is_enabled = false` is the admin's model switch (backend/src/lib/model-switch.ts):
-- it hides the model from /v1/models, MCP list_models and every model menu, and
-- refuses a run with `model_disabled`. Turning these rows on at /admin/models
-- brings the models back, with no deploy. Only these rows are touched: the prices
-- stay, and a rerun is a no-op.
UPDATE public.model_pricing
SET is_enabled = false
WHERE model_identifier IN ('runway-kie', 'runway-aleph', 'runway-extend')
  AND is_enabled IS DISTINCT FROM false;
