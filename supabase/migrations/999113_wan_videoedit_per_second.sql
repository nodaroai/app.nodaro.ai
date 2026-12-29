-- Wan 2.7 VideoEdit is priced per second of the clip it delivers, at the size it
-- renders, with no minimum above its shortest clip. Values MUST match
-- STATIC_CREDIT_COSTS (static-costs-match-migrations.test.ts).
--
-- - wan-videoedit:<N>s:<720p|1080p>: one new row per second, 2-10 s, at each
--   size. A run is charged the row of its seconds.
-- - The bare id stays for the runs that name it, repriced to 5 s at 1080p, what
--   the bare ids of the two other Wan 2.7 video models stand for.
-- - The two per-4s rows stay as they are: the price of four seconds.
--
-- WHY A SELECT AND NOT A PLAIN VALUES LIST: see 590. The credit check reads the
-- switches of the row a run is priced on, so a plan limit or a switch-off an
-- administrator set must not be lost because the run now has a new row. Each
-- new row takes `is_enabled`, `tier_restriction` and `category` from the row
-- that priced the same run before: the bare id up to 8 s at 720p and up to 5 s
-- at 1080p, the size's per-4s row past them. An earlier row this deployment does
-- not have gives the defaults a row-less id prices with (enabled, unrestricted)
-- in 'video'. The ids and prices are literals, never read from an earlier row.
-- Proven by supabase/tests/wan-videoedit-per-second.behavior.sql.
--
-- ON CONFLICT DO NOTHING keeps any admin override, and makes a second run a
-- no-op.

SELECT public.seed_model_price('wan-videoedit', 300);

INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, tier_restriction, category)
SELECT
  priced.model_identifier,
  priced.credit_cost,
  CASE WHEN earlier.model_identifier IS NULL THEN true ELSE earlier.is_enabled END,
  earlier.tier_restriction,
  CASE WHEN earlier.model_identifier IS NULL THEN 'video' ELSE earlier.category END
FROM (VALUES
  ('wan-videoedit:2s:720p', 80, 'wan-videoedit'),
  ('wan-videoedit:3s:720p', 120, 'wan-videoedit'),
  ('wan-videoedit:4s:720p', 160, 'wan-videoedit'),
  ('wan-videoedit:5s:720p', 200, 'wan-videoedit'),
  ('wan-videoedit:6s:720p', 240, 'wan-videoedit'),
  ('wan-videoedit:7s:720p', 280, 'wan-videoedit'),
  ('wan-videoedit:8s:720p', 320, 'wan-videoedit'),
  ('wan-videoedit:9s:720p', 360, 'wan-videoedit:720p:per-4s'),
  ('wan-videoedit:10s:720p', 400, 'wan-videoedit:720p:per-4s'),
  ('wan-videoedit:2s:1080p', 120, 'wan-videoedit'),
  ('wan-videoedit:3s:1080p', 180, 'wan-videoedit'),
  ('wan-videoedit:4s:1080p', 240, 'wan-videoedit'),
  ('wan-videoedit:5s:1080p', 300, 'wan-videoedit'),
  ('wan-videoedit:6s:1080p', 360, 'wan-videoedit:1080p:per-4s'),
  ('wan-videoedit:7s:1080p', 420, 'wan-videoedit:1080p:per-4s'),
  ('wan-videoedit:8s:1080p', 480, 'wan-videoedit:1080p:per-4s'),
  ('wan-videoedit:9s:1080p', 540, 'wan-videoedit:1080p:per-4s'),
  ('wan-videoedit:10s:1080p', 600, 'wan-videoedit:1080p:per-4s')
) AS priced(model_identifier, credit_cost, earlier_identifier)
LEFT JOIN public.model_pricing AS earlier ON earlier.model_identifier = priced.earlier_identifier
ON CONFLICT (model_identifier) DO NOTHING;
