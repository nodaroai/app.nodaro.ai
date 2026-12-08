-- Validate migration 920's CHECK on jobs.provider_cost_basis separately, so the
-- table scan does not hold the column-addition lock. VALIDATE CONSTRAINT takes
-- a lock that lets reads and writes go on.
ALTER TABLE public.jobs VALIDATE CONSTRAINT jobs_provider_cost_basis_check;
