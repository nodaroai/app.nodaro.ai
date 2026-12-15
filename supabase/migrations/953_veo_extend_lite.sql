-- 953: VEO Extend's price is its Lite tier's.
--
-- On 2026-12-09 the provider retired VEO Extend's `fast` (the default) and
-- `quality` tiers ("fast and quality are no longer available as of
-- 2026-12-09; please use lite"), and migration 952 switched VEO Extend off.
-- The platform now sends every VEO Extend on the Lite tier, the one the
-- provider serves, and a request or saved node that names `fast` or
-- `quality` runs, and is priced, as Lite (RETIRED_VEO_EXTEND_TIERS in
-- @nodaro/shared).
--
-- This sets `veo-extend`, now the Lite tier's flat price per extension, to 75
-- credits (the same figure as STATIC_CREDIT_COSTS and the catalog row;
-- static-costs-match-migrations.test.ts), and removes `veo-extend:quality`,
-- the retired Quality tier's row, which no run reads any more.
-- seed_model_price leaves a row an admin locked as it is.
--
-- The row's switch (`is_enabled`, backend/src/lib/model-switch.ts) is left as
-- it is: migration 952 turned it off, and it stays off until it is turned on
-- at /admin/models once a live run on the Lite tier has passed. While it is
-- off, VEO Extend is hidden from /v1/models, MCP list_models and the model
-- menus, and a run is refused before any credits are held.
--
-- A database with no `veo-extend` row gets one, switched off. Every database
-- that ran the chain has the row (059 seeds it, 952 switched it off), so this
-- only reaches one whose row was removed by hand; it starts there as it is
-- everywhere else, and the column's default (on) would offer a tier that has
-- not run live yet. Idempotent.

INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES ('veo-extend', 75, false, 'video')
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT public.seed_model_price('veo-extend', 75);

DELETE FROM public.model_pricing
WHERE model_identifier = 'veo-extend:quality';
