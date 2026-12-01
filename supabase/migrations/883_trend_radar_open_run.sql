-- 883 — a Trend Radar run that a restart cut short is continued.
--
-- The day is claimed before the run starts, and the run lived only in the
-- process that started it: a deploy in the middle ended the day's reading.
-- The open run is now recorded on the settings row and kept alive by a
-- heartbeat; when the heartbeat stops, the next tick continues the run with
-- the candidates it had not read yet.
--
-- `run_id`: the run that is open, owned by one process (NULL: none).
-- `run_day`: its day, Israel time. `run_started_at`: when it first started.
-- `run_beat_at`: its last heartbeat. `run_resumes`: how often it was continued.
-- `run_searches_before`: the day's searches when it first started.
--
-- Additive and safe to re-run. The server reads and writes these columns
-- tolerantly: staging runs this code on the shared database before the
-- migration reaches it.
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.trend_radar_settings
  ADD COLUMN IF NOT EXISTS run_id UUID NULL,
  ADD COLUMN IF NOT EXISTS run_day DATE NULL,
  ADD COLUMN IF NOT EXISTS run_started_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS run_beat_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS run_resumes INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS run_searches_before INT NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.trend_radar_settings.run_id IS
  'Trend Radar (883): the open run, owned by one process; NULL when none. A run whose run_beat_at stopped is continued by the next tick.';
