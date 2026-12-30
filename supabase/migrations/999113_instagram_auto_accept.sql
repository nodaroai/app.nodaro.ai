-- 999113: whose invitations to a shared Instagram post an account accepts by
-- itself.
--
-- social_connections.collab_accept_from: Instagram usernames (lower case, no
-- "@") the owner chose. The server accepts only their invitations; NULL = none
-- chosen, and nothing is read or accepted for the account. It goes with the
-- account when it is disconnected.
--
-- Nothing the running code does stops working before or after this. Locks:
-- ACCESS EXCLUSIVE for a moment on one small table, bounded by the
-- lock_timeout. Safe to re-run.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.social_connections
  ADD COLUMN IF NOT EXISTS collab_accept_from TEXT[];

ALTER TABLE public.social_connections DROP CONSTRAINT IF EXISTS social_connections_collab_accept_from_size;
ALTER TABLE public.social_connections
  ADD CONSTRAINT social_connections_collab_accept_from_size
  CHECK (collab_accept_from IS NULL OR cardinality(collab_accept_from) BETWEEN 1 AND 50);
