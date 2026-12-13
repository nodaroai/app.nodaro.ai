import { describe, expect, it } from "vitest"
import { z } from "zod"
import { DEFAULT_VIDEO_MASK_PROVIDER, VIDEO_MASK_PROVIDERS } from "@nodaro/shared/media"
import {
  engineTakesMaskModel,
  faceMaskingMotionSchema,
  faceMaskingSchema,
  faceMaskingWithMarksSchema,
  maskModelSent,
  withCanonicalMaskModel,
  withMaskModelFor,
  type FaceMasking,
} from "../cast-swap-face-masking.js"
import { parseByEngine } from "../nodaro-motion-engine-keys.js"
import { parseNodaroMotionMasking } from "../nodaro-motion-masking.js"

// The Precise setting's mask step's model (decided 2026-12-13): which of the platform's Video Mask models an engine's
// direct runs find the faces with. The Precise setting alone takes it; the default is never stored; an engine that
// does not list the model (`castSwap.maskModels`) is never sent it.

const SAM3: FaceMasking = { mode: "always", maskModel: "sam-3" }
/** The plugin build that declares the models, as it will. */
const NEW_ENGINE = { maskModels: ["sam-3.1", "sam-3"] as const }

describe("the schemas", () => {
  it("the Precise setting takes each of the platform's Video Mask models, in any mode; nothing else", () => {
    expect(VIDEO_MASK_PROVIDERS).toEqual(["sam-3.1", "sam-3"])
    for (const maskModel of VIDEO_MASK_PROVIDERS) {
      for (const mode of ["always", "auto", "off"] as const) expect(faceMaskingSchema.parse({ mode, maskModel }), `${maskModel} ${mode}`).toEqual({ mode, maskModel })
    }
    for (const maskModel of ["sam-2", "SAM-3", "", null, 3]) expect(faceMaskingSchema.safeParse({ mode: "always", maskModel }).success, JSON.stringify(maskModel)).toBe(false)
  })

  it("the Motion setting and a trend's never take it (strict: refused, never kept)", () => {
    expect(faceMaskingMotionSchema.safeParse(SAM3).success).toBe(false)
    expect(faceMaskingWithMarksSchema.safeParse(SAM3).success).toBe(false)
  })

  it("every setting without it parses exactly as before", () => {
    for (const m of [{ mode: "always" }, { mode: "auto", fill: "blur", faceMesh: true, blurStrengthPct: 3 }, { mode: "always", fill: "depth" }, { mode: "off" }]) {
      expect(faceMaskingSchema.parse(m)).toEqual(m)
    }
  })
})

describe("what is sent and stored", () => {
  it("maskModelSent: another model than the default, whatever the mode; none for the default, none for no key", () => {
    const sent = (m: FaceMasking | undefined) => maskModelSent(m)
    expect(sent(SAM3)).toBe("sam-3")
    expect(sent({ mode: "off", maskModel: "sam-3" })).toBe("sam-3")
    expect(sent({ mode: "always", maskModel: DEFAULT_VIDEO_MASK_PROVIDER })).toBeUndefined()
    expect(sent({ mode: "always" })).toBeUndefined()
    expect(sent(undefined)).toBeUndefined()
  })

  it("engineTakesMaskModel: the models an engine lists; an engine from before the list takes none", () => {
    expect(engineTakesMaskModel(NEW_ENGINE, "sam-3")).toBe(true)
    expect(engineTakesMaskModel({ maskModels: ["sam-3.1"] }, "sam-3")).toBe(false)
    expect(engineTakesMaskModel({}, "sam-3")).toBe(false)
    expect(engineTakesMaskModel(undefined, "sam-3")).toBe(false)
  })

  it("withCanonicalMaskModel: the default saved as no key; another model kept; a setting without one is the same object", () => {
    expect(withCanonicalMaskModel({ mode: "always", maskModel: "sam-3.1" })).toEqual({ mode: "always" })
    expect(withCanonicalMaskModel(SAM3)).toBe(SAM3)
    const plain: FaceMasking = { mode: "always", fill: "blur" }
    expect(withCanonicalMaskModel(plain)).toBe(plain)
  })

  it("withMaskModelFor: the model only to an engine that lists it; else no key (the default model); never the default", () => {
    expect(withMaskModelFor(SAM3, NEW_ENGINE)).toBe(SAM3)
    expect(withMaskModelFor(SAM3, { maskModels: ["sam-3.1"] })).toEqual({ mode: "always" })
    expect(withMaskModelFor(SAM3, undefined)).toEqual({ mode: "always" })
    expect(withMaskModelFor({ mode: "always", maskModel: "sam-3.1" }, NEW_ENGINE)).toEqual({ mode: "always" })
    const plain: FaceMasking = { mode: "always" }
    expect(withMaskModelFor(plain, NEW_ENGINE)).toBe(plain)
    // A new object: the stored setting is never changed.
    const stored: FaceMasking = { mode: "auto", maskModel: "sam-3" }
    withMaskModelFor(stored, undefined)
    expect(stored).toEqual({ mode: "auto", maskModel: "sam-3" })
  })
})

describe("the row as each platform reads it", () => {
  it("this build: the key read with the entry", () => {
    expect(parseNodaroMotionMasking({ "nodaro-prism": SAM3, "nodaro-pulse": { mode: "always" } }, () => undefined)).toEqual({ "nodaro-prism": SAM3, "nodaro-pulse": { mode: "always" } })
  })

  it("a build from before (a strict Precise schema without the key): reads past it, the rest of the entry read; so its runs mask with the default model", () => {
    const before = z.strictObject({ mode: z.enum(["off", "always", "auto"]), fill: z.enum(["blur", "depth"]).optional() })
    const warned: string[] = []
    const read = parseByEngine({ "nodaro-prism": { mode: "always", fill: "blur", maskModel: "sam-3" } }, "nodaro_motion_masking", before, (msg) => warned.push(msg))
    expect(read).toEqual({ "nodaro-prism": { mode: "always", fill: "blur" } })
    expect(warned).toEqual(['[nodaro_motion_masking] unknown keys of "nodaro-prism" ignored: maskModel'])
  })
})
