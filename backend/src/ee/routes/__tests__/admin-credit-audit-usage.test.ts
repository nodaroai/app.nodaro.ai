import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

const { buildModelMap, usageByBaseModelKey } = await import("../admin-credit-audit.js")
const { KLING_3_OMNI_IMAGE_MODEL, KLING_3_OMNI_REFERENCE_MODEL } = await import("../../../providers/kie/models.js")

describe("credit audit (actual mode) — sums what runs were CHARGED", () => {
  it("counts a run settled below its hold at its charge, not its hold", () => {
    const usage = usageByBaseModelKey([
      // 1080 held, settled at 126: the audit must compare 126 to the provider's cost.
      { action: "seedance-2-5:720p", credits_used: 1080, credits_charged: 126, status: "committed" },
      { action: "seedance-2-5:480p", credits_used: 300, credits_charged: 300, status: "committed" },
      // A run still running counts its hold (that is what the payer is out right now).
      { action: "seedance-2-5", credits_used: 200, credits_charged: null, status: "reserved" },
    ])
    expect(usage.get("seedance-2-5")).toEqual({ count: 3, totalCredits: 126 + 300 + 200, min: 126, max: 300 })
  })

  it("a legacy commit without credits_charged counts its hold", () => {
    const usage = usageByBaseModelKey([{ action: "flux", credits_used: 20, credits_charged: null, status: "committed" }])
    expect(usage.get("flux")?.totalCredits).toBe(20)
  })
})

describe("credit audit — the model a provider's task record names", () => {
  it.each([KLING_3_OMNI_IMAGE_MODEL, KLING_3_OMNI_REFERENCE_MODEL])("%s is read as Kling 3 Omni", (task) => {
    expect(buildModelMap().get(task)?.map((m) => m.ourKey)).toEqual(["kling-3-omni"])
  })
})
