/**
 * What an agent-started Edit with AI run really charged, and the part of its
 * debit it did not use given back to the person's limit (decided 2026-12-13).
 *
 * The charge is read only from what this server recorded, never from job ids
 * the panel reports:
 *  - every claim of the run (`run-claims.ts`) counts its own hold ONCE, read
 *    through the one charge reader (`settledCharge`): a job's own hold, a side
 *    hold, a step a job of the run started on its own hold. A claim no usage
 *    log is named on yet is found through its job (a job's own hold: the log
 *    its job names; a side hold: its job's side hold under its key);
 *  - the steps of the run's jobs that nobody claimed (a use-case run's inner
 *    jobs, a child started some other way) count their own holds and their
 *    side holds, found by the step walker (`runStepsOf`).
 *
 * FAIL-CLOSED: every read it depends on throws, or flags, on an error, and the
 * charge then reads as not known (nothing is given back). A hold still open, a
 * job (or a step) still going, a hold named but not found, a claims hash that
 * no longer matches its run (`claims_lost`): all read as not settled.
 *
 * Once the run has ended and all of it has settled, its debit is settled at
 * that charge in one step (`RunStore.settle`, `RUN_SETTLE_SCRIPT`): `reserved`
 * becomes the charge and the rest goes back to the limit, once, and only while
 * the run's claims are as they were read (their version).
 *
 * It is asked for when the panel reports the run's end, on the agent's read of
 * the run, and on the session's next quote, start or Allow (each run at most
 * once per `RETRY_AFTER_MS` there): no timer.
 */
import { useCaseRunExecutionOf, type JobChargeRow } from "../../../lib/job-credit-status.js"
import { runStepsOf } from "../../../lib/job-run-steps.js"
import { TERMINAL_JOB_STATUSES } from "../../../lib/job-status.js"
import { sideHoldsOfJobsOrThrow, type JobSideHold } from "../../../lib/job-step-charge.js"
import { supabase } from "../../../lib/supabase.js"
import { settledCharge } from "../../../lib/usage-amount.js"
import { editorAgentRunClaims, sideClaimKey, type RunClaims } from "./run-claims.js"
import { isEndState, type RunRecord, type RunStore, type SettleResult } from "./run-store.js"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TERMINAL = new Set<string>(TERMINAL_JOB_STATUSES)

/**
 * What a run charged so far; whether all of it is settled (every job and step
 * of the run ended, every hold known and none still open); and the claims'
 * version it was read at.
 */
export interface RunChargeRead {
  credits: number
  settled: boolean
  version: number
}

/** A usage log of the run as its charge is read. */
export interface LogRow {
  id: string
  job_id: string | null
  status: string | null
  credits_used: number | null
  credits_charged: number | null
  user_id: string | null
  on_behalf_of: string | null
  /** `side` for a model call's side hold (never a job's own hold). */
  reservation_mode?: string | null
}

/** A job a claim is keyed by, as its own hold and its steps are read. */
export interface JobRow extends JobChargeRow {
  status: string | null
  usage_log_id: string | null
  user_id: string | null
  /** A child job's parent (a step a job of the run started from its worker). */
  parent_job_id?: string | null
}

/** What the steps of the run's jobs that nobody claimed charged, and whether all of it settled. */
export interface StepsCharge {
  credits: number
  settled: boolean
}

export interface SettleDeps {
  claims?: () => RunClaims
  /**
   * The usage logs by id, and the jobs by id with every usage log of theirs,
   * of `userId` (the requester, or a deployment payer's logs on their behalf).
   * `jobIds`: every job the run's claims are keyed by. Throws on a failed read.
   */
  holds?: (userId: string, ids: readonly string[], jobIds: readonly string[]) => Promise<{ logs: LogRow[]; jobs: JobRow[] }>
  /** Every side hold of these jobs (open and settled); throws on a failed read. */
  sideHolds?: (userId: string, jobIds: readonly string[]) => Promise<JobSideHold[]>
  /** What the steps of `jobs` nobody claimed charged; throws, or answers not settled, when it cannot be read. */
  steps?: (userId: string, jobs: readonly JobRow[], claimed: ReadonlySet<string>) => Promise<StepsCharge>
}

const LOG_COLUMNS = "id, job_id, status, credits_used, credits_charged, user_id, on_behalf_of, reservation_mode:metadata->>reservation_mode"
/** Ids asked for in one read (the run's claims are bounded by its quote's parts). */
const READ_BATCH = 100

const batches = (ids: readonly string[]): string[][] => {
  const out: string[][] = []
  for (let i = 0; i < ids.length; i += READ_BATCH) out.push(ids.slice(i, i + READ_BATCH))
  return out
}

/** The usage logs by id, of `userId` (or on their behalf). Throws on a failed read. */
async function logsById(userId: string, ids: readonly string[]): Promise<LogRow[]> {
  const out: LogRow[] = []
  for (const batch of batches([...new Set(ids)])) {
    const { data, error } = await supabase
      .from("usage_logs") // tenant-scope-ignore: the ids are the run's own (written by this server); each row is checked against the requester below
      .select(LOG_COLUMNS)
      .in("id", batch)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as unknown as LogRow[]))
  }
  return out.filter((row) => row.user_id === userId || row.on_behalf_of === userId)
}

async function holdsOf(userId: string, ids: readonly string[], jobIds: readonly string[]): Promise<{ logs: LogRow[]; jobs: JobRow[] }> {
  const logs = await logsById(userId, ids)
  const jobs: JobRow[] = []
  for (const batch of batches(jobIds)) {
    // trash-read: what a run charged counts every job it started, one the person moved to the Trash since included (it was charged all the same)
    const { data: jobRows, error: jobError } = await supabase
      .from("jobs")
      .select("id, status, usage_log_id, credits, user_id, input_data, parent_job_id")
      .eq("user_id", userId)
      .in("id", batch)
    if (jobError) throw new Error(jobError.message)
    jobs.push(...((jobRows ?? []) as JobRow[]))
    const { data, error } = await supabase
      .from("usage_logs") // tenant-scope-ignore: the job ids are the run's own claims (written by this server); each row is checked against the requester below
      .select(LOG_COLUMNS)
      .in("job_id", batch)
    if (error) throw new Error(error.message)
    logs.push(...((data ?? []) as unknown as LogRow[]).filter((row) => row.user_id === userId || row.on_behalf_of === userId))
  }
  return { logs, jobs }
}

/**
 * What the steps of the run's jobs that nobody claimed charged: each one's own
 * hold and its side holds (a step nobody claimed is no job of the run's, so
 * its side holds were not claimed either). A walk that could not read every
 * step, a step still going, a hold still open or not found: not settled.
 */
async function unclaimedStepsOf(userId: string, jobs: readonly JobRow[], claimed: ReadonlySet<string>): Promise<StepsCharge> {
  const roots = jobs.map((job) => {
    const inner = useCaseRunExecutionOf(job.input_data)
    return { id: job.id, owner: userId, ...(inner ? { innerExecutionId: inner } : {}) }
  })
  if (roots.length === 0) return { credits: 0, settled: true }
  const { steps, incomplete } = await runStepsOf(roots)
  let settled = incomplete.size === 0
  const unclaimed = new Map<string, { usage_log_id: string | null }>()
  for (const list of steps.values()) for (const step of list) if (!claimed.has(step.id)) unclaimed.set(step.id, step)
  if (unclaimed.size === 0) return { credits: 0, settled }
  const ids = [...unclaimed.keys()]
  // Each step's state (one still going may hold more), its own hold, its side holds: all read, or thrown.
  for (const batch of batches(ids)) {
    // trash-read: a step in the Trash was charged all the same
    const { data, error } = await supabase.from("jobs").select("id, status").eq("user_id", userId).in("id", batch)
    if (error) throw new Error(error.message)
    const found = new Map(((data ?? []) as Array<{ id: string; status: string | null }>).map((row) => [row.id, row.status]))
    for (const id of batch) if (!TERMINAL.has(found.get(id) ?? "")) settled = false
  }
  const holds = [...unclaimed.values()].map((step) => step.usage_log_id).filter((id): id is string => typeof id === "string")
  const logs = new Map((await logsById(userId, holds)).map((row) => [row.id, row]))
  let credits = 0
  for (const logId of holds) {
    const log = logs.get(logId)
    const charge = log && (log.status === "committed" || log.status === "refunded") ? settledCharge(log) : null
    if (charge === null) settled = false
    else credits += charge
  }
  for (const side of await sideHoldsOfJobsOrThrow(userId, ids)) {
    const charge = side.log && (side.log.status === "committed" || side.log.status === "refunded") ? settledCharge(side.log) : null
    if (charge === null) settled = false
    else credits += charge
  }
  return { credits, settled }
}

/** A claim's hold as read: its usage log; none (it will never be held); or not known yet. */
export type HoldRead = { log: LogRow } | { none: true } | { unknown: true }

/** A claim of the run with its hold. */
export interface ClaimHold {
  claimKey: string
  credits: number
  hold: HoldRead
}

/** The run's claims with their holds, the jobs they are keyed by (those found), and the claims' version. */
export interface ClaimHolds {
  version: number
  holds: ClaimHold[]
  jobs: JobRow[]
}

/**
 * The hold of a job's own claim no usage log is named on yet (its
 * reservation's reply was lost, or it is being reserved right now): the log
 * the job names as its own (one it names but that is not found: not known),
 * else its one hold that is no side hold. A job with no hold at all that is
 * gone, or has ended, will never hold one: none. Anything else is not known.
 */
function unnamedHold(jobId: string, jobs: ReadonlyMap<string, JobRow>, logs: readonly LogRow[]): HoldRead {
  const job = jobs.get(jobId)
  const own = logs.filter((row) => row.job_id === jobId && row.reservation_mode !== "side")
  if (job?.usage_log_id) {
    const named = own.find((row) => row.id === job.usage_log_id)
    return named ? { log: named } : { unknown: true }
  }
  if (own.length === 1) return { log: own[0]! }
  if (own.length > 1) return own.every((row) => row.status === "refunded") ? { log: own[0]! } : { unknown: true }
  return !job || TERMINAL.has(job.status ?? "") ? { none: true } : { unknown: true }
}

/**
 * The hold of a side hold's claim no usage log is named on yet (its request
 * died before the hold was named, or it is under way): its job's side hold
 * under the claim's key. None found, and the job gone or ended: it will never
 * hold one. Anything else is not known.
 */
function unnamedSideHold(claimKey: string, jobId: string | null, jobs: ReadonlyMap<string, JobRow>, sides: readonly JobSideHold[]): HoldRead {
  if (!jobId) return { unknown: true }
  const side = sides.find((hold) => hold.jobId === jobId && hold.holdKey !== null && sideClaimKey(jobId, hold.holdKey) === claimKey)
  if (side) {
    return side.log
      ? { log: { id: side.usageLogId, job_id: null, status: side.log.status, credits_used: side.log.credits_used, credits_charged: side.log.credits_charged, user_id: null, on_behalf_of: null, reservation_mode: "side" } }
      : { unknown: true }
  }
  const job = jobs.get(jobId)
  return !job || TERMINAL.has(job.status ?? "") ? { none: true } : { unknown: true }
}

/**
 * Every claim of the run with its hold, as read now, and the claims' version
 * read FIRST (so a claim made after the read is seen as a change). Throws when
 * a read fails.
 */
export async function claimHoldsOf(userId: string, sessionId: string, runId: string, deps: SettleDeps = {}): Promise<ClaimHolds> {
  const snapshot = await (deps.claims ?? editorAgentRunClaims)().snapshot(sessionId, runId)
  const named = snapshot.claims.filter((c) => c.usageLogId !== null).map((c) => c.usageLogId as string)
  // A job's own claim, and a step's, are keyed by the job (a side hold's by `s-…`, naming the job it is beside).
  const jobIds = snapshot.claims.filter((c) => UUID.test(c.claimKey)).map((c) => c.claimKey)
  const unnamedSides = snapshot.claims.filter((c) => c.usageLogId === null && !UUID.test(c.claimKey) && c.besideJob !== null)
  const { logs, jobs } = named.length + jobIds.length > 0 ? await (deps.holds ?? holdsOf)(userId, named, jobIds) : { logs: [], jobs: [] }
  const sides = unnamedSides.length > 0 ? await (deps.sideHolds ?? sideHoldsOfJobsOrThrow)(userId, unnamedSides.map((c) => c.besideJob as string)) : []
  const byId = new Map(logs.map((row) => [row.id, row]))
  const jobsById = new Map(jobs.map((job) => [job.id, job]))
  const holdOf = (c: (typeof snapshot.claims)[number]): HoldRead => {
    if (c.usageLogId !== null) {
      const log = byId.get(c.usageLogId)
      return log ? { log } : { unknown: true }
    }
    return UUID.test(c.claimKey) ? unnamedHold(c.claimKey, jobsById, logs) : unnamedSideHold(c.claimKey, c.besideJob, jobsById, sides)
  }
  return { version: snapshot.version, holds: snapshot.claims.map((c) => ({ claimKey: c.claimKey, credits: c.credits, hold: holdOf(c) })), jobs }
}

/** What a hold charged: a settled log's charge, nothing for a hold that never was, null while not known or open. */
function chargeOf(hold: HoldRead): number | null {
  if ("none" in hold) return 0
  if ("unknown" in hold) return null
  const { log } = hold
  return log.status === "committed" || log.status === "refunded" ? settledCharge(log) : null
}

/**
 * What the run charged, and whether all of it settled; null when it cannot be
 * read. Each claim counts its own hold once; the steps nobody claimed count
 * theirs. Settled: every job of the run (and every step) ended, every claim's
 * hold known and settled.
 */
export async function runChargeRead(userId: string, sessionId: string, runId: string, deps: SettleDeps = {}): Promise<RunChargeRead | null> {
  try {
    const { version, holds, jobs } = await claimHoldsOf(userId, sessionId, runId, deps)
    let credits = 0
    let settled = jobs.every((job) => TERMINAL.has(job.status ?? ""))
    for (const { hold } of holds) {
      const charge = chargeOf(hold)
      if (charge === null) settled = false
      else credits += charge
    }
    const claimed = new Set(holds.map((h) => h.claimKey).filter((key) => UUID.test(key)))
    const steps = await (deps.steps ?? unclaimedStepsOf)(userId, jobs, claimed)
    if (!steps.settled) settled = false
    credits += steps.credits
    return { credits, settled, version }
  } catch (err) {
    console.warn(`[editor-agent-run] run ${runId}: its charge could not be read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** Reads a run's charge (tests give their own). */
export type RunChargeReader = (userId: string, sessionId: string, runId: string) => Promise<RunChargeRead | null>

/**
 * Settles an ended run's debit at its real charge, once all of it has
 * settled. Answers what the store did, or null when nothing was asked of it
 * (the run goes on, was settled before, or its charge is not all known yet).
 * `run` and `charge`: what the caller read already (the agent's read of the
 * run), so nothing is read twice. Never throws: a failure gives nothing back.
 */
export async function settleEndedRun(
  runs: RunStore,
  read: RunChargeReader,
  userId: string,
  sessionId: string,
  runId: string,
  known: { run?: RunRecord | null; charge?: RunChargeRead | null } = {},
): Promise<SettleResult | null> {
  try {
    const run = known.run !== undefined ? known.run : await runs.runOf(sessionId, runId)
    if (!run || !isEndState(run.state) || run.settled) return null
    const charge = known.charge !== undefined ? known.charge : await read(userId, sessionId, runId)
    if (!charge || !charge.settled) return null
    return await runs.settle(sessionId, runId, charge.credits, charge.version)
  } catch (err) {
    console.warn(`[editor-agent-run] run ${runId}: settling its charge failed, nothing given back: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** How long a session's quote, start or Allow waits before reading an ended, unsettled run's charge again. */
export const RETRY_AFTER_MS = 15_000
const RETRIES_KEPT = 5_000
const lastTried = new Map<string, number>()

/** Whether an ended run's charge may be read again now (at most once per `RETRY_AFTER_MS`); marks it read when it may. */
function mayTry(sessionId: string, runId: string, now: number): boolean {
  const key = `${sessionId}/${runId}`
  const last = lastTried.get(key)
  if (last !== undefined && now - last < RETRY_AFTER_MS) return false
  lastTried.delete(key)
  lastTried.set(key, now)
  // The oldest attempts go first: a run forgotten here is only read again sooner, never skipped.
  while (lastTried.size > RETRIES_KEPT) lastTried.delete(lastTried.keys().next().value as string)
  return true
}

/** Forgets every attempt (tests). */
export function forgetSettleAttempts(): void {
  lastTried.clear()
}

/**
 * Settles every ended run of the session that is not settled yet (the
 * session's next quote, start or Allow). An ended run whose charge is not all
 * settled is read again here at most once per `RETRY_AFTER_MS` (the panel's
 * end report and the agent's read of the run always read it). Never throws.
 */
export async function settleEndedRuns(runs: RunStore, read: RunChargeReader, userId: string, sessionId: string, now: () => number = Date.now): Promise<void> {
  let ids: string[]
  try {
    ids = await runs.runIdsOf(sessionId)
  } catch {
    return
  }
  for (const runId of ids) {
    try {
      const run = await runs.runOf(sessionId, runId)
      if (!run || !isEndState(run.state) || run.settled || !mayTry(sessionId, runId, now())) continue
      await settleEndedRun(runs, read, userId, sessionId, runId, { run })
    } catch {
      // A run that cannot be read now is read again next time.
    }
  }
}
