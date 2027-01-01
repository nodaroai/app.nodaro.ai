// @registry-enumerates settles a film's hold through CreditsService, by its usage-log id: no node type is looked up, so not a @registry-lookup
/**
 * What a finished film pays from its upfront hold (`reservePipelineCredits`):
 * the AI planning and checks it made, as `llm_calls` recorded them. The rest
 * comes back. Everything the film made through a job (pictures, clips, speech,
 * music, the final cut) was charged on that job and is not charged here again.
 *
 * `pipelines.reservation_usage_log_id` is the work list: it is cleared only
 * once the hold is confirmed settled. A settle that could not be confirmed
 * keeps it, and the reconcile cron settles that film on a later tick.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { scopeToRuntimeEnv } from "../../lib/runtime-env.js"
import { computeActualCredits } from "../billing/credit-anomaly.js"
import { CreditsService } from "../billing/credits.js"
import { refundPipelineCredits } from "./credits.js"
import { scanOwnFilms } from "./owner.js"

/** The id the hold was reserved under. */
const HOLD_ID = "pipeline-orchestration"
/** A scene helper a person presses pays its own price (scene-helper-credits.ts). */
const PAYS_ITS_OWN_PRICE = "helper"
const PAGE = 1000
const SWEEP_LIMIT = 50

/** The film's planning calls, in provider cost. Throws when they cannot be read or one has no cost. */
async function planningCostUsd(supabase: SupabaseClient, pipelineId: string): Promise<number> {
  let total = 0
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("llm_calls")
      .select("role, cost_usd")
      .eq("pipeline_id", pipelineId)
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`planning calls unreadable: ${error.message}`)
    const rows = (data ?? []) as Array<{ role: string | null; cost_usd: number | string | null }>
    for (const row of rows) {
      if (row.role === PAYS_ITS_OWN_PRICE) continue
      const cost = row.cost_usd === null ? Number.NaN : Number(row.cost_usd)
      if (!Number.isFinite(cost) || cost < 0) throw new Error("a planning call has no readable cost")
      total += cost
    }
    if (rows.length < PAGE) return total
  }
}

async function readHold(supabase: SupabaseClient, usageLogId: string): Promise<{ status: string; credits_used: number }> {
  const { data, error } = await supabase.from("usage_logs").select("status, credits_used").eq("id", usageLogId).maybeSingle()
  if (error || !data) throw new Error(`hold unreadable: ${error?.message ?? "no row"}`)
  return data as { status: string; credits_used: number }
}

/**
 * Settle a completed film's hold. Safe to call again, and from two places at
 * once: the settle itself takes only a hold still `reserved`. Never throws,
 * because the film is finished whatever happens here. Answers whether nothing
 * is held any more.
 */
export async function settleFinishedFilm(supabase: SupabaseClient, pipelineId: string): Promise<boolean> {
  try {
    const { data: film, error } = await supabase
      .from("pipelines")
      .select("user_id, status, reservation_usage_log_id")
      .eq("id", pipelineId)
      .maybeSingle()
    if (error) throw new Error(`film unreadable: ${error.message}`)
    const row = film as { user_id: string; status: string; reservation_usage_log_id: string | null } | null
    if (!row?.reservation_usage_log_id) return true
    if (row.status !== "completed") return false

    const usageLogId = row.reservation_usage_log_id
    const hold = await readHold(supabase, usageLogId)
    if (hold.status === "reserved") {
      const cost = await planningCostUsd(supabase, pipelineId)
      if (cost === 0) {
        await refundPipelineCredits({ supabase, userId: row.user_id, pipelineId, reason: "completed_without_planning" })
      } else {
        // Never more than was held: that is the amount the person agreed to.
        const used = Math.min(hold.credits_used, await computeActualCredits(cost, HOLD_ID))
        await CreditsService.commitCredits(usageLogId, used)
      }
      // Neither call reports a refused write, so the hold itself is asked.
      if ((await readHold(supabase, usageLogId)).status === "reserved") throw new Error("the settle was not confirmed")
    }
    const { error: clearError } = await supabase
      .from("pipelines")
      .update({ reservation_usage_log_id: null })
      .eq("id", pipelineId)
      .eq("reservation_usage_log_id", usageLogId)
    if (clearError) throw new Error(`link not cleared: ${clearError.message}`)
    return true
  } catch (err) {
    console.error(`[pipelines] the hold of finished film ${pipelineId} is not settled yet:`, err instanceof Error ? err.message : err)
    return false
  }
}

/** Settle this install's finished films that still hold credits. Answers how many; never throws. */
export async function settleFinishedFilms(supabase: SupabaseClient): Promise<number> {
  try {
    const columns: string = "id"
    const { data, error } = await scanOwnFilms((named) => {
      const films = supabase.from("pipelines").select(columns)
      return (named ? scopeToRuntimeEnv(films) : films)
        .eq("status", "completed")
        .not("reservation_usage_log_id", "is", null)
        .limit(SWEEP_LIMIT)
    })
    if (error) throw new Error(error.message)
    let settled = 0
    for (const film of (data ?? []) as unknown as Array<{ id: string }>) {
      if (await settleFinishedFilm(supabase, film.id)) settled++
    }
    return settled
  } catch (err) {
    console.error("[pipelines] finished films could not be scanned for open holds:", err instanceof Error ? err.message : err)
    return 0
  }
}
