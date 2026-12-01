-- 895 — The welcome credits in two parts are gone (decided 2026-12-01).
--
-- 862 split the welcome credits into one part for a yes to product emails
-- and one for a yes to measurement cookies, behind
-- app_settings.welcome_offer_split_enabled. It was never turned on, and the
-- platform has given one figure for a yes to product emails since #3733:
-- nothing calls claim_welcome_parts or reads welcome_grant_parts any more.
-- This removes the function, the table and the setting.
--
-- Safe to re-run.
SET LOCAL lock_timeout = '2s';

DROP FUNCTION IF EXISTS public.claim_welcome_parts(uuid, text[], integer, boolean);
DROP TABLE IF EXISTS public.welcome_grant_parts;
DELETE FROM public.app_settings WHERE key = 'welcome_offer_split_enabled';

NOTIFY pgrst, 'reload schema';
