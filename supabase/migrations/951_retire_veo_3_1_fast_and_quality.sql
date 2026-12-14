-- 951: retire `veo3.1` (VEO 3.1 Fast, KIE `veo3_fast`) and `veo3` (VEO 3.1
-- Quality, KIE `veo3`).
--
-- KIE's VEO 3.1 docs: "veo3_fast and veo3 are no longer available as of
-- 2026-12-09; please use veo3_lite". The code drops both from every surface in
-- the same PR (catalog, constants, KIE config, STATIC_CREDIT_COSTS, model
-- menus, factory presets, prompt doctrine, docs), and a stored or sent
-- "veo3.1" / "veo3" runs - and is priced - as veo3_lite (RETIRED_VIDEO_PROVIDERS
-- in @nodaro/shared; decided 2026-12-13). This removes their price rows so
-- /admin/models stops listing two models nothing can run. VEO 3.1 Lite's rows
-- (`veo3_lite`, `veo3_lite:1080p`, `veo3_lite:4k`) and the VEO Extend and
-- upscale rows are untouched. Idempotent.
DELETE FROM public.model_pricing
WHERE model_identifier IN ('veo3', 'veo3:4k', 'veo3.1', 'veo3.1:1080p', 'veo3.1:4k');
