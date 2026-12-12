/**
 * A job of an agent-started Edit with AI run is never charged more than what
 * was held for it (decided 2026-12-12).
 *
 * The person allows the agent a spending limit per editor session, and a run
 * is debited against it at its quote (each part at its price, a part priced by
 * use at its hold). A part priced by use (a metered model call, a length
 * measured after the run) can settle above its hold, and those settles collect
 * the difference from the payer. For a run's job they charge the hold at most:
 * whatever the run does, it is not charged more than it was quoted and allowed.
 *
 * - The mark: the reservation of a request whose run the server checked
 *   (`lib/editor-agent-run.ts`) writes `metadata.agent_run` on its usage log
 *   ({@link markAgentRunReservation}, called from the route guard's
 *   reservation lane). A mark that cannot be written fails the request closed:
 *   the hold is released and the job never runs unmarked.
 * - The cap: every settle that can charge above a hold reads the mark and sends
 *   at most the hold ({@link chargeForSettle}): the metered settle
 *   (`CreditsService.settleCommitMetered`, the only caller of
 *   `commit_credits_metered`, routed video included), and the plain commit when
 *   it is given an actual (`commit_credits`, which takes an actual above the
 *   hold from a workspace budget or a deployment allowance). The credit
 *   movement stays the one locked RPC it always was, sent a smaller figure.
 *   A charge below the hold is untouched: the rest is released as always.
 * - The record: what the settle asked, the hold and what was charged
 *   ({@link recordAgentRunOverHold}, `metadata.agent_run_capped`), so the
 *   difference stays visible. A record that cannot be written files an app
 *   report; the charge itself is never held back for it.
 *
 * A settle never asks the run's store: the mark on the hold is the whole
 * answer, so a run whose session has ended since is capped all the same.
 */
import { insertAppReport } from "../../lib/app-reports.js"
import { AGENT_RUN_METADATA_KEY, agentRunMarkOf, agentRunMetadataOf, type EditorAgentRun } from "../../lib/editor-agent-run.js"
import { supabase } from "../../lib/supabase.js"

export { AGENT_RUN_METADATA_KEY, agentRunMarkOf }

/** The usage-log `metadata` key of a capped settle's record. */
export const AGENT_RUN_CAP_METADATA_KEY = "agent_run_capped"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A run's hold could not be marked: the request fails closed (its hold released, its job never run). */
export class AgentRunMarkError extends Error {
  constructor(usageLogId: string, detail: string) {
    super(`The hold ${usageLogId} of an agent-started run could not be marked: ${detail}`)
    this.name = "AgentRunMarkError"
  }
}

/** What a request refused for an unmarked hold is answered with. */
export const AGENT_RUN_MARK_FAILED_BODY = {
  error: { code: "credit_reservation_failed", message: "The credits for this step could not be held just now. Nothing was charged. Try again in a moment." },
} as const

/**
 * Marks a run's hold. Read, merged and written back (as the routed mark is),
 * and confirmed by the row the write returns. Throws {@link AgentRunMarkError}
 * when it cannot be confirmed. A reservation with no usage log of its own (a
 * self-hosted skip, a zero hold whose log failed) holds nothing to cap.
 */
export async function markAgentRunReservation(usageLogId: string, run: EditorAgentRun): Promise<void> {
  if (!UUID.test(usageLogId)) return
  const { data, error } = await supabase.from("usage_logs").select("metadata").eq("id", usageLogId).maybeSingle()
  if (error) throw new AgentRunMarkError(usageLogId, error.message)
  if (!data) throw new AgentRunMarkError(usageLogId, "no such usage log")
  const metadata = { ...((data.metadata as Record<string, unknown> | null) ?? {}), [AGENT_RUN_METADATA_KEY]: agentRunMetadataOf(run) }
  const written = await supabase.from("usage_logs").update({ metadata }).eq("id", usageLogId).select("id")
  if (written.error) throw new AgentRunMarkError(usageLogId, written.error.message)
  if (!Array.isArray(written.data) || written.data.length !== 1) throw new AgentRunMarkError(usageLogId, "the write was not confirmed")
}

/** What a settle of one hold sends: the actual asked, or the hold when the hold is a run's and the actual above it. */
export type SettleCharge =
  /** Not a run's hold, or a charge at or below it: sent as asked. */
  | { readonly kind: "as-asked"; readonly charge: number | undefined }
  /** A run's hold asked more than it holds: the hold is sent. */
  | { readonly kind: "capped"; readonly charge: number; readonly asked: number; readonly hold: number }
  /** A run's hold whose size could not be read: nothing may be sent (the row stays reserved for a retry). */
  | { readonly kind: "hold-unknown" }

/**
 * The figure a settle sends for a usage log, from what it read of the log
 * (its `metadata` mark and its `credits_used` hold). An actual of undefined
 * (commit the hold) is never above it.
 */
export function chargeForSettle(log: { metadata?: unknown; credits_used?: unknown } | null | undefined, asked: number | undefined): SettleCharge {
  if (asked === undefined || !log || !agentRunMarkOf(log.metadata)) return { kind: "as-asked", charge: asked }
  return capAtHold(log.credits_used, asked)
}

/** {@link chargeForSettle} for a caller that has already read whether the log is a run's. */
export function capAtHold(hold: unknown, asked: number): SettleCharge {
  if (typeof hold !== "number" || !Number.isFinite(hold) || hold < 0) return { kind: "hold-unknown" }
  return asked > hold ? { kind: "capped", charge: hold, asked, hold } : { kind: "as-asked", charge: asked }
}

/**
 * Records a capped settle on its usage log (`metadata.agent_run_capped`): what
 * the settle asked, the hold, and what the payer was charged. Merged into the
 * log's metadata as it stands after the settle. Never throws: a record that
 * cannot be written is filed as an app report.
 */
export async function recordAgentRunOverHold(usageLogId: string, figures: { asked: number; hold: number; charged: number }): Promise<void> {
  const record = { asked: figures.asked, hold: figures.hold, charged: figures.charged, at: new Date().toISOString() }
  let failure: string | null = null
  try {
    const { data, error } = await supabase.from("usage_logs").select("metadata").eq("id", usageLogId).maybeSingle()
    if (error || !data) failure = error?.message ?? "no such usage log"
    else {
      const metadata = { ...((data.metadata as Record<string, unknown> | null) ?? {}), [AGENT_RUN_CAP_METADATA_KEY]: record }
      const written = await supabase.from("usage_logs").update({ metadata }).eq("id", usageLogId)
      if (written.error) failure = written.error.message
    }
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }
  console.warn(`[agent-run-cap] usage log ${usageLogId}: an agent-started run's job asked ${figures.asked} credits over its hold of ${figures.hold}; charged ${figures.charged}`)
  if (failure === null) return
  await insertAppReport({
    node: "agent-run-cap",
    kind: "agent-run-over-hold-unrecorded",
    severity: "error",
    title: `An agent-started run's job settled at its hold, but the record of it could not be written (usage log ${usageLogId})`,
    payload: { usageLogId, ...record, failure },
  })
}
