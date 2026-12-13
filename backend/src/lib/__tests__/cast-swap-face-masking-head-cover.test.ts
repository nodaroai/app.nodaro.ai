/**
 * The Precise setting's wide head cover (`faceMasking.headCover`, decided 2026-12-13): the schemas that take it
 * (the Precise setting alone, with target "head" and a blur or solid fill), what an engine is sent, and how each
 * platform build reads the row (a build from before reads past the key and keeps the rest of the entry).
 */
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { CAST_SWAP_HEAD_COVERS } from "@nodaro/render-rules"
import {
  HEAD_COVER_NEEDS_HEAD_AND_COVERING_FILL,
  engineCoversHeadsWide,
  faceMaskingMotionSchema,
  faceMaskingSchema,
  faceMaskingWithMarksSchema,
  headCoverCarried,
  withFillSolidFor,
  withHeadCoverFor,
  type FaceMasking,
} from "../cast-swap-face-masking.js"
import { parseByEngine } from "../nodaro-motion-engine-keys.js"
import { parseNodaroMotionMasking } from "../nodaro-motion-masking.js"

const WIDE: FaceMasking = { mode: "always", fill: "solid", headCover: "wide" }
const ENGINE = { headCovers: ["wide"] as const }

describe("the wide head cover: the schemas", () => {
  it("one value, wide", () => {
    expect([...CAST_SWAP_HEAD_COVERS]).toEqual(["wide"])
  })

  it("the Precise setting takes it with target head (or none) and the blur (or none) or solid fill, in any mode", () => {
    for (const mode of ["always", "auto", "off"] as const) {
      for (const extra of [{}, { target: "head" as const }, { fill: "blur" as const }, { fill: "solid" as const }, { target: "head" as const, fill: "solid" as const, blurStrengthPct: 12 }]) {
        const m = { mode, ...extra, headCover: "wide" as const }
        expect(faceMaskingSchema.parse(m), JSON.stringify(m)).toEqual(m)
      }
    }
  })

  it("refuses it on a depth fill (its relief would draw the covered hair), with no fill to cover, and on a face or a whole person", () => {
    for (const extra of [
      { fill: "depth" as const },
      { fill: "none" as const, faceMesh: true },
      { target: "face" as const },
      { target: "body" as const },
      { target: "face" as const, fill: "solid" as const },
    ]) {
      const res = faceMaskingSchema.safeParse({ mode: "always", ...extra, headCover: "wide" })
      expect(res.success, JSON.stringify(extra)).toBe(false)
      const issue = res.error!.issues.find((i) => i.path[0] === "headCover")
      expect(issue, JSON.stringify(extra)).toBeDefined()
      expect((issue as { params?: { code?: string } }).params?.code).toBe(HEAD_COVER_NEEDS_HEAD_AND_COVERING_FILL)
    }
  })

  it("refuses any other value", () => {
    for (const v of ["narrow", "WIDE", true, 1, null]) expect(faceMaskingSchema.safeParse({ mode: "always", headCover: v }).success, JSON.stringify(v)).toBe(false)
  })

  it("the Motion setting and a trend's never take it (strict: refused, never kept)", () => {
    expect(faceMaskingMotionSchema.safeParse({ mode: "always", headCover: "wide" }).success).toBe(false)
    expect(faceMaskingWithMarksSchema.safeParse({ mode: "always", headCover: "wide" }).success).toBe(false)
  })
})

describe("the wide head cover: what is sent", () => {
  it("headCoverCarried: the key at all, whatever the mode", () => {
    expect(headCoverCarried(WIDE)).toBe(true)
    const off: FaceMasking = { mode: "off", headCover: "wide" }
    const none: FaceMasking = { mode: "always", fill: "solid" }
    expect(headCoverCarried(off)).toBe(true)
    expect(headCoverCarried(none)).toBe(false)
    expect(headCoverCarried(undefined)).toBe(false)
  })

  it("engineCoversHeadsWide: an engine that lists it; one from before (or an empty list) does not", () => {
    expect(engineCoversHeadsWide(ENGINE)).toBe(true)
    expect(engineCoversHeadsWide({ headCovers: [] })).toBe(false)
    expect(engineCoversHeadsWide({})).toBe(false)
    expect(engineCoversHeadsWide(undefined)).toBe(false)
  })

  it("withHeadCoverFor: the key only to an engine that covers wide; to any other no key, so every head as found (never no masking)", () => {
    expect(withHeadCoverFor(WIDE, ENGINE)).toBe(WIDE)
    for (const cs of [undefined, {}, { headCovers: [] as const }]) expect(withHeadCoverFor(WIDE, cs), JSON.stringify(cs)).toEqual({ mode: "always", fill: "solid" })
    const plain: FaceMasking = { mode: "always", fill: "blur" }
    expect(withHeadCoverFor(plain, undefined)).toBe(plain)
    // A new object: the stored setting is never changed.
    const stored: FaceMasking = { mode: "auto", headCover: "wide" }
    withHeadCoverFor(stored, undefined)
    expect(stored).toEqual({ mode: "auto", headCover: "wide" })
  })

  it("an engine without the solid fill: the fill goes (its default blur), the cover stays (blur is a covering fill)", () => {
    expect(withHeadCoverFor(withFillSolidFor(WIDE, {}), ENGINE)).toEqual({ mode: "always", headCover: "wide" })
  })
})

describe("the wide head cover: the row as each platform reads it", () => {
  it("this build: the key read with the entry", () => {
    expect(parseNodaroMotionMasking({ "nodaro-prism": WIDE }, () => undefined)).toEqual({ "nodaro-prism": WIDE })
  })

  // The Precise schema of a build from before the key (strict, as every Precise schema is).
  const before = z.strictObject({
    mode: z.enum(["off", "always", "auto"]),
    fill: z.enum(["blur", "depth", "none", "solid"]).optional(),
    target: z.enum(["face", "head", "body"]).optional(),
  })

  it("a build from before reads past it, the rest of the entry read: its runs cover every head as found, never unmasked", () => {
    const warned: string[] = []
    const read = parseByEngine({ "nodaro-prism": { mode: "always", fill: "solid", headCover: "wide" } }, "nodaro_motion_masking", before, (msg) => warned.push(msg))
    expect(read).toEqual({ "nodaro-prism": { mode: "always", fill: "solid" } })
    expect(warned).toEqual(['[nodaro_motion_masking] unknown keys of "nodaro-prism" ignored: headCover'])
  })
})
