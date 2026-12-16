import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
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
    smartCeiling: Number.isSafeInteger(data.smartCeiling) ? data.smartCeiling as number : null,
  }
}

// Origin is attribution, never an entitlement. Pin the authored system and
// output contract. A changed writer must be reviewed before it gets a grant.
const writerDigest = "7934d01ddb7749f8fc4ccb4a925347b8f97520a0a07f09f4be89eefc74afbd4b"
const schema = { type: "object", required: ["clips"], properties: {
  clips: { type: "array", items: { type: "object", required: ["endMs", "prompt"],
    properties: { endMs: { type: "integer" }, prompt: { type: "string" } } } },
} }
export function promptSource(raw: unknown): string | undefined {
  const b = raw as Record<string, unknown> | undefined
  if (b?.origin !== "video-analysis" || b.schemaName !== "video_prompts" || b.llmModel !== "claude-opus-5.5"
    || b.videoUrl || b.analysisJobId || b.advancedMode || b.reasoningEffort || b.maxTokens || b.maxRetries != null
    || typeof b.system !== "string" || typeof b.input !== "string" || b.input.length > 100000
    || createHash("sha256").update(b.system).digest("hex") !== writerDigest || !isDeepStrictEqual(b.jsonSchema, schema)) return
  try {
    const selection = JSON.parse(b.input)
    if (typeof selection.analysisId === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(selection.analysisId)
      && Array.isArray(selection.shots) && selection.shots.length && selection.totalMs > 0 && selection.totalMs <= 600000
      && Number.isInteger(selection.maxSeconds) && selection.maxSeconds >= 2 && selection.maxSeconds <= 45) return selection.analysisId
  } catch { return }
}

const grants = new WeakMap<FastifyRequest, { source: string; free: boolean }>()
export function promptGrant(req: FastifyRequest) {
  return grants.get(req)
}
export async function checkPromptGrant(req: FastifyRequest, route: string, userId: string) {
  if (route !== "/v1/llm/structured/jobs") return false
  const source = promptSource(req.body)
  if (!source) return false
  const { data, error } = await supabase.from("jobs").select("id").eq("id", source).eq("user_id", userId)
    .eq("status", "completed").eq("input_data->>type", "video-analysis").eq("input_data->>llmModel", "smart").maybeSingle()
  if (error) throw new Error("Could not verify the source analysis. Refresh the quote.")
  if (!data) return false
  const free = (await analysisOffers(userId, req.billingContext, true))?.freePrompt === true
  grants.set(req, { source, free })
  return free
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
