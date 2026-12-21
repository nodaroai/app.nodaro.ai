/**
 * HappyWan Prime at 4K (decided 2026-12-19): the request the builder sends,
 * held to the provider's schema (docs: happywan/video-prime, "4K and HDR").
 *  - `resolution` gains `4K` (any 4K spelling), on Prime only;
 *  - `dynamic_range` `sdr` | `hdr`, sent at 4K only (every 4K run says its range);
 *  - `aspect_ratio` gains `UHD` and `DCI`, at 4K only and never beside a
 *    first or last frame (they render 16:9 there);
 *  - a Wave Prime Full edit keeps the adaptive edit shape at 4K.
 * Pure: no provider call.
 */
import { describe, it, expect } from "vitest"
import { buildWan3Request } from "../wan-3.js"
import { HAPPYWAN_PRIME_4K_SIZES, isFourKSource, isFourKSourceFor, OWN_4K_SHAPE_TOLERANCE, ownFourKSourceRule, SEEDANCE_EXTEND_4K_SOURCE_CODE, seedanceExtend4kSourceProblem, seedanceExtendOfferedResolutions } from "@nodaro/render-rules"

const PROMPT = "A slow aerial push-in over snow-capped peaks at sunrise."

describe("HappyWan Prime at 4K: the request", () => {
  it("sends the schema's 4K HDR example key for key", () => {
    const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: PROMPT, durationSec: 5, resolution: "4k", aspectRatio: "UHD", dynamicRange: "hdr" })
    expect(input).toEqual({ prompt: PROMPT, resolution: "4K", dynamic_range: "hdr", aspect_ratio: "UHD", duration: 5, audio: true })
  })

  it("a 4K run without HDR says sdr; every 4K spelling is 4K", () => {
    for (const resolution of ["4k", "4K", " 4K ", "2160p", "UHD"]) {
      const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution, aspectRatio: "16:9" })
      expect(input, resolution).toMatchObject({ resolution: "4K", dynamic_range: "sdr", aspect_ratio: "16:9" })
    }
  })

  it("DCI at 4K is sent as asked", () => {
    const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "DCI" })
    expect(input).toMatchObject({ resolution: "4K", aspect_ratio: "DCI" })
  })

  it("below 4K: no dynamic_range, and UHD / DCI render 16:9", () => {
    for (const ratio of ["UHD", "DCI"]) {
      const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "1080p", aspectRatio: ratio })
      expect(input, ratio).toMatchObject({ resolution: "1080P", aspect_ratio: "16:9" })
      expect(input.dynamic_range, ratio).toBeUndefined()
    }
    // No size named renders 720P.
    const none = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, aspectRatio: "UHD" }).input
    expect(none).toMatchObject({ resolution: "720P", aspect_ratio: "16:9" })
  })

  it("with a first or last frame, UHD / DCI render 16:9 even at 4K", () => {
    const first = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "UHD", firstFrameUrl: "https://x/first.png" }).input
    expect(first).toMatchObject({ first_frame_url: "https://x/first.png", resolution: "4K", aspect_ratio: "16:9" })
    const last = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "DCI", lastFrameUrl: "https://x/last.png" }).input
    expect(last).toMatchObject({ last_frame_url: "https://x/last.png", resolution: "4K", aspect_ratio: "16:9" })
    // A frame beside references goes in as a reference image: no frame is sent, so UHD stands.
    const refs = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "UHD", firstFrameUrl: "https://x/first.png", referenceImageUrls: ["https://x/ref.png"] }).input
    expect(refs.first_frame_url).toBeUndefined()
    expect(refs).toMatchObject({ aspect_ratio: "UHD", resolution: "4K" })
  })

  it("HappyWan itself has no 4K: a 4K request renders 720P, with no dynamic_range, and UHD is not its ratio", () => {
    const { input } = buildWan3Request({ modelKey: "happywan", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "UHD", dynamicRange: "hdr" })
    expect(input.resolution).toBe("720P")
    expect(input.dynamic_range).toBeUndefined()
    expect(input.aspect_ratio).not.toBe("UHD")
  })

  it("sends a Wave Prime edit at native 4K SDR and keeps lower sizes unchanged", () => {
    const SOURCE = "https://example.com/input-video.mp4"
    const native = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: -1, resolution: "4k", referenceVideoUrls: [SOURCE], referenceTaskType: "edit" })
    expect(native.input).toMatchObject({ reference_task_type: "edit", reference_video_urls: [SOURCE], resolution: "4K", dynamic_range: "sdr", aspect_ratio: "adaptive", duration: -1 })
    const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: -1, resolution: "1080p", referenceVideoUrls: [SOURCE], referenceTaskType: "edit" })
    expect(input).toMatchObject({ reference_task_type: "edit", resolution: "1080P", aspect_ratio: "adaptive", duration: -1 })
    expect(input.dynamic_range).toBeUndefined()
  })

  it("a 4K run with a reference video (not an edit) is sent at 4K", () => {
    const { input } = buildWan3Request({ modelKey: "happywan-prime", prompt: "p", durationSec: 8, resolution: "4k", aspectRatio: "16:9", referenceVideoUrls: ["https://x/r.mp4"] })
    expect(input).toMatchObject({ resolution: "4K", dynamic_range: "sdr", reference_task_type: "reference", reference_video_urls: ["https://x/r.mp4"] })
  })
})

describe("HappyWan Prime Extend at 4K: a 4K source only", () => {
  const HD = { width: 1920, height: 1080 }
  const UHD = { width: 3840, height: 2160 }

  it("refuses 4K on a known source under 4K, in any 4K spelling; a 4K source, or one of unknown size, passes", () => {
    for (const r of ["4k", "4K", "2160p", "UHD"]) {
      expect(seedanceExtend4kSourceProblem("happywan-prime-extend", r, HD), r).toMatch(/renders 4K only for a source that is already 4K/)
      expect(seedanceExtend4kSourceProblem("happywan-prime-extend", r, UHD), r).toBeUndefined()
      expect(seedanceExtend4kSourceProblem("happywan-prime-extend", r, undefined), r).toBeUndefined()
    }
    expect(seedanceExtend4kSourceProblem("happywan-prime-extend", "1080p", HD)).toBeUndefined()
    // HappyWan Extend has no 4K: a 4K spelling runs at 720p, nothing to refuse.
    expect(seedanceExtend4kSourceProblem("happywan-extend", "4k", HD)).toBeUndefined()
    expect(SEEDANCE_EXTEND_4K_SOURCE_CODE).toBe("extend_source_below_4k")
  })

  // Prime's own 4K clips at every ratio it renders (the provider's 4K size table)
  // are 4K sources, the 21:9 one (short side 1890) included (decided 2026-12-19);
  // the Seedance extends keep the short-side rule alone.
  it.each(HAPPYWAN_PRIME_4K_SIZES.map((s) => [s.ratio, s] as const))("Prime's own 4K %s clip is extended at 4K", (_ratio, size) => {
    expect(isFourKSourceFor("happywan-prime-extend", size)).toBe(true)
    expect(seedanceExtend4kSourceProblem("happywan-prime-extend", "4k", size)).toBeUndefined()
    expect(seedanceExtendOfferedResolutions("happywan-prime-extend", size)).toContain("4k")
  })

  it("the size table is the provider's, and only its 21:9 picture needed more than the short-side rule", () => {
    expect(HAPPYWAN_PRIME_4K_SIZES.map((s) => `${s.ratio} ${s.width}x${s.height}`)).toEqual([
      "16:9 3840x2160", "DCI 4096x2160", "4:3 3336x2502", "1:1 2880x2880", "3:4 2502x3336", "9:16 2160x3840", "21:9 4410x1890",
    ])
    expect(HAPPYWAN_PRIME_4K_SIZES.filter((s) => !isFourKSource(s)).map((s) => s.ratio)).toEqual(["21:9"])
  })

  it("not loosened for Seedance, nor below Prime's 4K pixel budget", () => {
    const wide = { width: 4410, height: 1890 }
    expect(seedanceExtend4kSourceProblem("seedance-2-5-extend", "4k", wide)).toMatch(/already 4K/)
    expect(isFourKSourceFor("seedance-2-5-extend", wide)).toBe(false)
    // Fewer pixels than Prime's smallest 4K picture (3840×2160): still refused on Prime.
    expect(seedanceExtend4kSourceProblem("happywan-prime-extend", "4k", { width: 4400, height: 1880 })).toMatch(/9:16 to 21:9.*3840×2160/)
    expect(seedanceExtend4kSourceProblem("happywan-prime-extend", "4k", { width: 2560, height: 1440 })).toBeDefined()
  })

  // A source as many pixels as 4K but in a shape Prime's 4K never renders is not
  // one of its 4K clips (decided 2026-12-19): refused like any source under 4K.
  it.each([
    [8000, 1040],
    [7680, 1080],
    [1040, 8000],
    [2160, 8000],
  ])("Prime refuses a %ix%i source at 4K: as many pixels as 4K, a shape its 4K never renders", (width, height) => {
    expect(width * height).toBeGreaterThanOrEqual(3840 * 2160)
    expect(isFourKSourceFor("happywan-prime-extend", { width, height })).toBe(false)
    expect(seedanceExtend4kSourceProblem("happywan-prime-extend", "4k", { width, height })).toMatch(new RegExp(`${width}×${height}`))
    expect(seedanceExtendOfferedResolutions("happywan-prime-extend", { width, height })).not.toContain("4k")
  })

  it("Prime's 4K shapes run from its 9:16 to its 21:9 picture, give or take 1%", () => {
    const rule = ownFourKSourceRule("happywan-prime-extend")!
    expect([rule.narrowest.ratio, rule.widest.ratio, `${rule.smallest.width}x${rule.smallest.height}`]).toEqual(["9:16", "21:9", "3840x2160"])
    expect(rule.minPixels).toBe(3840 * 2160)
    expect(OWN_4K_SHAPE_TOLERANCE).toBe(0.01)
    // Within the 1%: a coded size a few pixels off its own 21:9 / 9:16 picture.
    expect(isFourKSourceFor("happywan-prime-extend", { width: 4450, height: 1890 })).toBe(true)
    expect(isFourKSourceFor("happywan-prime-extend", { width: 2160, height: 3870 })).toBe(true)
    // Past it (each holds the 4K pixels; only its shape is out).
    expect(isFourKSourceFor("happywan-prime-extend", { width: 4500, height: 1890 })).toBe(false)
    expect(isFourKSourceFor("happywan-prime-extend", { width: 2160, height: 3900 })).toBe(false)
    // The Seedance extends have no 4K sizes of their own: the short-side rule alone, any shape.
    expect(ownFourKSourceRule("seedance-2-5-extend")).toBeUndefined()
    expect(isFourKSourceFor("seedance-2-5-extend", { width: 2160, height: 8000 })).toBe(true)
  })

  it("the menu offers 4K only for a 4K source (or one of unknown size)", () => {
    expect(seedanceExtendOfferedResolutions("happywan-prime-extend", HD)).toEqual(["480p", "720p", "1080p"])
    expect(seedanceExtendOfferedResolutions("happywan-prime-extend", UHD)).toEqual(["480p", "720p", "1080p", "4k"])
    expect(seedanceExtendOfferedResolutions("happywan-prime-extend", undefined)).toEqual(["480p", "720p", "1080p", "4k"])
    expect(seedanceExtendOfferedResolutions("happywan-extend", UHD)).toEqual(["480p", "720p", "1080p"])
  })
})
