/**
 * Whether this database may hold a request a supplier was sent with texts the
 * content check answered in place of its own (docs/design/content-check.md,
 * "Which jobs went with answered texts"): the one question every read of the
 * check's record asks first (`content-check-replaced.ts`).
 *
 * The mark is per database, not per environment: the save that first puts a
 * hook of ANY environment sharing the database in a mode that sends answered
 * texts writes it first (`CONTENT_CHECK_REPLACEMENTS_KEY`), and nothing clears
 * it, so from then on every environment on that database asks the record. A
 * settings row of any environment in such a mode counts as the mark too
 * (`lib/app-settings.ts`). Read with the settings every process keeps cached,
 * so asking costs no read of its own. Its own module so a test can hold the
 * mark while the record's real readers run.
 *
 * A settings read that fails (`settingsReadFailed`, or a throw) does not
 * change what this process last read: a mark read set stays set for good (it
 * is never cleared). One read unset is trusted for at most
 * {@link UNSET_TRUSTED_FOR_MS} (the settings cache's TTL) from the last
 * SUCCESSFUL read; past that, and in a process that has never read the
 * settings, the answer is "unreadable" until a read succeeds again.
 */
import { contentCheckSettingsApplyReplacement } from "./content-check-settings.js"

/**
 * What this process knows of the mark: `set` — this database may hold a
 * request sent with answered texts; `unset` — it holds none; `unreadable` —
 * the settings cannot be read now, and this process has no answer it may
 * still trust (none read yet, or an unset one older than its bound).
 */
export type ReplacementsMark = "set" | "unset" | "unreadable"

/**
 * How long an "unset" read successfully is trusted while later reads fail:
 * the settings cache's own TTL (`APP_SETTINGS_CACHE_TTL_MS`, lib/app-settings.ts;
 * content-check-mark.test.ts holds the two equal), the longest a process ever
 * trusts settings it read.
 */
export const UNSET_TRUSTED_FOR_MS = 60_000

/** The last answer read successfully in this process (null: none yet), and when. Once true, never false again. */
let lastRead: boolean | null = null
let lastReadAt = 0

/** The mark, as this process knows it (see the module doc). Never throws. */
export async function replacementsMark(): Promise<ReplacementsMark> {
  if (lastRead === true) return "set"
  const read = await readMark()
  if (read !== null) {
    lastRead = read
    lastReadAt = Date.now()
    return read ? "set" : "unset"
  }
  if (lastRead === false && Date.now() - lastReadAt <= UNSET_TRUSTED_FOR_MS) return "unset"
  return "unreadable"
}

/** The mark as the settings say it now, or null when they cannot be read. */
async function readMark(): Promise<boolean | null> {
  try {
    const { getAppSettings, settingsReadFailed } = await import("./app-settings.js")
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return null
    return settings.content_check_replacements_applied === true || contentCheckSettingsApplyReplacement(settings.content_check_settings)
  } catch {
    return null
  }
}

/** Test seam: forget what this process read. */
export function _resetReplacementsMarkForTests(): void {
  lastRead = null
  lastReadAt = 0
}
