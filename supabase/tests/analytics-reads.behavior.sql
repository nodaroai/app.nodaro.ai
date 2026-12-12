-- ============================================================================
-- Behavioral proof: what the admin reads of customers and organizations
-- (migration 873; the order of the customers at risk, 947).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000080101 upward).
--
-- What it pins:
--   at risk        - only the risks asked for, nobody who already left, the ones
--                    worth most first, found by address or name, a page at a time;
--                    with any order but the value, the ones who paid most first.
--   an organization - who is active, how many seats are in use (ran something or
--                    visited in the last 30 days, not what a schedule ran for
--                    them), what it spent in the last 30 days and in the 30 before
--                    (its own runs only), and nothing for one that is not there.
--   in one line     - the same numbers.
--   one's money     - what the payment provider has of one account: paid, returned,
--                    fees and net, in a period and in all, and nobody else's.
--   and that nobody but the server may ask.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/analytics-reads.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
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

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000080101', 'ar-rich@ar.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000080102', 'ar-poor@ar.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000080103', 'ar-left@ar.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000080104', 'ar-low@ar.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET full_name = 'Rich Person' WHERE id = '00000000-0000-4000-8000-000000080101';

INSERT INTO public.customer_health (user_id, as_of, score, stage, risk, next_action, value_usd, net_usd, source) VALUES
  ('00000000-0000-4000-8000-000000080101', '2026-11-28', 35, 'active', 'high', 'win-back', 500, 100, 'direct'),
  ('00000000-0000-4000-8000-000000080102', '2026-11-28', 10, 'active', 'high', 'win-back', NULL, 300, 'organic-search:google'),
  ('00000000-0000-4000-8000-000000080103', '2026-11-28', 5, 'left', NULL, 'win-back', 900, 900, 'direct'),
  ('00000000-0000-4000-8000-000000080104', '2026-11-28', 90, 'active', 'low', 'none', 50, 50, 'direct');
UPDATE public.profiles SET created_at = '2026-11-01T00:00:00Z' WHERE id = '00000000-0000-4000-8000-000000080101';
UPDATE public.profiles SET created_at = '2026-11-20T00:00:00Z' WHERE id = '00000000-0000-4000-8000-000000080102';

-- ── At risk ─────────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.emails(p jsonb) RETURNS text
LANGUAGE sql AS $$ SELECT string_agg(r ->> 'email', ' ' ORDER BY n) FROM jsonb_array_elements(p -> 'rows') WITH ORDINALITY x(r, n) WHERE r ->> 'email' LIKE '%@ar.test' $$;

SELECT pg_temp.assert_eq('the ones worth most first, and nobody who left',
  pg_temp.emails(public.analytics_at_risk(ARRAY['high', 'medium'], '@ar.test')), 'ar-rich@ar.test ar-poor@ar.test');
SELECT pg_temp.assert_eq('only the risks asked for',
  pg_temp.emails(public.analytics_at_risk(ARRAY['low'], '@ar.test')), 'ar-low@ar.test');
SELECT pg_temp.assert_eq('found by name, whatever its capitals',
  pg_temp.emails(public.analytics_at_risk(ARRAY['high'], 'rich PERSON')), 'ar-rich@ar.test');
SELECT pg_temp.assert_eq('a percent sign is only a percent sign',
  (public.analytics_at_risk(ARRAY['high'], '%ar.test%') ->> 'total'), '0');
SELECT pg_temp.assert_eq('only from a source, or who signed up in a range',
  concat_ws(' | ', pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 50, 0, NULL, NULL, 'direct')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 50, 0, '2026-11-20T00:00:00Z', NULL)),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 50, 0, NULL, '2026-11-20T00:00:00Z'))),
  'ar-rich@ar.test | ar-poor@ar.test | ar-rich@ar.test');
SELECT pg_temp.assert_eq('a page at a time, and how many there are',
  concat_ws(' | ', pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 1, 1)), public.analytics_at_risk(ARRAY['high'], '@ar.test', 1, 1) ->> 'total'), 'ar-poor@ar.test | 2');
-- Where provider details are hidden the value is not served (migration 947):
-- the order and the pages are by what they paid, so neither tells it.
SELECT pg_temp.assert_eq('by what they paid, where the order asked for is not the value',
  concat_ws(' | ', pg_temp.emails(public.analytics_at_risk(ARRAY['high', 'medium'], '@ar.test', p_order => 'net')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 1, 0, p_order => 'net')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 1, 1, p_order => 'net')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', p_order => 'a word it does not know')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', p_order => NULL))),
  'ar-poor@ar.test ar-rich@ar.test | ar-poor@ar.test | ar-rich@ar.test | ar-poor@ar.test ar-rich@ar.test | ar-poor@ar.test ar-rich@ar.test');
SELECT pg_temp.assert_eq('by the value when asked for it, as without an order',
  concat_ws(' | ', pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', p_order => 'value')),
    pg_temp.emails(public.analytics_at_risk(ARRAY['high'], '@ar.test', 1, 0, p_order => 'value'))),
  'ar-rich@ar.test ar-poor@ar.test | ar-rich@ar.test');
SELECT pg_temp.assert_eq('one function, so a call without an order is not ambiguous',
  (SELECT count(*)::text FROM pg_proc WHERE proname = 'analytics_at_risk' AND pronamespace = 'public'::regnamespace), '1');

-- ── An organization ─────────────────────────────────────────────────────────
INSERT INTO public.organizations (id, slug, name, kind, owner_user_id, status) VALUES
  ('00000000-0000-4000-8000-000000080120', 'ar-org', 'AR Org', 'team', '00000000-0000-4000-8000-000000080101', 'active');
INSERT INTO public.organization_members (org_id, user_id, role, status) VALUES
  ('00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080101', 'owner', 'active'),
  ('00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080102', 'member', 'active'),
  ('00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080103', 'member', 'active')
ON CONFLICT (org_id, user_id) DO NOTHING;
INSERT INTO public.workspaces (id, org_id, name, slug) VALUES
  ('00000000-0000-4000-8000-000000080130', '00000000-0000-4000-8000-000000080120', 'AR Space', 'ar-space');

INSERT INTO public.customer_days (user_id, day, asked, runs, visits) VALUES
  ('00000000-0000-4000-8000-000000080101', '2026-11-20', 4, 4, 0),
  -- A visit on a day a schedule made fifty results: they are not the member's doing.
  ('00000000-0000-4000-8000-000000080101', '2026-11-21', 0, 50, 1),
  ('00000000-0000-4000-8000-000000080102', '2026-11-27', 0, 0, 2),
  ('00000000-0000-4000-8000-000000080103', '2026-10-01', 2, 9, 3),
  -- What a schedule went on running.
  ('00000000-0000-4000-8000-000000080103', '2026-11-27', 0, 5, 0);

INSERT INTO public.usage_logs (user_id, action, provider, credits_used, credits_charged, status, org_id, workspace_id, created_at) VALUES
  ('00000000-0000-4000-8000-000000080101', 'g', 'kie', 100, 80, 'committed', '00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080130', '2026-11-20T10:00:00Z'),
  ('00000000-0000-4000-8000-000000080101', 'g', 'kie', 60, NULL, 'committed', '00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080130', '2026-10-15T10:00:00Z'),
  ('00000000-0000-4000-8000-000000080101', 'g', 'kie', 999, NULL, 'refunded', '00000000-0000-4000-8000-000000080120', '00000000-0000-4000-8000-000000080130', '2026-11-20T10:00:00Z'),
  -- Their own run, not the organization's.
  ('00000000-0000-4000-8000-000000080101', 'g', 'kie', 500, 500, 'committed', NULL, NULL, '2026-11-20T10:00:00Z');

CREATE FUNCTION pg_temp.org() RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.analytics_organization('00000000-0000-4000-8000-000000080120', '2026-11-28') $$;

SELECT pg_temp.assert_eq('what it spent, of its own runs only',
  (pg_temp.org() -> 'spent')::text, '{"last_30": 80, "before_30": 60}');
SELECT pg_temp.assert_eq('its members with what each did in the last 30 days, the biggest spender first',
  (SELECT string_agg(concat_ws(',', m ->> 'email', m ->> 'role', m ->> 'runs_30', m ->> 'visits_30', m ->> 'credits_30', m ->> 'last_active_on', m ->> 'risk'), ' ' ORDER BY n)
   FROM jsonb_array_elements(pg_temp.org() -> 'members') WITH ORDINALITY x(m, n)),
  'ar-rich@ar.test,owner,4,1,80,2026-11-21,high ar-poor@ar.test,member,0,2,0,2026-11-27,high ar-left@ar.test,member,0,0,0,2026-10-01');
SELECT pg_temp.assert_eq('its workspaces with what each spent',
  (SELECT string_agg(concat_ws(',', w ->> 'name', w ->> 'credits_30'), ' ') FROM jsonb_array_elements(pg_temp.org() -> 'workspaces') w WHERE w ->> 'name' = 'AR Space'), 'AR Space,80');
SELECT pg_temp.assert_eq('no credits are known of one without an account of them',
  concat_ws(' ', coalesce(pg_temp.org() ->> 'credits', 'none'),
    (SELECT coalesce(o ->> 'credits_left', 'none') FROM jsonb_array_elements(public.analytics_organizations('2026-11-28')) o WHERE o ->> 'id' = '00000000-0000-4000-8000-000000080120')), 'none none');
INSERT INTO public.workspaces (id, org_id, name, slug) VALUES
  ('00000000-0000-4000-8000-000000080131', '00000000-0000-4000-8000-000000080120', 'AR Second', 'ar-second');
INSERT INTO public.organization_credit_accounts (org_id, available_credits, lifetime_purchased_credits, lifetime_allocated_credits)
VALUES ('00000000-0000-4000-8000-000000080120', 0, 60000, 60000)
ON CONFLICT (org_id) DO UPDATE SET available_credits = 0, lifetime_purchased_credits = 60000, lifetime_allocated_credits = 60000;
INSERT INTO public.workspace_budgets (workspace_id, allocated_credits, reserved_credits, spent_credits) VALUES
  ('00000000-0000-4000-8000-000000080130', 50000, 100, 14900),
  ('00000000-0000-4000-8000-000000080131', 10000, 0, 0)
ON CONFLICT (workspace_id) DO UPDATE SET allocated_credits = EXCLUDED.allocated_credits, reserved_credits = EXCLUDED.reserved_credits, spent_credits = EXCLUDED.spent_credits;
SELECT pg_temp.assert_eq('one that gave all of its credits to its workspaces still has what they did not spend',
  concat_ws(' ', pg_temp.org() #>> '{credits,left}', pg_temp.org() #>> '{credits,unallocated}',
    (SELECT o ->> 'credits_left' FROM jsonb_array_elements(public.analytics_organizations('2026-11-28')) o WHERE o ->> 'id' = '00000000-0000-4000-8000-000000080120')), '45000 0 45000');
UPDATE public.organization_credit_accounts SET available_credits = 2000 WHERE org_id = '00000000-0000-4000-8000-000000080120';
SELECT pg_temp.assert_eq('and what no workspace was given yet',
  concat_ws(' ', pg_temp.org() #>> '{credits,left}', pg_temp.org() #>> '{credits,unallocated}'), '47000 2000');
INSERT INTO public.invitations (org_id, email, token_hash, invited_by, expires_at, accepted_at, revoked_at) VALUES
  ('00000000-0000-4000-8000-000000080120', 'one@ar.test', 'ar-hash-1', '00000000-0000-4000-8000-000000080101', now() + interval '3 days', NULL, NULL),
  ('00000000-0000-4000-8000-000000080120', 'two@ar.test', 'ar-hash-2', '00000000-0000-4000-8000-000000080101', now() - interval '3 days', NULL, NULL),
  ('00000000-0000-4000-8000-000000080120', 'three@ar.test', 'ar-hash-3', '00000000-0000-4000-8000-000000080101', now() + interval '3 days', now(), NULL),
  ('00000000-0000-4000-8000-000000080120', 'four@ar.test', 'ar-hash-4', '00000000-0000-4000-8000-000000080101', now() + interval '3 days', NULL, now());
SELECT pg_temp.assert_eq('how many are invited and have not answered', pg_temp.org() ->> 'invited', '1');
SELECT pg_temp.assert_eq('its owner', (pg_temp.org() #>> '{organization,owner,email}'), 'ar-rich@ar.test');
SELECT pg_temp.assert_eq('nothing for one that is not there',
  coalesce(public.analytics_organization('00000000-0000-4000-8000-0000000801ff', '2026-11-28')::text, 'none'), 'none');

SELECT pg_temp.assert_eq('in one line: three seats, two of them in use, and the same spend',
  (SELECT concat_ws(' ', o ->> 'members', o ->> 'in_use', o ->> 'spent_30')
   FROM jsonb_array_elements(public.analytics_organizations('2026-11-28')) o WHERE o ->> 'id' = '00000000-0000-4000-8000-000000080120'), '3 2 80');
UPDATE public.organizations SET status = 'deleted' WHERE id = '00000000-0000-4000-8000-000000080120';
SELECT pg_temp.assert_eq('a deleted one is not listed',
  (SELECT count(*)::text FROM jsonb_array_elements(public.analytics_organizations('2026-11-28')) o WHERE o ->> 'id' = '00000000-0000-4000-8000-000000080120'), '0');

-- ── One account's money ─────────────────────────────────────────────────────
INSERT INTO public.stripe_customers (user_id, stripe_customer_id) VALUES
  ('00000000-0000-4000-8000-000000080101', 'cus_ar_rich'), ('00000000-0000-4000-8000-000000080102', 'cus_ar_poor');
INSERT INTO public.stripe_charges (id, customer_id, status, paid, disputed, amount_minor, refunded_minor, currency, created_at) VALUES
  ('ch_ar_1', 'cus_ar_rich', 'succeeded', true, false, 2900, 900, 'usd', '2026-10-05T10:00:00Z'),
  ('ch_ar_2', 'cus_ar_rich', 'succeeded', true, true, 1000, 0, 'usd', '2026-11-05T10:00:00Z'),
  ('ch_ar_3', 'cus_ar_poor', 'succeeded', true, false, 7700, 0, 'usd', '2026-11-06T10:00:00Z');
INSERT INTO public.stripe_refunds (id, charge_id, amount_minor, currency, created_at) VALUES ('re_ar_1', 'ch_ar_1', 900, 'usd', '2026-11-02T10:00:00Z');
INSERT INTO public.stripe_disputes (id, charge_id, status, amount_minor, currency, created_at) VALUES ('dp_ar_1', 'ch_ar_2', 'lost', 1000, 'usd', '2026-11-20T10:00:00Z');
INSERT INTO public.stripe_balance_entries (id, type, reporting_category, amount_minor, fee_minor, net_minor, currency, source_id, created_at) VALUES
  ('txn_ar_1', 'charge', 'charge', 2900, 114, 2786, 'usd', 'ch_ar_1', '2026-10-05T10:00:00Z'),
  ('txn_ar_2', 'refund', 'refund', -900, 0, -900, 'usd', 're_ar_1', '2026-11-02T10:00:00Z'),
  ('txn_ar_3', 'charge', 'charge', 1000, 59, 941, 'usd', 'ch_ar_2', '2026-11-05T10:00:00Z'),
  ('txn_ar_4', 'adjustment', 'dispute', -1000, 1500, -2500, 'usd', 'dp_ar_1', '2026-11-20T10:00:00Z'),
  ('txn_ar_5', 'charge', 'charge', 7700, 253, 7447, 'usd', 'ch_ar_3', '2026-11-06T10:00:00Z'),
  ('txn_ar_6', 'payout', 'payout', -5000, 0, -5000, 'usd', 'po_ar_1', '2026-11-21T10:00:00Z'),
  -- After the refunds were read, though the balance was read since: whether it was given back is not known.
  ('txn_ar_7', 'charge', 'charge', 4400, 158, 4242, 'usd', 'ch_ar_3', '2026-11-27T10:00:00Z');
INSERT INTO public.analytics_sync_state (name, full_at, last_at) VALUES
  ('stripe:balance', '2026-11-01T02:31:00Z', '2026-11-28T02:31:00Z'), ('stripe:charges', '2026-11-01T02:32:00Z', '2026-11-28T02:32:00Z'),
  ('stripe:refunds', '2026-11-01T02:33:00Z', '2026-11-27T02:33:00Z'), ('stripe:disputes', '2026-11-01T02:34:00Z', '2026-11-28T02:34:00Z'),
  ('stripe:events', '2026-11-01T02:35:00Z', '2026-11-02T02:35:00Z')
  ON CONFLICT (name) DO UPDATE SET full_at = EXCLUDED.full_at, last_at = EXCLUDED.last_at;

CREATE FUNCTION pg_temp.money(p jsonb) RETURNS text
LANGUAGE sql AS $$ SELECT coalesce(string_agg(concat_ws(' ', r ->> 'currency', r ->> 'paid_minor', r ->> 'returned_minor', r ->> 'fees_minor', r ->> 'net_minor'), '; '), 'none') FROM jsonb_array_elements(p) r $$;

SELECT pg_temp.assert_eq('a month of one account: paid, returned (a refund and a dispute), fees, what was left',
  pg_temp.money(public.analytics_person_money('00000000-0000-4000-8000-000000080101', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z') -> 'period'), 'usd 1000 1900 1559 -2459');
SELECT pg_temp.assert_eq('all of it, whatever the period',
  pg_temp.money(public.analytics_person_money('00000000-0000-4000-8000-000000080101', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z') -> 'all'), 'usd 3900 1900 1673 327');
SELECT pg_temp.assert_eq('nobody else''s, and no payout',
  pg_temp.money(public.analytics_person_money('00000000-0000-4000-8000-000000080102', NULL, '2026-12-01T00:00:00Z') -> 'all'), 'usd 7700 0 253 7447');
SELECT pg_temp.assert_eq('nothing of who never paid',
  pg_temp.money(public.analytics_person_money('00000000-0000-4000-8000-000000080104', NULL, '2026-12-01T00:00:00Z') -> 'all'), 'none');
CREATE FUNCTION pg_temp.money_until() RETURNS text
LANGUAGE sql AS $$ SELECT coalesce(to_char((public.analytics_person_money('00000000-0000-4000-8000-000000080104', NULL, '2026-12-01T00:00:00Z') ->> 'until')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), 'none') $$;
SELECT pg_temp.assert_eq('and when it was last read: what of it was read longest ago', pg_temp.money_until(), '2026-11-27 02:33');
UPDATE public.analytics_sync_state SET last_at = '2026-11-28T02:33:00Z' WHERE name = 'stripe:refunds';
SELECT pg_temp.assert_eq('and what came since is told once all of it was read',
  pg_temp.money(public.analytics_person_money('00000000-0000-4000-8000-000000080102', NULL, '2026-12-01T00:00:00Z') -> 'all'), 'usd 12100 0 411 11689');
UPDATE public.analytics_sync_state SET full_at = NULL WHERE name = 'stripe:disputes';
SELECT pg_temp.assert_eq('nothing while some of it was never read whole', pg_temp.money_until(), 'none');
DELETE FROM public.analytics_sync_state WHERE name = 'stripe:disputes';
SELECT pg_temp.assert_eq('nor while some of it was not read', pg_temp.money_until(), 'none');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('nobody but the server may ask',
  (SELECT concat_ws(' ',
     has_function_privilege('authenticated', 'public.analytics_at_risk(text[],text,integer,integer,timestamptz,timestamptz,text,text)', 'EXECUTE'),
     has_function_privilege('anon', 'public.analytics_at_risk(text[],text,integer,integer,timestamptz,timestamptz,text,text)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_organization(uuid,date)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_organizations(date)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_person_money(uuid,timestamptz,timestamptz)', 'EXECUTE'),
     has_table_privilege('authenticated', 'public.customer_health', 'SELECT'),
     has_table_privilege('anon', 'public.weekly_people', 'SELECT'),
     has_function_privilege('service_role', 'public.analytics_at_risk(text[],text,integer,integer,timestamptz,timestamptz,text,text)', 'EXECUTE'))), 'f f f f f f f t');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
