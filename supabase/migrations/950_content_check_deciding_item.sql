-- ============================================================================
-- 950 — What the item that decided a content check was (decided 2026-12-13).
--
-- A content check's record (`content_checks`, migration 916) keeps the
-- POSITION of the item that decided its answer (`worst_item`: an index in the
-- items the check was asked about). An admin reading a blocked request could
-- see that an item decided it, and not which one it was: the items themselves
-- are never kept (the record holds no text, no address and no picture), so a
-- position alone means reading the request again by hand.
--
-- Two more columns, written by the platform with the record, from the items
-- it asked the check about:
--
--   worst_item_kind  what the item was: `text`, `image` or `video`.
--   worst_item_role  the request field it came from (`prompt`, a list field
--                    such as `turns[].text`, an output's `imageUrl`): a key,
--                    never a value. 1 to 64 characters, each a letter, a
--                    digit or one of `_ . - [ ]`: its CHECK holds it to that,
--                    so no text and no address can be written there.
--
-- Both are null on a check whose record names no deciding item, and on every
-- record written before this migration (the admin pages show those by
-- position alone).
--
-- Nullable, with no default: no rewrite. The CHECKs are added NOT VALID (every
-- existing row has null in both, which they allow), so no row is read under
-- the lock, which is bounded (each migration file is applied in one
-- transaction, so SET LOCAL holds for the whole file).
--
-- Server only, as the table is (916: RLS on, no policy, no privilege for the
-- client roles): the columns inherit it.
-- ============================================================================

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS worst_item_kind text;
ALTER TABLE public.content_checks ADD COLUMN IF NOT EXISTS worst_item_role text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_worst_item_kind_known') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_worst_item_kind_known
      CHECK (worst_item_kind IS NULL OR worst_item_kind IN ('text', 'image', 'video')) NOT VALID;
  END IF;
  -- A bracket expression with `]` first and `-` last, so both are literal.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_worst_item_role_key') THEN
    ALTER TABLE public.content_checks ADD CONSTRAINT content_checks_worst_item_role_key
      CHECK (worst_item_role IS NULL OR worst_item_role ~ '^[]A-Za-z0-9_.[-]{1,64}$') NOT VALID;
  END IF;
END $$;

COMMENT ON COLUMN public.content_checks.worst_item_kind IS 'What the item at worst_item was: text, image or video. Null when the record names none, and on records from before migration 950.';
COMMENT ON COLUMN public.content_checks.worst_item_role IS 'The request field the item at worst_item came from: a key of letters, digits and _ . - [ ], never a value. Null as worst_item_kind is.';
