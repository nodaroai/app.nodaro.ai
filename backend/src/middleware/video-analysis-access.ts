// @registry-lookup Validates only the requested analysis mode and resolves that mode for dispatch.
import type { FastifyInstance } from "fastify"
import { resolveVideoAnalysisModel, isVideoAnalysisTier, VIDEO_ANALYSIS_LLM_MODELS } from "@nodaro/shared/llm-models"
import { viewerForUser } from "../lib/availability-viewer.js"
import { hasCredits } from "../lib/config.js"

export function subscribed(tier?: string | null) {
  return !!tier && tier !== "free" && tier !== "payg"
}

export async function analysisRefusal(userId: string, mode: unknown) {
  if (mode === "lite") return
  const { admin } = await viewerForUser(userId)
  if (mode !== undefined && mode !== "smart") {
    if (admin && typeof mode === "string" && (isVideoAnalysisTier(mode) || VIDEO_ANALYSIS_LLM_MODELS.includes(mode))) return
    return { status: 400, code: "analysis_mode_required", error: "Choose Lite or Smart in Video Analysis before running this workflow or request." }
  }
  if (admin || !hasCredits()) return
  const { CreditsService } = await import("../ee/billing/credits.js")
  const balance = await CreditsService.getBalance(userId)
  if (!subscribed(balance.effectiveTier ?? balance.tier)) {
    return { status: 403, code: "smart_subscription_required", error: "Smart analysis requires a subscription. Choose Lite or subscribe." }
  }
}

// Before route probes, job creation and credit reservations, including nested drafts.
export function registerVideoAnalysisAccess(app: FastifyInstance) {
  app.addHook("preHandler", async (req, reply) => {
    if (req.method !== "POST") return
    const route = req.routeOptions.url?.replace(/\/$/, "")
    const body = req.body as { videoUrl?: unknown; llmModel?: unknown; videoAnalysis?: { llmModel?: unknown } } | undefined
    const nested = route === "/v1/llm/structured/jobs" && !!body?.videoUrl
    if (route !== "/v1/video-analysis" && !nested) return
    if (!req.userId) return reply.code(401).send({ error: { code: "unauthorized", message: "Sign in to analyze a video." } })
    const mode = nested ? body?.videoAnalysis?.llmModel : body?.llmModel
    const refusal = await analysisRefusal(req.userId, mode)
    if (refusal) return reply.code(refusal.status).send({ error: { code: refusal.code, message: refusal.error } })
    // The plugin accepts engine IDs even when its public picker omits comparison tiers.
    if (!nested && body && typeof body === "object") {
      body.llmModel = typeof mode === "string" ? resolveVideoAnalysisModel(mode) : "smart"
    }
  })
}
