/**
 * Segment Objects' one delivery (recover.ts `deliverSegmentObjects`), which the
 * worker and the reconcile both run: the first cutout as the run's image, the
 * others stored beside it and filed in the Library (under their names only when
 * the model returned one cutout per name), `objects` listing every stored
 * cutout in order, settled on the cutouts stored and never above the hold. A
 * run whose first cutout cannot be stored, or that returned none, fails and is
 * refunded. `jobs.provider_cost` records the task's own bill, else the
 * per-image figure for every image returned.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  finalize: vi.fn(async (_input: Record<string, unknown>): Promise<unknown> => ({ ok: true })),
  base: vi.fn(async (_id: string) => 7),
}))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/credit-id-base.js", () => ({ creditIdBaseCredits: m.base }))

import { PostProcessingError, isPostProcessingError } from "@/lib/post-processing-error.js"
import { kieRecoveredCostUsd } from "@/providers/kie/billed-cost.js"
import { nb3SegmentCostUsd } from "@/providers/kie/image-cost.js"
import { nb3SegmentResultOf } from "@/providers/kie/nb3-segment.js"
import { deliverSegmentObjects, OBJECT_STORE_ATTEMPTS, recover, segmentObjectsDelivered } from "../recover.js"

type FinalizeInput = {
  jobType: string
  result: { url: string; cost: number; providerUsed: string; kieTaskId: string }
  storeAttempts: number
  extraImageSets: Array<{ key: string; images: Array<{ url: string; name?: string }>; library: boolean; dropUnstorable: boolean }>
  extraOutputData: (stored: Record<string, string[]>, dropped: Record<string, number[]>, firstUrl: string) => Record<string, unknown>
  meteredBaseCredits: (stored: Record<string, string[]>) => Promise<number>
}
const sentToFinalize = () => m.finalize.mock.calls[0]![0] as unknown as FinalizeInput
const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://kie/cut-${i + 1}.png`)
const deliver = (resultUrls: string[], settings: Record<string, unknown>, kieCredits?: number) =>
  deliverSegmentObjects({ jobId: "job-1", result: { taskId: "t-1", urls: resultUrls, ...(kieCredits !== undefined ? { kieCredits } : {}) }, settings, claimant: "worker" })

beforeEach(() => {
  vi.clearAllMocks()
})

describe("segment-objects delivery", () => {
  it("names each cutout when the model returned one per name, in order", () => {
    expect(segmentObjectsDelivered(urls(2), { objects: ["the mug", "the lamp"] })).toEqual([
      { url: "https://kie/cut-1.png", name: "the mug" },
      { url: "https://kie/cut-2.png", name: "the lamp" },
    ])
  })

  it("names none when the counts differ (a guess could file a picture under the wrong object)", () => {
    expect(segmentObjectsDelivered(urls(2), { objects: ["a", "b", "c"] })).toEqual([{ url: "https://kie/cut-1.png" }, { url: "https://kie/cut-2.png" }])
    expect(segmentObjectsDelivered(urls(1), {})).toEqual([{ url: "https://kie/cut-1.png" }])
  })

  it("delivers no more than the hold: extras past the names (or past 6 with a marked image alone) are dropped", () => {
    expect(segmentObjectsDelivered(urls(4), { objects: ["a", "b"] }).map((c) => c.url)).toEqual(urls(2))
    expect(segmentObjectsDelivered(urls(8), {})).toHaveLength(6)
  })

  it("names none when the model returned more cutouts than names: counted before the extras are dropped, so the two kept are not guessed to be the two named", () => {
    expect(segmentObjectsDelivered(urls(4), { objects: ["a", "b"] })).toEqual([{ url: "https://kie/cut-1.png" }, { url: "https://kie/cut-2.png" }])
  })

  it("a delivery of more cutouts than names files none of them under a name", async () => {
    await deliver(urls(3), { objects: ["a", "b"] })
    expect(sentToFinalize().extraImageSets).toEqual([{ key: "objects", images: [{ url: "https://kie/cut-2.png" }], library: true, dropUnstorable: true }])
  })

  it("finalizes the first cutout as the image and the rest beside it, filed in the Library, listed in order on objects", async () => {
    await deliver(urls(3), { objects: ["a", "b", "c"], resolution: "2K" })
    const f = sentToFinalize()
    expect(f.jobType).toBe("edit-image")
    expect(f.result).toMatchObject({ url: "https://kie/cut-1.png", providerUsed: "nano-banana-3-segment", kieTaskId: "t-1" })
    expect(f.storeAttempts).toBe(OBJECT_STORE_ATTEMPTS)
    expect(f.extraImageSets).toEqual([{ key: "objects", images: [{ url: "https://kie/cut-2.png", name: "b" }, { url: "https://kie/cut-3.png", name: "c" }], library: true, dropUnstorable: true }])
    expect(f.extraOutputData({ objects: ["https://r2/o-1.png"] }, { objects: [1] }, "https://r2/first.png")).toEqual({
      objects: ["https://r2/first.png", "https://r2/o-1.png"],
      objectsNotSaved: 1,
      objectsReturned: 3,
    })
  })

  it("records how many cutouts the model returned, before the extras past the hold are dropped", async () => {
    // Two names, four back: two delivered, four recorded — the reason none is named.
    await deliver(urls(4), { objects: ["a", "b"] })
    expect(sentToFinalize().extraOutputData({ objects: [] }, {}, "https://r2/first.png")).toEqual({
      objects: ["https://r2/first.png"],
      objectsNotSaved: 0,
      objectsReturned: 4,
    })
    // A marked image alone that returned eight: six delivered, eight recorded.
    m.finalize.mockClear()
    await deliver(urls(8), {})
    expect(sentToFinalize().extraOutputData({ objects: urls(5) }, {}, "https://r2/first.png")).toMatchObject({ objectsReturned: 8 })
  })

  it("settles on the row of the cutouts stored (the first and each stored other), never above the hold", async () => {
    await deliver(urls(3), { objects: ["a", "b", "c"], resolution: "2K" })
    const f = sentToFinalize()
    await f.meteredBaseCredits({ objects: ["https://r2/o-1.png", "https://r2/o-2.png"] })
    await f.meteredBaseCredits({ objects: ["https://r2/o-1.png"] })
    await f.meteredBaseCredits({})
    expect(m.base.mock.calls.map((c) => c[0])).toEqual(["segment-objects:2K:x3", "segment-objects:2K:x2", "segment-objects:2K"])
  })

  it("a marked image alone that returned one cutout settles on one", async () => {
    await deliver(urls(1), { resolution: "4K" })
    const f = sentToFinalize()
    expect(f.extraImageSets[0]!.images).toEqual([])
    await f.meteredBaseCredits({ objects: [] })
    expect(m.base).toHaveBeenCalledWith("segment-objects:4K")
  })

  it("records the task's own bill as provider_cost, else the per-image figure for every image returned", async () => {
    await deliver(urls(2), { objects: ["a", "b"], resolution: "2K" }, 9)
    expect(sentToFinalize().result.cost).toBe(kieRecoveredCostUsd(9))
    m.finalize.mockClear()
    await deliver(urls(4), { objects: ["a", "b"], resolution: "2K" })
    expect(sentToFinalize().result.cost).toBe(nb3SegmentCostUsd("2K", 4))
    expect(nb3SegmentCostUsd("2K", 4)).toBe(4 * nb3SegmentCostUsd("2K", 1))
  })

  it("a first cutout that cannot be stored fails the run as a refundable error, never the kind that keeps the charge", async () => {
    m.finalize.mockRejectedValueOnce(new PostProcessingError("upload failed"))
    const err = await deliver(urls(2), { objects: ["a", "b"] }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(isPostProcessingError(err)).toBe(false)
    expect((err as Error).message).toMatch(/first cutout could not be saved/)
  })

  it("a task that returned no cutout fails (never an empty success)", async () => {
    expect(() => nb3SegmentResultOf({ taskId: "t-1", resultJson: { resultUrls: [] } })).toThrow(/Segment objects failed/)
    await expect(deliver([], { objects: ["a"] })).rejects.toThrow(/no cutout/)
    expect(m.finalize).not.toHaveBeenCalled()
  })

  it("the reconcile's recovery reads the saved task and the job's input_data through the same delivery", async () => {
    await recover({
      jobId: "job-9",
      taskId: "t-9",
      result: { resultUrls: urls(2) },
      input: { imageUrl: "https://in.png", objects: ["a", "b"], resolution: "8K", placement: "centered" },
      claimant: "reconcile",
    } as never)
    const f = sentToFinalize()
    expect(f.result).toMatchObject({ url: "https://kie/cut-1.png", kieTaskId: "t-9" })
    expect(f.extraImageSets[0]!.images).toEqual([{ url: "https://kie/cut-2.png", name: "b" }])
    await f.meteredBaseCredits({ objects: ["https://r2/o.png"] })
    expect(m.base).toHaveBeenCalledWith("segment-objects:8K:x2")
  })
})
