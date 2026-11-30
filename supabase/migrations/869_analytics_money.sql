-- ============================================================================
-- 869 — customer analytics: what Stripe says about money, and the nightly
-- run's own notes (ee/analytics/).
--
-- The app's `transactions` table says what the app recorded; a webhook that
-- failed, a fee, a dispute, a failed payment and a cancellation reason are not
-- in it. Every night the server reads those from Stripe itself into the tables
-- below: amounts (in the currency's smallest unit), states, times, ids and
-- reason codes. Never a name, an email, an address, a card, a description or
-- anything a person wrote (ee/analytics/stripe/rows.ts reads the properties it
-- names and no others). A row holds Stripe's customer id; the link from it to
-- an account is `stripe_customers`, which goes with the account, so a money
-- row kept for bookkeeping no longer names anyone once the account is deleted.
--
-- 1. analytics_sync_state: what was copied or pulled last, per table.
-- 2. analytics_runs: the log of the nightly run, a step at a time.
-- 3. stripe_*: one table per kind of Stripe object, keyed by Stripe's id, so
--    reading a row twice changes nothing.
--
-- Written and read by the server only (service role). RLS on, no policies.
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.analytics_sync_state (
  -- 'warehouse:jobs', 'stripe:charges', …
  name text PRIMARY KEY,
  -- The columns (and how each is read) the whole history was last copied with.
  shape text,
  full_at timestamptz,
  last_at timestamptz,
  last_rows integer,
  -- A copy that would have removed most of its table was refused, and read this many rows.
  refused_rows integer,
  problem text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.analytics_sync_state IS
  'What the nightly analytics run copied or pulled last, per table. Service role only. Migration 869.';

CREATE TABLE IF NOT EXISTS public.analytics_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_by text NOT NULL DEFAULT 'schedule',
  status text NOT NULL DEFAULT 'running',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  -- [{ step, status, ms, detail?, problem? }], written after each step.
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT analytics_runs_started_by_check CHECK (started_by IN ('schedule', 'admin')),
  CONSTRAINT analytics_runs_status_check CHECK (status IN ('running', 'ok', 'partial', 'failed'))
);

COMMENT ON TABLE public.analytics_runs IS
  'The log of the nightly analytics run, a step at a time. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_analytics_runs_started ON public.analytics_runs (started_at DESC);

-- ── Stripe ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stripe_balance_entries (
  id text PRIMARY KEY,
  type text NOT NULL,
  reporting_category text NOT NULL,
  status text,
  amount_minor bigint NOT NULL,
  fee_minor bigint NOT NULL,
  net_minor bigint NOT NULL,
  currency text NOT NULL,
  -- The charge, refund or dispute it came from.
  source_id text,
  created_at timestamptz NOT NULL,
  available_at timestamptz,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_balance_entries IS
  'Every movement of the Stripe balance, with its fee: what Stripe''s own totals are made of. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_balance_entries_created ON public.stripe_balance_entries (created_at);
CREATE INDEX IF NOT EXISTS idx_stripe_balance_entries_source ON public.stripe_balance_entries (source_id);

CREATE TABLE IF NOT EXISTS public.stripe_charges (
  id text PRIMARY KEY,
  customer_id text,
  payment_intent_id text,
  status text NOT NULL,
  paid boolean NOT NULL,
  disputed boolean NOT NULL,
  amount_minor bigint NOT NULL,
  refunded_minor bigint NOT NULL,
  currency text NOT NULL,
  failure_code text,
  -- Why the bank or Stripe declined it, as a code.
  decline_code text,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_charges IS
  'Every Stripe charge, the failed ones too. No card, name or email. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_charges_created ON public.stripe_charges (created_at);
CREATE INDEX IF NOT EXISTS idx_stripe_charges_customer ON public.stripe_charges (customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stripe_charges_intent ON public.stripe_charges (payment_intent_id);

CREATE TABLE IF NOT EXISTS public.stripe_refunds (
  id text PRIMARY KEY,
  charge_id text,
  payment_intent_id text,
  status text,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  reason text,
  failure_reason text,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_refunds IS
  'Every Stripe refund and its reason code. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_refunds_charge ON public.stripe_refunds (charge_id);

CREATE TABLE IF NOT EXISTS public.stripe_disputes (
  id text PRIMARY KEY,
  charge_id text,
  payment_intent_id text,
  status text NOT NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_disputes IS
  'Every Stripe dispute and how it stands. No evidence. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_disputes_charge ON public.stripe_disputes (charge_id);

CREATE TABLE IF NOT EXISTS public.stripe_invoices (
  id text PRIMARY KEY,
  customer_id text,
  subscription_id text,
  -- The payment that paid it, to join it to its charge.
  payment_intent_id text,
  status text,
  billing_reason text,
  amount_due_minor bigint NOT NULL,
  amount_paid_minor bigint NOT NULL,
  amount_remaining_minor bigint NOT NULL,
  total_minor bigint NOT NULL,
  currency text NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0,
  attempted boolean NOT NULL DEFAULT false,
  next_attempt_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_invoices IS
  'Every Stripe invoice, the unpaid and failed ones too. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_invoices_customer ON public.stripe_invoices (customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stripe_invoices_subscription ON public.stripe_invoices (subscription_id, created_at);

CREATE TABLE IF NOT EXISTS public.stripe_invoice_lines (
  id text PRIMARY KEY,
  invoice_id text NOT NULL,
  subscription_id text,
  price_id text,
  amount_minor bigint NOT NULL,
  -- What was taken off it.
  discount_minor bigint NOT NULL DEFAULT 0,
  currency text NOT NULL,
  quantity integer,
  proration boolean NOT NULL DEFAULT false,
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_invoice_lines IS
  'What each Stripe invoice charged for, and for which period. No description. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_invoice_lines_invoice ON public.stripe_invoice_lines (invoice_id);
CREATE INDEX IF NOT EXISTS idx_stripe_invoice_lines_subscription ON public.stripe_invoice_lines (subscription_id, period_start);

CREATE TABLE IF NOT EXISTS public.stripe_subscription_states (
  id text PRIMARY KEY,
  customer_id text,
  status text NOT NULL,
  price_id text,
  -- What it brings in a month, in the currency's smallest unit (a yearly price over twelve).
  monthly_minor bigint,
  currency text,
  interval text,
  interval_count integer,
  quantity integer,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancel_at timestamptz,
  canceled_at timestamptz,
  ended_at timestamptz,
  trial_end timestamptz,
  collection_paused boolean NOT NULL DEFAULT false,
  -- Why it was cancelled, as Stripe's codes; never what the person wrote.
  cancel_reason text,
  cancel_feedback text,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_subscription_states IS
  'Every Stripe subscription as Stripe has it now, with its cancellation reason codes. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_subscription_states_customer ON public.stripe_subscription_states (customer_id);

CREATE TABLE IF NOT EXISTS public.stripe_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  object_kind text,
  object_id text,
  customer_id text,
  subscription_id text,
  amount_minor bigint,
  currency text,
  status text,
  previous_status text,
  -- A failure, refund, dispute or cancellation reason, as Stripe's code.
  reason text,
  -- Of a subscription: its price, what it brings in a month, and the price it had before this change.
  price_id text,
  monthly_minor bigint,
  previous_price_id text,
  created_at timestamptz NOT NULL,
  pulled_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_events IS
  'Stripe''s own event log (it keeps 30 days), as ids, states, amounts and reason codes. Service role only. Migration 869.';

CREATE INDEX IF NOT EXISTS idx_stripe_events_created ON public.stripe_events (created_at);
CREATE INDEX IF NOT EXISTS idx_stripe_events_type ON public.stripe_events (type, created_at);

ALTER TABLE public.analytics_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_balance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_subscription_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.analytics_sync_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.analytics_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_balance_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_charges FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_refunds FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_disputes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_invoice_lines FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_subscription_states FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stripe_events FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.analytics_sync_state TO service_role;
GRANT ALL ON public.analytics_runs TO service_role;
GRANT ALL ON public.stripe_balance_entries TO service_role;
GRANT ALL ON public.stripe_charges TO service_role;
GRANT ALL ON public.stripe_refunds TO service_role;
GRANT ALL ON public.stripe_disputes TO service_role;
GRANT ALL ON public.stripe_invoices TO service_role;
GRANT ALL ON public.stripe_invoice_lines TO service_role;
GRANT ALL ON public.stripe_subscription_states TO service_role;
GRANT ALL ON public.stripe_events TO service_role;
