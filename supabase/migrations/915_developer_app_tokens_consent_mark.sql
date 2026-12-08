-- Mark the app tokens a person's consent issued (decided 2026-12-08).
--
-- developer_app_tokens.grant_type (migration 651) records how a token was
-- issued, and a token's consent-only scopes (today the editor ones) depend on
-- it: only a token a consent issued may use them. Until now only the MCP
-- assertion exchange wrote the column ('urn:ietf:params:oauth:grant-type:jwt-bearer');
-- the consent paths (the consent screen's authorization code and the plugin
-- connect) never named it, so a consent's token was NULL. This migration gives
-- a consent's token a value of its own, 'authorization_code', so a token is a
-- consent's only when it says so:
--   1. The CHECK of 651 (developer_app_tokens_grant_type_check: NULL or the
--      exchange's value) is replaced by one of another name that also allows
--      'authorization_code'. The backend writes 'authorization_code' for every
--      consent token, and only where the database still has 651's constraint,
--      named as above, does it write the token without a value instead
--      (backend/src/lib/oauth-tokens.ts). The new name keeps that fallback to
--      exactly the database this migration has not reached.
--   2. Every token written so far with no value is marked 'authorization_code'.
--      Each was issued by a consent: since 651 the exchange has always written
--      its own value (its mint refuses to issue a token where the column is
--      missing), and before 651 the consent paths were the only writers.
--
-- NULL stays allowed: the release's previous code writes consent tokens without
-- a value until its deploy finishes, and the backend reads such a token as a
-- consent's for now.
--
-- The table is read on every request made with an app token. The new CHECK is
-- added NOT VALID (no scan under the lock), the lock wait is bounded, and the
-- backfill is one UPDATE of the unmarked rows (one row per token issued; no
-- trigger on the table). RLS is unchanged: a person reads their own tokens
-- (093) and only the service role writes.
--
-- Idempotent: the old constraint is dropped if it exists, the new one is added
-- only when it is missing, the UPDATE matches nothing on a second run, and
-- VALIDATE on a valid constraint is a no-op.

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.developer_app_tokens
  DROP CONSTRAINT IF EXISTS developer_app_tokens_grant_type_check;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.developer_app_tokens'::regclass
                    AND conname = 'developer_app_tokens_grant_type_known') THEN
    ALTER TABLE public.developer_app_tokens
      ADD CONSTRAINT developer_app_tokens_grant_type_known
      CHECK (grant_type IS NULL
             OR grant_type IN ('authorization_code', 'urn:ietf:params:oauth:grant-type:jwt-bearer'))
      NOT VALID;
  END IF;
END $$;

UPDATE public.developer_app_tokens
   SET grant_type = 'authorization_code'
 WHERE grant_type IS NULL;

ALTER TABLE public.developer_app_tokens
  VALIDATE CONSTRAINT developer_app_tokens_grant_type_known;

COMMENT ON COLUMN public.developer_app_tokens.grant_type IS
  'The OAuth grant that issued this token: authorization_code for a consent (the consent screen, the plugin connect), urn:ietf:params:oauth:grant-type:jwt-bearer for the MCP assertion exchange. NULL = written without a value (every consent token before migration 915).';
