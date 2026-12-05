-- 903 — the index the alternate route's daily checks read for routed image jobs
-- (ee/billing/video-route-account.ts `routedImageJobsBetween`), alone in its own
-- file for 738's reasoning: each migration file runs in one transaction, so a
-- plain CREATE INDEX beside another would hold SHARE on jobs across both full
-- reads; alone here the build takes SHARE on jobs once — writes wait for it,
-- reads do not. Apply off-peak.
--
-- The checks read, once a day,
--   WHERE provider_kind = 'alternate-image-route' AND completed_at >= … AND completed_at < …
-- the image jobs a route ran that completed in the days they check, through
-- this partial index of exactly those rows: every other job (every image on
-- the default provider) stays out of it. 738's index covers only
-- 'alternate-route' (the video jobs), so without this one the read would
-- reach every image job through the job-type index.
--
-- The lock_timeout bounds the wait for SHARE behind a long writer (even a
-- re-run takes the lock before IF NOT EXISTS is checked): a failed, safely
-- retried migration rather than every jobs write queued behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_jobs_image_route_completed
  ON public.jobs (completed_at)
  WHERE provider_kind = 'alternate-image-route';
