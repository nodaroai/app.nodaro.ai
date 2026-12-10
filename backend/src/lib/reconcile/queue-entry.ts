/**
 * Whether a job still has a video-queue entry that will run its handler — the
 * question a recovery asks before it acts on a job whose lane finishes its
 * provider's clip itself (a routed run, a followed Extend Video): while such
 * an entry is live, the job is its handler's to finish, never the recovery's.
 */
import { readBullEntry } from "../concurrency-lanes/columns.js"

/** The queue states in which an entry will still run the job's handler. */
const LIVE_QUEUE_STATES: ReadonlySet<string> = new Set(["active", "waiting", "delayed", "prioritized", "waiting-children"])

/**
 * Whether a video-queue entry still holds `jobId` (its stamped entry, else a
 * scan of the live states). A read that fails answers true: the row is looked
 * at again next tick, never failed on a Redis hiccup.
 */
export async function stillQueued(jobId: string): Promise<boolean> {
  try {
    const { videoQueue } = await import("../queue.js")
    const stored = await readBullEntry(jobId)
    if (stored?.queue === "video-generation") {
      const entry = await videoQueue.getJob(stored.bullJobId)
      if (entry && LIVE_QUEUE_STATES.has(await entry.getState())) return true
    }
    const live = await videoQueue.getJobs(["active", "prioritized", "waiting", "delayed"], 0, 500)
    return live.some((j) => (j?.data as { jobId?: string } | undefined)?.jobId === jobId)
  } catch {
    return true
  }
}
