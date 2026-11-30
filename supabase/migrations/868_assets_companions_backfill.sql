-- 868 — the companions every Library row recorded in `metadata`, moved into
-- the private `companions` column (864 to 866).
--
-- 864 gave each Library row a server-only `companions` column, and 866 routes
-- every new write into it. The rows written before still hold their
-- companions in `metadata`, which the `assets` SELECT policy (032: own rows,
-- and every shared or library row) lets a signed-in user read through the
-- database's REST API. This moves them.
--
-- RELEASED AFTER 864 TO 866 ARE SERVING IN PRODUCTION, never with them. The
-- release before 864 reads a row's companions from `metadata` only. Moved
-- while it still serves (the minutes between a migration applying on `main`
-- and the deploy that replaces it), a permanent delete by that release would
-- keep the row's companion files and not give their bytes back. The release
-- with 864 to 866 reads the column and then `metadata`
-- (`companionsOf`, backend/src/lib/asset-companions.ts), so from it on the
-- move changes nothing a delete sees.
--
-- Each row that holds a `companions` key in `metadata` gets them in the
-- column, by the same rule as every write since 866
-- (`asset_companions_lifted`: appended after what the column holds), and the
-- key taken out of `metadata`, whatever its value. From here no row's
-- `metadata` holds one, and 866's trigger keeps it so. Every other metadata
-- key is left as it is.
--
-- `assets_updated_at` (019) stamps `metadata.updated_at` on every update: it
-- is held off for the move so the rows do not read as edited now (528 and 679
-- do the same).
--
-- ONE STATEMENT, so it is all or nothing however the file is applied. The
-- production push runs a migration file's statements outside a transaction
-- (its log warns that `SET LOCAL` is not in a transaction block), so three
-- statements (trigger off, the move, trigger on) could leave
-- `assets_updated_at` off if the move failed between them. Inside one `DO`
-- block a failure rolls the trigger back on with the rest, and the lock
-- timeout (`set_config(..., true)`) lasts only for this statement.
--
-- The rows it changes are few (only a result recorded with companion files:
-- Video Remake's upscaled results, separately delivered clips). It reads
-- `assets` once (no index answers a key of `metadata`). Holding the trigger
-- off takes SHARE ROW EXCLUSIVE on `assets` until the statement ends: reads go
-- on, writes to `assets` wait for the scan. The whole statement is bounded by
-- the role's statement timeout; the lock timeout bounds the wait for that lock
-- behind a long writer. Safe to re-run: a second run finds no row to move.
DO $$
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);

  ALTER TABLE public.assets DISABLE TRIGGER assets_updated_at;

  UPDATE public.assets
     SET companions = public.asset_companions_lifted(companions, metadata),
         metadata = metadata - 'companions'
   WHERE metadata ? 'companions';

  ALTER TABLE public.assets ENABLE TRIGGER assets_updated_at;
END
$$;
