import { isHappyWanProvider } from "@nodaro/shared/models"
import type { ContentCheckActiveMode, ContentCheckItem } from "./content-check.js"
import { getJobId, getJobUserId, throwIfJobCancelled } from "./job-cancellation.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { supabase } from "./supabase.js"

/** The worker supplies the selected source (including any preview cut) before making the depth map. */
export async function checkWaveSource(jobId: string, userId: string, model: string, sourceUrl: string): Promise<string | null> {
  if (!isHappyWanProvider(model) || !jobId || !userId || getJobId() !== jobId || getJobUserId() !== userId) {
    throw new Error("Wave source check requires the running job and its owner")
  }
  const { checkSupplierRequest } = await import("./content-check-run.js")
  const check = () => checkSupplierRequest({
    supplier: "kie", jobId, userId, model, jobType: "cast-swap",
    items: [{ kind: "video", role: "videoUrl", url: sourceUrl }],
  })
  let outcome = await check()
  const retry = outcome.timedOut && (!outcome.block || outcome.block.fromCheckError)
  if (retry) {
    await throwIfJobCancelled()
    outcome = await check()
  }
  if (outcome.block && !(outcome.timedOut && outcome.block.fromCheckError)) {
    const { ContentCheckBlockedError } = await import("./content-check-send.js")
    throw new ContentCheckBlockedError(outcome.block.message)
  }
  await throwIfJobCancelled()
  if (retry && (outcome.decision !== "pass" || !outcome.checkId)) {
    // The worker carries these two fields across its step wrapper. End this
    // attempt without a queue retry or a misleading content refusal.
    throw Object.assign(new Error("The source video check timed out."), {
      deterministic: true, internalDetails: "SOURCE_CHECK_TIMEOUT",
    })
  }
  return outcome.decision === "pass" ? outcome.checkId : null
}

/**
 * Only the server-side worker submission can bind a source check to a freshly
 * encoded depth URL. Never infer provenance from a URL pattern or client data.
 * A missing record, new policy mode or changed video keeps the full check.
 */
export async function waveSendItems(
  items: ContentCheckItem[], jobId: string, userId: string, model: string, mode: ContentCheckActiveMode,
): Promise<ContentCheckItem[]> {
  const videos = items.filter(item => item.kind === "video")
  const video = videos[0]
  if (!isHappyWanProvider(model) || videos.length !== 1 || !video || video.role !== "reference_video_urls") return items
  try {
    // trash-read: the running child, even if its owner removed it during preparation.
    const { data: child, error } = await supabase.from("jobs")
      .select("parent_job_id,submission_context").eq("id", jobId).eq("user_id", userId)
      .eq("job_type", "image-to-video").maybeSingle()
    const proof = (child?.submission_context as { waveDepth?: { checkId?: unknown; url?: unknown; parentJobId?: unknown } } | null)?.waveDepth
    if (error || !child?.parent_job_id || !proof || proof.parentJobId !== child.parent_job_id ||
        typeof proof.checkId !== "string" || !proof.checkId || proof.url !== video.url) return items

    const { data: check, error: readError } = await supabase.from("content_checks" as "assets")
      .select("id").match({ id: proof.checkId, job_id: child.parent_job_id, user_id: userId,
        hook: "request", supplier: "kie", model, job_type: "cast-swap", runtime_env: getRuntimeEnv(),
        mode, decision: "pass", severe: false }).is("check_error", null).maybeSingle()
    if (readError || check?.id !== proof.checkId) return items
    return items.filter(item => item !== video)
  } catch {
    return items
  }
}
