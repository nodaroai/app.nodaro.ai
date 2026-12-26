import { describe, it, expect } from "vitest"
import { loopTrimAddonCreditsFor, routedWorkflowVideoAddonBase } from "../loop-trim-addon.js"
import { loopTrimAddonForReconcile } from "../reconcile/loop-trim-refund.js"
import { estimateLoopTrimAddonCredits } from "@nodaro/shared/credits"
import { pricedOutputDurationSec, videoRunReferenceInputsOf } from "@nodaro/shared/models"

/** A run that sends no references. */
const PLAIN = videoRunReferenceInputsOf({}, "image-to-video")

const loopTrim = { enabled: true, framesToTest: 16 }

describe("Loop Trim add-on sizing agrees across route, worker and reconcile", () => {
  it.each([
    ["kling", undefined],
    ["kling", 12],
    ["kling", 8],
    ["kling-3.0", 12],
    ["seedance-2-5", undefined],
  ])("%s duration=%s", (provider, duration) => {
    const rendered = estimateLoopTrimAddonCredits(loopTrim, pricedOutputDurationSec(provider, duration))
    expect(loopTrimAddonCreditsFor(loopTrim, provider, duration, PLAIN)).toBe(rendered)
    expect(loopTrimAddonForReconcile("image-to-video", { provider, duration, loopTrim })).toBe(rendered)
  })

  it("a Kling run with no duration is sized on its 5 s default, not a literal 8 s", () => {
    // 10 x (ceil(5/5) + ceil(16/24)) = 20, where 8 s would have been 30.
    expect(loopTrimAddonCreditsFor(loopTrim, "kling", undefined, PLAIN)).toBe(20)
    expect(loopTrimAddonForReconcile("image-to-video", { provider: "kling", loopTrim })).toBe(20)
  })

  it("an off-ladder 12 s Kling run is sized on the 10 s it renders", () => {
    // 10 x (ceil(10/5) + 1) = 30; the raw 12 s would have been 40.
    expect(loopTrimAddonCreditsFor(loopTrim, "kling", 12, PLAIN)).toBe(30)
    expect(loopTrimAddonForReconcile("image-to-video", { provider: "kling", duration: 12, loopTrim })).toBe(30)
  })
})

// A model that renders a reference run at one length whatever length is asked
// (catalog `referenceRunDurationSec`, VEO 3.1 Lite: 8 s) has its trim sized on
// that length, on every path that holds, charges or gives it back (decided
// 2026-12-25). 10 x (ceil(8/5) + ceil(16/24)) = 30, where the 4 s asked was 20.
describe("Loop Trim add-on of a reference run is sized on the length delivered", () => {
  const withPictures = { provider: "veo3_lite", duration: 4, loopTrim, referenceImageUrls: ["https://r2/r1.png"] }
  const shapes: Array<[string, Record<string, unknown>, number]> = [
    ["pictures alone", withPictures, 30],
    ["a start frame beside pictures", { ...withPictures, imageUrl: "https://img/start.png" }, 30],
    ["declared reference mode, frames only", { provider: "veo3_lite", duration: 4, loopTrim, imageUrl: "https://img/start.png", generationType: "REFERENCE_2_VIDEO" }, 30],
    ["asked at 8 s with pictures", { ...withPictures, duration: 8 }, 30],
    ["no references, asked at 4 s", { provider: "veo3_lite", duration: 4, loopTrim, imageUrl: "https://img/start.png" }, 20],
    ["no references, asked at 6 s", { provider: "veo3_lite", duration: 6, loopTrim, imageUrl: "https://img/start.png" }, 30],
    ["start and end frame, no references", { provider: "veo3_lite", duration: 4, loopTrim, imageUrl: "https://img/start.png", generationType: "FIRST_AND_LAST_FRAMES_2_VIDEO" }, 20],
    // A model that renders the asked length: its pictures change nothing.
    ["another model with pictures", { provider: "kling", duration: 5, loopTrim, referenceImageUrls: ["https://r2/r1.png"] }, 20],
  ]
  it.each(shapes)("%s", (_name, request, credits) => {
    const provider = request.provider as string
    const duration = request.duration as number
    // The route's hold and the worker's settlement read the request; the reconcile and the routed workflow hold its stored copy.
    expect(loopTrimAddonCreditsFor(loopTrim, provider, duration, videoRunReferenceInputsOf(request, "image-to-video"))).toBe(credits)
    expect(loopTrimAddonForReconcile("image-to-video", request)).toBe(credits)
    expect(routedWorkflowVideoAddonBase("image-to-video", request)).toBe(credits)
  })
})

