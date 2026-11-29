-- 865 — the names of our stored files that `public.assets` holds, indexed
-- again with its companions column (864): the second of three files.
--
-- A job deleted for good keeps a file of its own that any place still names
-- (`file_tokens_named_anywhere`, 861). A Library row names its file, its url
-- and what its metadata names beside it (810): a video's thumbnail, and its
-- companion files, the job's secondary files that go with the row and that
-- its permanent delete removes. The companions move from `metadata` to the
-- private `companions` column (866, and a later move of the rows that hold
-- them in `metadata`), so the row's place reads both: this builds that index
-- beside 810's, under a name of its own, and 866 puts it in 810's place and
-- asks it in the lookup. Both expressions answer the same names until 866
-- runs: no row has anything in the column yet.
--
-- THE BUILD, alone in its own file (810's reasoning): each migration file runs
-- in one transaction, so the build holds SHARE on `assets` while it reads the
-- table once: reads go on, writes to `assets` wait until it finishes. Not
-- CONCURRENTLY: `supabase db push` wraps the file in a transaction. Apply
-- off-peak. The lock_timeout bounds the wait for SHARE behind a long writer,
-- so a busy table fails the migration, safely retried, instead of queueing its
-- writes behind it.
SET LOCAL lock_timeout = '2s';
CREATE INDEX IF NOT EXISTS idx_assets_named_file_tokens_with_companions
  ON public.assets USING gin (public.named_file_tokens(ARRAY[metadata, companions], ARRAY[r2_key, r2_url]));
