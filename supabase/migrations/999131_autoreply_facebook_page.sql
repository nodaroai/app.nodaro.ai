-- 999131: Nodaro Chat on a Facebook Page.
--
-- An Instagram professional account that is linked to a Facebook Page gets its
-- messages through that Page: the app must also be subscribed on the Page,
-- with the Page's own access token, and replies to its messages go out from
-- the Page. The same Page can then be answered on Facebook too (comments on
-- its posts, and Messenger messages).
--
-- ig_autoreply_pages   the Facebook Page linked to one connected Instagram
--                      account (`instagram-standalone`), with the Page's own
--                      access token, encrypted by the server before it is
--                      written. One Page per Instagram account (Meta links an
--                      account to one Page). It goes with the account when the
--                      account is disconnected.
-- ig_autoreply_rules.channel  where a rule answers: `instagram` (every rule
--                      so far) or `facebook` (the linked Page's comments and
--                      Messenger messages).
-- ig_autoreply_sends.channel  where a reply went.
--
-- Server-only like the other ig_* tables: RLS on, no policies, closed to anon
-- and authenticated, granted to service_role. Removing a Page row deletes the
-- stored webhook events of that Page at once, unless another row still holds
-- the same Page.
-- New table, two columns with a default, one trigger: nothing the running code
-- does changes. Safe to re-run.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.ig_autoreply_pages (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  connection_id          uuid NOT NULL REFERENCES public.social_connections(id) ON DELETE CASCADE,
  page_id                text NOT NULL CHECK (page_id ~ '^[0-9]{1,32}$'),
  page_name              text NOT NULL CHECK (char_length(page_name) BETWEEN 1 AND 200),
  instagram_account_id   text NOT NULL,
  access_token_encrypted text NOT NULL,
  token_expires_at       timestamptz,
  reconnect_needed       boolean NOT NULL DEFAULT false,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ig_autoreply_pages_one_per_account UNIQUE (connection_id)
);
CREATE INDEX IF NOT EXISTS ig_autoreply_pages_page_idx ON public.ig_autoreply_pages (page_id);
CREATE INDEX IF NOT EXISTS ig_autoreply_pages_user_idx ON public.ig_autoreply_pages (user_id);

ALTER TABLE public.ig_autoreply_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ig_autoreply_pages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ig_autoreply_pages TO service_role;

ALTER TABLE public.ig_autoreply_rules
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'instagram';
ALTER TABLE public.ig_autoreply_sends
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'instagram';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ig_autoreply_rules_channel_check') THEN
    ALTER TABLE public.ig_autoreply_rules
      ADD CONSTRAINT ig_autoreply_rules_channel_check CHECK (channel IN ('instagram', 'facebook'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ig_autoreply_sends_channel_check') THEN
    ALTER TABLE public.ig_autoreply_sends
      ADD CONSTRAINT ig_autoreply_sends_channel_check CHECK (channel IN ('instagram', 'facebook'));
  END IF;
END $$;

-- A removed Page row takes the Page's stored events with it (they name only
-- the Page). Runs for a disconnect of the Instagram account (the cascade), for
-- a Page replaced by another, and for the person's deletion. Kept when another
-- row still holds the same Page.
CREATE OR REPLACE FUNCTION public.ig_page_forget_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR NEW.page_id IS DISTINCT FROM OLD.page_id)
     AND NOT EXISTS (SELECT 1 FROM public.ig_autoreply_pages AS p
                      WHERE p.page_id = OLD.page_id AND p.id <> OLD.id) THEN
    DELETE FROM public.ig_webhook_events WHERE ig_account_id = OLD.page_id;
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.ig_page_forget_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ig_page_forget_events ON public.ig_autoreply_pages;
CREATE TRIGGER ig_page_forget_events
  AFTER DELETE OR UPDATE OF page_id ON public.ig_autoreply_pages
  FOR EACH ROW EXECUTE FUNCTION public.ig_page_forget_events();

NOTIFY pgrst, 'reload schema';
