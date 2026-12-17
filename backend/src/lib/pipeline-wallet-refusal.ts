/**
 * What a deployment's external wallet said when it declined a step of a
 * pipeline (why, or a next step), as `GET /v1/pipelines/:id` reports it
 * (`walletRefusal`): the credits hint of the pipeline's newest settled job
 * outside the Trash, when that job is one whose hold the wallet declined
 * (written by the pipeline worker,
 * `ee/pipelines/services/pipeline-hold-refusal.ts`).
 * Undefined when the newest settled job is anything else (a later step went
 * through, or failed for another reason), when none was declined, or when
 * the read fails. Read only for a pipeline still under way or failed
 * (`PIPELINE_STATUSES_WITH_WALLET_REFUSAL`), and only where an external
 * wallet is configured: anywhere else no read is made. Never throws.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { externalWalletConfigured } from "./external-wallet.js"
import { TRASHED_JOB_COLUMN } from "./public-job-data.js"
import { walletRefusalOfJobHint } from "./reserve-errors.js"
import { supabase } from "./supabase.js"

/** The pipeline statuses whose read names a declined step: one still under way, or one that ended failed. */
export const PIPELINE_STATUSES_WITH_WALLET_REFUSAL: ReadonlySet<string> = new Set(["running", "awaiting_approval", "failed"])

export async function pipelineWalletRefusal(pipelineId: string, userId: string): Promise<ExternalWalletRefusal | undefined> {
  if (!externalWalletConfigured()) return undefined
  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("status, error_hint")
      .eq("pipeline_id", pipelineId)
      .eq("user_id", userId)
      .is(TRASHED_JOB_COLUMN, null)
      .in("status", ["completed", "failed"])
      .order("completed_at", { ascending: false, nullsFirst: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return undefined
    const newest = data[0] as { readonly status?: unknown; readonly error_hint?: unknown }
    return newest.status === "failed" ? walletRefusalOfJobHint(newest.error_hint) : undefined
  } catch {
    return undefined
  }
}
