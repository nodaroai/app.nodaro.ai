import { selectionCredits } from "../billing/video-prompt-price.js"
import { TRASHED_JOB_COLUMN } from "../../lib/public-job-data.js"
import { promptSource } from "../../lib/video-prompt-source.js"
export { promptSource } from "../../lib/video-prompt-source.js"
import type { FastifyRequest } from "fastify"
import type { BillingContext } from "../../lib/billing-context.js"
import { supabase } from "../../lib/supabase.js"

export const isSmartCharge = (id: string) => /^video-analysis:smart:[1-9]\d{0,2}s$/.test(id)
export async function analysisOffers(userId: string, ctx?: BillingContext, requireQuote = false) {
  if (ctx && ctx.payer !== "user") return null
  const result = await supabase.rpc("analysis_offers", { p_user_id: userId })
  if (requireQuote && (result?.error || !result?.data) && result?.error?.code !== "PGRST202") {
    throw new Error("Could not verify prompt pricing. Refresh the quote.")
  }
  if (!result?.data || result.error) return null // unavailable before the offer migration
  const data = result.data
  return {
    freePrompt: data.freePrompt === true,
    ...(data.litePrompt === true ? { litePrompt: true } : {}),
    smartCeiling: Number.isSafeInteger(data.smartCeiling) ? data.smartCeiling as number : null,
  }
}

const grants = new WeakMap<FastifyRequest, { source: string; free: boolean }>()
export function promptGrant(req: FastifyRequest) {
  return grants.get(req)
}
export async function checkPromptGrant(req: FastifyRequest, route: string, userId: string) {
  if (route !== "/v1/llm/structured/jobs" && route !== "/v1/video-analysis/prompts") return false
  const source = promptSource(req.body)
  if (!source) return false
  const { data, error } = await supabase.from("jobs").select("id, tier:input_data->>llmModel").eq("id", source).eq("user_id", userId).is(TRASHED_JOB_COLUMN, null)
    .eq("status", "completed").eq("input_data->>type", "video-analysis").in("input_data->>llmModel", ["smart", "lite"]).maybeSingle()
  if (error) throw new Error("Could not verify the source analysis. Refresh the quote.")
  if (!data) return false
  const offers = await analysisOffers(userId, req.billingContext, true)
  const free = offers?.freePrompt === true && (data.tier !== "lite" || offers.litePrompt === true)
  grants.set(req, { source, free })
  return free
}

// A quote only confirms what was shown. Never use the submitted price as
// the amount to reserve. A lost free offer must not become a paid request.
export function promptCharge(req: FastifyRequest, route: string) {
  if (route !== "/v1/llm/structured/jobs" && route !== "/v1/video-analysis/prompts") return
  const body = req.body as { origin?: string; schemaName?: string; input?: string; promptQuoteCredits?: number } | undefined
  if (body?.origin !== "video-analysis" || body.schemaName !== "video_prompts") return
  const grant = promptGrant(req)
  if (!grant || typeof body.input !== "string") return null
  const amount = selectionCredits(body.input)
  if (amount === undefined) return null
  if (grant.free || body.promptQuoteCredits === amount) return amount
  return null
}

export async function claimAnalysisOffer(userId: string, jobId: string, price: number, source?: string) {
  const { data, error } = await supabase.rpc("claim_analysis_offer", {
    p_user_id: userId, p_job_id: jobId, p_price: price, p_source: source ?? null,
  })
  if (error?.code === "PGRST202" && !source) return price
  if (error || (source && data !== 0)) throw new Error("The analysis offer could not be reserved. Refresh the quote.")
  if (data === null) return price
  if (!Number.isSafeInteger(data) || data < 0 || data > price) throw new Error("Invalid analysis offer price")
  return data as number
}
