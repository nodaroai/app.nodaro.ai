/**
 * What becomes of a content-check blocked result's files (decided 2026-12-09,
 * 2026-12-10): deleted from their public keys and dropped from the edge cache,
 * every time; and, with `CONTENT_CHECK_HOLD_FILES=on`, held first for an
 * admin's review for `CONTENT_CHECK_HOLD_DAYS` days, copied privately under
 * the held prefix (lib/held-keys.ts, lib/held-objects.ts).
 *
 * The job fails exactly as before and its owner sees exactly what they saw
 * before: nothing here is reachable by them. The result block of
 * `lib/job-policy-gate.ts` is the one caller: `beginBlockedResultFiles` right
 * after the job's failure landed, `finishBlockedResultFiles` after it (on a
 * kept charge, before the settle; on a refund, after the refund).
 *
 * WHEN A BLOCK HOLDS: the switch on, a block the checker did not mark severe,
 * a record of the check, a deployment that deletes. The gate decides it once,
 * and then fails the job with `keepStoredObjects`, so the failure itself
 * discards nothing and hands back the stored keys it read.
 *
 * THE ORDER of a hold:
 *   1. right after the failure (before the refunds, the settle or anything
 *      slow): the check's record takes the planned held keys, the source keys,
 *      `held_until`, `held_state = 'pending'` and the claim
 *      (`held_attempt_at`; migration 945). A record that cannot take it holds
 *      nothing: the files are deleted as without a hold, nothing copied. From
 *      here on, a process that dies leaves a `pending` record the sweep
 *      finishes;
 *   2. every file is copied to its held key, within `HELD_COPY_DEADLINE_MS`
 *      for all of them; one that is gone, too large for one copy call, failed
 *      or not reached in time is recorded as not held;
 *   3. the deleters run, the same ones as without a hold: the store's own
 *      record claimed and given back, a set's pictures, the output files (their
 *      storage given back). Every file is deleted, held or not;
 *   4. `held_state = 'held'`, each file's outcome recorded. Only when the job's
 *      store record was READ and its claims ran: otherwise the record stays
 *      `pending` (its outcomes recorded) and the sweep finishes it;
 *   5. LAST, after the money (the refund, or the kept charge's settle), the
 *      public addresses are dropped from the edge cache, within
 *      `EDGE_PURGE_BOUND_MS` in all (`purgeBlockedResultAddresses`).
 *
 * WITHOUT A HOLD (switch off, a severe block, any fallback above): the same
 * deletes, and the same edge purge, last. With the switch off the purge is
 * quiet: not configured says nothing, a failure is one warning in the log.
 *
 * THE SWEEP (reconcile cron, every tick, whatever the switch says and whether
 * or not a checker is registered; only where storage deletes are on), this
 * install's records only, at most `HELD_SWEEP_LIMIT` of each a tick, each in
 * its own try, each first claimed (a compare-and-set on `held_attempt_at`), so
 * a record a live finisher holds is never run twice and a failing record waits
 * `HELD_PENDING_GRACE_MS` before its next try instead of blocking the rest:
 *   - a `pending` record unclaimed for `HELD_PENDING_GRACE_MS`, not yet
 *     expired, is finished: copied only while the switch is on and the record
 *     is not severe, then deleted and purged as above;
 *   - ANY record past `held_until`, `pending` or `held`, has its held files
 *     deleted and is marked `purged` once storage confirms every key gone (a
 *     `pending` one has its public files deleted and purged first): the expiry
 *     is the one condition, so no held copy outlives its 7 days;
 *   - only with the switch on, once a day: the held files older than
 *     `HELD_ORPHAN_AGE_MS` that no pending or held record of their job (any
 *     install's) names are deleted.
 * With the switch off and nothing held, that is two reads of an empty partial
 * index a tick. A database without migration 945 has nothing held: every
 * read answers nothing to do.
 */
import { supabase } from "./supabase.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { isMissingColumnError, isMissingTableError } from "./postgrest-errors.js"
import { insertAppReport } from "./app-reports.js"
import { CONTENT_CHECK_HOLD_DAYS, contentCheckHoldFilesOn } from "./content-check-hold-setting.js"
import { storageDeletesSkipped } from "./storage-deletes-setting.js"
import { allOwnedObjects, deleteOwnedObjects, type HeldObject } from "./job-policy-outputs.js"
import { isOwnedObjectKey } from "./job-key-family.js"
import { CONTENT_CHECK_HELD_PREFIX, contentCheckHeldKeyOf, isContentCheckHeldKeyOf, jobIdOfContentCheckHeldKey } from "./held-keys.js"

const DAY_MS = 24 * 3_600_000
/** The longest a blocked result's edge purge may take in all (every call of it together). */
export const EDGE_PURGE_BOUND_MS = 15_000

/** A database without the hold yet (migration 945): its column, or the whole table, missing. Nothing to do. */
const noHoldYet = (error: { code?: string | null } | null | undefined): boolean => isMissingColumnError(error) || isMissingTableError(error)
/** How long a claim on a record stands: a `pending` record is finished by the sweep once its claim is this old, and a failing one is tried again this often. */
export const HELD_PENDING_GRACE_MS = 10 * 60_000
/** How long all of a hold's copies may take together; what is not copied by then is not held (and deleted all the same). */
export const HELD_COPY_DEADLINE_MS = 2 * 60_000
/** How many records one sweep finishes, and how many it purges, at most. */
export const HELD_SWEEP_LIMIT = 50
/** A held file this much older than its hold's start, with no record naming it, is deleted by the orphan pass (8 days > the hold's 7). */
export const HELD_ORPHAN_AGE_MS = (CONTENT_CHECK_HOLD_DAYS + 1) * DAY_MS
/** How often the orphan pass runs, at most. */
export const HELD_ORPHAN_PASS_EVERY_MS = DAY_MS
/** How many orphaned files one pass deletes, at most. */
export const HELD_ORPHAN_LIMIT = 1_000

/** Where a held file's source came from: the job's output (its public files), or the job's own store record (`jobs.server_output`). */
export type HeldSourceOrigin = "output" | "stored"

/** One file of a hold, as the record keeps it (`content_checks.held_sources`, aligned with `held_keys`). */
export interface HeldSource {
  readonly source: string
  readonly from: HeldSourceOrigin
  /** null: not copied yet (`pending`); true: the held copy exists; false: not held (gone, too large, failed, out of time, or not copied). */
  readonly held: boolean | null
  readonly bytes?: number
  readonly contentType?: string | null
}

export type HeldState = "none" | "pending" | "held" | "purged"

/** A record's hold, as the sweeps and the admin page read it. */
export interface HoldRecord {
  readonly checkId: string
  readonly jobId: string | null
  readonly state: HeldState
  readonly severe: boolean
  readonly keys: readonly string[]
  readonly sources: readonly HeldSource[]
  readonly heldUntil: string | null
  readonly purgedAt: string | null
  /** The record's claim: when a finisher last took it. */
  readonly attemptAt: string | null
}

/** What finishing a blocked result's files came to. */
export type HoldOutcome =
  /** Held: `held` of `planned` copies exist; the public files are deleted. */
  | { readonly status: "held"; readonly planned: number; readonly held: number }
  /** Copied and deleted what it could, but the record stays `pending` for the sweep (the store record unread, a claim that did not run). */
  | { readonly status: "pending"; readonly planned: number; readonly held: number }
  /** Nothing held: deleted (and purged) as without a hold. */
  | { readonly status: "not_held"; readonly reason: NotHeldReason }

export type NotHeldReason = "not_holding" | "no_files" | "record_failed" | "already_resolved" | "claimed_elsewhere"

// ---------------------------------------------------------------------------
// The record

const HOLD_COLUMNS = "id, job_id, severe, held_state, held_keys, held_sources, held_until, held_purged_at, held_attempt_at"

interface HoldRow {
  signals?: { worst_at_sec?: unknown } | null
  id?: unknown
  job_id?: unknown
  severe?: unknown
  held_state?: unknown
  held_keys?: unknown
  held_sources?: unknown
  held_until?: unknown
  held_purged_at?: unknown
  held_attempt_at?: unknown
}

type PgError = { message: string; code?: string } | null
type Answer<T> = PromiseLike<{ data: T | null; error: PgError }>
interface HoldFilter<T> extends Answer<T> {
  eq(column: string, value: unknown): HoldFilter<T>
  is(column: string, value: null): HoldFilter<T>
  in(column: string, values: readonly unknown[]): HoldFilter<T>
  lt(column: string, value: string): HoldFilter<T>
  gt(column: string, value: string): HoldFilter<T>
  or(filters: string): HoldFilter<T>
  order(column: string, opts: { ascending: boolean; nullsFirst?: boolean }): HoldFilter<T>
  limit(n: number): HoldFilter<T>
  select(columns: string): HoldFilter<T>
}
interface HoldTable {
  select(columns: string): HoldFilter<HoldRow[]>
  update(values: Record<string, unknown>): HoldFilter<HoldRow[]>
}

const checksTable = (): HoldTable => supabase.from("content_checks" as "assets") as unknown as HoldTable

const isState = (v: unknown): v is HeldState => v === "none" || v === "pending" || v === "held" || v === "purged"

function sourceOf(value: unknown): HeldSource | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.source !== "string" || (v.from !== "output" && v.from !== "stored")) return null
  return {
    source: v.source,
    from: v.from,
    held: v.held === true ? true : v.held === false ? false : null,
    ...(typeof v.bytes === "number" && Number.isFinite(v.bytes) && v.bytes >= 0 ? { bytes: v.bytes } : {}),
    ...(typeof v.contentType === "string" ? { contentType: v.contentType } : {}),
  }
}

/** A record's hold, read from its row; null for a row that is not one. */
export function holdRecordOf(row: HoldRow | null | undefined): HoldRecord | null {
  if (!row || typeof row.id !== "string") return null
  const keys = Array.isArray(row.held_keys) ? row.held_keys.filter((k): k is string => typeof k === "string") : []
  const sources = Array.isArray(row.held_sources) ? row.held_sources.map(sourceOf) : []
  // Aligned, or nothing: a record whose two lists disagree names no file.
  const aligned = sources.length === keys.length && sources.every((s) => s !== null)
  return {
    checkId: row.id,
    jobId: typeof row.job_id === "string" ? row.job_id : null,
    state: isState(row.held_state) ? row.held_state : "none",
    severe: row.severe === true,
    keys: aligned ? keys : [],
    sources: aligned ? (sources as HeldSource[]) : [],
    heldUntil: typeof row.held_until === "string" ? row.held_until : null,
    purgedAt: typeof row.held_purged_at === "string" ? row.held_purged_at : null,
    attemptAt: typeof row.held_attempt_at === "string" ? row.held_attempt_at : null,
  }
}

/** The job a record's files belong to: its job, else (the job deleted since) the one its held keys all name. */
function jobOfRecord(record: HoldRecord): string | null {
  if (record.jobId) return record.jobId
  const named = record.keys.map(jobIdOfContentCheckHeldKey)
  const first = named[0] ?? null
  return first && named.every((j) => j === first) ? first : null
}

/** A claim value this runner writes: now, and never the value it replaces (two writes within one millisecond). */
function nextClaimValue(previous: string | null): string {
  const now = Date.now()
  const prior = previous === null ? Number.NaN : Date.parse(previous)
  return new Date(Number.isFinite(prior) && prior >= now ? prior + 1 : now).toISOString()
}

/**
 * Move a record's claim from `current` (this runner's, or the one it was read
 * with) to a new value: a compare-and-set, so it lands only while nobody else
 * took the record since. The new value, or null when the claim is lost (or the
 * write failed: the runner then stops, and the record is tried again later).
 */
async function moveClaim(checkId: string, state: HeldState, current: string | null): Promise<string | null> {
  const next = nextClaimValue(current)
  const base = checksTable().update({ held_attempt_at: next }).eq("id", checkId).eq("held_state", state)
  const { data, error } = await (current === null ? base.is("held_attempt_at", null) : base.eq("held_attempt_at", current)).select("id")
  if (error) {
    console.warn(`[content-check] check ${checkId}: its hold's claim could not be written (tried again later): ${error.message}`)
    return null
  }
  return Array.isArray(data) && data.length > 0 ? next : null
}

/** Whether a record's claim is older than the grace (or was never taken): only then may another runner take it. */
function claimIsStale(record: HoldRecord, now: number): boolean {
  return record.attemptAt === null || Date.parse(record.attemptAt) <= now - HELD_PENDING_GRACE_MS
}

/**
 * Take a record for one runner: its claim moved from the value it was read
 * with. The record with this runner's claim, or null when another runner took
 * it first.
 */
async function claimHold(record: HoldRecord): Promise<HoldRecord | null> {
  const claim = await moveClaim(record.checkId, record.state, record.attemptAt)
  return claim === null ? null : { ...record, attemptAt: claim }
}

/**
 * A runner's hold on a record it claimed: `keep()` renews the claim (a
 * compare-and-set on the value this runner last wrote) before each slow step,
 * and answers false once another runner has taken the record, after which this
 * runner does nothing more to it. `value` is the claim as this runner last wrote it.
 */
function holdOn(record: HoldRecord): { keep: () => Promise<boolean>; value: () => string | null } {
  let claim = record.attemptAt
  return {
    keep: async () => {
      const next = await moveClaim(record.checkId, record.state, claim)
      if (next === null) return false
      claim = next
      return true
    },
    value: () => claim,
  }
}

// ---------------------------------------------------------------------------
// The gate's two steps

export interface BlockedResultFilesInput {
  readonly jobId: string
  /** The check's record (`content_checks.id`): the hold is kept on it. Null: nothing is held. */
  readonly checkId: string | null
  /** Whether the block's failure kept the job's stored files (`keepStoredObjects`): decided by the gate, and only when it holds. */
  readonly keptStoredObjects: boolean
  /** The failed row the failure handed back (`keepStoredObjects`), when it did: the stored keys it read. */
  readonly failedRow?: { readonly server_output?: unknown } | null
  /** What the deleters remove: the completion's output and whatever the row already carried. */
  readonly outputDatas: ReadonlyArray<Record<string, unknown> | null | undefined>
  /** Whether the job is a SET, when the caller read its request (the deleters' hint); absent: read from the row. */
  readonly set?: { readonly setCount: number } | null
}

/** What the gate's second step did, and the public files whose addresses the caller then drops from the edge (last, after the money). */
export interface BlockedResultFinish {
  readonly outcome: HoldOutcome
  readonly purgeKeys: readonly string[]
}

/** What the gate's first step decided: a hold this call claimed, or the plain deletes. */
export type BlockedResultFiles =
  | { readonly kind: "hold"; readonly input: BlockedResultFilesInput; readonly record: HoldRecord; readonly extraOutputs: readonly string[] }
  | { readonly kind: "plain"; readonly input: BlockedResultFilesInput; readonly reason: NotHeldReason; readonly outputs: readonly string[] }

/**
 * The gate's first step, right after the job's failure landed and before
 * anything slow: with a hold, its `pending` record is written now (see the
 * module comment). Reads and writes nothing when the block does not hold.
 * Never throws.
 */
export async function beginBlockedResultFiles(input: BlockedResultFilesInput): Promise<BlockedResultFiles> {
  const outputs = outputSourcesOf(input.jobId, input.outputDatas)
  const plain = (reason: NotHeldReason, keys: readonly string[] = outputs): BlockedResultFiles => ({ kind: "plain", input, reason, outputs: keys })
  if (!input.keptStoredObjects || !input.checkId) return plain("not_holding")
  try {
    const existing = await readHold(input.checkId)
    if (existing && existing.state !== "none") {
      // A block applied again: never planned twice. A pending hold is finished by whoever claims it, over the
      // union of its files and this call's (item: nothing this call stored is left behind).
      const union = [...new Set([...existing.sources.filter((s) => s.from === "output").map((s) => s.source), ...outputs])]
      if (existing.state !== "pending") return plain("already_resolved", outputs)
      // A claim younger than the grace is a live runner's: it (or the sweep after it) handles the files, and
      // this call touches nothing. Only a stale claim is taken over.
      const mine = claimIsStale(existing, Date.now()) ? await claimHold(existing) : null
      return mine ? { kind: "hold", input, record: mine, extraOutputs: outputs } : plain("claimed_elsewhere", union)
    }
    const stored = input.failedRow ? storedKeysIn(input.jobId, input.failedRow.server_output) : ((await storedKeysChecked(input.jobId))?.keys ?? [])
    const sources: HeldSource[] = [
      ...outputs.map((source): HeldSource => ({ source, from: "output", held: null })),
      ...stored.filter((key) => !outputs.includes(key)).map((source): HeldSource => ({ source, from: "stored", held: null })),
    ]
    if (sources.length === 0) return plain("no_files")
    const keys = sources.map((s) => contentCheckHeldKeyOf(input.jobId, s.source))
    const now = Date.now()
    const heldUntil = new Date(now + CONTENT_CHECK_HOLD_DAYS * DAY_MS).toISOString()
    const attemptAt = new Date(now).toISOString()
    if (!(await recordPendingHold(input.checkId, input.jobId, keys, sources, heldUntil, attemptAt))) return plain("record_failed")
    return {
      kind: "hold",
      input,
      record: { checkId: input.checkId, jobId: input.jobId, state: "pending", severe: false, keys, sources, heldUntil, purgedAt: null, attemptAt },
      extraOutputs: [],
    }
  } catch (err) {
    console.error(`[content-check] job ${input.jobId}: its blocked result's files could not be held; they are deleted: ${err instanceof Error ? err.message : String(err)}`)
    return plain("record_failed")
  }
}

/**
 * The gate's second step: the hold finished (copies, deletes, mark), or the
 * plain deletes. Answers the public files whose addresses the caller drops
 * from the edge LAST (`purgeBlockedResultAddresses`), after the money: the
 * purge is never in front of a refund or a settle. Never throws: every file
 * leaves its public key whatever happens to its copy.
 */
export async function finishBlockedResultFiles(files: BlockedResultFiles): Promise<BlockedResultFinish> {
  const { input } = files
  try {
    if (files.kind === "hold") {
      return await finishHold(files.record, input.jobId, { copy: contentCheckHoldFilesOn() && !files.record.severe, extraOutputs: files.extraOutputs, set: input.set })
    }
    // A hold another runner holds: its files are that runner's (or the sweep's after it); nothing deleted, nothing given back.
    if (files.reason === "claimed_elsewhere") return { outcome: { status: "not_held", reason: "claimed_elsewhere" }, purgeKeys: [] }
    // Without a hold. Where the failure kept the stored files (a hold that fell back), the deleters it skipped
    // run here, with the stored keys the failure handed back when it did (read again only when it did not);
    // otherwise the failure already ran them.
    const deleted = input.keptStoredObjects
      ? (await runDeleters(input.jobId, files.outputs, input.failedRow ? (input.failedRow.server_output ?? null) : undefined, input.set)).keys
      : (await deleteOutputs(input.jobId, files.outputs, input.set), [...files.outputs])
    return { outcome: { status: "not_held", reason: files.reason }, purgeKeys: deleted }
  } catch (err) {
    console.error(`[content-check] job ${input.jobId}: deleting its blocked result's files failed: ${err instanceof Error ? err.message : String(err)}`)
    return { outcome: { status: "not_held", reason: "record_failed" }, purgeKeys: files.kind === "plain" ? files.outputs : [] }
  }
}

/** The job's own output files, as the block's deleter finds them (`allOwnedObjects`): its key family alone. */
function outputSourcesOf(jobId: string, outputDatas: BlockedResultFilesInput["outputDatas"]): string[] {
  return allOwnedObjects(jobId, ...outputDatas).map((o) => o.key)
}

/** The stored keys (`jobs.server_output.stored`) of a row the failure handed back: the job's key family alone. */
function storedKeysIn(jobId: string, serverOutput: unknown): string[] {
  if (!serverOutput || typeof serverOutput !== "object" || Array.isArray(serverOutput)) return []
  const stored = (serverOutput as { stored?: unknown }).stored
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return []
  return Object.keys(stored).filter((key) => isOwnedObjectKey(jobId, key))
}

/** The job's store record, read and SAID to be read; null when it could not be (never taken as "nothing stored"). */
async function storedKeysChecked(jobId: string): Promise<{ keys: string[]; serverOutput: unknown } | null> {
  const { readServerOutputChecked } = await import("./job-server-output.js")
  const read = await readServerOutputChecked(jobId)
  return read.ok ? { keys: storedKeysIn(jobId, read.serverOutput), serverOutput: read.serverOutput } : null
}

/** The record's pending hold and its claim, written only over a record that holds nothing yet. True when it landed. */
async function recordPendingHold(checkId: string, jobId: string, keys: readonly string[], sources: readonly HeldSource[], heldUntil: string, attemptAt: string): Promise<boolean> {
  const { data, error } = await checksTable()
    .update({ held_state: "pending", held_keys: [...keys], held_sources: sources, held_until: heldUntil, held_attempt_at: attemptAt })
    .eq("id", checkId)
    .eq("job_id", jobId)
    .eq("held_state", "none")
    .select("id")
  if (error) {
    const why = noHoldYet(error) ? "the database does not have the hold's columns yet (migration 945)" : error.message
    console.warn(`[content-check] job ${jobId}: its blocked result's files are not held (${why}); they are deleted`)
    return false
  }
  if (!Array.isArray(data) || data.length === 0) {
    console.warn(`[content-check] job ${jobId}: its check's record could not take the hold; its blocked result's files are deleted`)
    return false
  }
  return true
}

/** Add stored keys found since the plan (the store record was unread then) to it, before any is copied: a held file always has a record. Only under this runner's claim. */
async function extendPlan(record: HoldRecord, jobId: string, stored: readonly string[], claim: string | null): Promise<HoldRecord | null> {
  const added = stored.filter((key) => !record.sources.some((s) => s.source === key))
  if (added.length === 0) return record
  const sources = [...record.sources, ...added.map((source): HeldSource => ({ source, from: "stored", held: null }))]
  const keys = [...record.keys, ...added.map((source) => contentCheckHeldKeyOf(jobId, source))]
  const base = checksTable().update({ held_keys: keys, held_sources: sources }).eq("id", record.checkId).eq("held_state", "pending")
  const { data, error } = await (claim === null ? base.is("held_attempt_at", null) : base.eq("held_attempt_at", claim)).select("id")
  if (error || !Array.isArray(data) || data.length === 0) return null
  return { ...record, keys, sources }
}

/**
 * Steps 2, 3 and 5 of a pending hold this caller claimed (see the module
 * comment); the edge purge (step 4) is the caller's, last. `copy` false (the
 * switch off, a severe record) copies nothing new. The claim is renewed before
 * each copy and before the deleters, and the final mark lands only under it:
 * a runner that lost the record stops where it is, so two runners never both
 * delete or both give the same bytes back. A stored key the plan could not
 * take (its record write failed) is deleted all the same, never copied, and
 * recorded as not held. The record is marked held only when the store record
 * was read and its claims ran.
 */
async function finishHold(
  record: HoldRecord,
  jobId: string,
  opts: { readonly copy: boolean; readonly extraOutputs: readonly string[]; readonly set?: { readonly setCount: number } | null },
): Promise<BlockedResultFinish> {
  const claim = holdOn(record)
  const lost: BlockedResultFinish = { outcome: { status: "not_held", reason: "claimed_elsewhere" }, purgeKeys: [] }
  const stored = await storedKeysChecked(jobId)
  // Stored keys found since the plan are planned before any copy.
  const extended = stored ? await extendPlan(record, jobId, stored.keys, claim.value()) : null
  const plan = extended ?? record
  // The safe side when the plan could not take them: never copied (a held file always has a record naming
  // it), deleted with the rest, and recorded below as not held.
  const unplanned = stored && !extended ? stored.keys.filter((key) => !record.sources.some((s) => s.source === key)) : []
  const expired = plan.heldUntil === null || Date.parse(plan.heldUntil) <= Date.now()
  const copied = opts.copy && !expired
    ? await copyEach(jobId, plan, Date.now() + HELD_COPY_DEADLINE_MS, claim.keep)
    : { outcomes: plan.sources.map((s): HeldSource => (s.held === true ? s : { ...s, held: false })), kept: true }
  if (!copied.kept || !(await claim.keep())) return lost
  const outputs = [...new Set([...plan.sources.filter((s) => s.from === "output").map((s) => s.source), ...opts.extraOutputs])]
  const { claimsRan } = await runDeleters(jobId, outputs, stored ? stored.serverOutput : undefined, opts.set)
  const outcomes = [...copied.outcomes, ...unplanned.map((source): HeldSource => ({ source, from: "stored", held: false }))]
  const keys = [...plan.keys, ...unplanned.map((source) => contentCheckHeldKeyOf(jobId, source))]
  const held = outcomes.filter((s) => s.held === true).length
  const complete = stored !== null && claimsRan
  const mark = checksTable()
    .update({ ...(complete ? { held_state: "held" } : {}), ...(unplanned.length > 0 ? { held_keys: keys } : {}), held_sources: outcomes })
    .eq("id", plan.checkId)
    .eq("held_state", "pending")
  const current = claim.value()
  const { error } = await (current === null ? mark.is("held_attempt_at", null) : mark.eq("held_attempt_at", current)).select("id")
  if (error) console.warn(`[content-check] job ${jobId}: its held files were handled, but the record still says pending (the sweep finishes it): ${error.message}`)
  if (!complete) console.warn(`[content-check] job ${jobId}: its stored files could not all be handled; the hold stays pending for the sweep`)
  return {
    outcome: { status: complete && !error ? "held" : "pending", planned: outcomes.length, held },
    purgeKeys: [...new Set([...outcomes.map((s) => s.source), ...outputs])],
  }
}

/**
 * Copy each source to its planned key, one at a time, all within `deadline`
 * (an abort cuts a copy short), renewing the claim before each (`keep`; a lost
 * claim stops the copies: `kept` false). A copy already there (a finish run
 * again) is kept. Never throws.
 */
async function copyEach(jobId: string, record: HoldRecord, deadline: number, keep: () => Promise<boolean>): Promise<{ outcomes: HeldSource[]; kept: boolean }> {
  const { copyObjectToHeldKey } = await import("./held-objects.js")
  const { headR2Object } = await import("./storage.js")
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()))
  const out: HeldSource[] = []
  try {
    for (const [i, source] of record.sources.entries()) {
      const key = record.keys[i]!
      if (!isContentCheckHeldKeyOf(jobId, key) || Date.now() >= deadline) {
        out.push({ ...source, held: false })
        continue
      }
      if (!(await keep())) return { outcomes: out, kept: false }
      try {
        const there = await headR2Object(key, { abortSignal: controller.signal })
        if (there.exists) {
          out.push({ ...source, held: true, bytes: there.sizeBytes ?? source.bytes ?? 0, contentType: there.contentType ?? source.contentType ?? null })
          continue
        }
        const copied = await copyObjectToHeldKey(source.source, key, { signal: controller.signal })
        out.push(copied.status === "copied" ? { ...source, held: true, bytes: copied.bytes, contentType: copied.contentType } : { ...source, held: false })
      } catch (err) {
        console.error(`[content-check] job ${jobId}: a blocked result's file could not be held; it is deleted all the same: ${err instanceof Error ? err.message : String(err)}`)
        out.push({ ...source, held: false })
      }
    }
  } finally {
    clearTimeout(timer)
  }
  return { outcomes: out, kept: true }
}

/** The output files deleted, their storage given back (the block's own delete). */
async function deleteOutputs(jobId: string, outputKeys: readonly string[], set?: { readonly setCount: number } | null): Promise<void> {
  const objects: HeldObject[] = outputKeys.map((key, index) => ({ key, kind: "other", index }))
  await deleteOwnedObjects(jobId, objects, { refundOwner: true, ...(set !== undefined ? { set } : {}) })
}

/**
 * The deleters a failure skips when it keeps the stored files, as it runs them
 * otherwise: the job's store record (claimed, given back; `serverOutput` when
 * the caller already read it, else read here), a set's pictures (started and
 * not awaited, as the failure starts it, so a set's two clean-ups claim it once
 * between them), and the output files. Answers the keys handled and whether
 * every store claim ran. Never throws.
 */
async function runDeleters(
  jobId: string,
  outputKeys: readonly string[],
  serverOutput: unknown,
  set?: { readonly setCount: number } | null,
): Promise<{ keys: string[]; claimsRan: boolean }> {
  let claimsRan = false
  let storedKeys: string[] = []
  try {
    const [{ discardStoredObjectsOfFailedJob }, { discardEndedSetImages }] = await Promise.all([import("./job-server-output.js"), import("./image-set-storage.js")])
    const record = serverOutput !== undefined ? { serverOutput } : await storedKeysChecked(jobId)
    if (record) {
      storedKeys = storedKeysIn(jobId, record.serverOutput)
      claimsRan = await discardStoredObjectsOfFailedJob(jobId, { server_output: record.serverOutput })
    }
    void discardEndedSetImages(jobId).catch(() => undefined)
    await deleteOutputs(jobId, outputKeys, set)
  } catch (err) {
    console.error(`[content-check] job ${jobId}: deleting its blocked result's files failed: ${err instanceof Error ? err.message : String(err)}`)
    claimsRan = false
  }
  return { keys: [...new Set([...outputKeys, ...storedKeys])], claimsRan }
}

/**
 * Drop the edge's copies of a blocked result's public addresses: every blocked
 * result, held or not (decided 2026-12-10), called LAST, after its files are
 * deleted and its money moved, and bounded as a whole by
 * `EDGE_PURGE_BOUND_MS`. It never delays a refund or a settle and never fails
 * the block (never throws). With the switch on, a purge not configured or
 * failed is an alert and a report. With it off (the feature unused): not
 * configured is silent, and a failure is one warning in the log, no alert and
 * no report.
 */
export async function purgeBlockedResultAddresses(jobId: string, keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return
  const holding = contentCheckHoldFilesOn()
  try {
    const [{ purgeEdgeUrls }, { publicAddressesOf }] = await Promise.all([import("./edge-purge.js"), import("./public-addresses.js")])
    const outcome = await purgeEdgeUrls([...new Set(keys)].flatMap(publicAddressesOf), { signal: AbortSignal.timeout(EDGE_PURGE_BOUND_MS) })
    if (outcome.status === "done") return
    if (!holding) {
      if (outcome.status === "failed") console.warn(`[content-check] job ${jobId}: a blocked result's public addresses were not dropped from the edge cache (${outcome.error})`)
      return
    }
    const why = outcome.status === "not_configured" ? "the edge purge is not configured on this deployment" : `the edge purge failed: ${outcome.error}`
    console.error(`[ALERT] [content-check] job ${jobId}: a blocked result's public addresses were not dropped from the edge cache (${why})`)
    await insertAppReport({
      node: "content-check",
      kind: "content-check-held-not-purged",
      severity: "warning",
      title: `job ${jobId}: a blocked result's public addresses were not dropped from the edge cache`,
      payload: { status: outcome.status },
      jobId,
    })
  } catch (err) {
    const line = `[content-check] job ${jobId}: the edge purge of a blocked result did not run: ${err instanceof Error ? err.message : String(err)}`
    if (holding) console.error(`[ALERT] ${line}`)
    else console.warn(line)
  }
}

// ---------------------------------------------------------------------------
// Reads

/** One record's hold, this install's alone; null when there is none (or the database has no hold yet). Throws on any other read failure. */
export async function readHold(checkId: string): Promise<HoldRecord | null> {
  const { data, error } = await checksTable().select(HOLD_COLUMNS).eq("id", checkId).eq("runtime_env", getRuntimeEnv()).limit(1)
  if (error) {
    if (noHoldYet(error)) return null
    throw new Error(`the hold of check ${checkId} could not be read: ${error.message}`)
  }
  return holdRecordOf((data ?? [])[0])
}

/** A check's hold as the admin list shows it: its state and how many held copies exist; never a key. */
export interface HoldState {
  readonly flaggedAtSec?: number
  readonly state: HeldState
  readonly heldCount: number
}

/** The hold states of these checks, this install's (the admin list shows a control on a hold with held copies). Empty when the database has no hold yet; throws otherwise. */
export async function readHoldStates(checkIds: readonly string[]): Promise<Map<string, HoldState>> {
  const ids = [...new Set(checkIds)]
  if (ids.length === 0) return new Map()
  const { data, error } = await checksTable().select("id, held_state, held_sources, signals").in("id", ids).eq("runtime_env", getRuntimeEnv())
  if (error) {
    if (noHoldYet(error)) return new Map()
    throw new Error(`the hold states could not be read: ${error.message}`)
  }
  return new Map((data ?? []).flatMap((row) => {
    if (typeof row.id !== "string" || !isState(row.held_state)) return []
    const heldCount = Array.isArray(row.held_sources) ? row.held_sources.filter((s) => sourceOf(s)?.held === true).length : 0
    const sec = row.signals?.worst_at_sec
    const time = typeof sec === "number" && Number.isFinite(sec) && sec >= 0 ? { flaggedAtSec: sec } : {}
    return [[row.id, { state: row.held_state, heldCount, ...time }] as const]
  }))
}

// ---------------------------------------------------------------------------
// The sweep

export interface HeldSweepResult {
  finished: number
  purged: number
  orphans: number
  errors: number
}

let lastOrphanPassAt = 0

/** Tests: run the orphan pass on the next sweep again. */
export function _resetHeldOrphanPassForTests(): void {
  lastOrphanPassAt = 0
}

/** The reconcile cron's pass over held files (see the module comment). Never throws. */
export async function sweepHeldContentCheckFiles(now = Date.now()): Promise<HeldSweepResult> {
  const result: HeldSweepResult = { finished: 0, purged: 0, orphans: 0, errors: 0 }
  // A deployment that deletes nothing never held a file here, and could delete none.
  if (storageDeletesSkipped()) return result
  const holding = contentCheckHoldFilesOn()
  await finishPendingHolds(result, now, holding)
  await purgeExpiredHolds(result, now)
  // The bucket listing only while the switch is on.
  if (holding && now - lastOrphanPassAt >= HELD_ORPHAN_PASS_EVERY_MS) {
    lastOrphanPassAt = now
    await deleteOrphanedHeldFiles(result, now)
  }
  return result
}

/**
 * This install's records in `states` whose claim is older than the grace (or
 * never taken), oldest claim first, at most `HELD_SWEEP_LIMIT`; null when the
 * database has no hold yet.
 */
async function claimableRecords(states: readonly ("pending" | "held")[], now: number, extra: (q: HoldFilter<HoldRow[]>) => HoldFilter<HoldRow[]>): Promise<HoldRecord[] | null> {
  const stale = new Date(now - HELD_PENDING_GRACE_MS).toISOString()
  const query = checksTable().select(HOLD_COLUMNS).eq("runtime_env", getRuntimeEnv()).in("held_state", states).or(`held_attempt_at.is.null,held_attempt_at.lte.${stale}`)
  const { data, error } = await extra(query).order("held_attempt_at", { ascending: true, nullsFirst: true }).limit(HELD_SWEEP_LIMIT)
  if (error) {
    if (noHoldYet(error)) return null
    throw new Error(error.message)
  }
  return (data ?? []).map(holdRecordOf).filter((r): r is HoldRecord => r !== null)
}

/** Pending holds not yet expired (an expired one is the purge's): finished. */
async function finishPendingHolds(result: HeldSweepResult, now: number, holding: boolean): Promise<void> {
  let records: HoldRecord[] | null
  try {
    records = await claimableRecords(["pending"], now, (q) => q.gt("held_until", new Date(now).toISOString()))
  } catch (err) {
    console.error(`[content-check] the held-files sweep could not read its pending holds: ${err instanceof Error ? err.message : String(err)}`)
    result.errors++
    return
  }
  for (const record of records ?? []) {
    // Each record on its own: one that fails is claimed, so it waits the grace while the rest go on.
    try {
      const mine = await claimHold(record)
      if (!mine) continue
      const jobId = jobOfRecord(mine)
      if (!jobId) {
        result.errors++
        continue
      }
      // A severe record is never copied, whatever wrote it; with the switch off nothing new is copied.
      const finished = await finishHold(mine, jobId, { copy: holding && !mine.severe, extraOutputs: [] })
      if (finished.outcome.status === "not_held") continue
      // No money moves here: the edge purge follows the deletes.
      await purgeBlockedResultAddresses(jobId, finished.purgeKeys)
      result.finished++
    } catch (err) {
      console.error(`[content-check] check ${record.checkId}: finishing its hold failed (tried again later): ${err instanceof Error ? err.message : String(err)}`)
      result.errors++
    }
  }
}

/** Any hold past `held_until`, pending or held: its files deleted and the record marked purged. The expiry is the one condition. */
async function purgeExpiredHolds(result: HeldSweepResult, now: number): Promise<void> {
  let records: HoldRecord[] | null
  try {
    records = await claimableRecords(["pending", "held"], now, (q) => q.lt("held_until", new Date(now).toISOString()))
  } catch (err) {
    console.error(`[content-check] the held-files sweep could not read its expired holds: ${err instanceof Error ? err.message : String(err)}`)
    result.errors++
    return
  }
  for (const record of records ?? []) {
    try {
      const mine = await claimHold(record)
      if (!mine) continue
      if (await purgeHold(mine)) result.purged++
      else result.errors++
    } catch (err) {
      console.error(`[content-check] check ${record.checkId}: deleting its expired held files failed (tried again later): ${err instanceof Error ? err.message : String(err)}`)
      result.errors++
    }
  }
}

/**
 * Delete an expired hold's files, under this runner's claim, and mark it
 * purged. A record still `pending` may still have its public files: they are
 * deleted and purged at the edge first (a stored file a claim cannot take now
 * is left to the ended-jobs sweep, which reaps a failed job's store record).
 * The record is marked purged once storage confirms every held key gone.
 */
async function purgeHold(record: HoldRecord): Promise<boolean> {
  const claim = holdOn(record)
  if (record.state === "pending") {
    const jobId = jobOfRecord(record)
    if (jobId) {
      if (!(await claim.keep())) return false
      const outputs = record.sources.filter((s) => s.from === "output").map((s) => s.source)
      const { keys } = await runDeleters(jobId, outputs, undefined, undefined)
      await purgeBlockedResultAddresses(jobId, [...new Set([...keys, ...record.sources.map((s) => s.source)])])
    }
  }
  if (!(await claim.keep())) return false
  const { deleteHeldObjects } = await import("./held-objects.js")
  const keys = record.keys.filter((key) => jobIdOfContentCheckHeldKey(key) !== null)
  const outcome = await deleteHeldObjects(keys)
  if (outcome.skipped || outcome.notDeleted.length > 0) return false
  const mark = checksTable().update({ held_state: "purged", held_purged_at: new Date().toISOString() }).eq("id", record.checkId).eq("held_state", record.state)
  const current = claim.value()
  const { data, error } = await (current === null ? mark.is("held_attempt_at", null) : mark.eq("held_attempt_at", current)).select("id")
  if (error || !Array.isArray(data) || data.length === 0) {
    console.warn(`[content-check] check ${record.checkId}: its held files were deleted, but the record was not marked purged (tried again later)${error ? `: ${error.message}` : ""}`)
    return false
  }
  return true
}

/**
 * Held files older than `HELD_ORPHAN_AGE_MS` that no pending or held record
 * of their job names (matched by the job id in the key, then by the exact
 * key; any install's record keeps a file, since staging and production share
 * the bucket and the database). The record is written before any copy and a
 * hold lasts less than this age, so these are files of a record purged while a
 * copy still ran, or of a record removed by hand.
 */
async function deleteOrphanedHeldFiles(result: HeldSweepResult, now: number): Promise<void> {
  try {
    const { listObjectsByPrefixWithMeta } = await import("./storage.js")
    const old = (await listObjectsByPrefixWithMeta(CONTENT_CHECK_HELD_PREFIX))
      .filter((o) => o.lastModified !== undefined && now - o.lastModified.getTime() > HELD_ORPHAN_AGE_MS)
      .filter((o) => jobIdOfContentCheckHeldKey(o.key) !== null)
      .slice(0, HELD_ORPHAN_LIMIT)
    if (old.length === 0) return
    const jobIds = [...new Set(old.map((o) => jobIdOfContentCheckHeldKey(o.key)!))]
    const named = new Set<string>()
    for (let i = 0; i < jobIds.length; i += 100) {
      const { data, error } = await checksTable().select("held_keys").in("job_id", jobIds.slice(i, i + 100)).in("held_state", ["pending", "held"])
      if (error) {
        if (!noHoldYet(error)) throw new Error(error.message)
        return
      }
      for (const row of data ?? []) for (const key of Array.isArray(row.held_keys) ? row.held_keys : []) if (typeof key === "string") named.add(key)
    }
    const orphans = old.map((o) => o.key).filter((key) => !named.has(key))
    if (orphans.length === 0) return
    const { deleteHeldObjects } = await import("./held-objects.js")
    const outcome = await deleteHeldObjects(orphans)
    result.orphans += outcome.deleted.length
    if (outcome.notDeleted.length > 0 && !outcome.skipped) result.errors++
  } catch (err) {
    console.error(`[content-check] the held-files orphan pass failed: ${err instanceof Error ? err.message : String(err)}`)
    result.errors++
  }
}
