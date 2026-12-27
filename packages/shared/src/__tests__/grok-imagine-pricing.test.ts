import { describe, it, expect } from "vitest"
import { GROK_IMAGINE_RESOLUTIONS, MODEL_CATALOG, normalizeVideoRequestParams } from "../model-catalog.js"
import { PRICING_DEFAULT_RESOLUTION, grokImagineResolution } from "../model-constants.js"
import {
  buildVideoCreditModelIdentifier,
  pricedVideoSelection,
  videoGenerationCreditId,
} from "../credit-identifiers.js"
import { freeVideoResolutionLock } from "../free-video-limits.js"
import { generateVideoQuoteLane } from "../video-quote-lane.js"

/**
 * Grok Imagine (`grok` from text, `grok-i2v` from an image) is priced by the
 * length it renders (6 or 10 s) and its size. A run that names no size renders
 * its mode's default and pays for that: 720p from text, 480p from an image.
 * The runner sends what `grokImagineResolution` returns and the price reads the
 * same function, so the two cannot part.
 */
const ROWS: Record<string, number> = {
  "grok-i2v:6s:480p": 40,
  "grok-i2v:6s:720p": 70,
  "grok-i2v:6s:1080p": 120,
  "grok-i2v:10s:480p": 60,
  "grok-i2v:10s:720p": 120,
  "grok-i2v:10s:1080p": 200,
}

/** Each mode with the id its run goes out under. */
const MODES = [
  { mode: "text-to-video", ranAs: "grok", unnamed: "720p" },
  { mode: "image-to-video", ranAs: "grok-i2v", unnamed: "480p" },
] as const

describe("the Grok Imagine price rows", () => {
  it("one row per length and size, and the bare id at the default image render (6 s 480p)", () => {
    const rows = Object.fromEntries(MODEL_CATALOG["grok-i2v"]!.pricing.map((r) => [r.identifier, r.credits]))
    expect(rows).toEqual({ "grok-i2v": 40, ...ROWS })
  })

  it.each(MODES)("$mode: every length and size is priced on its own row", ({ mode, ranAs }) => {
    const priced: string[] = []
    for (const seconds of [6, 10]) {
      for (const size of GROK_IMAGINE_RESOLUTIONS) {
        const id = buildVideoCreditModelIdentifier(ranAs, seconds, undefined, mode, undefined, size)
        expect(id).toBe(`grok-i2v:${seconds}s:${size}`)
        priced.push(id)
      }
    }
    expect(priced.sort()).toEqual(Object.keys(ROWS).sort())
  })

  it.each(MODES)("$mode: sound moves no price, Grok Imagine has no sound switch", ({ mode, ranAs }) => {
    for (const on of [true, false]) {
      expect(buildVideoCreditModelIdentifier(ranAs, 6, { sound: on, generateAudio: on }, mode, undefined, "720p")).toBe("grok-i2v:6s:720p")
    }
  })
})

describe("a run that names no size", () => {
  it.each(MODES)("$mode renders and pays $unnamed", ({ mode, ranAs, unnamed }) => {
    for (const blank of [undefined, "", "  "]) {
      expect(grokImagineResolution(mode, blank)).toBe(unnamed)
      expect(buildVideoCreditModelIdentifier(ranAs, 10, undefined, mode, undefined, blank)).toBe(`grok-i2v:10s:${unnamed}`)
    }
    // The size the routes and a workflow run fill in, store and send.
    expect(PRICING_DEFAULT_RESOLUTION[ranAs]).toBe(unnamed)
    expect(pricedVideoSelection({ provider: ranAs }).resolution).toBe(unnamed)
  })

  it.each(MODES)("$mode: no length is the 6 s clip, and a length it does not offer is the nearest one", ({ mode, ranAs }) => {
    const seconds = (asked?: number | string) => /:(\d+)s:/.exec(buildVideoCreditModelIdentifier(ranAs, asked, undefined, mode))![1]
    expect([undefined, 0, 5, 6, 8, "8"].map(seconds)).toEqual(["6", "6", "6", "6", "6", "6"])
    expect([9, 10, "10", 15, 30].map(seconds)).toEqual(["10", "10", "10", "10", "10"])
  })
})

describe("a size the run cannot render as asked", () => {
  it("lands on one it renders: up to 1080p from text, up to 720p from an image, in any spelling", () => {
    const text = (resolution: string) => normalizeVideoRequestParams("grok", { resolution }).resolution
    const image = (resolution: string) => normalizeVideoRequestParams("grok-i2v", { resolution }).resolution
    expect(["480P", "720p", "1080P", "4k", "360p"].map(text)).toEqual(["480p", "720p", "1080p", "1080p", "480p"])
    expect(["480P", "720p", "1080P", "4k", "360p"].map(image)).toEqual(["480p", "720p", "720p", "720p", "480p"])
  })

  it.each(MODES)("$mode: the quote is the row of the size that is then sent, whichever Grok id names the run", ({ mode, ranAs, unnamed }) => {
    for (const provider of ["grok", "grok-i2v"]) {
      const quote = (resolution?: string) => videoGenerationCreditId({ provider, duration: 6, nodeType: mode, resolution })
      expect(quote(), provider).toBe(`grok-i2v:6s:${unnamed}`)
      for (const asked of ["480p", "720P", "1080p", "4k"]) {
        const sent = grokImagineResolution(mode, normalizeVideoRequestParams(ranAs, { resolution: asked }).resolution)
        expect(quote(asked), `${provider} ${asked}`).toBe(`grok-i2v:6s:${sent}`)
      }
    }
  })
})

describe("a Grok Imagine node is quoted in the lane its wires run", () => {
  const STARTS = ["frame", "images", "text"] as const

  it("any picture wired is an image run; none is a text run", () => {
    for (const provider of ["grok", "grok-i2v"]) {
      expect(STARTS.map((start) => generateVideoQuoteLane(provider, start)), provider).toEqual(["image-to-video", "image-to-video", "text-to-video"])
    }
  })

  it("wiring that is not known is quoted as text, the dearer default, so a quote never falls below the charge", () => {
    expect(generateVideoQuoteLane("grok-i2v", undefined)).toBe("text-to-video")
    expect(ROWS["grok-i2v:6s:720p"]!).toBeGreaterThan(ROWS["grok-i2v:6s:480p"]!)
  })
})

describe("a free-plan run that names no size is judged by the size it renders", () => {
  it("480p from an image is the lowest size and open; 720p from text is above it and locked", () => {
    const limits = { enabled: true, maxSeconds: 10 }
    expect(freeVideoResolutionLock("grok-i2v", undefined, limits)).toBeNull()
    expect(freeVideoResolutionLock("grok", undefined, limits)).toMatchObject({ kind: "resolution", lowest: "480p" })
    expect(freeVideoResolutionLock("grok", "480p", limits)).toBeNull()
  })
})
