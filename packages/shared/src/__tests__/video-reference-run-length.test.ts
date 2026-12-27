import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "../model-catalog"
import {
  VIDEO_REF_LIMITS_BY_PROVIDER,
  pricedOutputDurationSec,
  videoReferenceRunDurationSec,
  videoReferenceRunIgnoresLoneEndFrame,
  videoRunDurationSec,
  videoRunReferenceInputsOf,
  videoRunSendsAsReferences,
  videoRunDeclaresReferenceMode,
  VIDEO_REFERENCE_GENERATION_TYPE,
  videoReferenceRunLengthSec,
  videoProviderFoldsLoneEndFrame,
  videoProviderTakesLoneEndFrame,
  videoProviderRefsReplaceStartFrame,
  videoProviderTakesReferenceDelivery,
} from "../model-constants"
import { buildVideoCreditModelIdentifier } from "../credit-identifiers"
import { FREE_VIDEO_LIMITS_DEFAULTS, freeVideoDurationLock, freeVideoLock } from "../free-video-limits"
import { estimateLoopTrimAddonCredits } from "../credit-estimators"

/**
 * A run that carries reference pictures renders at one length on some models,
 * whatever length is asked: the catalog states it (`referenceRunDurationSec`),
 * the runner sends it and every client reads it. This file holds the
 * declaration honest: where it may stand, and that it never moves a price.
 */
const DECLARING = Object.values(MODEL_CATALOG).filter((m) => m.referenceRunDurationSec !== undefined)

describe("a video model's reference-run length (catalog `referenceRunDurationSec`)", () => {
  it("is declared on VEO 3.1 Lite at 8 seconds, and on no other model", () => {
    expect(DECLARING.map((m) => [m.id, m.referenceRunDurationSec])).toEqual([["veo3_lite", 8]])
  })

  it.each(DECLARING.map((m) => [m.id, m] as const))("%s: a video model that takes reference pictures, at a length it offers", (_id, m) => {
    expect(m.kind).toBe("video")
    expect(m.durations).toContain(m.referenceRunDurationSec)
    expect(VIDEO_REF_LIMITS_BY_PROVIDER[m.id]?.images ?? 0).toBeGreaterThan(0)
    expect(m.features).toContain("reference-image")
  })

  // The run is sent at the declared length and charged as asked: that is only
  // honest while the price does not depend on the length. A model priced by
  // length that grows the rule needs its price decided first.
  it.each(DECLARING.map((m) => [m.id, m] as const))("%s: the price does not depend on the length, in either mode and at every resolution", (_id, m) => {
    for (const nodeType of ["image-to-video", "text-to-video"] as const) {
      for (const resolution of [undefined, ...(m.resolutions ?? [])]) {
        const ids = new Set((m.durations ?? []).map((d) => buildVideoCreditModelIdentifier(m.id, d, undefined, nodeType, undefined, resolution)))
        expect([...ids], `${m.id} ${nodeType} ${resolution ?? "unset"}`).toHaveLength(1)
      }
    }
    for (const row of m.pricing) expect(row.identifier).not.toMatch(/:\d+s?(:|$)/)
  })

  it("the reader answers the declared length, for a retired id as the model it runs as, and nothing elsewhere", () => {
    expect(videoReferenceRunDurationSec("veo3_lite")).toBe(8)
    expect(videoReferenceRunDurationSec("veo3.1")).toBe(8)
    expect(videoReferenceRunDurationSec("veo3")).toBe(8)
    expect(videoReferenceRunDurationSec("seedance-2-5")).toBeUndefined()
    expect(videoReferenceRunDurationSec("kling-3-omni")).toBeUndefined()
    expect(videoReferenceRunDurationSec(undefined)).toBeUndefined()
    expect(videoReferenceRunDurationSec("toString")).toBeUndefined()
  })

  it("a run's length: the declared one with reference pictures, the requested one without", () => {
    expect(videoRunDurationSec("veo3_lite", 4, { referenceImageCount: 1 })).toBe(8)
    expect(videoRunDurationSec("veo3_lite", 6, { referenceImageCount: 3 })).toBe(8)
    expect(videoRunDurationSec("veo3_lite", undefined, { referenceImageCount: 1 })).toBe(8)
    expect(videoRunDurationSec("veo3_lite", 4, { referenceImageCount: 0 })).toBe(4)
    expect(videoRunDurationSec("veo3_lite", 5, { referenceImageCount: 0 })).toBe(pricedOutputDurationSec("veo3_lite", 5))
    // A model that declares none renders the requested length either way.
    expect(videoRunDurationSec("seedance-2-5", 5, { referenceImageCount: 2 })).toBe(pricedOutputDurationSec("seedance-2-5", 5))
  })
})

describe("an end frame beside reference pictures with no start frame (catalog `referenceRunIgnoresLoneEndFrame`)", () => {
  const ignoring = Object.values(MODEL_CATALOG).filter((m) => m.referenceRunIgnoresLoneEndFrame === true)

  it("is declared on VEO 3.1 Lite, and on no other model", () => {
    expect(ignoring.map((m) => m.id)).toEqual(["veo3_lite"])
    expect(videoReferenceRunIgnoresLoneEndFrame("veo3_lite")).toBe(true)
    expect(videoReferenceRunIgnoresLoneEndFrame("veo3.1")).toBe(true)
    expect(videoReferenceRunIgnoresLoneEndFrame("seedance-2-5")).toBe(false)
    expect(videoReferenceRunIgnoresLoneEndFrame(undefined)).toBe(false)
  })

  // The declaration can only be true where the pictures stand in for the start
  // frame and the model neither takes nor folds a lone end frame.
  it.each(ignoring.map((m) => [m.id] as const))("%s: its pictures replace the start frame, and it neither takes nor folds a lone end frame", (id) => {
    expect(videoProviderRefsReplaceStartFrame(id)).toBe(true)
    expect(videoProviderTakesLoneEndFrame(id)).toBe(false)
    expect(videoProviderFoldsLoneEndFrame(id)).toBe(false)
  })
})

describe("whether a request is sent as a reference run (the runner's rule)", () => {
  const REF = "REFERENCE_2_VIDEO"
  it.each([
    // lane, generationType, hasStartFrame, pictures → sent as references
    ["image-to-video", undefined, false, 1, true],   // pictures alone: the route declares it
    ["image-to-video", undefined, true, 1, true],    // a start frame beside pictures
    ["image-to-video", "FIRST_AND_LAST_FRAMES_2_VIDEO", true, 1, true],
    ["image-to-video", REF, true, 0, true],          // declared: the frames go as references
    ["image-to-video", REF, false, 2, true],
    ["image-to-video", undefined, true, 0, false],   // a plain start frame
    ["image-to-video", "FIRST_AND_LAST_FRAMES_2_VIDEO", true, 0, false],
    // Pictures and no start frame under another named mode: there is no frame to send, the pictures are the run.
    ["image-to-video", "TEXT_2_VIDEO", false, 1, true],
    ["image-to-video", "FIRST_AND_LAST_FRAMES_2_VIDEO", false, 1, true],
    ["image-to-video", "TEXT_2_VIDEO", false, 0, false],
    ["text-to-video", undefined, false, 1, true],
    ["text-to-video", undefined, false, 0, false],
    ["text-to-video", REF, false, 0, false],         // the text lane reads its pictures alone
  ] as const)("%s, generationType %s, start frame %s, %i picture(s) → %s", (lane, generationType, hasStartFrame, referenceImageCount, expected) => {
    const run = { lane, generationType, hasStartFrame, referenceImageCount }
    expect(videoRunSendsAsReferences(run)).toBe(expected)
    expect(videoReferenceRunLengthSec("veo3_lite", run)).toBe(expected ? 8 : undefined)
    expect(videoRunDurationSec("veo3_lite", 4, run)).toBe(expected ? 8 : 4)
    // A model that declares no such length renders what is asked either way.
    expect(videoReferenceRunLengthSec("seedance-2-5", run)).toBeUndefined()
  })

  // Delivery = Reference moves the frames into the reference pictures before the run.
  it.each([
    // lane, start frame, end frame, delivery → sent as references
    ["image-to-video", true, false, "reference", true],
    ["image-to-video", true, true, "reference", true],
    ["image-to-video", false, true, "reference", true],
    ["image-to-video", false, false, "reference", false],  // no frame to deliver
    ["image-to-video", true, false, "frame", false],
    ["image-to-video", true, true, "auto", false],
    ["image-to-video", true, false, undefined, false],
    ["text-to-video", true, false, "reference", false],    // the text lane reads its pictures alone
  ] as const)("%s, start frame %s, end frame %s, delivery %s, no pictures → %s", (lane, hasStartFrame, hasEndFrame, frameDelivery, expected) => {
    const run = { lane, hasStartFrame, hasEndFrame, frameDelivery, referenceImageCount: 0 }
    expect(videoRunSendsAsReferences(run)).toBe(expected)
    expect(videoRunDurationSec("veo3_lite", 4, run)).toBe(expected ? 8 : 4)
    expect(freeVideoDurationLock("veo3_lite", 4, FREE_VIDEO_LIMITS_DEFAULTS, run) !== null).toBe(expected)
  })

  // The delivery rule names no model. It is exact wherever it moves a length:
  // every model that renders a reference run at one length takes that delivery.
  it("every model with a reference-run length takes a reference delivery", () => {
    for (const m of DECLARING) expect(videoProviderTakesReferenceDelivery(m.id), m.id).toBe(true)
  })

  it("reads a request body, node payload or job data", () => {
    expect(videoRunReferenceInputsOf({ referenceImageUrls: ["https://a/1.png", "", "  "], imageUrl: "https://a/s.png", generationType: REF })).toEqual({
      lane: "image-to-video", referenceImageCount: 1, generationType: REF, hasStartFrame: true,
    })
    expect(videoRunReferenceInputsOf({ duration: 4 }, "text-to-video")).toEqual({ lane: "text-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: false })
    expect(videoRunReferenceInputsOf(undefined).referenceImageCount).toBe(0)
    expect(videoRunReferenceInputsOf({ imageUrl: "https://a/s.png", endFrameUrl: "https://a/e.png", frameDelivery: "reference" })).toEqual({
      lane: "image-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: true, hasEndFrame: true, frameDelivery: "reference",
    })
    // Another delivery is not named: only the one that moves a length is read.
    expect(videoRunReferenceInputsOf({ imageUrl: "https://a/s.png", endFrameUrl: " ", frameDelivery: "auto" })).toEqual({
      lane: "image-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: true,
    })
  })
})

describe("whether a run's request declares reference mode (the one rule every builder takes)", () => {
  it.each([
    // start frame, pictures, reference video, asks for the mode → declares it
    [false, 0, false, false, false],  // nothing wired
    [true, 0, false, false, false],   // a plain start frame
    [false, 1, false, false, true],   // pictures alone
    [false, 3, false, false, true],
    [true, 1, false, false, false],   // a start frame beside pictures: the runner seats the frame
    [true, 3, false, false, false],
    [true, 2, true, false, false],
    [false, 0, true, false, true],    // a reference video alone
    [true, 0, true, false, true],
    [true, 0, false, true, true],     // the run's own choice of reference mode
    [true, 2, false, true, true],
    [false, 0, false, true, true],
  ] as const)("start frame %s, %i picture(s), reference video %s, asks for the mode %s → %s", (hasStartFrame, referenceImageCount, hasReferenceVideo, asksForReferenceMode, expected) => {
    expect(videoRunDeclaresReferenceMode({ hasStartFrame, referenceImageCount, hasReferenceVideo, asksForReferenceMode })).toBe(expected)
  })

  // The answer never moves the length: with pictures the run is a reference
  // run either way, so what is counted before the run is what is sent.
  it.each([[false, 1], [true, 1], [true, 3]] as const)("start frame %s with %i picture(s) is a reference run whichever way it is declared", (hasStartFrame, referenceImageCount) => {
    const declared = videoRunDeclaresReferenceMode({ hasStartFrame, referenceImageCount })
    const run = { lane: "image-to-video" as const, hasStartFrame, referenceImageCount, generationType: declared ? VIDEO_REFERENCE_GENERATION_TYPE : undefined }
    expect(videoRunSendsAsReferences(run)).toBe(true)
    expect(videoRunDurationSec("veo3_lite", 4, run)).toBe(8)
  })
})

describe("the rules that count a run's seconds read the length a reference run delivers", () => {
  const limits = FREE_VIDEO_LIMITS_DEFAULTS // on, at most 4 seconds
  const reference = { referenceImageCount: 1 }
  const plain = { referenceImageCount: 0 }

  it("free credits: a reference run on VEO 3.1 Lite is judged on its 8 seconds, at every length asked", () => {
    for (const asked of [4, 6, 8, undefined]) {
      expect(freeVideoDurationLock("veo3_lite", asked, limits, reference)).toEqual({ kind: "duration", label: "VEO 3.1 Lite", max: 4 })
    }
    expect(freeVideoLock({ provider: "veo3_lite", duration: 4, resolution: "720p", referenceRun: reference }, limits)).toEqual({ kind: "duration", label: "VEO 3.1 Lite", max: 4 })
    // A limit that allows 8 seconds allows the run.
    expect(freeVideoDurationLock("veo3_lite", 4, { enabled: true, maxSeconds: 8 }, reference)).toBeNull()
  })

  it("free credits: without references nothing changes", () => {
    expect(freeVideoDurationLock("veo3_lite", 4, limits)).toBeNull()
    expect(freeVideoDurationLock("veo3_lite", 4, limits, plain)).toBeNull()
    expect(freeVideoLock({ provider: "veo3_lite", duration: 4, resolution: "720p", referenceRun: plain }, limits)).toBeNull()
    expect(freeVideoLock({ provider: "veo3_lite", duration: 4, resolution: "720p" }, limits)).toBeNull()
    expect(freeVideoDurationLock("veo3_lite", 6, limits, plain)).toEqual({ kind: "duration", label: "VEO 3.1 Lite", max: 4 })
  })

  it("free credits: references on a model that renders the asked length change nothing", () => {
    const entry = Object.values(MODEL_CATALOG).find((m) => m.kind === "video" && m.referenceRunDurationSec === undefined && (m.durations ?? []).includes(4) && freeVideoDurationLock(m.id, 4, limits) === null)!
    expect(entry).toBeDefined()
    expect(freeVideoDurationLock(entry.id, 4, limits, reference)).toBeNull()
  })

  it("Loop Trim add-on: a reference run asked at 4 seconds is sized on 8 (one more 5-second unit)", () => {
    const trim = { enabled: true, framesToTest: 16 }
    const asked = estimateLoopTrimAddonCredits(trim, videoRunDurationSec("veo3_lite", 4, plain))
    const delivered = estimateLoopTrimAddonCredits(trim, videoRunDurationSec("veo3_lite", 4, reference))
    expect(asked).toBe(20)
    expect(delivered).toBe(30)
    // Asked at 8 seconds, or with no references, the figure is the one it always was.
    expect(estimateLoopTrimAddonCredits(trim, videoRunDurationSec("veo3_lite", 8, reference))).toBe(30)
    expect(estimateLoopTrimAddonCredits(trim, videoRunDurationSec("veo3_lite", 6, plain))).toBe(30)
  })
})
