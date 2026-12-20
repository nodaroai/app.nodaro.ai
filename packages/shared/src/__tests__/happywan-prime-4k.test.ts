import { describe, it, expect } from "vitest"
import {
  MODEL_CATALOG,
  normalizeModelInput,
  normalizeVideoRequestParams,
  videoAspectRatioThatRenders,
  videoEditResolutions,
} from "../model-catalog.js"
import { editResolutionProblem, normalizeWan3Resolution, VIDEO_NAMED_FRAME_CODE, videoHdrResolution, videoHdrResolutionProblem, videoNamedFrameProblem, videoNamedFrameRatios } from "../model-constants.js"
import { buildVideoCreditModelIdentifier, videoHdrAddonCreditId } from "../credit-identifiers.js"
import { seedanceExtendSentSecondWeight, seedanceExtendUnits } from "../seedance-extend-rate.js"
import { normalizeNodeModelParams } from "../normalize-node-params.js"

/**
 * HappyWan Prime at 4K (decided 2026-12-19): 4K on a new clip (Generate Video)
 * and on Extend Video's own entry, never in an edit; HDR at 4K only; the UHD
 * and DCI frames at 4K with no start or end frame, 16:9 otherwise. HappyWan
 * itself is unchanged.
 */
describe("HappyWan Prime at 4K: sizes", () => {
  it("the wire size: 4K in any 4K spelling on Prime; every other model keeps its own rule", () => {
    for (const r of ["4k", "4K", " 4K ", "2160p", "UHD"]) expect(normalizeWan3Resolution(r, "happywan-prime"), r).toBe("4K")
    for (const r of ["4k", "2160p"]) {
      expect(normalizeWan3Resolution(r, "happywan"), r).toBe("720P")
      expect(normalizeWan3Resolution(r, "wan-3-prime"), r).toBe("720P")
      expect(normalizeWan3Resolution(r), r).toBe("720P")
    }
    expect(normalizeWan3Resolution("1080p", "happywan-prime")).toBe("1080P")
  })

  it("the price id agrees with the wire size, in every spelling", () => {
    for (const r of ["4k", "4K", " 4K ", "2160p", "UHD"]) {
      expect(buildVideoCreditModelIdentifier("happywan-prime", 8, undefined, undefined, undefined, r, false), r).toBe("happywan-prime:8s:4k")
    }
    expect(buildVideoCreditModelIdentifier("happywan", 8, undefined, undefined, undefined, "4k", false)).toBe("happywan:8s:720p")
  })

  it("an edit never renders 4K: its sizes, and the refusal before anything is held", () => {
    expect(videoEditResolutions("happywan-prime")).toEqual(["480p", "720p", "1080p"])
    expect(videoEditResolutions("seedance-2-5")).toEqual(MODEL_CATALOG["seedance-2-5"]!.resolutions)
    for (const r of ["4k", "4K", "2160p"]) {
      expect(editResolutionProblem("happywan-prime", "edit", 1, r), r).toMatch(/does not edit a video at 4K/)
    }
    // Not an edit, no clip, or a size it edits at: no problem.
    expect(editResolutionProblem("happywan-prime", "reference", 1, "4k")).toBeUndefined()
    expect(editResolutionProblem("happywan-prime", "edit", 0, "4k")).toBeUndefined()
    expect(editResolutionProblem("happywan-prime", "edit", 1, "1080p")).toBeUndefined()
    expect(editResolutionProblem("happywan", "edit", 1, "4k")).toBeUndefined()
    expect(editResolutionProblem("seedance-2-5", "edit", 1, "4k")).toBeUndefined()
  })
})

describe("HappyWan Prime at 4K: HDR", () => {
  it("HDR at 4K only: its add-on id on the output seconds; refused below 4K", () => {
    expect(videoHdrResolution("happywan-prime", "4k", "hdr")).toBe("4k")
    expect(videoHdrAddonCreditId("happywan-prime", 8, "4K", "hdr")).toBe("happywan-prime-hdr:8s:4k")
    expect(videoHdrAddonCreditId("happywan-prime", -1, "4k", "hdr")).toBe("happywan-prime-hdr:45s:4k")
    expect(videoHdrAddonCreditId("happywan-prime", 8, "4k", "sdr")).toBeUndefined()
    expect(videoHdrResolutionProblem("happywan-prime", { resolution: "1080p", dynamicRange: "hdr" })).toMatchObject({ hdrResolutions: ["4k"] })
    expect(videoHdrResolutionProblem("happywan-prime", { resolution: "4k", dynamicRange: "hdr" })).toBeUndefined()
  })

  // Decided 2026-12-19: a write keeps the size and turns HDR off; only the person
  // turning HDR on moves the size up to 4K.
  it("at a write, HDR below 4K is turned off and the size kept, and the write says so", () => {
    for (const resolution of ["480p", "720p", "1080p"]) {
      const fitted = normalizeModelInput("happywan-prime", { resolution, dynamicRange: "hdr" })
      expect(fitted, resolution).toMatchObject({ resolution, dynamicRange: "sdr" })
      expect(fitted.adjustments, resolution).toEqual([expect.objectContaining({ field: "dynamicRange", from: "hdr", to: "sdr" })])
    }
    expect(normalizeModelInput("happywan-prime", { resolution: "4k", dynamicRange: "hdr" })).toMatchObject({ resolution: "4k", dynamicRange: "hdr", adjustments: [] })
  })

  it("a written Prime 1080p + HDR node: 1080p, HDR off, the adjustment reported", () => {
    const { nodes, adjustments } = normalizeNodeModelParams([{ id: "gv", type: "generate-video", data: { provider: "happywan-prime", resolution: "1080p", dynamicRange: "hdr" } }])
    expect(nodes[0]!.data).toMatchObject({ resolution: "1080p", dynamicRange: "sdr" })
    expect(adjustments).toEqual([expect.objectContaining({ nodeId: "gv", provider: "happywan-prime", field: "dynamicRange", from: "hdr", to: "sdr" })])
  })

  it("the person turning HDR on below 4K moves the size up to 4K", () => {
    expect(normalizeModelInput("happywan-prime", { resolution: "1080p", dynamicRange: "hdr" }, { hdrRaisesSize: true })).toMatchObject({ resolution: "4k", dynamicRange: "hdr" })
  })
})

describe("HappyWan Prime at 4K: the UHD and DCI frames", () => {
  it("render as asked at 4K with no frame; 16:9 at another size, with a frame, or on no size named", () => {
    for (const ratio of ["UHD", "DCI"]) {
      expect(videoAspectRatioThatRenders("happywan-prime", ratio, { resolution: "4k", framed: false }), ratio).toBe(ratio)
      expect(videoAspectRatioThatRenders("happywan-prime", ratio, { resolution: "2160p", framed: false }), ratio).toBe(ratio)
      expect(videoAspectRatioThatRenders("happywan-prime", ratio, { resolution: "4k", framed: true }), ratio).toBe("16:9")
      expect(videoAspectRatioThatRenders("happywan-prime", ratio, { resolution: "1080p", framed: false }), ratio).toBe("16:9")
      expect(videoAspectRatioThatRenders("happywan-prime", ratio, { resolution: undefined, framed: false }), ratio).toBe("16:9")
    }
    // Every other ratio, and every other model, as asked.
    expect(videoAspectRatioThatRenders("happywan-prime", "9:16", { resolution: "1080p", framed: true })).toBe("9:16")
    expect(videoAspectRatioThatRenders("seedance-2-5", "UHD", { resolution: "4k", framed: false })).toBe("UHD")
  })

  it("the write boundary and the route's params say the move", () => {
    const atWrite = normalizeModelInput("happywan-prime", { aspectRatio: "DCI", resolution: "1080p" })
    expect(atWrite.aspectRatio).toBe("16:9")
    expect(atWrite.adjustments).toEqual(expect.arrayContaining([expect.objectContaining({ field: "aspectRatio", from: "DCI", to: "16:9" })]))
    expect(normalizeModelInput("happywan-prime", { aspectRatio: "UHD", resolution: "4k" }, { framed: true }).aspectRatio).toBe("16:9")
    expect(normalizeModelInput("happywan-prime", { aspectRatio: "UHD", resolution: "4k" }).aspectRatio).toBe("UHD")
    expect(normalizeVideoRequestParams("happywan-prime", { aspectRatio: "UHD", resolution: "720p" }).aspectRatio).toBe("16:9")
    expect(normalizeVideoRequestParams("happywan-prime", { aspectRatio: "UHD", resolution: "4k" }).aspectRatio).toBe("UHD")
  })

  it("a node written straight into workflow JSON shows the ratio it runs at", () => {
    const { nodes, adjustments } = normalizeNodeModelParams([{ id: "gv", type: "generate-video", data: { provider: "happywan-prime", aspectRatio: "UHD", resolution: "1080p" } }])
    expect((nodes[0]!.data as Record<string, unknown>).aspectRatio).toBe("16:9")
    expect(adjustments).toEqual(expect.arrayContaining([expect.objectContaining({ field: "aspectRatio", from: "UHD", to: "16:9" })]))
  })

  it("HappyWan takes neither", () => {
    expect(MODEL_CATALOG["happywan"]!.aspectRatios).not.toContain("UHD")
    expect(MODEL_CATALOG["happywan"]!.limitedAspectRatios).toBeUndefined()
  })
})

describe("HappyWan Prime Extend at 4K: a second sent counts 0.608 of one added", () => {
  it("the weight at 4K, and 0.6 at every other size", () => {
    expect(seedanceExtendSentSecondWeight("happywan-prime-extend", "4k")).toBe(0.608)
    for (const r of ["480p", "720p", "1080p", undefined]) expect(seedanceExtendSentSecondWeight("happywan-prime-extend", r), String(r)).toBe(0.6)
    expect(seedanceExtendSentSecondWeight("happywan-extend", "4k")).toBe(1)
  })

  it("the units of the default 4K run: (10 × 0.608 + 5) ÷ 2 = 5.54", () => {
    expect(seedanceExtendUnits(10, 5, "happywan-prime-extend", "4k")).toBe(5.54)
    expect(seedanceExtendUnits(10, 5, "happywan-prime-extend", "720p")).toBe(5.5)
  })
})

// Decided 2026-12-19: UHD and DCI name a frame, not a shape. Asked of a model
// that does not list them they are refused, never moved to another ratio.
describe("a named 4K frame on another model", () => {
  it("the named frames are read off the catalog: Prime's UHD and DCI", () => {
    expect([...videoNamedFrameRatios()].sort()).toEqual(["dci", "uhd"])
  })

  it("Prime takes both; every model that does not list them is refused with a clear sentence", () => {
    expect(videoNamedFrameProblem("happywan-prime", "UHD")).toBeUndefined()
    expect(videoNamedFrameProblem("happywan-prime", "DCI")).toBeUndefined()
    const kling = videoNamedFrameProblem("kling-4", "UHD", { nothingCharged: true })
    expect(kling?.code).toBe(VIDEO_NAMED_FRAME_CODE)
    expect(kling?.message).toBe(`Kling 4.0 does not render the UHD frame (a 4K frame only some models render). Choose one of its aspect ratios: ${MODEL_CATALOG["kling-4"]!.aspectRatios!.join(", ")}. Nothing was charged.`)
    // A model with no ratio list (Hailuo 2.3) is refused too, never sent the frame.
    expect(MODEL_CATALOG["hailuo-2.3"]!.aspectRatios).toBeUndefined()
    expect(videoNamedFrameProblem("hailuo-2.3", "DCI")?.message).toMatch(/does not render the DCI frame.*Leave the aspect ratio out, or name a ratio such as 16:9\.$/)
    // Any spelling of the frame; HappyWan itself does not list them.
    expect(videoNamedFrameProblem("happywan", "uhd")?.code).toBe(VIDEO_NAMED_FRAME_CODE)
  })

  it("a W:H ratio a model does not list is never refused here (it snaps to the nearest, as before)", () => {
    expect(videoNamedFrameProblem("kling-4", "21:9")).toBeUndefined()
    expect(videoNamedFrameProblem("kling-4", "adaptive")).toBeUndefined()
    expect(videoNamedFrameProblem("kling-4", undefined)).toBeUndefined()
    expect(videoNamedFrameProblem("kling-4", 16)).toBeUndefined()
  })
})
