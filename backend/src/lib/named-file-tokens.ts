/**
 * The names of our stored files, read the way the database indexes them
 * (migration 798's `named_file_tokens`; decided 2026-11-23).
 *
 * Every file a job writes is in its job's key family (lib/job-key-family.ts):
 * `<prefix>/<jobId>[-<suffix>].<ext>`. Its NAME is its file name, lower-cased.
 * The database indexes, in every place that can still name one of our files
 * after its job is deleted, every such name a row holds (the migrations
 * after 798), and a job deleted for good removes a file only when no place
 * names it (lib/deleted-job-files.ts).
 *
 * The two readings must agree: a key read here as a name no index holds would
 * look unused while something still shows it. So one golden table, in
 * supabase/tests/job-delete-deliverables.behavior.sql, holds both (this side's
 * test reads it from that file), and a key that does not read as exactly one
 * name is never removed (`fileTokenOfKey` answers null for it). A name is at
 * most `MAX_NAME_BYTES`; a longer run is not a name on either side.
 */

/** A job id followed by the characters a file name is made of. */
const NAME_RE = /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}[A-Za-z0-9_.-]*/g
/** A name ends in an extension. */
const HAS_EXTENSION = /\.[a-z0-9]+$/
/** The longest name, in bytes (names are ASCII): a longer one is not indexed, and its key never removed. */
export const MAX_NAME_BYTES = 255

/**
 * Every file name `values` hold, lower-cased, once each (`named_file_tokens`
 * on text values). Sorted here by code unit; the database sorts by its
 * collation, so compare the two as sets.
 */
export function namedFileTokens(values: readonly (string | null | undefined)[]): string[] {
  const names = new Set<string>()
  for (const value of values) {
    if (typeof value !== "string" || value === "") continue
    for (const hit of value.matchAll(NAME_RE)) {
      const name = hit[0].toLowerCase().replace(/[._-]+$/, "")
      if (HAS_EXTENSION.test(name) && name.length <= MAX_NAME_BYTES) names.add(name)
    }
  }
  return [...names].sort()
}

/**
 * The one name a key is indexed by: its file name, lower-cased, when the whole
 * file name reads as exactly one name; otherwise null (no extension, a
 * character outside the set, a prefix before the job id), and the key is never
 * removed, since no index could tell that it is unused.
 */
export function fileTokenOfKey(key: string): string | null {
  const base = key.slice(key.lastIndexOf("/") + 1)
  if (base === "") return null
  const names = namedFileTokens([base])
  return names.length === 1 && names[0] === base.toLowerCase() ? names[0]! : null
}
