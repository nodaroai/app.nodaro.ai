// @vitest-environment node
import { describe, expect, it } from "vitest"
import { MODEL_CATALOG, MODEL_INPUT_ADJUSTMENT_FIELDS } from "../model-catalog.js"
import { RETIRED_VEO_EXTEND_TIERS, RETIRED_VIDEO_PROVIDERS, VEO_EXTEND_TIER, canonicalVideoProvider, readVeoExtendTier } from "../model-constants.js"
import {
  RETIRED_MODEL_NOTICE_CODE,
  RETIRED_MODEL_NOTICE_TEMPLATE,
  RETIRED_VEO_EXTEND_TIER_LABELS,
  RETIRED_VIDEO_PROVIDER_LABELS,
  retiredChoiceNotice,
  retiredModelAdjustment,
  retiredModelSentence,
  retiredVeoExtendTierNotice,
  retiredVeoExtendTierOf,
  retiredVideoProviderNotice,
} from "../retired-model-notice.js"

/**
 * A retired video model runs as the model it became; the notice says so, with
 * both models' display names, wherever the caller is answered.
 */
describe("the retired-model notice", () => {
  it("every retired id has the display name it had, and the model it runs as has a catalog name", () => {
    for (const [retired, runsAs] of Object.entries(RETIRED_VIDEO_PROVIDERS)) {
      const label = RETIRED_VIDEO_PROVIDER_LABELS[retired]
      expect(label, retired).toBeTruthy()
      expect(label, retired).not.toBe(retired)
      const runsAsLabel = MODEL_CATALOG[runsAs]?.label
      expect(runsAsLabel, runsAs).toBeTruthy()
      expect(runsAsLabel, runsAs).not.toBe(runsAs)
    }
    // No name for an id that is not retired.
    for (const id of Object.keys(RETIRED_VIDEO_PROVIDER_LABELS)) {
      expect(Object.hasOwn(RETIRED_VIDEO_PROVIDERS, id), id).toBe(true)
    }
  })

  it("names both models by their display names, never by their ids", () => {
    for (const [retired, runsAs] of Object.entries(RETIRED_VIDEO_PROVIDERS)) {
      const notice = retiredVideoProviderNotice(retired)!
      expect(notice.code).toBe(RETIRED_MODEL_NOTICE_CODE)
      expect(notice.field).toBe("provider")
      expect(notice.from).toBe(retired)
      expect(notice.to).toBe(runsAs)
      expect(notice.to).toBe(canonicalVideoProvider(retired))
      expect(notice.message).toBe(retiredModelSentence(RETIRED_VIDEO_PROVIDER_LABELS[retired]!, MODEL_CATALOG[runsAs]!.label))
      // An id is a whole word of the sentence only where it is also its display name (none is).
      const words = notice.message.split(/[\s,.']+/)
      expect(words, notice.message).not.toContain(retired)
      expect(words, notice.message).not.toContain(runsAs)
    }
  })

  it("says the VEO 3.1 Fast notice in the agreed words", () => {
    expect(retiredVideoProviderNotice("veo3.1")).toEqual({
      code: "model_retired",
      field: "provider",
      from: "veo3.1",
      to: "veo3_lite",
      fromLabel: "VEO 3.1 Fast",
      toLabel: "VEO 3.1 Lite",
      message: "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.",
    })
    expect(retiredVideoProviderNotice("veo3")?.message).toBe("VEO 3.1 Quality is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.")
    expect(retiredVideoProviderNotice("seedance")?.message).toBe("Seedance 1.5 Pro is retired. It runs as Seedance 2 Mini, at Seedance 2 Mini's price.")
  })

  it("says nothing for a model that is not retired, another spelling or anything that is not an id", () => {
    for (const value of ["veo3_lite", "seedance-2-mini", "kling-4-5-preview-i2i", "VEO3.1", " veo3.1", "", undefined, null, 3, {}, "toString", "constructor", "__proto__"]) {
      expect(retiredVideoProviderNotice(value), String(value)).toBeUndefined()
    }
  })

  it("fills every placeholder of the sentence, with names that hold a replacement pattern", () => {
    expect(RETIRED_MODEL_NOTICE_TEMPLATE).toContain("{retired}")
    expect(RETIRED_MODEL_NOTICE_TEMPLATE).toContain("{runsAs}")
    expect(retiredModelSentence("A $& B", "C $1")).toBe("A $& B is retired. It runs as C $1, at C $1's price.")
  })

  it("is a parameter correction of the provider field (field, from, to, reason)", () => {
    expect(MODEL_INPUT_ADJUSTMENT_FIELDS).toContain("provider")
    const notice = retiredVideoProviderNotice("veo3.1")!
    expect(retiredModelAdjustment(notice)).toEqual({ field: "provider", from: "veo3.1", to: "veo3_lite", reason: notice.message })
  })

  it("a retired VEO Extend tier is a parameter correction of the model field, its value as sent", () => {
    expect(MODEL_INPUT_ADJUSTMENT_FIELDS).toContain("model")
    const notice = retiredVeoExtendTierNotice("Fast")!
    expect(retiredModelAdjustment(notice)).toEqual({
      field: "model",
      from: "Fast",
      to: "lite",
      reason: "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price.",
    })
  })

  it("builds any retired choice from its field, values and display names", () => {
    const notice = retiredChoiceNotice({ field: "provider", from: "old-id", to: "new-id", fromLabel: "Old", toLabel: "New" })
    expect(notice).toEqual({ code: "model_retired", field: "provider", from: "old-id", to: "new-id", fromLabel: "Old", toLabel: "New", message: "Old is retired. It runs as New, at New's price." })
  })
})

/**
 * VEO Extend's retired tiers (`fast`, `quality`) run, and are priced, as its
 * one tier, Lite: the notice names the tier as "VEO Extend Fast" / "VEO Extend
 * Quality" and the model it runs as by its catalog name, "VEO Extend".
 */
describe("the retired VEO Extend tier notice", () => {
  it("says each retired tier in the agreed words", () => {
    expect(retiredVeoExtendTierNotice("fast")).toEqual({
      code: "model_retired",
      field: "model",
      from: "fast",
      to: "lite",
      fromLabel: "VEO Extend Fast",
      toLabel: "VEO Extend",
      message: "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price.",
    })
    expect(retiredVeoExtendTierNotice("quality")).toEqual({
      code: "model_retired",
      field: "model",
      from: "quality",
      to: "lite",
      fromLabel: "VEO Extend Quality",
      toLabel: "VEO Extend",
      message: "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price.",
    })
  })

  it("every retired tier has a name, the tier it runs as is VEO Extend's one tier, and the model's catalog name is VEO Extend", () => {
    for (const [tier, runsAs] of Object.entries(RETIRED_VEO_EXTEND_TIERS)) {
      expect(RETIRED_VEO_EXTEND_TIER_LABELS[tier as keyof typeof RETIRED_VEO_EXTEND_TIERS], tier).toMatch(/^VEO Extend \S+$/)
      expect(runsAs).toBe(VEO_EXTEND_TIER)
      expect(retiredVeoExtendTierNotice(tier)?.to, tier).toBe(runsAs)
    }
    expect(Object.keys(RETIRED_VEO_EXTEND_TIER_LABELS).sort()).toEqual(Object.keys(RETIRED_VEO_EXTEND_TIERS).sort())
    expect(MODEL_CATALOG["veo-extend"]?.label).toBe("VEO Extend")
  })

  it("reads a tier as VEO Extend reads it: any letter case, trimmed, the value kept as sent", () => {
    for (const named of ["FAST", " Fast ", "Quality", "  QUALITY"]) {
      const notice = retiredVeoExtendTierNotice(named)
      expect(notice?.from, named).toBe(named)
      expect(notice?.to, named).toBe(readVeoExtendTier(named))
    }
    expect(retiredVeoExtendTierOf(" Fast ")).toBe("fast")
    expect(retiredVeoExtendTierOf("QUALITY")).toBe("quality")
  })

  it("says nothing for Lite, no tier, or a value that is no retired tier", () => {
    for (const value of ["lite", "LITE", " lite ", "", "   ", undefined, null, "ultra", "veo3.1", "fast-ish", 3, {}, ["fast"], "toString", "__proto__", "constructor"]) {
      expect(retiredVeoExtendTierNotice(value), String(value)).toBeUndefined()
      expect(retiredVeoExtendTierOf(value), String(value)).toBeUndefined()
    }
  })

  it("never names a tier the retired video model ids name, nor VEO 3.1 Lite", () => {
    for (const tier of Object.keys(RETIRED_VEO_EXTEND_TIERS)) {
      const message = retiredVeoExtendTierNotice(tier)!.message
      expect(message).not.toMatch(/VEO 3\.1|VEO Extend Lite/)
    }
  })
})
