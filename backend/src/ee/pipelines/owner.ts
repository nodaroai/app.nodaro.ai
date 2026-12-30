/**
 * Which install runs a film: `pipelines.runtime_env` (migration 999119).
 *
 * Two installs can share one database and have a queue each. A film's drive is
 * a job in ONE of those queues, so only the install that holds it can tell a
 * film that stalled from one that is running. The name written is
 * `getRuntimeEnv()` and the scans are narrowed by `scopeToRuntimeEnv`, both
 * from lib/runtime-env.ts, as for workflow runs. `enqueuePipelineRun` writes
 * the owner with every drive it queues.
 *
 * The column reaches the database only when its migration runs, and a server
 * can run this code before that. A statement naming a missing column fails
 * whole, so every read and write that names it goes through
 * `withPipelineOwner`, which runs it again without the column. Unlike
 * lib/concurrency-lanes/columns.ts, nothing is remembered: an install that is
 * not restarted when the migration lands must start recording its films at
 * once, or the other install would take them for its own. The cost while the
 * column is missing is one refused statement per drive and per scan.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { isMissingColumnError } from "../../lib/postgrest-errors.js"
import { configuredRuntimeEnv, DEFAULT_RUNTIME_ENV, getRuntimeEnv, PRODUCTION_RUNTIME_ENV } from "../../lib/runtime-env.js"

type PgError = { readonly code?: string | null; readonly message?: string } | null | undefined

/** The database says it has no `runtime_env` column (and not that another column the statement named is missing). */
export function isMissingPipelineOwner(error: PgError): boolean {
  return isMissingColumnError(error) && (error?.message ?? "").includes("runtime_env")
}

/**
 * Run a statement on `pipelines` that names `runtime_env` (`run(true)`), and
 * once more without it (`run(false)`) when the database does not have the
 * column. Any other error is the caller's, as it was.
 */
export async function withPipelineOwner<R extends { error: PgError }>(run: (named: boolean) => PromiseLike<R>): Promise<R> {
  const first = await run(true)
  return isMissingPipelineOwner(first?.error) ? run(false) : first
}

/**
 * `withPipelineOwner` for a scan that acts on this install's own films. While
 * the database has no `runtime_env` column nobody can say whose a film is, so
 * only production scans (every film, as it did before films had an owner). Any
 * other install finds none: its queue holds no drive of production's films,
 * and it would drive every one of them a second time.
 */
export async function scanOwnFilms<R extends { error: PgError }>(run: (named: boolean) => PromiseLike<R>): Promise<R | { data: null; error: null }> {
  const first = await run(true)
  if (!isMissingPipelineOwner(first?.error)) return first
  return getRuntimeEnv() === PRODUCTION_RUNTIME_ENV ? run(false) : { data: null, error: null }
}

/**
 * The install recorded on the film, read now: null when none is recorded,
 * `undefined` when it cannot be told (the column is not in the database yet,
 * the read failed, or the film is gone).
 */
export async function readPipelineOwner(supabase: SupabaseClient, pipelineId: string): Promise<string | null | undefined> {
  const { data } = await supabase.from("pipelines").select("runtime_env").eq("id", pipelineId).maybeSingle()
  return (data as unknown as { runtime_env?: string | null } | null)?.runtime_env
}

/**
 * Another install's queue took the film after this one did. A film with no
 * recorded owner was not taken by anybody else: an install that holds a drive
 * of it goes on.
 */
export function takenByAnotherInstall(owner: unknown): boolean {
  return typeof owner === "string" && owner !== getRuntimeEnv()
}

/**
 * A script started by hand in a shell that was given no install name would
 * record the film as the default name's (`local`), and the install whose queue
 * it was put in would no longer restart it. `owner` is what
 * `readPipelineOwner` answers: a film already recorded under the default name
 * keeps it, and nothing is recorded where the database has no owner column.
 */
export function shellWouldMisnameFilm(owner: string | null | undefined): boolean {
  return owner !== undefined && owner !== DEFAULT_RUNTIME_ENV && configuredRuntimeEnv() === undefined
}
