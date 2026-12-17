import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, renderHook } from "@testing-library/react"

// Hoisted mock — must precede the SUT import.
vi.mock("@/lib/api", () => ({
  getJobStatusBatch: vi.fn(),
}))

import { useLocationStudioJobs } from "../use-location-studio-jobs"
import { getJobStatusBatch } from "@/lib/api"

describe("useLocationStudioJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(getJobStatusBatch).mockResolvedValue({ jobs: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("trackJob adds to pending list", () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    expect(result.current.tracked).toHaveLength(0)
    act(() => {
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "candidate-0" })
    })
    expect(result.current.tracked).toEqual([{ jobId: "j1", assetType: "main", name: "candidate-0" }])
  })

  it("dedupes on duplicate trackJob (same jobId)", () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    act(() => {
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "first" })
      result.current.trackJob({ jobId: "j1", assetType: "main", name: "should-not-overwrite" })
    })
    expect(result.current.tracked).toHaveLength(1)
    expect(result.current.tracked[0].name).toBe("first")
  })

  it("does NOT poll when tracked is empty", async () => {
    renderHook(() => useLocationStudioJobs([]))
    await act(async () => {
      vi.advanceTimersByTime(5000)
      await Promise.resolve()
    })
    expect(getJobStatusBatch).not.toHaveBeenCalled()
  })

  it("hydrates from initial pending jobs", () => {
    const { result } = renderHook(() =>
      useLocationStudioJobs([{ jobId: "seed-1", assetType: "main", name: "rehydrated" }]),
    )
    expect(result.current.tracked).toEqual([{ jobId: "seed-1", assetType: "main", name: "rehydrated" }])
  })

  it("polls getJobStatusBatch and fires onResolved on completion with imageUrl", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useLocationStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j2", assetType: "main", name: "candidate-A" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [
        {
          id: "j2",
          status: "completed",
          output_data: { imageUrl: "https://example.com/loc.png" },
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
      url: "https://example.com/loc.png",
    })
    // Job is removed from tracked after resolution.
    expect(result.current.tracked).toHaveLength(0)
  })

  it("fires onFailed on status=failed and drops from tracked", async () => {
    const onFailed = vi.fn()
    const { result } = renderHook(() => useLocationStudioJobs([]))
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
    const { result } = renderHook(() => useLocationStudioJobs([]))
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

  it("falls back to videoUrl when imageUrl is absent (for video-asset jobs)", async () => {
    const onResolved = vi.fn()
    const { result } = renderHook(() => useLocationStudioJobs([]))
    act(() => {
      result.current.onResolved(onResolved)
      result.current.trackJob({ jobId: "j5", assetType: "atmosphereMotions", name: "rain" })
    })

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [
        {
          id: "j5",
          status: "completed",
          output_data: { videoUrl: "https://example.com/rain.mp4" },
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
      assetType: "atmosphereMotions",
      name: "rain",
      url: "https://example.com/rain.mp4",
    })
  })
})

describe("useLocationStudioJobs optimistic lifecycle (beginJob/settleJob/abortJob)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(getJobStatusBatch).mockResolvedValue({ jobs: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("beginJob adds an optimistic tracked entry synchronously and returns a temp id", () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("lighting", "neon")
    })
    expect(tempId).toMatch(/^optimistic:/)
    expect(result.current.tracked).toEqual([
      { jobId: tempId, assetType: "lighting", name: "neon", optimistic: true },
    ])
  })

  it("does NOT poll the backend for an optimistic entry (no real jobId yet)", async () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    act(() => {
      result.current.beginJob("lighting", "neon")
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
    const { result } = renderHook(() => useLocationStudioJobs([]))
    let tempId!: string
    act(() => {
      result.current.onResolved(onResolved)
      tempId = result.current.beginJob("lighting", "neon")
    })
    act(() => {
      result.current.settleJob(tempId, "real-1")
    })
    expect(result.current.tracked).toEqual([{ jobId: "real-1", assetType: "lighting", name: "neon" }])

    vi.mocked(getJobStatusBatch).mockResolvedValueOnce({
      jobs: [{ id: "real-1", status: "completed", output_data: { imageUrl: "https://x/neon.png" } }],
    })
    await act(async () => {
      vi.advanceTimersByTime(10300)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onResolved).toHaveBeenCalledWith({ jobId: "real-1", assetType: "lighting", name: "neon", url: "https://x/neon.png" })
    expect(result.current.tracked).toHaveLength(0)
  })

  it("abortJob removes the optimistic entry", () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("lighting", "neon")
    })
    act(() => {
      result.current.abortJob(tempId)
    })
    expect(result.current.tracked).toHaveLength(0)
  })

  it("settleJob after abort is a no-op (doesn't resurrect)", () => {
    const { result } = renderHook(() => useLocationStudioJobs([]))
    let tempId!: string
    act(() => {
      tempId = result.current.beginJob("lighting", "neon")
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
