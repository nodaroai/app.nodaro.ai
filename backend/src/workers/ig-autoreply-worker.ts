import { Worker, type ConnectionOptions, type Job } from "bullmq"
import type { IgAutoreplyJobData } from "../lib/ig-autoreply-queue.js"
import { redis } from "../lib/queue.js"
import { handleEvent } from "../services/instagram-autoreply/engine.js"
import { finishEvent, loadEvent, pruneOldEvents } from "../services/instagram-autoreply/store.js"

/**
 * Answers stored Instagram webhook events (services/instagram-autoreply).
 * A send is recorded before the job ends, and every send checks the recorded
 * history first, so a retried job never sends a reply twice.
 */

const PRUNE_EVERY_MS = 3_600_000
let lastPrune = 0

async function processIgEvent(job: Job<IgAutoreplyJobData>): Promise<void> {
  const stored = await loadEvent(job.data.eventId)
  if (!stored || stored.status !== "pending") return
  try {
    let problem: string | undefined
    const outcome = await handleEvent(stored.payload, {
      eventId: stored.id,
      receivedAt: new Date(stored.received_at),
      onProblem: (message) => {
        problem = problem ?? message
      },
    })
    await finishEvent(stored.id, outcome, problem)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const lastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
    if (lastTry) await finishEvent(stored.id, "failed", message)
    throw err
  } finally {
    if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
      lastPrune = Date.now()
      await pruneOldEvents().catch(() => undefined)
    }
  }
}

export function createIgAutoreplyWorker(): Worker<IgAutoreplyJobData> {
  const worker = new Worker<IgAutoreplyJobData>("ig-autoreply", processIgEvent, {
    connection: redis as unknown as ConnectionOptions,
    concurrency: 5,
  })
  worker.on("failed", (job, err) => {
    console.error(`[ig-autoreply] job ${job?.id} failed:`, err.message)
  })
  return worker
}
