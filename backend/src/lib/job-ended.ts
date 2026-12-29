import { supabase } from "./supabase.js"

/** The states a job does not leave: its delivery landed, it failed, or it was cancelled. */
const ENDED = new Set(["completed", "failed", "cancelled"])

/** How long the read may take before it is given up (answered false). */
export const JOB_ENDED_READ_TIMEOUT_MS = 3_000

/**
 * Whether a job is already over, read once and never trusted to be more than a
 * hint: optional work ahead of a delivery (work the delivery's own claim would
 * only throw away for a job that is over) asks this first and skips itself.
 * The delivery's claim still decides. Any failure to read answers false, so
 * the work is done as if nothing had been asked, and so does a read that takes
 * longer than `timeoutMs`: a hint is not waited for. Never throws.
 */
export async function jobHasEnded(jobId: string, timeoutMs: number = JOB_ENDED_READ_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const read = (async (): Promise<boolean> => {
      // trash-read: a worker reads its own job's state — never answered to a user
      const { data } = await supabase.from("jobs").select("status").eq("id", jobId).maybeSingle()
      const status = (data as { status?: unknown } | null)?.status
      return typeof status === "string" && ENDED.has(status)
    })()
    // A read given up on may still fail later: it is heard, never thrown.
    read.catch(() => undefined)
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs))
    })
    return await Promise.race([read, late])
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}
