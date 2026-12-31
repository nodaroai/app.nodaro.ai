-- 999129: automatic replies on Instagram (comment to private message, and
-- answers to direct messages) for accounts connected as `instagram-standalone`.
--
-- ig_autoreply_rules     what an account answers, and with what. One row per
--                        rule; a rule belongs to one connected account and goes
--                        with it when the account is disconnected.
-- ig_webhook_events      every event Meta delivers, stored as received before it
--                        is handled. `event_key` is unique, so a delivery Meta
--                        repeats is stored and handled once.
-- ig_autoreply_sends     one row per reply sent, refused or skipped: the monthly
--                        allowance, the hourly cap and the one-private-reply-per-
--                        comment rule are all counted from it.
-- ig_autoreply_contacts  the people an account talks to, by their Instagram-
--                        scoped id, with the time of their last message: a
--                        direct message may be answered only within 24 hours.
--
-- Server-only: RLS on, no policies, closed to anon and authenticated, granted
-- to service_role. The server reads and writes them for the signed-in owner.
-- Removing an `instagram-standalone` connection (a disconnect, or the cascade
-- when the person is deleted) deletes the stored events of that Instagram
-- account at once, unless another connection still holds the same account.
-- New tables and one new trigger: nothing the running code does changes.
-- Safe to re-run.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.ig_autoreply_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES public.social_connections(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  trigger         text NOT NULL CHECK (trigger IN ('comment', 'dm')),
  keywords        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(keywords) <= 20),
  match_mode      text NOT NULL DEFAULT 'contains' CHECK (match_mode IN ('contains', 'exact')),
  media_ids       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(media_ids) <= 50),
  public_reply    text CHECK (public_reply IS NULL OR char_length(public_reply) BETWEEN 1 AND 2200),
  dm_text         text NOT NULL CHECK (char_length(dm_text) BETWEEN 1 AND 1000),
  dm_button_title text CHECK (dm_button_title IS NULL OR char_length(dm_button_title) BETWEEN 1 AND 20),
  dm_button_url   text CHECK (dm_button_url IS NULL OR dm_button_url ~ '^https://'),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ig_autoreply_rules_button_pair CHECK ((dm_button_title IS NULL) = (dm_button_url IS NULL))
);
CREATE INDEX IF NOT EXISTS ig_autoreply_rules_connection_idx ON public.ig_autoreply_rules (connection_id, active);
CREATE INDEX IF NOT EXISTS ig_autoreply_rules_user_idx ON public.ig_autoreply_rules (user_id);

CREATE TABLE IF NOT EXISTS public.ig_webhook_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key     text NOT NULL UNIQUE,
  ig_account_id text NOT NULL,
  field         text NOT NULL,
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'ignored', 'failed')),
  error         text,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS ig_webhook_events_status_idx ON public.ig_webhook_events (status, received_at);

CREATE TABLE IF NOT EXISTS public.ig_autoreply_sends (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  connection_id      uuid NOT NULL REFERENCES public.social_connections(id) ON DELETE CASCADE,
  rule_id            uuid REFERENCES public.ig_autoreply_rules(id) ON DELETE SET NULL,
  event_id           uuid REFERENCES public.ig_webhook_events(id) ON DELETE SET NULL,
  kind               text NOT NULL CHECK (kind IN ('private_reply', 'dm', 'public_reply')),
  status             text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  reason             text,
  recipient_id       text,
  recipient_username text,
  comment_id         text,
  message_id         text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
-- One private reply per comment, and one public reply per comment: Instagram
-- allows one, and a repeated event must never send a second.
CREATE UNIQUE INDEX IF NOT EXISTS ig_autoreply_sends_one_per_comment
  ON public.ig_autoreply_sends (connection_id, comment_id, kind)
  WHERE comment_id IS NOT NULL AND status = 'sent';
CREATE INDEX IF NOT EXISTS ig_autoreply_sends_user_created_idx ON public.ig_autoreply_sends (user_id, created_at);
CREATE INDEX IF NOT EXISTS ig_autoreply_sends_connection_created_idx ON public.ig_autoreply_sends (connection_id, kind, created_at);

CREATE TABLE IF NOT EXISTS public.ig_autoreply_contacts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  connection_id    uuid NOT NULL REFERENCES public.social_connections(id) ON DELETE CASCADE,
  igsid            text NOT NULL,
  username         text,
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ig_autoreply_contacts_unique UNIQUE (connection_id, igsid)
);

ALTER TABLE public.ig_autoreply_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ig_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ig_autoreply_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ig_autoreply_contacts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ig_autoreply_rules FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ig_webhook_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ig_autoreply_sends FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ig_autoreply_contacts FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ig_autoreply_rules TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ig_webhook_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ig_autoreply_sends TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ig_autoreply_contacts TO service_role;

-- A removed connection takes its account's stored events with it. Rules, sends
-- and contacts go by their foreign key; events name only the Instagram account,
-- so they are deleted here. Runs for a disconnect and for the cascade when the
-- person is deleted. Kept when another connection still holds the account.
CREATE OR REPLACE FUNCTION public.ig_connection_forget_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.platform = 'instagram-standalone'
     AND NOT EXISTS (SELECT 1 FROM public.social_connections AS c
                      WHERE c.platform = 'instagram-standalone'
                        AND c.platform_user_id = OLD.platform_user_id
                        AND c.id <> OLD.id) THEN
    DELETE FROM public.ig_webhook_events WHERE ig_account_id = OLD.platform_user_id;
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.ig_connection_forget_events() FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS ig_webhook_events_account_idx ON public.ig_webhook_events (ig_account_id);

DROP TRIGGER IF EXISTS ig_connection_forget_events ON public.social_connections;
CREATE TRIGGER ig_connection_forget_events
  AFTER DELETE ON public.social_connections
  FOR EACH ROW EXECUTE FUNCTION public.ig_connection_forget_events();

NOTIFY pgrst, 'reload schema';
