-- 993 — public.analytics_run_lane files a streamed text call the stream heartbeat
-- watched (provider_kind 'anthropic-sync-heartbeat', written only while the app
-- setting metered_sweep_return_unknown_cost is on) under the same lane as
-- 'anthropic-sync': 'text-models', unless the provider it names says otherwise.
--
-- The body is 870's (the function's only definition before this file), with that
-- one WHEN added after the 'anthropic-sync' one. CREATE OR REPLACE keeps the
-- function's owner, its grants (service_role only) and its comment.
--
-- Locks: none on any table; the function is replaced in place.
CREATE OR REPLACE FUNCTION public.analytics_run_lane(p_provider_kind text, p_provider text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_provider_kind LIKE 'kie%' THEN 'kie'
    WHEN p_provider_kind LIKE 'fal%' THEN 'fal'
    WHEN p_provider_kind LIKE 'replicate%' THEN 'replicate'
    WHEN p_provider_kind LIKE 'elevenlabs%' THEN 'elevenlabs'
    WHEN p_provider_kind = 'heygen' THEN 'heygen'
    WHEN p_provider_kind = 'alternate-route' THEN 'alternate'
    WHEN p_provider_kind = 'house-model' THEN 'own'
    WHEN p_provider IN ('kie', 'fal', 'heygen', 'alternate') THEN p_provider
    WHEN p_provider LIKE 'replicate%' THEN 'replicate'
    WHEN p_provider LIKE 'elevenlabs%' THEN 'elevenlabs'
    WHEN p_provider = 'direct-anthropic' THEN 'anthropic'
    WHEN p_provider = 'direct-gemini' THEN 'google'
    WHEN p_provider_kind = 'anthropic-sync' THEN 'text-models'
    WHEN p_provider_kind = 'anthropic-sync-heartbeat' THEN 'text-models'
    ELSE 'unknown'
  END;
$$;
