-- ============================================================================
-- The acquisition journey: where each visitor came from, what they looked at,
-- and what they did, from the first visit to the first payment.
--
-- 1. visitor_sessions: one row per visit (a run of pages with no gap of 30
--    minutes or more), keyed by the browser's own session id. A visit holds
--    how it arrived: the landing page, the referrer's host, the UTM tags, the
--    ad click ids, and the channel the server derived from them
--    (ee/journey/channel.ts), plus the country and device.
-- 2. pageviews: each page of a visit, on any Nodaro site (the shared header
--    sends them, with one visitor id across the sites).
-- 3. journey_events: the product steps that matter for the funnel: signup,
--    the free credits, the first generation, a checkout opened, a payment.
--
-- A visitor is a browser before it is an account. visitor_id is the id the
-- shared header keeps in a first-party cookie on .nodaro.ai; user_id is NULL
-- until the visitor signs up or signs in, when link_visitor_to_user() moves
-- every earlier row of that browser to the account.
--
-- Written only by the server (service role), from what the Nodaro sites'
-- shared header sends where the sites' own analytics run (never in a frame,
-- never when the browser asks not to be tracked). RLS on, no policies: nobody
-- reads these through PostgREST; the admin panel reads them through the backend.
--
-- profiles gains last_touch_*: the channel of the visit before the account's
-- first payment, next to first_touch_channel (migration 270).
-- ============================================================================
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.visitor_sessions (
  id uuid PRIMARY KEY,
  visitor_id uuid NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  site text NOT NULL,
  landing_path text NOT NULL,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text,
  gclid text,
  click_id_kind text,
  channel text NOT NULL,
  source text,
  country text,
  device text,
  pageview_count integer NOT NULL DEFAULT 0,
  CONSTRAINT visitor_sessions_channel_check CHECK (channel ~ '^[a-z][a-z-]{0,39}$'),
  CONSTRAINT visitor_sessions_device_check CHECK (device IS NULL OR device IN ('desktop', 'mobile', 'tablet')),
  CONSTRAINT visitor_sessions_country_check CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  CONSTRAINT visitor_sessions_click_id_kind_check CHECK (click_id_kind IS NULL OR click_id_kind IN ('gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id'))
);

COMMENT ON TABLE public.visitor_sessions IS
  'One visit of a browser to a Nodaro site and how it arrived. Written by POST /v1/journey/collect, service role only. Migration 733.';

CREATE INDEX IF NOT EXISTS idx_visitor_sessions_visitor ON public.visitor_sessions (visitor_id, started_at);
CREATE INDEX IF NOT EXISTS idx_visitor_sessions_user ON public.visitor_sessions (user_id, started_at) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_visitor_sessions_started ON public.visitor_sessions (started_at);

CREATE TABLE IF NOT EXISTS public.pageviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.visitor_sessions(id) ON DELETE CASCADE,
  visitor_id uuid NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  site text NOT NULL,
  path text NOT NULL,
  title text
);

COMMENT ON TABLE public.pageviews IS
  'A page of a visit (visitor_sessions), on any Nodaro site. Service role only. Migration 733.';

CREATE INDEX IF NOT EXISTS idx_pageviews_session ON public.pageviews (session_id, at);
CREATE INDEX IF NOT EXISTS idx_pageviews_user ON public.pageviews (user_id, at) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pageviews_at ON public.pageviews (at);
-- link_visitor_to_user() moves a browser's unlinked pages at every sign-in.
CREATE INDEX IF NOT EXISTS idx_pageviews_visitor_unlinked ON public.pageviews (visitor_id) WHERE user_id IS NULL;

CREATE TABLE IF NOT EXISTS public.journey_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visitor_id uuid,
  session_id uuid REFERENCES public.visitor_sessions(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  props jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- One row per (account, step) for the steps that happen once.
  once_key text,
  CONSTRAINT journey_events_name_check CHECK (name IN (
    'signup', 'login', 'credits_claimed', 'first_generation', 'checkout_started', 'paid', 'onboarding_answer'
  )),
  CONSTRAINT journey_events_props_size CHECK (pg_column_size(props) <= 4096)
);

COMMENT ON TABLE public.journey_events IS
  'A product step of the funnel (signup, free credits, first generation, checkout, payment). Service role only. Migration 733.';

CREATE INDEX IF NOT EXISTS idx_journey_events_user ON public.journey_events (user_id, at) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journey_events_visitor ON public.journey_events (visitor_id, at) WHERE visitor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journey_events_name_at ON public.journey_events (name, at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_journey_events_once ON public.journey_events (once_key) WHERE once_key IS NOT NULL;

ALTER TABLE public.visitor_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pageviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journey_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.visitor_sessions FROM anon, authenticated;
REVOKE ALL ON public.pageviews FROM anon, authenticated;
REVOKE ALL ON public.journey_events FROM anon, authenticated;

-- ── Last touch ──────────────────────────────────────────────────────────────
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_touch_channel text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_touch_at timestamptz;

COMMENT ON COLUMN public.profiles.last_touch_channel IS
  'The channel of the last visit before the account''s first payment (or before signup, until it pays). Written by the server from visitor_sessions. Migration 733.';
COMMENT ON COLUMN public.profiles.last_touch_at IS
  'When the visit of last_touch_channel started. Migration 733.';

-- ── Linking a browser to its account ────────────────────────────────────────
-- Moves every row of a visitor that has no account yet to the account, and
-- returns how many visits it moved. A visitor already linked to another
-- account (a shared computer) keeps its rows: the server files a linked
-- browser's new visits under its account as they arrive (ee/journey/store.ts),
-- so the new account gets only the visits it was the first to claim.
CREATE OR REPLACE FUNCTION public.link_visitor_to_user(p_visitor_id uuid, p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  moved integer;
BEGIN
  UPDATE public.visitor_sessions SET user_id = p_user_id
    WHERE visitor_id = p_visitor_id AND user_id IS NULL;
  GET DIAGNOSTICS moved = ROW_COUNT;
  UPDATE public.pageviews SET user_id = p_user_id
    WHERE visitor_id = p_visitor_id AND user_id IS NULL;
  UPDATE public.journey_events SET user_id = p_user_id
    WHERE visitor_id = p_visitor_id AND user_id IS NULL;
  RETURN moved;
END;
$$;

REVOKE ALL ON FUNCTION public.link_visitor_to_user(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.link_visitor_to_user(uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.link_visitor_to_user(uuid, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.link_visitor_to_user(uuid, uuid) TO service_role;
