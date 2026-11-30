// @test-units-by-name looks up only the magi-2 catalog entry it names
/**
 * MAGI-2 is not offered in Generate Video Pro (decided 2026-11-30): its runs
 * may take no exact start frame, and the pro engine chains its segments on
 * exact frames. The catalog says so with a reasoned exclusion (`gvpExcluded`),
 * the pro set leaves it out (`GVP_SUPPORTED_PROVIDERS`), and the pro pricing
 * refuses a request that still names it — a workflow saved while it was
 * offered — before anything is held. model_pricing reads are mocked to MISS.
 */
import { describe, it, expect, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: { code: "PGRST116" } }),
        }),
      }),
    }),
  },
}))

import { GVP_SUPPORTED_PROVIDERS } from "@nodaro/shared/models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { computeGenerateVideoProPricing } from "../generate-video-pro-credits.js"

const P = "magi-2"

describe("Generate Video Pro on MAGI-2", () => {
  it("is left out of the pro set by its catalog exclusion", () => {
    expect(MODEL_CATALOG[P]?.gvpExcluded).toEqual(expect.any(String))
    expect((GVP_SUPPORTED_PROVIDERS as readonly string[]).includes(P)).toBe(false)
  })

  it("refuses to price a keyframes run that still names it, saying why", async () => {
    await expect(computeGenerateVideoProPricing({
      provider: P,
      resolution: "1080p",
      durationSec: 23,
      segmentDurations: [10, 8, 6],
      renderMethod: "keyframes",
      aspectRatio: "16:9",
    })).rejects.toThrow(/magi-2 is not offered in Generate Video Pro/)
  })

  it("refuses the extend render the same way", async () => {
    await expect(computeGenerateVideoProPricing({ provider: P, resolution: "1080p", durationSec: 30 })).rejects.toThrow(/not offered in Generate Video Pro/)
  })
})
