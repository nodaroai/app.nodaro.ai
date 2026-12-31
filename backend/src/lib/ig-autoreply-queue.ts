import { Queue, type ConnectionOptions } from "bullmq"
import { redis } from "./queue.js"

/**
 * Instagram webhook events waiting to be answered. The webhook route stores
 * each event (ig_webhook_events) and enqueues its id, so Meta gets its 200 at
 * once and the replies are sent here. The job id is the event id: an event is
 * queued once even if enqueued twice.
 */
export const igAutoreplyQueue = new Queue("ig-autoreply", {
  connection: redis as unknown as ConnectionOptions,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
})

export interface IgAutoreplyJobData {
  readonly eventId: string
}

export async function enqueueIgEvent(eventId: string): Promise<void> {
  await igAutoreplyQueue.add("event", { eventId } satisfies IgAutoreplyJobData, { jobId: `ig-event-${eventId}` })
}
