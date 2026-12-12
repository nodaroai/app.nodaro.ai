/**
 * A job of an agent-started Edit with AI run, bound to the run around its
 * hold (the route guard's reservation lane, `ee/lib/credit-guard-impl.ts`, for
 * a request whose run the server checked, `lib/editor-agent-run.ts`; and a
 * side hold such a job reserves from a worker, `ee/billing/llm-side-hold-impl.ts`).
 *
 * 1. Before the hold is reserved, it is claimed for one of the run's quoted
 *    parts (`run-claims.ts`), at what it will hold. A claim refused (a job
 *    outside the plan, a part used up, the run's debit taken, the run ended, a
 *    hold of nothing) refuses the job (decided 2026-12-12): nothing of an
 *    agent's run runs unbound. Before refusing for room, the claims whose hold
 *    was refunded since (the job failed, was cancelled, or a batch was undone)
 *    are given back, and the claim is tried once more.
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
import { RUN_PART_REFUSED, runPartRefusedBody as refusedBody, type EditorAgentRun } from "../../../lib/editor-agent-run.js"
import { withEditorAgentRun } from "../../../lib/job-source.js"
import { supabase } from "../../../lib/supabase.js"
import { AgentRunMarkError, markAgentRunReservation } from "../../billing/agent-run-cap.js"
import { editorAgentRunClaims, type ClaimRefusal, type ClaimRequest, type RunClaims } from "./run-claims.js"

export { RUN_PART_REFUSED }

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
  /** The refunded ones among usage logs of `userId` (tests give their own). */
  refundedLogs?: (userId: string, usageLogIds: readonly string[]) => Promise<ReadonlySet<string>>
}

/**
 * The refunded ones among the run's own usage logs (named on its claims by this
 * server). A log is the requester's own, or one a deployment's payer holds for
 * them (`on_behalf_of`): checked after the read, as both name the requester.
 */
async function refundedLogsOf(userId: string, usageLogIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (usageLogIds.length === 0) return new Set()
  const { data, error } = await supabase
    .from("usage_logs") // tenant-scope-ignore: the ids are the run's own claims (written by this server), and each row is checked against the requester after the read
    .select("id, status, user_id, on_behalf_of")
    .in("id", [...usageLogIds])
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as Array<{ id?: unknown; status?: unknown; user_id?: unknown; on_behalf_of?: unknown }>
  return new Set(
    rows
      .filter((row) => row.status === "refunded" && typeof row.id === "string" && (row.user_id === userId || row.on_behalf_of === userId))
      .map((row) => row.id as string),
  )
}

/** Gives back the run's claims whose hold was refunded since: answers how many. */
export async function releaseRefundedClaims(run: EditorAgentRun, userId: string, deps: BindingDeps = {}): Promise<number> {
  const claims = (deps.claims ?? editorAgentRunClaims)()
  const held = await claims.heldLogs(run.sessionId, run.runId)
  const refunded = await (deps.refundedLogs ?? refundedLogsOf)(userId, held.map((h) => h.usageLogId))
  let released = 0
  for (const { claimKey, usageLogId } of held) {
    if (!refunded.has(usageLogId)) continue
    await claims.release(run.sessionId, run.runId, claimKey, usageLogId)
    released++
  }
  return released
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
    let released = 0
    try {
      released = await releaseRefundedClaims(run, request.userId, deps)
    } catch (err) {
      console.warn(`[editor-agent-run] run ${run.runId}: its refunded claims could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (released > 0) claim = await attempt()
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
