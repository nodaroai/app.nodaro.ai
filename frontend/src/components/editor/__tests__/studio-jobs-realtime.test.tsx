import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"

/**
 * The Location, Object and Creature studios each track their generation jobs
 * with the shared Realtime hook (`useJobsRealtimeSync`) plus a 10 s poll. A
 * Realtime event carries only a job's id, owner and status (migration 867):
 * when it says a tracked job finished, the hook reads the job through the API
 * (`getJobStatusBatch`) and the studio resolves or fails it from the API's row
 * at once, without waiting for the poll and whatever else the event carried.
 *
 * These cases run each studio's job hook with the REAL Realtime hook over a
 * faked Supabase client (the studios' own test files stub the hook and cover
 * the poll). Fake timers keep the poll from ever firing, so anything that
 * resolves here came through Realtime and the API.
 */

vi.mock("@/lib/api", () => ({
  getJobStatusBatch: vi.fn(),
}))

vi.mock("@/hooks/use-auth", () => ({
  getCachedUserId: () => "user-1",
}))

type Handler = (payload: { new: unknown }) => void
const handlers: Handler[] = []

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    channel: () => {
      const channel = {
        on: (_event: string, _cfg: unknown, handler: Handler) => {
          handlers.push(handler)
          return channel
        },
        subscribe: () => channel,
      }
      return channel
    },
    removeChannel: () => {},
  }),
}))

import { getJobStatusBatch } from "@/lib/api"
import { useLocationStudioJobs } from "../location-studio/use-location-studio-jobs"
import { useObjectStudioJobs } from "../object-studio/use-object-studio-jobs"
import { useCreatureStudioJobs } from "../creature-studio/use-creature-studio-jobs"

/** A Realtime UPDATE reaching every subscription the studio opened. */
function emit(row: Record<string, unknown>) {
  for (const handler of handlers) handler({ new: row })
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

const STUDIOS = [
  ["Location Studio", useLocationStudioJobs],
  ["Object Studio", useObjectStudioJobs],
  ["Creature Studio", useCreatureStudioJobs],
] as const

describe.each(STUDIOS)("%s jobs: a finished job is read through the API", (_name, useStudioJobs) => {
  beforeEach(() => {
    handlers.length = 0
    vi.mocked(getJobStatusBatch).mockReset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function mountTracking(jobId: string) {
    const onResolved = vi.fn()
    const onFailed = vi.fn()
    const view = renderHook(() => useStudioJobs([]))
    act(() => {
      view.result.current.onResolved(onResolved)
      view.result.current.onFailed(onFailed)
      view.result.current.trackJob({ jobId, assetType: "main", name: "candidate-0" })
    })
    return { ...view, onResolved, onFailed }
  }

  it("resolves the job from the API's output the moment Realtime says it completed (no poll)", async () => {
    vi.mocked(getJobStatusBatch).mockResolvedValue({
      jobs: [{ id: "j1", status: "completed", output_data: { imageUrl: "https://api.example/j1.png" } }],
    })
    const { result, onResolved, onFailed, unmount } = mountTracking("j1")

    // What a browser role receives now: id, owner and status.
    emit({ id: "j1", user_id: "user-1", status: "completed" })
    expect(getJobStatusBatch).toHaveBeenCalledWith(["j1"])
    await settle()

    expect(onResolved).toHaveBeenCalledTimes(1)
    expect(onResolved).toHaveBeenCalledWith({
      jobId: "j1",
      assetType: "main",
      name: "candidate-0",
      url: "https://api.example/j1.png",
    })
    expect(onFailed).not.toHaveBeenCalled()
    expect(result.current.tracked).toHaveLength(0)
    unmount()
  })

  it("takes the API's output even when the event carries one of its own", async () => {
    vi.mocked(getJobStatusBatch).mockResolvedValue({
      jobs: [{ id: "j1", status: "completed", output_data: { videoUrl: "https://api.example/j1.mp4" } }],
    })
    const { onResolved, unmount } = mountTracking("j1")

    emit({ id: "j1", user_id: "user-1", status: "completed", output_data: { imageUrl: "https://realtime.example/x.png" } })
    await settle()

    expect(onResolved).toHaveBeenCalledTimes(1)
    expect(onResolved.mock.calls[0][0].url).toBe("https://api.example/j1.mp4")
    unmount()
  })

  it("fails the job when Realtime says it failed and the API agrees", async () => {
    vi.mocked(getJobStatusBatch).mockResolvedValue({
      jobs: [{ id: "j1", status: "failed", output_data: null }],
    })
    const { result, onResolved, onFailed, unmount } = mountTracking("j1")

    emit({ id: "j1", user_id: "user-1", status: "failed" })
    await settle()

    expect(onFailed).toHaveBeenCalledWith("j1", { errorHint: undefined })
    expect(onResolved).not.toHaveBeenCalled()
    expect(result.current.tracked).toHaveLength(0)
    unmount()
  })

  it("keeps tracking a job the API reports completed with no output yet (the poll or the next event finishes it)", async () => {
    vi.mocked(getJobStatusBatch).mockResolvedValue({
      jobs: [{ id: "j1", status: "completed", output_data: {} }],
    })
    const { result, onResolved, onFailed, unmount } = mountTracking("j1")

    emit({ id: "j1", user_id: "user-1", status: "completed" })
    await settle()

    expect(onResolved).not.toHaveBeenCalled()
    expect(onFailed).not.toHaveBeenCalled()
    expect(result.current.tracked.map((t) => t.jobId)).toEqual(["j1"])
    unmount()
  })

  it("reads nothing for an event that is not finished, or for a job it does not track", async () => {
    const { onResolved, unmount } = mountTracking("j1")

    emit({ id: "j1", user_id: "user-1", status: "processing" })
    emit({ id: "other", user_id: "user-1", status: "completed" })
    await settle()

    expect(getJobStatusBatch).not.toHaveBeenCalled()
    expect(onResolved).not.toHaveBeenCalled()
    unmount()
  })
})
