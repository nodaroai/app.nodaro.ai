import { AsyncLocalStorage } from "node:async_hooks"
import type { LlmAttemptSpend } from "./llm/types.js"

export type AnalysisAttempt = {
  analysisRoute?: { window: number; roll: number; reason: string; waitMs: number }
  model: string
  supplier: string
  effort: string | null
  attempt: number
  status: "ok" | "invalid" | "failed"
  inputTokens: number | null
  outputTokens: number | null
  usd: number | null
  basis: "reported" | "estimated" | "unknown"
}
const active = new AsyncLocalStorage<AnalysisAttempt[]>()

export function recordAnalysisAttempt(
  spend: Partial<LlmAttemptSpend>, status: AnalysisAttempt["status"], attempt: number, effort?: string, route?: AnalysisAttempt["analysisRoute"],
) {
  const rows = active.getStore()
  if (!rows) return
  rows.push({
    ...(route && { analysisRoute: { window: route.window, roll: route.roll, reason: route.reason, waitMs: route.waitMs } }),
    model: spend.modelId ?? "unknown", supplier: spend.lane ?? "unknown", effort: effort ?? null, attempt, status,
    inputTokens: spend.inputTokens ?? null, outputTokens: spend.outputTokens ?? null,
    usd: spend.creditsUsd ?? spend.providerCost ?? null,
    basis: spend.creditsUsd != null ? "reported" : spend.providerCost != null ? "estimated" : "unknown",
  })
}

// Fixed-price analyses do not participate in metered settlement. Only store
// whitelisted usage fields, never messages, exception strings or media URLs.
export async function traceAnalysis<T>(name: string, jobId: string, save: (id: string, rows: AnalysisAttempt[]) => Promise<void>, run: () => Promise<T>): Promise<T> {
  if (name !== "video-analysis") return run()
  const rows: AnalysisAttempt[] = []
  try {
    return await active.run(rows, run)
  } finally {
    if (rows.length) {
      try {
        await save(jobId, rows)
      } catch {
        console.warn("[analysis] could not save provider attempts", jobId)
      }
    }
  }
}
