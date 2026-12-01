-- Purchase locks: an account the deployment's purchase policy judges to be
-- misusing payments is locked for buying for a while, and every payment
-- attempt is kept with the path it took through that policy, for the admin to
-- read. The policy itself (its rules and their wording) is the deployment's,
-- loaded at boot; nothing here names a rule.
--
-- purchase_locks   one row per lock. A lock holds until it is released (by an
--                  admin, or closed as lapsed once its time is up), so one is
--                  open per account and install at a time.
-- payment_checks   one row per payment attempt the customer started, and one
--                  per request to buy that a lock refused. `steps` is the
--                  policy's answer to each of its questions, in order.
--
-- Staging and production share this database and the same accounts, so both
-- tables say which install wrote the row (runtime_env): a test payment on
-- staging must never lock an account in production.
--
-- A card is kept as a keyed digest (card_key), its brand and last four digits;
-- the cardholder's name as a keyed digest only. Never a number or a name.
--
-- Server only: RLS on, no policy, no privilege for the client roles.

CREATE TABLE IF NOT EXISTS public.purchase_locks (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  runtime_env     text        NOT NULL,
  -- The policy's key for what locked the account.
  reason          text        NOT NULL CHECK (reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  locked_at       timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  -- Also refuse spending credits while the lock holds.
  freeze_spending boolean     NOT NULL DEFAULT false,
  released_at     timestamptz,
  released_by     uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT purchase_locks_ends_after_start CHECK (expires_at > locked_at),
  CONSTRAINT purchase_locks_released_after_start CHECK (released_at IS NULL OR released_at >= locked_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS purchase_locks_one_open
  ON public.purchase_locks (user_id, runtime_env)
  WHERE released_at IS NULL;

-- The locks in force, read by every process on a timer.
CREATE INDEX IF NOT EXISTS purchase_locks_open_by_end
  ON public.purchase_locks (runtime_env, expires_at)
  WHERE released_at IS NULL;

ALTER TABLE public.purchase_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.purchase_locks FROM PUBLIC;
REVOKE ALL ON TABLE public.purchase_locks FROM anon;
REVOKE ALL ON TABLE public.purchase_locks FROM authenticated;
GRANT ALL ON TABLE public.purchase_locks TO service_role;

CREATE TABLE IF NOT EXISTS public.payment_checks (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  runtime_env     text        NOT NULL,
  livemode        boolean     NOT NULL,
  kind            text        NOT NULL CHECK (kind IN ('attempt', 'request')),
  -- The Stripe event an attempt was learned from: written once per install
  -- (payment_checks_one_per_event below), so a redelivery writes nothing.
  stripe_event_id text,
  -- The Stripe customer the attempt was made on (an account's own, or an
  -- organization's): whose open payment pages a lock closes.
  stripe_customer_id text,
  -- What groups the attempts of one purchase: the payment it was made on.
  purchase_ref    text        NOT NULL,
  charge_id       text,
  product         text        CHECK (product IN ('plan', 'upgrade', 'credits')),
  amount_minor    integer     CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency        text,
  succeeded       boolean     NOT NULL DEFAULT false,
  refused_by      text        CHECK (refused_by IN ('stripe', 'bank', 'other')),
  failure_code    text,
  decline_code    text,
  card_key        text,
  cardholder_key  text,
  card_brand      text,
  card_last4      text        CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),
  outcome         text        NOT NULL CHECK (outcome IN ('refused', 'locked', 'paid', 'retry')),
  -- The policy's key for what locked the account, when this attempt did.
  rule            text        CHECK (rule IS NULL OR rule ~ '^[a-z][a-z0-9_]{0,63}$'),
  steps           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  lock_id         uuid        REFERENCES public.purchase_locks(id) ON DELETE SET NULL,
  occurred_at     timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- When everything the row's event called for was done (the decision final,
  -- its lock placed and linked). An attempt still NULL here is taken up again
  -- when Stripe delivers its event again.
  settled_at      timestamptz,
  CONSTRAINT payment_checks_attempt_has_event CHECK (kind <> 'attempt' OR stripe_event_id IS NOT NULL)
);

-- One row per Stripe event AND install: two installs that hear the same event
-- (staging beside a developer's listener) each keep their own.
CREATE UNIQUE INDEX IF NOT EXISTS payment_checks_one_per_event
  ON public.payment_checks (stripe_event_id, runtime_env)
  WHERE stripe_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payment_checks_by_time
  ON public.payment_checks (runtime_env, occurred_at DESC);
CREATE INDEX IF NOT EXISTS payment_checks_by_user
  ON public.payment_checks (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS payment_checks_by_card
  ON public.payment_checks (card_key, occurred_at DESC)
  WHERE card_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_checks_by_purchase
  ON public.payment_checks (purchase_ref);
CREATE INDEX IF NOT EXISTS payment_checks_by_lock
  ON public.payment_checks (lock_id)
  WHERE lock_id IS NOT NULL;

ALTER TABLE public.payment_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payment_checks FROM PUBLIC;
REVOKE ALL ON TABLE public.payment_checks FROM anon;
REVOKE ALL ON TABLE public.payment_checks FROM authenticated;
GRANT ALL ON TABLE public.payment_checks TO service_role;

NOTIFY pgrst, 'reload schema';
