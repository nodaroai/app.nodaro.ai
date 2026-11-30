-- user_consents: how the latest grant was given, where the client says.
--
-- The row already says which copy was agreed to (consent_version), where it
-- was answered (source_app) and in what language (locale). It did not say how:
-- the sign-in window's "email me" box records its yes with
--   grant_source      'sign-in-checkbox'
--   grant_pre_ticked  true when the box was ticked as the window opened (the
--                     visitor's place allows a ticked default), false when the
--                     person ticked it themselves
-- Every other grant writes NULL to both, so an earlier box's account never
-- stands for a later yes given elsewhere. A decline or a withdrawal leaves
-- them as they are: they describe the grant granted_at dates. Rows from before
-- this column stay NULL = not recorded; nothing is backfilled.
--
-- Additive only. The server writes these columns from the first deploy and,
-- while they have not reached a database, writes the consent without them
-- (ee/lib/consent-record.ts).

ALTER TABLE public.user_consents ADD COLUMN IF NOT EXISTS grant_source text;
ALTER TABLE public.user_consents ADD COLUMN IF NOT EXISTS grant_pre_ticked boolean;

COMMENT ON COLUMN public.user_consents.grant_source IS
  'How the latest grant was given, where the client says: sign-in-checkbox (the sign-in window''s email box). NULL = any other way, or not recorded.';
COMMENT ON COLUMN public.user_consents.grant_pre_ticked IS
  'With grant_source sign-in-checkbox: true when the box was ticked as the window opened, false when the person ticked it. NULL otherwise.';
