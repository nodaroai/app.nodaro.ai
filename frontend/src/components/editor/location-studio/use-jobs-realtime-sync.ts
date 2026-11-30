/**
 * Subscribes to Supabase Realtime UPDATE events on the `jobs` table for
 * the current user and, when a tracked job finishes, reads it through the
 * API and invokes a caller-supplied handler with the API's row.
 *
 * Why a per-user filter with a per-INSTANCE channel topic
 * -------------------------------------------------------
 * The Location Studio commonly tracks 1-4 candidate-generation jobs at
 * once, and any tab the user has open might track a different set of
 * jobs. A per-job channel would scale poorly (one CDC subscription per
 * pending job). Instead each hook instance opens one channel filtered by
 * `user_id=eq.<userId>` and drops events whose job id isn't in the
 * caller's tracked-set ref. RLS already restricts the per-user filter
 * so the broadcast cost is bounded by the user's own activity.
 *
 * The channel TOPIC must be unique per hook instance (`jobs:<userId>:<n>`),
 * not shared per user. supabase-js (realtime-js ≥2.105) dedupes
 * `client.channel(name)` by topic — a second caller gets the FIRST
 * caller's channel instance back, and `.on("postgres_changes", …)` throws
 * once that instance is subscribed. Multiple consumers of this hook DO
 * mount concurrently for the same user (the studio modal's sheet-tab jobs
 * hook + the active tab's own jobs hook), which crashed the studio on
 * open. A unique suffix gives every consumer an independent channel, so
 * any number of concurrent mounts (and rapid unmount/remount cycles,
 * where async channel teardown could otherwise hand back a dying
 * instance) stay correct by default. Delivery is defined by the
 * `postgres_changes` filter, not the topic, so events are unaffected;
 * the cost is one extra CDC subscription per concurrently-open consumer
 * (bounded: 2-3 while a studio is open).
 *
 * Realtime says WHEN, the API says WHAT
 * --------------------------------------
 * Browser roles may read only a job's id, owner and status (migration 867),
 * so a Realtime UPDATE carries exactly that. This hook reads `id` and
 * `status` from the event and nothing else. When a tracked job's status says
 * it finished (`completed` or `failed`), the hook reads that job at once
 * through the API (`getJobStatusBatch`, GET /v1/jobs/status, the same call the
 * studios' poll makes) and hands the caller the API's row: its status and its
 * output, shaped by the server for this user. So a result reaches the studio
 * as soon as the job finishes, never waiting for the poll, and never from the
 * Realtime payload. Whatever else an event carries is never read, so the
 * hook behaves the same before and after migration 867.
 *
 * One request at a time per hook instance: ids that finish while a read is in
 * flight wait in `pending` and go in the next read, together. A read that
 * fails is dropped; the caller's poll is the recovery path. An answer that
 * lands after the job stopped being tracked, or after the effect was cleaned
 * up (unmount, a new user), is dropped too.
 *
 * Replacement for polling
 * -----------------------
 * Phase 2 #12 replaces the primary signal in `use-location-studio-jobs.ts`
 * with this realtime hook. The existing 2s polling stays as a fallback
 * (throttled to 10s) for clients where realtime drops, RLS edge cases
 * occur, or the connection is offline — the polling tick remains the
 * authoritative recovery path. Each finished job this hook reports simply
 * causes the same `onJobUpdate` handler to fire sooner than the polling
 * tick would have.
 *
 * Stale-closure prevention
 * ------------------------
 * Both `onJobUpdate` and `trackedJobIds` are stashed in refs that are
 * refreshed every render. The subscribe-effect captures only `userId`
 * (the channel scope) — so callers can mutate the tracked-set or swap
 * handlers without forcing the channel to be torn down and reopened.
 *
 * Migration
 * ---------
 * supabase/migrations/137_locations_jobs_realtime.sql adds `jobs` to the
 * `supabase_realtime` publication (with REPLICA IDENTITY FULL), and 867
 * keeps `id`, `user_id` and `status` readable for `authenticated`: the
 * primary key (Realtime refuses a change whose key the role cannot read),
 * the channel's filter column and the status this hook reads.
 */
import { useEffect, useRef } from "react"
import { createClient } from "@/lib/supabase"
import { getJobStatusBatch } from "@/lib/api"

/**
 * Monotonic counter making every subscribe-effect run use a fresh channel
 * topic. See "Why a per-user filter with a per-INSTANCE channel topic" above.
 */
let channelSeq = 0

/** The statuses after which a job changes no more; each one makes the hook
 *  read the job through the API. */
const FINISHED_STATUSES: ReadonlySet<string> = new Set(["completed", "failed"])

/**
 * What this hook reads of a Realtime UPDATE on `jobs`: the job's id and its
 * status. Typed loosely (every field optional, unknown) because the payload
 * is whatever the role may read; nothing else is ever read from it.
 */
interface JobRealtimeEvent {
  readonly id?: unknown
  readonly status?: unknown
}

/**
 * A tracked job as the API reports it (GET /v1/jobs/status): what the hook
 * hands its caller. `output_data` is `unknown` because the worker writes
 * provider-specific shapes there (imageUrl for image jobs, videoUrl for video
 * jobs, etc.) — the consumer narrows it the same way the polling code does.
 */
export type JobStatusUpdate = Awaited<ReturnType<typeof getJobStatusBatch>>["jobs"][number]

/**
 * Subscribes to Realtime UPDATE events on `jobs` filtered by user_id. When an
 * event says a tracked job finished, reads it through the API and calls
 * `onJobUpdate` with the API's row. Events for jobs not in `trackedJobIds`,
 * and events for a status that is not finished, are dropped.
 *
 * @param userId — The current user's id. When null/undefined the hook
 *   is a no-op (no channel is opened). Changing the id tears down the
 *   existing subscription and opens a fresh one.
 * @param trackedJobIds — Set of job ids the caller is currently
 *   interested in. Read fresh from a ref on every event, and again when the
 *   API's answer lands, so the caller can mutate this set without forcing
 *   channel re-creation.
 * @param onJobUpdate — Called with the job as the API reports it, once the
 *   hook has read a tracked job that Realtime said finished. The caller is
 *   responsible for reacting to its status (`completed` / `failed`).
 */
export function useJobsRealtimeSync(
  userId: string | null | undefined,
  trackedJobIds: ReadonlySet<string>,
  onJobUpdate: (job: JobStatusUpdate) => void,
): void {
  const cbRef = useRef(onJobUpdate)
  cbRef.current = onJobUpdate
  const trackedRef = useRef(trackedJobIds)
  trackedRef.current = trackedJobIds

  useEffect(() => {
    if (!userId) return

    // Per effect run: a cleaned-up run never reports, and its reads never
    // mix with the next run's.
    let active = true
    let reading = false
    const pending = new Set<string>()

    /** Reads every pending id through the API, one request at a time, and
     *  reports each tracked job the API returns. */
    const drain = async () => {
      if (reading) return
      reading = true
      try {
        while (active && pending.size > 0) {
          const ids = [...pending]
          pending.clear()
          try {
            const { jobs } = await getJobStatusBatch(ids)
            if (!active) return
            for (const job of jobs) {
              if (trackedRef.current.has(job.id)) cbRef.current(job)
            }
          } catch {
            // Dropped: the caller's poll reads these jobs again.
          }
        }
      } finally {
        reading = false
      }
    }

    const supabase = createClient()
    channelSeq += 1
    const channelName = `jobs:${userId}:${channelSeq}`

    const channel = supabase
      .channel(channelName)
      .on(
        // Cast through unknown — see useLocationRealtimeSync for context.
        "postgres_changes" as never,
        {
          event: "UPDATE",
          schema: "public",
          table: "jobs",
          filter: `user_id=eq.${userId}`,
        },
        (payload: { new: JobRealtimeEvent | null }) => {
          const id = payload.new?.id
          const status = payload.new?.status
          if (typeof id !== "string" || typeof status !== "string") return
          if (!FINISHED_STATUSES.has(status)) return
          if (!trackedRef.current.has(id)) return
          pending.add(id)
          void drain()
        },
      )
      .subscribe()

    return () => {
      active = false
      pending.clear()
      void supabase.removeChannel(channel)
    }
  }, [userId])
}
