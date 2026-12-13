import { describe, expect, it } from "vitest"
import { z } from "zod"
import { CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS } from "@nodaro/render-rules"
import { DEFAULT_VIDEO_MASK_PROVIDER, VIDEO_MASK_PROVIDERS } from "@nodaro/shared/media"
import {
  engineTakesMaskModel,
  engineTakesMaskModelAuto,
  faceMaskingMotionSchema,
  faceMaskingSchema,
  faceMaskingWithMarksSchema,
  maskModelAutoCarried,
  maskModelSent,
  withCanonicalMaskModel,
  withMaskModelAutoFor,
  withMaskModelFor,
  type FaceMasking,
} from "../cast-swap-face-masking.js"
import { CAST_SWAP_RUN_LIMITS } from "../cast-swap-prompt-parts-contract.js"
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

// The conditional mode (decided 2026-12-13): SAM 3 for a direct run with fewer person roles than the entry's
// `maskModelAutoMinRoles`, SAM 3.1 (the default) from it; the engine resolves it where a run is admitted. Its own key,
// never a value of `maskModel`: a build that knows `maskModel` but not this mode reads past an unknown key (the default
// model) but drops a whole entry whose `maskModel` it cannot read (that engine's runs unmasked).

const AUTO: FaceMasking = { mode: "always", maskModelAutoMinRoles: 3 }
/** The plugin build that resolves the conditional mode, as it will declare it. */
const AUTO_ENGINE = { maskModels: ["sam-3.1", "sam-3"] as const, maskModelAuto: true }

describe("the conditional mode: the schemas", () => {
  it("its bounds: 2 up to the direct run's roles cap, 3 when first chosen", () => {
    expect(CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS).toEqual({ min: 2, max: CAST_SWAP_RUN_LIMITS.maxRoles, default: 3 })
  })

  it("the Precise setting takes a whole count within its bounds, in any mode; nothing else", () => {
    const { min, max } = CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS
    for (const n of [min, 3, max]) {
      for (const mode of ["always", "auto", "off"] as const) expect(faceMaskingSchema.parse({ mode, maskModelAutoMinRoles: n }), `${n} ${mode}`).toEqual({ mode, maskModelAutoMinRoles: n })
    }
    for (const v of [min - 1, max + 1, 2.5, "3", null, 0]) expect(faceMaskingSchema.safeParse({ mode: "always", maskModelAutoMinRoles: v }).success, JSON.stringify(v)).toBe(false)
  })

  it("never beside a fixed model (either one): the mode is the count, or the model", () => {
    for (const maskModel of VIDEO_MASK_PROVIDERS) {
      const res = faceMaskingSchema.safeParse({ mode: "always", maskModel, maskModelAutoMinRoles: 3 })
      expect(res.success, maskModel).toBe(false)
      expect(res.error?.issues[0]?.path).toEqual(["maskModelAutoMinRoles"])
    }
  })

  it("the Motion setting and a trend's never take it (strict: refused, never kept)", () => {
    expect(faceMaskingMotionSchema.safeParse(AUTO).success).toBe(false)
    expect(faceMaskingWithMarksSchema.safeParse(AUTO).success).toBe(false)
  })
})

describe("the conditional mode: what is sent", () => {
  it("maskModelAutoCarried: a count at all, whatever the mode", () => {
    expect(maskModelAutoCarried(AUTO)).toBe(true)
    const off: FaceMasking = { mode: "off", maskModelAutoMinRoles: 2 }
    const fixed: FaceMasking = { mode: "always", maskModel: "sam-3" }
    expect(maskModelAutoCarried(off)).toBe(true)
    expect(maskModelAutoCarried(fixed)).toBe(false)
    expect(maskModelAutoCarried(undefined)).toBe(false)
  })

  it("engineTakesMaskModelAuto: an engine that declares it and masks with SAM 3; one from before takes it not", () => {
    expect(engineTakesMaskModelAuto(AUTO_ENGINE)).toBe(true)
    expect(engineTakesMaskModelAuto({ maskModels: ["sam-3.1", "sam-3"] })).toBe(false)
    expect(engineTakesMaskModelAuto({ maskModelAuto: true, maskModels: ["sam-3.1"] })).toBe(false)
    expect(engineTakesMaskModelAuto({ maskModelAuto: true })).toBe(false)
    expect(engineTakesMaskModelAuto(undefined)).toBe(false)
  })

  it("withMaskModelAutoFor: the count only to an engine that takes it; to any other no key, so the default model (never no masking)", () => {
    expect(withMaskModelAutoFor(AUTO, AUTO_ENGINE)).toBe(AUTO)
    for (const cs of [undefined, { maskModels: ["sam-3.1", "sam-3"] as const }, { maskModelAuto: true, maskModels: ["sam-3.1"] as const }]) {
      expect(withMaskModelAutoFor(AUTO, cs), JSON.stringify(cs)).toEqual({ mode: "always" })
    }
    const plain: FaceMasking = { mode: "always", fill: "blur" }
    expect(withMaskModelAutoFor(plain, undefined)).toBe(plain)
    // A new object: the stored setting is never changed.
    const stored: FaceMasking = { mode: "auto", maskModelAutoMinRoles: 4 }
    withMaskModelAutoFor(stored, undefined)
    expect(stored).toEqual({ mode: "auto", maskModelAutoMinRoles: 4 })
  })

  it("the count leaves the fixed model's rules alone: no model is sent beside it (the engine decides)", () => {
    expect(maskModelSent(AUTO)).toBeUndefined()
    expect(withMaskModelFor(AUTO, AUTO_ENGINE)).toBe(AUTO)
    expect(withCanonicalMaskModel(AUTO)).toBe(AUTO)
  })
})

describe("the conditional mode: the row as each platform reads it", () => {
  it("this build: the count read with the entry", () => {
    expect(parseNodaroMotionMasking({ "nodaro-prism": AUTO }, () => undefined)).toEqual({ "nodaro-prism": AUTO })
  })

  // The Precise schema of the build that first took `maskModel` (strict, the model one of the Video Mask models).
  const withModelOnly = z.strictObject({
    mode: z.enum(["off", "always", "auto"]),
    fill: z.enum(["blur", "depth"]).optional(),
    maskModel: z.enum(VIDEO_MASK_PROVIDERS).optional(),
  })

  it("the build that takes `maskModel` but not the count: reads past it, the rest of the entry read; so its runs mask with the default model", () => {
    const warned: string[] = []
    const read = parseByEngine({ "nodaro-prism": { mode: "always", fill: "blur", maskModelAutoMinRoles: 3 } }, "nodaro_motion_masking", withModelOnly, (msg) => warned.push(msg))
    expect(read).toEqual({ "nodaro-prism": { mode: "always", fill: "blur" } })
    expect(warned).toEqual(['[nodaro_motion_masking] unknown keys of "nodaro-prism" ignored: maskModelAutoMinRoles'])
  })

  it('why the mode is its own key: that build would drop the whole entry for a `maskModel` it cannot read (as "auto")', () => {
    const warned: string[] = []
    const read = parseByEngine({ "nodaro-prism": { mode: "always", fill: "blur", maskModel: "auto" } }, "nodaro_motion_masking", withModelOnly, (msg) => warned.push(msg))
    expect(read).toEqual({})
    expect(warned).toHaveLength(1)
    expect(warned[0]).toMatch(/invalid setting for "nodaro-prism" dropped/)
  })
})
