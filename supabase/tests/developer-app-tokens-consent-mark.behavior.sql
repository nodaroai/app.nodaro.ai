-- ============================================================================
-- Behavioral proof: migration 915 marks the app tokens a consent issued
-- (decided 2026-12-08).
--
-- A token's consent-only scopes depend on developer_app_tokens.grant_type.
-- 915 lets a consent's token say 'authorization_code' and marks every token
-- written without a value that way. The backend writes the mark, and falls
-- back to writing no value only when the database refuses it with 651's
-- constraint (backend/src/lib/oauth-tokens.ts matches a 23514 whose message
-- names "developer_app_tokens_grant_type_check"). Ways this could be wrong,
-- none visible in the SQL text:
--   1. 651's constraint refuses the mark some other way than the backend
--      matches (another SQLSTATE, another name), so the fallback never runs
--      and every consent fails until the release (O1).
--   2. The backfill misses an unmarked token, or touches an exchanged one (B1).
--   3. The new constraint is not valid, still refuses the mark, allows an
--      unknown value, or refuses NULL, which the release's previous code still
--      writes until its deploy finishes (C1-C4).
--   4. The new constraint keeps the old name, so the backend's fallback would
--      quietly write an unmarked token for ANY refused value after the
--      release (C3).
--   5. A second run changes something or fails (I1).
--
-- HOW IT RUNS. The database here has every migration, 915 included. The
-- proof first puts the table back as 651 left it (drops 915's constraint,
-- then `\ir` of the REAL 651 file), seeds tokens, then `\ir` of the REAL 915
-- file twice. `\ir` resolves relative to THIS file; IF A MIGRATION IS
-- RENUMBERED, its `\ir` lines must follow it. Rolls back.
--
-- Own uuid range ...-0000000d9151 upward.
-- Run against the migrated disposable database, never the shared cloud project.
-- Expect the last line: NOTICE:  ALL BEHAVIOR ASSERTIONS PASSED
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, actual text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: got % expected %', label, coalesce(actual, '<null>'), coalesce(expected, '<null>');
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- What an insert of one grant type answers: 'ok', or the refusal's SQLSTATE,
-- constraint name, and whether its message and detail carry what they carry.
CREATE FUNCTION pg_temp.try_insert(p_id uuid, p_grant_type text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_state text; v_constraint text; v_message text; v_detail text;
BEGIN
  INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix, grant_type)
  VALUES (p_id, 'b0000000-0000-4000-8000-0000000d9151', 'hash-' || p_id::text, 'ndr_app_', p_grant_type);
  DELETE FROM developer_app_tokens WHERE id = p_id;
  RETURN 'ok';
EXCEPTION WHEN check_violation THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME,
                          v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_state || ' ' || v_constraint
    || ' message-names-it=' || (position('"' || v_constraint || '"' IN v_message) > 0)::text
    || ' detail-holds-hash=' || (position('hash-' || p_id::text IN coalesce(v_detail, '')) > 0)::text;
END $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-0000000d9151', 'person@tokens.test', '{}', 'authenticated', 'authenticated');
INSERT INTO developer_apps (id, owner_user_id, name, redirect_uris, client_id, client_secret_hash) VALUES
  ('a0000000-0000-4000-8000-0000000d9151', '00000000-0000-4000-8000-0000000d9151', 'Tokens app', ARRAY['https://tokens.test/cb'], 'app_tokens_mark', 'x');
INSERT INTO developer_app_authorizations (id, app_id, user_id, scopes_granted) VALUES
  ('b0000000-0000-4000-8000-0000000d9151', 'a0000000-0000-4000-8000-0000000d9151', '00000000-0000-4000-8000-0000000d9151', ARRAY['jobs:read', 'editor:read']);

-- ------------------------------------------------------------ as 651 left it
ALTER TABLE developer_app_tokens DROP CONSTRAINT developer_app_tokens_grant_type_known;
\ir ../migrations/651_developer_app_tokens_grant_type.sql

-- O1. 651's constraint refuses the consent mark exactly as the backend's
-- fallback matches it: 23514, that constraint, named in quotes in the message.
-- The detail carries the refused row (the token's hash), which is why the
-- backend never logs or returns the error.
SELECT pg_temp.assert_eq('O1 651 refuses the mark the way the fallback matches',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9150', 'authorization_code'),
  '23514 developer_app_tokens_grant_type_check message-names-it=true detail-holds-hash=true');
SELECT pg_temp.assert_eq('O1 651 allows a token without a value (the fallback)',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9150', NULL), 'ok');

-- Tokens as they stand before 915: two consent tokens with no value (one
-- that never names the column, one an explicit NULL) and an exchanged one.
INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix) VALUES
  ('c0000000-0000-4000-8000-0000000d9151', 'b0000000-0000-4000-8000-0000000d9151', 'hash-d9151', 'ndr_app_');
INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix, grant_type) VALUES
  ('c0000000-0000-4000-8000-0000000d9152', 'b0000000-0000-4000-8000-0000000d9151', 'hash-d9152', 'ndr_app_', NULL),
  ('c0000000-0000-4000-8000-0000000d9153', 'b0000000-0000-4000-8000-0000000d9151', 'hash-d9153', 'ndr_app_', 'urn:ietf:params:oauth:grant-type:jwt-bearer');

-- ------------------------------------------------------------ 915
\ir ../migrations/915_developer_app_tokens_consent_mark.sql

-- B1. Every unmarked token is now a consent's; the exchanged one is untouched.
SELECT pg_temp.assert_eq('B1 a token that never named the column is marked',
  (SELECT grant_type FROM developer_app_tokens WHERE id = 'c0000000-0000-4000-8000-0000000d9151'), 'authorization_code');
SELECT pg_temp.assert_eq('B1 an explicit NULL is marked',
  (SELECT grant_type FROM developer_app_tokens WHERE id = 'c0000000-0000-4000-8000-0000000d9152'), 'authorization_code');
SELECT pg_temp.assert_eq('B1 the exchanged token keeps its grant type',
  (SELECT grant_type FROM developer_app_tokens WHERE id = 'c0000000-0000-4000-8000-0000000d9153'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
SELECT pg_temp.assert_eq('B1 no token is left unmarked',
  (SELECT count(*)::text FROM developer_app_tokens WHERE grant_type IS NULL), '0');

-- C1. 651's constraint is gone; the new one has its own name and is valid.
SELECT pg_temp.assert_eq('C1 constraints on the table, and whether each is valid',
  (SELECT string_agg(conname || '=' || convalidated::text, ',' ORDER BY conname) FROM pg_constraint
    WHERE conrelid = 'public.developer_app_tokens'::regclass AND contype = 'c'),
  'developer_app_tokens_grant_type_known=true');

-- C2. The mark, the exchange's value and NULL are allowed.
SELECT pg_temp.assert_eq('C2 the consent mark is allowed',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9154', 'authorization_code'), 'ok');
SELECT pg_temp.assert_eq('C2 the exchange''s value is allowed',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9154', 'urn:ietf:params:oauth:grant-type:jwt-bearer'), 'ok');
SELECT pg_temp.assert_eq('C2 NULL is still allowed (the previous code, until its deploy)',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9154', NULL), 'ok');

-- C3. An unknown value is refused, and under the NEW name: the backend's
-- fallback (which matches only 651's name) can never write an unmarked token
-- in its place.
SELECT pg_temp.assert_eq('C3 an unknown value is refused under the new name',
  pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9154', 'something-else'),
  '23514 developer_app_tokens_grant_type_known message-names-it=true detail-holds-hash=true');
SELECT pg_temp.assert_eq('C3 a value that differs only in case is refused',
  split_part(pg_temp.try_insert('c0000000-0000-4000-8000-0000000d9154', 'Authorization_Code'), ' ', 1), '23514');

-- C4. The column says what each value means.
SELECT pg_temp.assert_eq('C4 the column comment names the consent mark',
  (position('authorization_code for a consent' IN col_description('public.developer_app_tokens'::regclass,
    (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.developer_app_tokens'::regclass AND attname = 'grant_type'))) > 0)::text,
  'true');

-- I1. A second run fails nothing and changes nothing.
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
  SELECT id, grant_type FROM developer_app_tokens WHERE authorization_id = 'b0000000-0000-4000-8000-0000000d9151';
\ir ../migrations/915_developer_app_tokens_consent_mark.sql
SELECT pg_temp.assert_eq('I1 a second run changes no token',
  (SELECT count(*)::text FROM (
     (SELECT id, grant_type FROM before_rerun EXCEPT
      SELECT id, grant_type FROM developer_app_tokens WHERE authorization_id = 'b0000000-0000-4000-8000-0000000d9151')
     UNION ALL
     (SELECT id, grant_type FROM developer_app_tokens WHERE authorization_id = 'b0000000-0000-4000-8000-0000000d9151' EXCEPT
      SELECT id, grant_type FROM before_rerun)) d), '0');
SELECT pg_temp.assert_eq('I1 a second run keeps one valid constraint',
  (SELECT string_agg(conname || '=' || convalidated::text, ',' ORDER BY conname) FROM pg_constraint
    WHERE conrelid = 'public.developer_app_tokens'::regclass AND contype = 'c'),
  'developer_app_tokens_grant_type_known=true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
