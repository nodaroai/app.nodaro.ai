/**
 * The app-scoped Meta user ids of the person behind a connection, kept in
 * `social_connections.metadata` under one key.
 *
 * The Facebook-chained providers already store the person's id as
 * `root_internal_id` (providers/meta-accounts.ts::fetchRootId). Nodaro Chat
 * (`instagram-standalone`) cannot: its token belongs to the business's system
 * user, so `root_internal_id` holds that system user, not the person Meta
 * names in a data deletion request. The ids its token does name
 * (platforms/instagram-unified.ts::fetchLoginUserIds) are kept here instead,
 * and routes/meta-callbacks.ts deletes by them too.
 */

export const META_USER_IDS_KEY = "meta_user_ids"

/** The ids already kept in a connection's metadata. */
export function metaUserIdsOf(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return []
  const value = (metadata as Record<string, unknown>)[META_USER_IDS_KEY]
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.length > 0) : []
}

/** A copy of the metadata with these ids added once each; the same object when none is new. */
export function withMetaUserIds<T extends Record<string, unknown>>(metadata: T, ids: readonly string[]): T {
  const kept = metaUserIdsOf(metadata)
  const added = ids.filter((id, i) => id.length > 0 && !kept.includes(id) && ids.indexOf(id) === i)
  if (added.length === 0) return metadata
  return { ...metadata, [META_USER_IDS_KEY]: [...kept, ...added] }
}
