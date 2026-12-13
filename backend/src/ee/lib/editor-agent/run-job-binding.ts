/**
 * A job of an agent-started Edit with AI run, bound to the run around its
 * hold (the route guard's reservation lane, `ee/lib/credit-guard-impl.ts`, for
 * a request whose run the server checked, `lib/editor-agent-run.ts`, and for a
 * child job such a job starts from its worker, `parentAgentRunOf`; and a side
 * hold such a job reserves from a worker, `ee/billing/llm-side-hold-impl.ts`).
 *
 * 1. Before the hold is reserved, it is claimed for one of the run's quoted
 *    parts (`run-claims.ts`), at what it will hold. A claim refused (a job
 *    outside the plan, a part used up, the run's debit taken, the run ended, a
 *    hold of nothing) refuses the job (decided 2026-12-12): nothing of an
 *    agent's run runs unbound. Before refusing for room, the run's claims are
 *    brought down to what their holds were really charged (`settleClaims`: a
 *    refunded hold's claim given back, a committed one's kept at its charge),
 *    and the claim is tried once more.
 * 2. Once the hold stands, the claim is told the usage log that holds it, the
 *    hold is marked (`ee/billing/agent-run-cap.ts`): no settle charges it more
 *    than what was held; and the job's source detail names the app that
 *    started the run (`withEditorAgentRun`).
 *
 * Fails closed: a claim, an attach or a mark that cannot be made throws
 * `AgentRunMarkError`, the claim is given back (giving back is safe to repeat),
 * and the caller releases the hold and refuses the request. A provenance write
 * that fails is logged only: the job's charge does not depend on it.
 */
import { AGENT_RUN_METADATA_KEY, RUN_PART_REFUSED, agentRunMarkOf, runPartRefusedBody as refusedBody, type EditorAgentRun } from "../../../lib/editor-agent-run.js"
import { withEditorAgentRun } from "../../../lib/job-source.js"
import { settledCharge } from "../../../lib/usage-amount.js"
import { supabase } from "../../../lib/supabase.js"
import { AgentRunMarkError, markAgentRunReservation } from "../../billing/agent-run-cap.js"
import { editorAgentRunClaims, sideClaimKey, type ClaimRefusal, type ClaimRequest, type RunClaims } from "./run-claims.js"
import { runsOn } from "./run-kinds.js"
import { claimHoldsOf, type SettleDeps } from "./run-settle.js"

export { RUN_PART_REFUSED, sideClaimKey }

/** A job of an agent's run that its quote does not cover: refused, nothing held. */
export class AgentRunPartRefused extends Error {
  constructor(
    readonly runId: string,
    readonly reason: ClaimRefusal,
  ) {
    super(`A job of run ${runId} is no part of its quote (${reason})`)
    this.name = "AgentRunPartRefused"
  }
}

/** The answer to a refused job of an agent's run (409). No credit figure is stated. */
export function runPartRefusedBody(err: AgentRunPartRefused) {
  return refusedBody(err.runId, err.reason)
}

/** A claim made for a hold, until the hold stands and is marked. */
export interface RunClaimHandle {
  run: EditorAgentRun
  claimKey: string
  /** What was claimed: the hold may not be more. */
  credits: number
  part: string
  replayed: boolean
}

export interface BindingDeps {
  claims?: () => RunClaims
  /** The run's holds as `claimHoldsOf` reads them (tests give their own). */
  holds?: SettleDeps["holds"]
}

/** The most marked holds one parent is read for: a full page is never taken as "none of them is a run's". */
const PARENT_MARKS_PAGE = 5

/**
 * The agent-started run a CHILD job's parent belongs to (a step a job of the
 * run starts from its worker, on its own hold), read from the mark on the
 * parent's own hold; null while runs are off, or for a parent no hold of which
 * is marked. The child is then claimed under its parent's part, as a side hold
 * is (`claimForAgentRun` with `besideKey`), and its hold marked like its
 * parent's, so the steps of a run's job are held to the run's quote too.
 *
 * One read, filtered on the mark itself (the parent's usage logs by its job,
 * an indexed column, that carry a run's mark), so no page of the parent's other
 * holds can hide it; tried twice. A read that fails both times, a full page,
 * or marks naming more than one run throw `AgentRunMarkError`: a child that
 * may be a run's is never started unbound.
 */
export async function parentAgentRunOf(parentJobId: string, userId: string, deps: { runsOn?: () => boolean } = {}): Promise<EditorAgentRun | null> {
  if (!(deps.runsOn ?? runsOn)()) return null
  const read = () =>
    supabase
      .from("usage_logs") // tenant-scope-ignore: the parent's own holds, each checked against the requester below
      .select("metadata, user_id, on_behalf_of")
      .eq("job_id", parentJobId)
      .not(`metadata->${AGENT_RUN_METADATA_KEY}`, "is", null)
      .limit(PARENT_MARKS_PAGE)
  let answer = await read()
  if (answer.error) answer = await read()
  if (answer.error) throw new AgentRunMarkError(parentJobId, "its parent's hold could not be read")
  const rows = (answer.data ?? []) as Array<{ metadata?: unknown; user_id?: string | null; on_behalf_of?: string | null }>
  if (rows.length >= PARENT_MARKS_PAGE) throw new AgentRunMarkError(parentJobId, "its parent has more marked holds than one read takes")
  const runs = new Map<string, EditorAgentRun>()
  for (const row of rows) {
    if (row.user_id !== userId && row.on_behalf_of !== userId) continue
    const run = agentRunMarkOf(row.metadata)
    if (run) runs.set(`${run.sessionId}/${run.runId}`, run)
  }
  if (runs.size > 1) throw new AgentRunMarkError(parentJobId, "its parent's holds name more than one run")
  return runs.values().next().value ?? null
}

/**
 * Brings the run's claims down to what their holds were really charged:
 * a claim whose hold was refunded since is given back, and one whose hold was
 * committed below it keeps only its charge (a model call charged a floor after
 * a vendor's error, retried, fits again), and one whose job ended (or is gone)
 * without ever holding anything is given back. A claim whose hold is still
 * open, or not known, keeps all it claimed. Answers how many claims changed.
 */
export async function settleClaims(run: EditorAgentRun, userId: string, deps: BindingDeps = {}): Promise<number> {
  const claims = (deps.claims ?? editorAgentRunClaims)()
  const { holds } = await claimHoldsOf(userId, run.sessionId, run.runId, { claims: () => claims, ...(deps.holds ? { holds: deps.holds } : {}) })
  let changed = 0
  for (const { claimKey, credits, hold } of holds) {
    if ("unknown" in hold) continue
    // Its job ended (or is gone) without ever holding anything: nothing of it will be charged.
    if ("none" in hold) {
      await claims.release(run.sessionId, run.runId, claimKey)
      changed++
      continue
    }
    const { log } = hold
    if (log.status === "refunded") {
      await claims.release(run.sessionId, run.runId, claimKey, log.id)
      changed++
      continue
    }
    const charge = settledCharge(log)
    if (log.status === "committed" && charge !== null && charge < credits && (await claims.shrink(run.sessionId, run.runId, claimKey, log.id, charge)) > 0) changed++
  }
  return changed
}

/**
 * Claims a hold for the run, before it is reserved. Throws
 * `AgentRunPartRefused` when the run's quote does not cover it, and
 * `AgentRunMarkError` when the claim cannot be made (the claim, if the script
 * ran before the error, is given back).
 */
export async function claimForAgentRun(run: EditorAgentRun, request: ClaimRequest, deps: BindingDeps = {}): Promise<RunClaimHandle> {
  const claims = (deps.claims ?? editorAgentRunClaims)()
  const attempt = async () => {
    try {
      return await claims.claim(run.sessionId, run.runId, request)
    } catch (err) {
      // The script may have run before the error (a reply lost to a timeout): giving back is safe to repeat, and a
      // claim already named on a hold (this job's, made by an earlier request) is kept by the release itself.
      await claims.release(run.sessionId, run.runId, request.claimKey).catch(() => undefined)
      throw new AgentRunMarkError(request.claimKey, `its run claim could not be made (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  let claim = await attempt()
  if (!claim.claimed && (claim.refused === "part_spent" || claim.refused === "total_spent")) {
    let changed = 0
    try {
      changed = await settleClaims(run, request.userId, deps)
    } catch (err) {
      console.warn(`[editor-agent-run] run ${run.runId}: its claims' holds could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (changed > 0) claim = await attempt()
  }
  if (!claim.claimed) {
    console.warn(`[editor-agent-run] a hold (${request.route ?? `beside ${request.besideKey}`}) is no part of run ${run.runId}: ${claim.refused} — refused`)
    throw new AgentRunPartRefused(run.runId, claim.refused)
  }
  return { run, claimKey: request.claimKey, credits: claim.credits, part: claim.part, replayed: claim.replayed }
}

/**
 * Gives back a claim this request made, quietly: its hold never stood, or it
 * is `usageLogId`, the hold this request made and is releasing. A replayed
 * claim (made by an earlier request for the same job, whose hold may stand and
 * be in use) is never given back here, and the release itself keeps a claim
 * named on any other usage log.
 */
export async function releaseAgentRunClaim(handle: RunClaimHandle, usageLogId?: string, deps: BindingDeps = {}): Promise<void> {
  if (handle.replayed) return
  await (deps.claims ?? editorAgentRunClaims)()
    .release(handle.run.sessionId, handle.run.runId, handle.claimKey, usageLogId)
    .catch((err: unknown) => {
      console.error(`[editor-agent-run] run ${handle.run.runId}: giving back claim ${handle.claimKey} failed: ${err instanceof Error ? err.message : String(err)}`)
    })
}

/**
 * Binds a hold that stands to its claim: the claim names its usage log, the
 * hold is marked, and (for a job's own hold) the job names the run's app.
 * Throws `AgentRunMarkError`, having given the claim back, when the hold is
 * more than was claimed or the claim or mark cannot be written.
 */
export async function bindClaimedHold(
  handle: RunClaimHandle,
  hold: { usageLogId: string; creditsReserved: number; jobId?: string; sourceDetail?: string | null },
  deps: BindingDeps = {},
): Promise<void> {
  const claims = (deps.claims ?? editorAgentRunClaims)()
  try {
    if (hold.creditsReserved > handle.credits) {
      throw new AgentRunMarkError(hold.usageLogId, `it holds ${hold.creditsReserved} but its run claim is ${handle.credits}`)
    }
    let attached: boolean
    try {
      attached = await claims.attach(handle.run.sessionId, handle.run.runId, handle.claimKey, hold.usageLogId)
    } catch (err) {
      throw new AgentRunMarkError(hold.usageLogId, `its run claim could not name it (${err instanceof Error ? err.message : String(err)})`)
    }
    if (!attached) throw new AgentRunMarkError(hold.usageLogId, "its run claim is gone")
    await markAgentRunReservation(hold.usageLogId, handle.run)
  } catch (err) {
    // Given back only by the request that made the claim, for the hold it made (never a replay's).
    await releaseAgentRunClaim(handle, hold.usageLogId, deps)
    throw err
  }
  if (hold.jobId === undefined) return
  const { error } = await supabase
    .from("jobs")
    .update({ source_detail: withEditorAgentRun(hold.sourceDetail ?? null, handle.run.appId) })
    .eq("id", hold.jobId)
  if (error) console.warn(`[editor-agent-run] job ${hold.jobId}: naming the run's app on it failed: ${error.message}`)
}
