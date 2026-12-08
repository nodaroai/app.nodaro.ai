-- Where a job's recorded provider cost came from (jobs.provider_cost_basis).
--
-- `jobs.provider_cost` is written by many lanes, and the figure means
-- different things: on some it is the provider's own statement of the task's
-- bill (read off its task record), on others a fixed figure from the model's
-- list, on others a figure the code computes from the run's settings or
-- measured seconds. Nothing on the row said which, so a reader of the row
-- could not tell a stated bill from an estimate. The new column says it:
--   'provider_bill' - the provider's own statement of the task's bill
--   'list_price'    - the model's fixed list figure
--   'formula'       - computed by the code from the run's settings or seconds
--   NULL            - not stated (every row written before this column, and a
--                     lane that does not state it yet)
--
-- Written only beside `provider_cost`, through the backend's one cost funnel
-- (backend/src/lib/job-cost-columns.ts): a new cost always rewrites it, so a
-- stated basis never outlives the figure it describes. The backend writes it
-- only once it has seen the column, so code that runs before this migration
-- reaches a database keeps writing exactly what it wrote before.
--
-- Recorded only: no charge reads it.
--
-- `jobs` is hot. Adding a nullable column with no default changes only the
-- catalog, and the CHECK is added NOT VALID, so nothing here scans the table
-- under this migration's lock. The CHECK is validated in the next migration
-- (921), in its own transaction, under a lock that does not block writes. The
-- lock wait here is bounded.

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS provider_cost_basis TEXT;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'jobs_provider_cost_basis_check'
       AND conrelid = 'public.jobs'::regclass
  ) THEN
    ALTER TABLE public.jobs
      ADD CONSTRAINT jobs_provider_cost_basis_check
      CHECK (provider_cost_basis IS NULL OR provider_cost_basis IN ('provider_bill', 'list_price', 'formula'))
      NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN public.jobs.provider_cost_basis IS
  'Where provider_cost came from: provider_bill (the provider''s statement of the task''s bill), list_price (the model''s fixed list figure), formula (computed from the run''s settings or seconds); NULL = not stated. Recorded only.';
