/**
 * The database's copy of HIDE_PROVIDER_DETAILS (lib/provider-details.ts).
 *
 * A browser session can read some tables straight from the database, without
 * the API, so the admin policies of the tables that hold provider details ask
 * the DATABASE whether those details are hidden (`provider_details_hidden()`,
 * migration 947), never the server's environment. The copy is ONE row for the
 * whole database, and a database can serve more than one install: staging and
 * a local backend run against production's (lib/runtime-env.ts). So only the
 * install whose runtime environment is production writes it; otherwise a
 * staging start with the variable set would change what production's admins
 * read, and two installs set differently would flip it at every start.
 *
 * At the API's start, nothing at all where the variable is unset or blank (no
 * read, no write: the copy stays as it was, and an install that runs before
 * the migration reads nothing it adds). Where it is set:
 *   - production: the copy becomes what `providerDetailsHidden()` answers.
 *     Removing the variable does not turn the setting off on the database
 *     side: that takes one start with it set to `false`;
 *   - any other install: nothing is written, one line says why, and the copy
 *     is read to say, in one more line, when it and this install's setting
 *     disagree (the admin policies follow the copy).
 *
 * Best effort and never in the start's way: a write that fails (the migration
 * not applied yet, the database unreachable) logs one line saying the database
 * side was not updated and why, and is tried again on a timer that never holds
 * the process open, a bounded number of times; the copy keeps the value it
 * had until a write lands.
 */
import { redactProviderDetail } from "./provider-error-detail.js"
import { HIDE_PROVIDER_DETAILS, hideProviderDetailsSetting } from "./provider-details.js"
import { getRuntimeEnv, PRODUCTION_RUNTIME_ENV } from "./runtime-env.js"
import { supabase } from "./supabase.js"

/** The one-row table that holds the copy (migration 947). */
const SETTING_TABLE = "provider_details_setting"

/** The copy's only row (the table's CHECK allows no other id). */
const SETTING_ROW_ID = 1

const PREFIX = "[provider-details] server:"

/**
 * How long a write that did not land waits before each next try: 15 s,
 * doubling, at most 5 minutes. One try at the start plus these: 8 in all,
 * over about 18 minutes, then it stops and says so.
 */
export const WRITE_RETRY_DELAYS_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]

export interface ProviderDetailsCopyDeps {
  /** This install's runtime environment (lib/runtime-env.ts). */
  readonly runtimeEnv: () => string
  /** Runs `run` once after `ms`, on a timer that never holds the process open; answers its cancel. */
  readonly later: (run: () => void, ms: number) => () => void
}

/** A timer that never keeps the process alive. */
export function laterUnref(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

const defaultDeps: ProviderDetailsCopyDeps = { runtimeEnv: getRuntimeEnv, later: laterUnref }

export interface ProviderDetailsCopy {
  /** Settles once the start's own write (its first try) or read has; never rejects. */
  readonly started: Promise<void>
  /** Cancels a try still waiting on its timer (the server's shutdown). */
  readonly stop: () => void
}

/**
 * The database's copy at the API's start (see the module comment). Never
 * throws and never waits on the database: what it does runs behind `started`.
 */
export function startProviderDetailsCopy(deps: ProviderDetailsCopyDeps = defaultDeps): ProviderDetailsCopy {
  const stated = hideProviderDetailsSetting()
  if (stated === null) return { started: Promise.resolve(), stop: () => undefined }
  const env = deps.runtimeEnv()
  if (env !== PRODUCTION_RUNTIME_ENV) {
    console.warn(
      `${PREFIX} the database side of ${HIDE_PROVIDER_DETAILS} was not written: this install's runtime environment is "${env}", ` +
        `and only the production install writes the database's copy (RUNTIME_ENV=${PRODUCTION_RUNTIME_ENV} on the install that owns this database)`,
    )
    return { started: warnIfCopyDisagrees(stated), stop: () => undefined }
  }

  let stopped = false
  let cancel: (() => void) | null = null
  const attempt = async (tried: number): Promise<void> => {
    const failure = await writeCopy(stated)
    if (stopped) return
    if (failure === null) {
      if (tried > 1) console.info(`${PREFIX} the database side of ${HIDE_PROVIDER_DETAILS} was updated (try ${tried})`)
      return
    }
    const delay = WRITE_RETRY_DELAYS_MS[tried - 1]
    if (delay === undefined) {
      console.warn(`${PREFIX} the database side of ${HIDE_PROVIDER_DETAILS} was not updated after ${tried} tries and keeps the value it had: ${failure}`)
      return
    }
    if (tried === 1) {
      console.warn(`${PREFIX} the database side of ${HIDE_PROVIDER_DETAILS} was not updated and keeps the value it had: ${failure} (trying again)`)
    }
    cancel = deps.later(() => {
      cancel = null
      void attempt(tried + 1)
    }, delay)
  }
  return {
    started: attempt(1),
    stop: () => {
      stopped = true
      cancel?.()
      cancel = null
    },
  }
}

/** One write of the copy: null when it landed, else why not (redacted, one line). Never throws. */
async function writeCopy(hidden: boolean): Promise<string | null> {
  try {
    const { error } = await supabase
      .from(SETTING_TABLE)
      .upsert({ id: SETTING_ROW_ID, hidden, updated_at: new Date().toISOString() }, { onConflict: "id" })
    return error ? reasonOf(error.message) : null
  } catch (err) {
    return reasonOf(err instanceof Error ? err.message : String(err))
  }
}

/** One line where the database's copy and this install's setting disagree (no row reads as shown, as the database reads it). Never throws. */
async function warnIfCopyDisagrees(hidden: boolean): Promise<void> {
  try {
    const { data, error } = await supabase.from(SETTING_TABLE).select("hidden").eq("id", SETTING_ROW_ID).maybeSingle()
    if (error) {
      console.warn(`${PREFIX} the database's copy of ${HIDE_PROVIDER_DETAILS} could not be read: ${reasonOf(error.message)}`)
      return
    }
    const copy = (data as { hidden?: unknown } | null)?.hidden === true
    if (copy === hidden) return
    console.warn(
      `${PREFIX} the database's copy of ${HIDE_PROVIDER_DETAILS} says the details are ${copy ? "hidden" : "shown"}, ` +
        `this install's setting says ${hidden ? "hidden" : "shown"}: the admin policies of the tables that hold them follow the database's copy`,
    )
  } catch (err) {
    console.warn(`${PREFIX} the database's copy of ${HIDE_PROVIDER_DETAILS} could not be read: ${reasonOf(err instanceof Error ? err.message : String(err))}`)
  }
}

/** A failure's reason for a log line: links cut to their host, tokens and keys removed, one line. */
function reasonOf(reason: string | undefined): string {
  return redactProviderDetail(reason) ?? "no reason given"
}
