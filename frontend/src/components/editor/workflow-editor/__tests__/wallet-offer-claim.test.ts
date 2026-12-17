import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A deployment wallet's offer is claimed once per run, and the claims are
 * bounded: past the cap only the OLDEST claim goes, so no run still under way
 * ever has its offer made a second time.
 */
let claimRunOffer: typeof import("../wallet-offer-claim").claimRunOffer

beforeEach(async () => {
  // A fresh module per case: the claims live in module state.
  vi.resetModules()
  ;({ claimRunOffer } = await import("../wallet-offer-claim"))
})

describe("claimRunOffer", () => {
  it("claims a run once, and never a run that names no id", () => {
    expect(claimRunOffer("run-a")).toBe(true)
    expect(claimRunOffer("run-a")).toBe(false)
    expect(claimRunOffer(undefined)).toBe(false)
    expect(claimRunOffer("")).toBe(false)
  })

  it("past its cap drops only the oldest claim: every other run keeps its own", () => {
    for (let i = 0; i < 200; i++) expect(claimRunOffer(`run-${i}`)).toBe(true)
    // The next claim makes room by dropping the oldest alone…
    expect(claimRunOffer("run-200")).toBe(true)
    // …so every later run is still claimed, the newest included…
    for (const id of ["run-1", "run-100", "run-199", "run-200"]) expect(claimRunOffer(id)).toBe(false)
    // …and only the oldest may be offered again.
    expect(claimRunOffer("run-0")).toBe(true)
  })
})
