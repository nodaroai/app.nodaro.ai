import { describe, expect, it } from "vitest"
import { getAspectRatiosForVideoRun, SEEDANCE_2_VIDEO_RATIOS, videoRunAspectRatioShown } from "../model-options"
import { wiredVideoSendsPicture } from "@/lib/video-start-frame-only"

/**
 * Seedance 2.6 and 2.6 Flash render "Adaptive" in the shape of a picture the
 * run sends (a start or end frame, or a reference image) and a run with none
 * at 16:9, so the editor offers "Adaptive" only with a picture wired and shows
 * 16:9 without one (decided 2026-12-21). The value the node holds is never
 * rewritten; Seedance 2.5 and every other model are unchanged.
 */
const values = (opts: ReadonlyArray<{ readonly value: string }>) => opts.map((o) => o.value)
const AT = (pictured?: boolean) => ({ resolution: "720p", framed: false, ...(pictured !== undefined ? { pictured } : {}) })

describe("the ratio menu", () => {
  it("offers \"Adaptive\" on Seedance 2.6 only when a picture is sent (or the wires are not known)", () => {
    for (const model of ["seedance-2-6", "seedance-2-6-flash"]) {
      expect(values(getAspectRatiosForVideoRun(model, AT(false), SEEDANCE_2_VIDEO_RATIOS)), model).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"])
      expect(values(getAspectRatiosForVideoRun(model, AT(true), SEEDANCE_2_VIDEO_RATIOS)), model).toContain("adaptive")
      expect(values(getAspectRatiosForVideoRun(model, AT(), SEEDANCE_2_VIDEO_RATIOS)), model).toContain("adaptive")
    }
  })

  it("Seedance 2.5 keeps its full menu", () => {
    for (const model of ["seedance-2-5", "seedance-2-5-flash"]) {
      expect(getAspectRatiosForVideoRun(model, AT(false), SEEDANCE_2_VIDEO_RATIOS), model).toBe(SEEDANCE_2_VIDEO_RATIOS)
    }
  })
})

describe("the ratio a node shows", () => {
  it("Seedance 2.6 with no picture: 16:9, whether \"Adaptive\" is held or nothing is", () => {
    for (const model of ["seedance-2-6", "seedance-2-6-flash"]) {
      expect(videoRunAspectRatioShown(model, undefined, AT(false)), model).toBe("16:9")
      expect(videoRunAspectRatioShown(model, "adaptive", AT(false)), model).toBe("16:9")
      expect(videoRunAspectRatioShown(model, "9:16", AT(false)), model).toBe("9:16")
      expect(videoRunAspectRatioShown(model, undefined, AT(true)), model).toBe("adaptive")
      expect(videoRunAspectRatioShown(model, "adaptive", AT()), model).toBe("adaptive")
    }
  })

  it("Seedance 2.5 shows its own default, \"Adaptive\", as before", () => {
    expect(videoRunAspectRatioShown("seedance-2-5", undefined, AT(false))).toBe("adaptive")
  })
})

describe("a picture wired into a Generate Video node", () => {
  const into = (...handles: string[]) => handles.map((targetHandle) => ({ target: "gv", targetHandle }))

  it("a start or end frame, or a reference image; a reference clip or voice alone is none", () => {
    expect(wiredVideoSendsPicture("gv", into("startFrame"))).toBe(true)
    expect(wiredVideoSendsPicture("gv", into("endFrame"))).toBe(true)
    expect(wiredVideoSendsPicture("gv", into("imageReferences"))).toBe(true)
    expect(wiredVideoSendsPicture("gv", into("startFrame", "videoReferences"))).toBe(true)
    expect(wiredVideoSendsPicture("gv", into("videoReferences", "audioReferences", "prompt"))).toBe(false)
    expect(wiredVideoSendsPicture("gv", [])).toBe(false)
  })

  it("reads only the node's own wires", () => {
    expect(wiredVideoSendsPicture("gv", [{ target: "other", targetHandle: "startFrame" }])).toBe(false)
  })
})
