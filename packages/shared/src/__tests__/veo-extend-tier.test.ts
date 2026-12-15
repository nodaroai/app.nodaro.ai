import { describe, it, expect } from "vitest"
import {
  RETIRED_VEO_EXTEND_TIERS,
  VEO_EXTEND_REQUEST_TIERS,
  VEO_EXTEND_TIER,
  readVeoExtendTier,
  veoExtendTier,
} from "../entries/models.js"
import { MODEL_CATALOG } from "../model-catalog.js"

// VEO Extend's one tier is Lite: the provider retired `fast` and `quality`
// on 2026-12-09, and a request or node naming either runs, and is priced, as
// Lite (RETIRED_VEO_EXTEND_TIERS, the one place that rule lives).
// readVeoExtendTier is the one reading of a `model` value every path shares:
// the route refuses what it answers `null` for, a saved node runs it as Lite.

/** Values it knows: each runs as Lite. */
const KNOWN: readonly unknown[] = [undefined, null, "", "   ", "lite", "LITE", " Lite ", "fast", "FAST", "quality", "  Quality "]
/** Values it does not: unknown. */
const UNKNOWN: readonly unknown[] = ["ultra", "veo3_lite", "lite-tier", "toString", "__proto__", "constructor", 0, 3, true, false, {}, { tier: "lite" }, ["lite"]]

describe("VEO Extend's tier", () => {
  it("is Lite", () => {
    expect(VEO_EXTEND_TIER).toBe("lite")
  })

  it.each(KNOWN)("readVeoExtendTier(%j) is Lite", (value) => {
    expect(readVeoExtendTier(value)).toBe("lite")
  })

  it.each(UNKNOWN)("readVeoExtendTier(%j) is unknown (null)", (value) => {
    expect(readVeoExtendTier(value)).toBeNull()
  })

  it.each([...KNOWN, ...UNKNOWN])("veoExtendTier(%j), what a saved node runs, is Lite", (value) => {
    expect(veoExtendTier(value)).toBe("lite")
  })

  it("a request may name Lite and exactly the retired tiers, each of which runs as Lite", () => {
    expect([...VEO_EXTEND_REQUEST_TIERS].sort()).toEqual([VEO_EXTEND_TIER, ...Object.keys(RETIRED_VEO_EXTEND_TIERS)].sort())
    for (const runsAs of Object.values(RETIRED_VEO_EXTEND_TIERS)) expect(runsAs).toBe(VEO_EXTEND_TIER)
    for (const tier of VEO_EXTEND_REQUEST_TIERS) expect(readVeoExtendTier(tier)).toBe(VEO_EXTEND_TIER)
  })

  // Listed, not `docsHidden`: whether it is offered is the admin's switch on its
  // pricing row (`model_pricing.is_enabled`), read at run time, not the catalog.
  it("the catalog lists VEO Extend with one price row (not hidden from the docs)", () => {
    const entry = MODEL_CATALOG["veo-extend"]!
    expect(entry.docsHidden).toBeFalsy()
    expect(entry.pricing.map((p) => p.identifier)).toEqual(["veo-extend"])
  })
})
