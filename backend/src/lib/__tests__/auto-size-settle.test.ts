// @test-units-by-name prices only the ideogram-4-6-dev rows it names
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ probeImageDisplaySize: vi.fn() }))

// The row a settled id is priced at: the static rows, as an empty
// model_pricing table would answer (`creditIdBaseCredits` reads the row).
vi.mock("../credit-id-base.js", async () => {
  const { ideogram46DevStaticCosts } = await import("../../ee/billing/ideogram-4-6-dev-pricing.js")
  const rows = ideogram46DevStaticCosts()
  return { creditIdBaseCredits: async (id: string) => rows[id] }
})
vi.mock("../image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../image-source-size.js")>()),
  probeImageDisplaySize: mocks.probeImageDisplaySize,
}))

import { autoSizeHold, autoSizeSettledBase } from "../auto-size-settle.js"

const RESULT = "https://cdn.example.com/jobs/a/result.png"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("the hold an Ideogram 4.6 Dev edit on auto records", () => {
  it("is recorded only for a run on auto held at the size the provider bills more for", () => {
    expect(autoSizeHold("ideogram-4-6-dev-i2i", "auto", "ideogram-4-6-dev-i2i:4K")).toEqual({ autoSizeHoldCreditId: "ideogram-4-6-dev-i2i:4K" })
    expect(autoSizeHold("ideogram-4-6-dev-i2i", "auto", "ideogram-4-6-dev-i2i:2K")).toEqual({})
    expect(autoSizeHold("ideogram-4-6-dev-i2i", "3:4", "ideogram-4-6-dev-i2i:4K")).toEqual({})
    expect(autoSizeHold("ideogram-4-6-dev-i2i", undefined, "ideogram-4-6-dev-i2i:4K")).toEqual({})
    expect(autoSizeHold("ideogram-4-6-dev", "auto", "ideogram-4-6-dev:4K")).toEqual({})
    expect(autoSizeHold("flux-3-klein-i2i", "auto", "flux-3-klein-i2i:4K")).toEqual({})
    expect(autoSizeHold(undefined, "auto", "ideogram-4-6-dev-i2i:4K")).toEqual({})
  })
})

describe("an edit on auto held at 4K settles on the picture it stored", () => {
  const held = { autoSizeHoldCreditId: "ideogram-4-6-dev-i2i:4K" }

  it("a picture at or below the line is charged the 2K row", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 1536, height: 2048 })
    expect(await autoSizeSettledBase(held, RESULT)).toBe(13)
    expect(mocks.probeImageDisplaySize).toHaveBeenCalledWith(RESULT)
  })

  it("a picture above the line commits the hold", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 3000, height: 4000 })
    expect(await autoSizeSettledBase(held, RESULT)).toBeUndefined()
  })

  it("a stored picture read on the second try settles as one read at once", async () => {
    mocks.probeImageDisplaySize.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ width: 1024, height: 768 })
    expect(await autoSizeSettledBase(held, RESULT)).toBe(13)
    expect(mocks.probeImageDisplaySize).toHaveBeenCalledTimes(2)
  })

  it("a stored picture that cannot be read settles on the size the run is known to have rendered", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue(undefined)
    // Seen at the send (or on the provider's own picture) to be at or below the line: never charged 4K.
    expect(await autoSizeSettledBase(held, RESULT, "2K")).toBe(13)
    expect(await autoSizeSettledBase(held, RESULT, "1K")).toBe(13)
    expect(console.error).not.toHaveBeenCalled()
    // Seen to be above it: the hold is the charge.
    expect(await autoSizeSettledBase(held, RESULT, "4K")).toBeUndefined()
    mocks.probeImageDisplaySize.mockRejectedValue(new Error("network"))
    expect(await autoSizeSettledBase(held, RESULT, "2K")).toBe(13)
  })

  it("the stored picture, when it can be read, decides over the size told", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 3000, height: 4000 })
    expect(await autoSizeSettledBase(held, RESULT, "2K")).toBeUndefined()
    mocks.probeImageDisplaySize.mockResolvedValue({ width: 800, height: 600 })
    expect(await autoSizeSettledBase(held, RESULT, "4K")).toBe(13)
  })

  it("with no stored picture readable and no size known, the hold commits, and says so", async () => {
    mocks.probeImageDisplaySize.mockResolvedValue(undefined)
    expect(await autoSizeSettledBase(held, RESULT)).toBeUndefined()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[ALERT]"))
    mocks.probeImageDisplaySize.mockRejectedValue(new Error("network"))
    expect(await autoSizeSettledBase(held, RESULT)).toBeUndefined()
    expect(await autoSizeSettledBase(held, RESULT, "huge")).toBeUndefined()
  })

  it("a job with no such hold, or no stored picture, reads nothing and commits its hold", async () => {
    expect(await autoSizeSettledBase({}, RESULT)).toBeUndefined()
    expect(await autoSizeSettledBase(null, RESULT)).toBeUndefined()
    expect(await autoSizeSettledBase({ setHoldCreditId: "kling-image-4:2K:x3" }, RESULT)).toBeUndefined()
    expect(await autoSizeSettledBase(held, undefined)).toBeUndefined()
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
  })
})
