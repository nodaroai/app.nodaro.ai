/**
 * `keepStoredObjects` (lib/job-failure.ts): the one failure that leaves the
 * job's stored files where they are, for the content check's hold of a
 * blocked result (lib/content-check-hold.ts copies them, then runs these same
 * deleters itself). Every other failure discards them as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { selectMock, fromMock } = vi.hoisted(() => {
  const selectMock = vi.fn<(...a: unknown[]) => unknown>()
  const inMock = vi.fn(() => ({ select: selectMock }))
  const eqMock = vi.fn(() => ({ in: inMock }))
  const updateMock = vi.fn(() => ({ eq: eqMock }))
  const fromMock = vi.fn(() => ({ update: updateMock }))
  return { selectMock, fromMock }
})
vi.mock("../supabase.js", () => ({ supabase: { from: fromMock } }))
vi.mock("../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
const discards = vi.hoisted(() => ({
  discardStoredObjectsOfFailedJob: vi.fn(async (_jobId: string, _row: unknown) => {}),
  discardEndedSetImages: vi.fn(async (_jobId: string) => {}),
}))
vi.mock("../job-server-output.js", () => ({ discardStoredObjectsOfFailedJob: discards.discardStoredObjectsOfFailedJob }))
vi.mock("../image-set-storage.js", () => ({ discardEndedSetImages: discards.discardEndedSetImages }))

import { markJobFailedDetailed } from "../job-failure.js"

/** The fire-and-forget discards a flip starts have run. */
const settle = () => new Promise((r) => setTimeout(r, 0))

describe("markJobFailedDetailed and the job's stored files", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1", user_id: "u1", server_output: { stored: { "videos/j1-master.mov": 9 } } }], error: null })
  })

  it("discards them after every flip, as always", async () => {
    expect(await markJobFailedDetailed("j1", { error_message: "boom" })).toBe("flipped")
    await settle()
    expect(discards.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith("j1", expect.objectContaining({ server_output: expect.any(Object) }))
    expect(discards.discardEndedSetImages).toHaveBeenCalledWith("j1")
  })

  it("leaves them for the caller with keepStoredObjects, handing it the row the flip returned: the flip itself is unchanged", async () => {
    const kept = vi.fn()
    expect(await markJobFailedDetailed("j1", { error_message: "blocked", keepStoredObjects: kept })).toBe("flipped")
    await settle()
    expect(kept).toHaveBeenCalledWith({ server_output: { stored: { "videos/j1-master.mov": 9 } } })
    expect(discards.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    expect(discards.discardEndedSetImages).not.toHaveBeenCalled()
    expect(fromMock).toHaveBeenCalledWith("jobs")
  })

  it("a callback that throws changes nothing: still flipped, still nothing discarded", async () => {
    expect(await markJobFailedDetailed("j1", { error_message: "blocked", keepStoredObjects: () => { throw new Error("boom") } })).toBe("flipped")
    await settle()
    expect(discards.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
  })

  it("a flip that matched no row hands nothing back", async () => {
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    const kept = vi.fn()
    expect(await markJobFailedDetailed("j1", { error_message: "blocked", keepStoredObjects: kept })).toBe("missed")
    expect(kept).not.toHaveBeenCalled()
  })
})
