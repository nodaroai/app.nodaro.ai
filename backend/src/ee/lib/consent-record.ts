import type { FastifyBaseLogger } from "fastify"
import type { LocaleId } from "@nodaro/shared/i18n"
import { supabase } from "../../lib/supabase.js"
import { isMissingColumnError } from "../../lib/postgrest-errors.js"
import { getConsentConfig } from "./consent-config.js"

/** The email consent; the one the Loops sync reads. */
export const CONSENT_KIND = "marketing_email"
/** Measurement cookies linked to the account. Never pushed to Loops. */
export const MEASUREMENT_CONSENT_KIND = "measurement_cookies"

type ConsentRowWrite = { user_id: string; locale?: LocaleId | null } & Record<string, unknown>

/** How a grant was given, where the client says: the sign-in window's "email me" box. */
export interface ConsentGrantSource {
  source: "sign-in-checkbox"
  /** The box was ticked when the window opened (the visitor's place allows that), rather than ticked by the person. */
  preTicked: boolean
}

/**
 * The row's annotations, each arriving with its own migration: the interface
 * language (543) and how the grant was given (882). A migration reaches the
 * shared database only when `main` deploys, so staging writes them for days
 * before the columns exist. Each group is dropped together when the database
 * answers "no such column" for one of its columns.
 */
const ANNOTATION_COLUMNS: readonly (readonly string[])[] = [["locale"], ["grant_source", "grant_pre_ticked"]]

/** The column a "no such column" error names, in PostgREST's or Postgres's wording; null when it names none. */
function missingColumnOf(message: string | undefined): string | null {
  const named = /'([a-z_]+)' column|column "([a-z_]+)"/.exec(message ?? "")
  return named ? (named[1] ?? named[2] ?? null) : null
}

/**
 * Runs one `user_consents` write. A write answered "no such column" for one of
 * its annotations is run again without it (without all of them when the error
 * names no column): the consent itself must never fail over its own
 * annotation. Any other error, or a missing column that is no annotation, is
 * the write's error.
 */
async function writeWithAnnotations<T>(
  row: Record<string, unknown>,
  userId: string,
  write: (row: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>,
  log: FastifyBaseLogger,
): Promise<{ data: T | null; error: string | null }> {
  let current = row
  for (;;) {
    const { data, error } = await write(current)
    if (!error) return { data, error: null }
    if (!isMissingColumnError(error)) return { data: null, error: error.message }
    const named = missingColumnOf(error.message)
    const present = ANNOTATION_COLUMNS.filter((group) => group.some((column) => column in current))
    const drop = named === null ? present : present.filter((group) => group.includes(named))
    if (drop.length === 0) return { data: null, error: error.message }
    const columns = drop.flat()
    log.warn({ userId, columns }, "consent: a user_consents column is not in this database yet; recording without it")
    current = Object.fromEntries(Object.entries(current).filter(([column]) => !columns.includes(column)))
  }
}

/** Upsert one `user_consents` row (annotations as `writeWithAnnotations`). */
async function upsertConsentRow(row: ConsentRowWrite, log: FastifyBaseLogger): Promise<{ error: string | null }> {
  const { error } = await writeWithAnnotations(row, row.user_id, (r) => supabase.from("user_consents").upsert(r, { onConflict: "user_id,kind" }), log)
  return { error }
}

/**
 * Record a marketing-email consent GRANT for a user.
 *
 * Shared by `POST /v1/consent/grant` (the settings toggle and the old prompt)
 * and by the welcome-offer claim, so a grant means exactly one thing wherever
 * it is answered: the row goes to `granted` with the copy version, the
 * answering app and the interface language it was given in, and is flagged for
 * the Loops push (the caller runs `syncConsentRow` — it is not awaited here so
 * a slow Loops call never sits in front of a credit grant).
 *
 * `locale` is the language of the LATEST consent: a later grant in another
 * language replaces it, and one from a client that does not say writes null
 * ("not recorded") rather than leaving an earlier consent's language standing
 * as this one's. It is the interface language, not a record of the copy's
 * wording in it: `consent_version` still identifies the admin-configured copy.
 *
 * It also clears `profiles.welcome_consent_pending` — the mark an
 * extension-granted account carries until it consents somewhere. Best-effort:
 * the column arrives with migration 426 and a dev deploy may run ahead of it.
 */
export async function recordConsentGrant(
  userId: string,
  sourceApp: string | null,
  locale: LocaleId | null,
  log: FastifyBaseLogger,
): Promise<{ error: string | null }> {
  const cfg = await getConsentConfig()
  const nowIso = new Date().toISOString()
  const { error } = await upsertConsentRow(
    {
      user_id: userId,
      kind: CONSENT_KIND,
      status: "granted",
      granted_at: nowIso,
      consent_version: cfg.version,
      source_app: sourceApp,
      locale,
      loops_dirty: true,
      // Re-grant (e.g. re-subscribing from Settings) clears the prior
      // opt-out marks so status and the *_at timestamps stay consistent.
      declined_at: null,
      withdrawn_at: null,
      // How THIS grant was given: null for any way but the sign-in box
      // (recordCheckboxConsentGrant), so a later yes elsewhere never keeps an
      // earlier grant's account of itself.
      grant_source: null,
      grant_pre_ticked: null,
      updated_at: nowIso,
    },
    log,
  )
  if (error) return { error }

  await clearWelcomeConsentPending(userId, log)
  // `consentPending` rides the cached balance every app polls — a "yes" from
  // Settings must unblock creation on the next read, not after the TTL.
  await invalidateBalance(userId, log)
  return { error: null }
}

/**
 * Record a yes from the sign-in window's "email me" box, only where the person
 * has not answered: a decline or a withdrawal on record when it writes always
 * wins, and a yes already on record keeps its own account of how it was given.
 * Each write decides in one statement, so an opt-out written after an earlier
 * read is never overwritten:
 *   1. no row yet: inserted (ON CONFLICT DO NOTHING);
 *   2. a row with no answer: updated where it still has none (status neither
 *      declined, withdrawn nor granted, no decline or withdrawal date).
 * `outcome`: "recorded", "refused" (an opt-out is on record: nothing written)
 * or "kept" (a yes was already on record: nothing written); null with an error.
 */
export async function recordCheckboxConsentGrant(
  userId: string,
  sourceApp: string | null,
  locale: LocaleId | null,
  how: ConsentGrantSource,
  log: FastifyBaseLogger,
): Promise<{ error: string | null; outcome: "recorded" | "refused" | "kept" | null }> {
  const cfg = await getConsentConfig()
  const nowIso = new Date().toISOString()
  const grant: Record<string, unknown> = {
    status: "granted",
    granted_at: nowIso,
    consent_version: cfg.version,
    source_app: sourceApp,
    locale,
    loops_dirty: true,
    declined_at: null,
    withdrawn_at: null,
    grant_source: how.source,
    grant_pre_ticked: how.preTicked,
    updated_at: nowIso,
  }

  const inserted = await writeWithAnnotations<unknown[]>(
    { user_id: userId, kind: CONSENT_KIND, ...grant },
    userId,
    (row) => supabase.from("user_consents").upsert(row, { onConflict: "user_id,kind", ignoreDuplicates: true }).select("user_id"),
    log,
  )
  if (inserted.error) return { error: inserted.error, outcome: null }
  let written = (inserted.data?.length ?? 0) > 0

  if (!written) {
    const updated = await writeWithAnnotations<unknown[]>(
      grant,
      userId,
      (row) =>
        supabase
          .from("user_consents")
          .update(row)
          .eq("user_id", userId)
          .eq("kind", CONSENT_KIND)
          .not("status", "in", "(declined,withdrawn,granted)")
          .is("declined_at", null)
          .is("withdrawn_at", null)
          .select("user_id"),
      log,
    )
    if (updated.error) return { error: updated.error, outcome: null }
    written = (updated.data?.length ?? 0) > 0
  }

  if (!written) {
    // Nothing written: say why. The write's own condition already decided.
    const answer = await readEmailConsentAnswer(userId)
    return { error: null, outcome: answer === "granted" ? "kept" : "refused" }
  }

  await clearWelcomeConsentPending(userId, log)
  await invalidateBalance(userId, log)
  return { error: null, outcome: "recorded" }
}

/**
 * Record a DECLINE ("No thanks") or a WITHDRAWAL (the Settings opt-out).
 *
 * The row is always flagged for the Loops push and `syncConsentRow` decides:
 * it no-ops when the user never had a contact (granted_at IS NULL). Deriving
 * "was granted" here with a prior read would lose an unsubscribe to a
 * read-then-write race against a concurrent grant in another tab.
 *
 * The language is written only when the client names one. An opt-out from a
 * client that does not say must not erase the language the grant it ends was
 * given in — which is why, unlike a grant, an absent `locale` leaves the column
 * untouched instead of writing null.
 */
export async function recordConsentOptOut(
  userId: string,
  status: "declined" | "withdrawn",
  locale: LocaleId | null,
  log: FastifyBaseLogger,
): Promise<{ error: string | null }> {
  const nowIso = new Date().toISOString()
  return upsertConsentRow(
    {
      user_id: userId,
      kind: CONSENT_KIND,
      status,
      updated_at: nowIso,
      loops_dirty: true,
      ...(status === "declined" ? { declined_at: nowIso } : { withdrawn_at: nowIso }),
      ...(locale ? { locale } : {}),
    },
    log,
  )
}

/**
 * Record a signed-in person's choice on measurement cookies.
 *
 * For this kind `consent_version` is the privacy popup's version (its
 * wording) the choice was made in, and null when it was made anywhere else
 * (the privacy choices opened from a menu): every choice writes it, so an
 * earlier popup's version never stands for a later choice.
 */
export async function recordMeasurementConsent(
  userId: string,
  granted: boolean,
  sourceApp: string | null,
  locale: LocaleId | null,
  log: FastifyBaseLogger,
  version: number | null = null,
): Promise<{ error: string | null }> {
  const nowIso = new Date().toISOString()
  return upsertConsentRow(
    {
      user_id: userId,
      kind: MEASUREMENT_CONSENT_KIND,
      status: granted ? "granted" : "withdrawn",
      updated_at: nowIso,
      source_app: sourceApp,
      locale,
      consent_version: version,
      loops_dirty: false,
      ...(granted ? { granted_at: nowIso, withdrawn_at: null } : { withdrawn_at: nowIso }),
    },
    log,
  )
}

async function invalidateBalance(userId: string, log: FastifyBaseLogger): Promise<void> {
  try {
    // Lazy: keeps the consent path free of a static billing import.
    const { invalidateBalanceCache } = await import("../billing/balance-cache.js")
    invalidateBalanceCache(userId)
  } catch (err) {
    log.warn({ err, userId }, "welcome offer: balance cache invalidation failed")
  }
}

async function clearWelcomeConsentPending(userId: string, log: FastifyBaseLogger): Promise<void> {
  try {
    const { error } = await supabase
      .from("profiles")
      .update({ welcome_consent_pending: false })
      .eq("id", userId)
      .eq("welcome_consent_pending", true)
    if (error) log.warn({ err: error.message, userId }, "welcome offer: clearing consent-pending failed")
  } catch (err) {
    log.warn({ err, userId }, "welcome offer: clearing consent-pending threw")
  }
}

/**
 * Where the person stands on product email, as a box in the sign-in window
 * must know before it records anything: "refused" when they declined or
 * withdrew (now or before a later answer that was not a yes), "granted" when
 * their latest answer is yes, "none" when they never answered. Throws when it
 * cannot be read: "unknown" is never "none".
 */
export async function readEmailConsentAnswer(userId: string): Promise<"none" | "granted" | "refused"> {
  const { data, error } = await supabase
    .from("user_consents")
    .select("status, declined_at, withdrawn_at")
    .eq("user_id", userId)
    .eq("kind", CONSENT_KIND)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return "none"
  const row = data as { status?: unknown; declined_at?: unknown; withdrawn_at?: unknown }
  if (row.status === "granted") return "granted"
  if (row.status === "declined" || row.status === "withdrawn") return "refused"
  return row.declined_at || row.withdrawn_at ? "refused" : "none"
}

/** Is this user's marketing-email consent currently granted? Fails closed (false). */
export async function hasGrantedConsent(userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("user_consents")
      .select("status")
      .eq("user_id", userId)
      .eq("kind", CONSENT_KIND)
      .maybeSingle()
    if (error || !data) return false
    return (data as { status?: unknown }).status === "granted"
  } catch {
    return false
  }
}
