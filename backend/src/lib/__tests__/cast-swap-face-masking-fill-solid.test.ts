import { describe, expect, it } from "vitest"
import {
  FACE_MASKING_FILLS,
  blurStrengthPctOfSetting,
  depthBlurKindOf,
  depthColormapSent,
  engineBlurStrengthPctMaxOf,
  engineDrawsFillSolid,
  faceGrowSent,
  faceMaskingMotionSchema,
  faceMaskingSchema,
  faceMaskingWithMarksSchema,
  fillSolidOn,
  withBlurStrengthFor,
  withFillSolidFor,
  type FaceMasking,
} from "../cast-swap-face-masking.js"

// The Precise setting's solid fill and heavier blur (decided 2026-12-13): a fourth Faces hidden fill, "solid" (the
// faces covered with one flat mid grey), and a blur up to 20 % of the width. A trend's setting takes neither; an
// engine that does not declare them (`castSwap.maskFills`, `castSwap.blurStrengthPctMax`) is never sent them.

const SOLID: FaceMasking = { mode: "always", fill: "solid" }
const FD: FaceMasking = { mode: "always", source: "full-depth" }
/** The plugin build that declares both, as it will. */
const NEW_ENGINE = { maskFills: ["blur", "depth", "none", "solid"] as const, blurStrengthPctMax: 20 }

describe("the schemas", () => {
  it("Precise and Motion take the fill solid, any target and mode; a trend's refuses it", () => {
    expect(FACE_MASKING_FILLS).toEqual(["blur", "depth", "none", "solid"])
    for (const schema of [faceMaskingSchema, faceMaskingMotionSchema]) {
      expect(schema.parse(SOLID)).toEqual(SOLID)
      for (const target of ["face", "head", "body"]) expect(schema.safeParse({ ...SOLID, target }).success, target).toBe(true)
      for (const mode of ["always", "auto", "off"]) expect(schema.safeParse({ ...SOLID, mode }).success, mode).toBe(true)
      // The face mesh is drawn on a grey head as on a blurred one.
      expect(schema.safeParse({ ...SOLID, faceMesh: true, faceMeshParts: "mouth" }).success).toBe(true)
      // A depth fill's blur stays the depth fill's.
      expect(schema.safeParse({ ...SOLID, depthBlur: 12 }).success).toBe(schema === faceMaskingMotionSchema)
    }
    expect(faceMaskingWithMarksSchema.safeParse(SOLID).success).toBe(false)
  })

  it("Precise and Motion take a blur up to 20 % and refuse 21; a trend's stays within 5 %", () => {
    for (const schema of [faceMaskingSchema, faceMaskingMotionSchema]) {
      for (const blurStrengthPct of [0.1, 5, 5.5, 12.5, 20]) {
        expect(schema.parse({ mode: "always", blurStrengthPct }), String(blurStrengthPct)).toEqual({ mode: "always", blurStrengthPct })
      }
      for (const blurStrengthPct of [0, 20.5, 21]) expect(schema.safeParse({ mode: "always", blurStrengthPct }).success, String(blurStrengthPct)).toBe(false)
    }
    expect(faceMaskingWithMarksSchema.safeParse({ mode: "always", blurStrengthPct: 5 }).success).toBe(true)
    for (const blurStrengthPct of [5.5, 20]) expect(faceMaskingWithMarksSchema.safeParse({ mode: "always", blurStrengthPct }).success).toBe(false)
  })

  it("every setting without them parses exactly as before", () => {
    for (const m of [{ mode: "always" }, { mode: "auto", fill: "blur", faceMesh: true, blurStrengthPct: 3 }, { mode: "always", fill: "depth" }, { mode: "off" }]) {
      expect(faceMaskingSchema.parse(m)).toEqual(m)
      expect(faceMaskingMotionSchema.parse(m)).toEqual(m)
      expect(faceMaskingWithMarksSchema.parse(m)).toEqual(m)
    }
  })
})

describe("the normalisers", () => {
  it("fillSolidOn: on, Faces hidden, the fill solid", () => {
    expect(fillSolidOn(SOLID)).toBe(true)
    expect(fillSolidOn({ ...SOLID, mode: "auto" })).toBe(true)
    expect(fillSolidOn({ ...SOLID, mode: "off" })).toBe(false)
    expect(fillSolidOn({ ...FD, fill: "solid" })).toBe(false)
    expect(fillSolidOn({ mode: "always", fill: "blur" })).toBe(false)
    expect(fillSolidOn(undefined)).toBe(false)
  })

  it("the solid fill draws no depth, and covers what it finds, so a face mask grows under it", () => {
    expect(depthBlurKindOf(SOLID)).toBeNull()
    expect(depthColormapSent({ ...SOLID, depthColormap: "inferno" })).toBeUndefined()
    expect(faceGrowSent({ ...SOLID, target: "face", growPct: 12 })).toBe(12)
  })

  it("blurStrengthPctOfSetting: the blur only where the blur is the fill (or left out), on, Faces hidden", () => {
    expect(blurStrengthPctOfSetting({ mode: "always", blurStrengthPct: 15 })).toBe(15)
    expect(blurStrengthPctOfSetting({ mode: "always", fill: "blur", blurStrengthPct: 15 })).toBe(15)
    for (const fill of ["depth", "none", "solid"] as const) expect(blurStrengthPctOfSetting({ mode: "always", fill, blurStrengthPct: 15 }), fill).toBeUndefined()
    expect(blurStrengthPctOfSetting({ mode: "off", blurStrengthPct: 15 })).toBeUndefined()
    expect(blurStrengthPctOfSetting({ ...FD, blurStrengthPct: 15 })).toBeUndefined()
    expect(blurStrengthPctOfSetting({ mode: "always" })).toBeUndefined()
  })

  it("the declarations: the solid fill from castSwap.maskFills, the heaviest blur from castSwap.blurStrengthPctMax", () => {
    expect(engineDrawsFillSolid(NEW_ENGINE)).toBe(true)
    expect(engineDrawsFillSolid({ maskFills: ["blur", "depth", "none"] })).toBe(false)
    expect(engineDrawsFillSolid({})).toBe(false)
    expect(engineDrawsFillSolid(undefined)).toBe(false)
    expect(engineBlurStrengthPctMaxOf(NEW_ENGINE)).toBe(20)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 12 })).toBe(12)
    // Absent, or below the old bound, or above the setting's own: an engine never takes more than either side allows.
    expect(engineBlurStrengthPctMaxOf({})).toBe(5)
    expect(engineBlurStrengthPctMaxOf(undefined)).toBe(5)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 3 })).toBe(5)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: Number.NaN })).toBe(5)
    expect(engineBlurStrengthPctMaxOf({ blurStrengthPctMax: 40 })).toBe(20)
  })
})

describe("as an engine is sent them", () => {
  it("the fill solid: as it is to an engine that lists it; without the fill (its default blur) to any other, never off", () => {
    const m: FaceMasking = { ...SOLID, target: "face", threshold: 0.4, faceMesh: true }
    expect(withFillSolidFor(m, NEW_ENGINE)).toBe(m)
    for (const cs of [undefined, {}, { maskFills: ["blur", "depth", "none"] as const }]) {
      expect(withFillSolidFor(m, cs)).toEqual({ mode: "always", target: "face", threshold: 0.4, faceMesh: true })
    }
    // The input is not changed.
    expect(m).toEqual({ ...SOLID, target: "face", threshold: 0.4, faceMesh: true })
  })

  it("a blur above what the engine takes goes as its heaviest, read or not; one within it as it is", () => {
    const heavy: FaceMasking = { mode: "always", fill: "blur", blurStrengthPct: 18 }
    expect(withBlurStrengthFor(heavy, NEW_ENGINE)).toBe(heavy)
    expect(withBlurStrengthFor(heavy, {})).toEqual({ ...heavy, blurStrengthPct: 5 })
    expect(withBlurStrengthFor(heavy, undefined)).toEqual({ ...heavy, blurStrengthPct: 5 })
    expect(withBlurStrengthFor(heavy, { blurStrengthPctMax: 12 })).toEqual({ ...heavy, blurStrengthPct: 12 })
    // A heavy blur kept under another fill is not read, but an older engine's schema would still refuse it.
    expect(withBlurStrengthFor({ ...SOLID, blurStrengthPct: 18 }, {})).toEqual({ ...SOLID, blurStrengthPct: 5 })
    expect(heavy).toEqual({ mode: "always", fill: "blur", blurStrengthPct: 18 })
  })

  it("absent = before: a setting without them is returned as it is, whatever the engine", () => {
    for (const s of [{ mode: "always" }, { mode: "always", fill: "depth" }, { mode: "auto", fill: "blur", blurStrengthPct: 5 }, FD, { mode: "off" }] as FaceMasking[]) {
      for (const cs of [undefined, {}, NEW_ENGINE]) {
        expect(withFillSolidFor(s, cs)).toBe(s)
        expect(withBlurStrengthFor(s, cs)).toBe(s)
      }
    }
  })
})
