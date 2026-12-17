import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"

// Hoisted mock — must precede the SUT import.
vi.mock("@/lib/api", () => ({
  getJobStatusBatch: vi.fn(),
}))

// Stub the realtime sync hook used by useCreatureStudioJobs — these tests
// exercise the polling fallback, not realtime delivery.
vi.mock("../../location-studio/use-jobs-realtime-sync", () => ({
  useJobsRealtimeSync: () => {},
}))

vi.mock("@/hooks/use-auth", () => ({
  getCachedUserId: () => "user-1",
}))

import { useCreatureStudioJobs } from "../use-creature-studio-jobs"
import { getJobStatusBatch } from "@/lib/api"

describe("useCreatureStudioJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(getJobStatusBatch).mockResolvedValue({ jobs: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("trackJob adds to pending list", () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    expect(result.current.tracked).toHaveLength(0)
    act(() => {
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "candidate-0" })
    })
    expect(result.current.tracked).toEqual([{ jobId: "j1", assetType: "main", name: "candidate-0" }])
  })

  it("dedupes on duplicate trackJob (same jobId)", () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "first" })
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "should-not-overwrite" })
    })
    expect(result.current.tracked).toHaveLength(1)
    expect(result.current.tracked[0].name).toBe("first")
  })

  it("does NOT poll when tracked is empty", async () => {
    renderHook(() => useCreatureStudioJobs([]))
    await act(async () => {
      vi.advanceTimersByTime(5000)
      await Promise.resolve()
    })
    expect(getJobStatusBatch).not.toHaveBeenCalled()
  })

  it("hydrates from initial pending jobs", () => {
    const { result } = renderHook(() =>
      useCreatureStudioJobs([{ jobId: "seed-1", assetType: "main", name: "rehydrated" }]),
    )
    expect(result.current.tracked).toEqual([
      { jobId: "seed-1", assetType: "main", name: "rehydrated" },
    ])
  })

  it("polls getJobStatusBatch and fires onResolved on completion with imageUrl", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j2", assetType: "main", name: "candidate-A" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [
        {
          id: "j2",
          status: "completed",
          output_data: { imageUrl: "https://example.com/creature.png" },
        },
      ],
    })

    await act(async () => {
      // Advance past POLL_MS (10s) + max jitter (300ms padding to be safe).
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onResolved).toHaveBeenCalledWith({
      jobId: "j2",
      assetType: "main",
      name: "candidate-A",
      url: "https://example.com/creature.png",
    })
    // Job is removed from tracked after resolution.
    expect(result.current.tracked).toHaveLength(0)
  })

  it("fires onFailed on status=failed and drops from tracked", async () => {
    const onFailed = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onFailed(onFailed)
      result.current.trackJob({ jobId: "j3", assetType: "main", name: "doomed" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      // A step a deployment's wallet declined: its hint rides along, for the studio's toast.
      jobs: [{ id: "j3", status: "failed", output_data: null, error_hint: { kind: "credits", code: "external_wallet_denied", reason: "daily_cap" } }],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onFailed).toHaveBeenCalledWith("j3", { errorHint: { kind: "credits", code: "external_wallet_denied", reason: "daily_cap" } })
    expect(result.current.tracked).toHaveLength(0)
  })

  it("keeps pending jobs in tracked when status is still pending/running", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j4", assetType: "main", name: "still-running" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [{ id: "j4", status: "running", output_data: null }],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onResolved).not.toHaveBeenCalled()
    expect(result.current.tracked).toHaveLength(1)
  })

  it("falls back to videoUrl when imageUrl is absent (for motion-clip jobs)", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j5", assetType: "motionClips", name: "pounce" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [
        {
          id: "j5",
          status: "completed",
          output_data: { videoUrl: "https://example.com/pounce.mp4" },
        },
      ],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onResolved).toHaveBeenCalledWith({
      jobId: "j5",
      assetType: "motionClips",
      name: "pounce",
      url: "https://example.com/pounce.mp4",
    })
  })

  it("does NOT fire onResolved when completed but no URL in output_data", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j6", assetType: "main", name: "no-url" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [{ id: "j6", status: "completed", output_data: {} }],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
    })

    // No URL → resolution incomplete; callback not fired and job stays tracked.
    expect(onResolved).not.toHaveBeenCalled()
    expect(result.current.tracked).toHaveLength(1)
  })

  it("ignores status events for jobs not currently tracked", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j7", assetType: "main", name: "tracked" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [
        // Unrelated job — should be ignored.
        { id: "untracked-99", status: "completed", output_data: { imageUrl: "https://x" } },
      ],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(onResolved).not.toHaveBeenCalled()
    expect(result.current.tracked).toHaveLength(1) // tracked job unchanged
  })

  it("supports swapping onResolved between renders (callback ref pattern)", async () => {
    const first = vi.fn()
    const second = vi.fn()

    const { result, rerender } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.onResolved(first)
      result.current.trackJob({ jobId: "j8", assetType: "main", name: "first-cb" })
    })

    // Swap callback before resolution arrives.
    act(() => {
      result.current.onResolved(second)
    })
    rerender()

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [{ id: "j8", status: "completed", output_data: { imageUrl: "https://x.png" } }],
    })

    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalled()
  })
})

describe("useCreatureStudioJobs optimistic lifecycle (beginJob/settleJob/abortJob)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(getJobStatusBatch).mockResolvedValue({ jobs: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("beginJob adds an optimistic tracked entry synchronously and returns a temp id", () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("angles", "front")
    })
    expect(tempId).toMatch(/^optimistic:/)
    expect(result.current.tracked).toEqual([
      { jobId: tempId, assetType: "angles", name: "front", optimistic: true },
    ])
  })

  it("does NOT poll the backend for an optimistic entry (no real jobId yet)", async () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    act(() => {
      result.current.beginJob("angles", "front")
    })
    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(getJobStatusBatch).not.toHaveBeenCalled()
  })

  it("settleJob swaps the temp id for the real jobId, which then polls to resolution", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    let tempId!: string
    act(() => {
      result.current.onResolved(onResolved)
      tempId = result.current.beginJob("angles", "front")
    })
    act(() => {
      result.current.settleJob(tempId, "real-1")
    })
    expect(result.current.tracked).toEqual([{ jobId: "real-1", assetType: "angles", name: "front" }])

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [{ id: "real-1", status: "completed", output_data: { imageUrl: "https://x/front.png" } }],
    })
    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onResolved).toHaveBeenCalledWith({ jobId: "real-1", assetType: "angles", name: "front", url: "https://x/front.png" })
    expect(result.current.tracked).toHaveLength(0)
  })

  it("abortJob removes the optimistic entry", () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("angles", "front")
    })
    act(() => {
      result.current.abortJob(tempId)
    })
    expect(result.current.tracked).toHaveLength(0)
  })

  it("settleJob after abort is a no-op (doesn't resurrect)", () => {
    const { result } = renderHook(() => useCreatureStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("angles", "front")
    })
    act(() => {
      result.current.abortJob(tempId)
    })
    act(() => {
      result.current.settleJob(tempId, "real-1")
    })
    expect(result.current.tracked).toHaveLength(0)
  })
})
