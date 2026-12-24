import { describe, expect, it, vi } from "vitest"
import { draftFinishRequest, routeFinishLongestSec, routeFinishSizeRefusal, routeRefusesFinishSize } from "../route-draft-finish.js"
import type { PluginAlternateRouteRequest } from "../private-plugins/types.js"

/**
 * A finish of a draft the alternate route made, at a size the route takes
 * only for drafts up to some length (decided 2026-12-23): the longest is read
 * from the route's own `accepts` at each length a finish is sent with, so the
 * availability answer, the editor and the refusal all say the length admission
 * refuses by.
 */
const witness = (outputSec = 12, size: "1080p" | "4k" = "4k") => draftFinishRequest({
  jobId: "j", model: "seedance-2-5", parent: null, service: "video-upscale",
  draftRouteTaskRef: "task-1", size, outputSec,
})

/** A route that finishes every draft at 1080p, and at 4K those `fourK` takes. */
function route(fourK: (sec: number) => boolean, opts: { explain?: (req: PluginAlternateRouteRequest) => string | null; at1080?: (sec: number) => boolean } = {}) {
  const accepts = vi.fn((req: PluginAlternateRouteRequest) => {
    const sec = req.outputSec ?? 0
    const takes = req.resolution === "4k" ? fourK(sec) : (opts.at1080?.(sec) ?? true)
    return takes ? { routeId: "finalize" } : null
  })
  return { accepts, ...(opts.explain ? { explain: opts.explain } : {}) }
}
const upTo10 = (sec: number) => sec <= 10
const tooLong = (req: PluginAlternateRouteRequest) => (req.resolution === "4k" && (req.outputSec ?? 0) > 10 ? "finalize-4k-draft-too-long" : null)

describe("routeFinishLongestSec", () => {
  it("a route that finishes at 4K only drafts up to 10 s: 10, whatever the request's own length", () => {
    for (const sec of [4, 8, 12, 30]) expect(routeFinishLongestSec(route(upTo10), witness(sec)), String(sec)).toBe(10)
  })

  it("a route that finishes every draft at 4K: no limit", () => {
    expect(routeFinishLongestSec(route(() => true), witness())).toBeUndefined()
  })

  it("a route that never finishes at 4K: never", () => {
    expect(routeFinishLongestSec(route(() => false), witness())).toBe("never")
  })

  it("a route that takes no finish at all says nothing about 4K: no limit (its own refusal stands)", () => {
    expect(routeFinishLongestSec(route(() => false, { at1080: () => false }), witness())).toBeUndefined()
  })

  it("lengths the route does not finish even at 1080p are passed over", () => {
    // 1080p only from 6 s; 4K from 6 s to 9 s.
    expect(routeFinishLongestSec(route((s) => s >= 6 && s <= 9, { at1080: (s) => s >= 6 }), witness())).toBe(9)
  })

  it("the limit stops at the first length refused: nothing is offered that is refused", () => {
    // Taken to 7 s, refused at 8 s, taken again from 9 s.
    expect(routeFinishLongestSec(route((s) => s !== 8), witness())).toBe(7)
    // Refused at the shortest length, taken later: never.
    expect(routeFinishLongestSec(route((s) => s > 4), witness())).toBe("never")
  })

  it("asks the request again changing only its length and size, from 4 s up to the first length refused", () => {
    const r = route(upTo10)
    routeFinishLongestSec(r, witness())
    const asked = r.accepts.mock.calls.map(([req]) => req)
    expect(new Set(asked.map((q) => q.outputSec))).toEqual(new Set(Array.from({ length: 8 }, (_, i) => 4 + i)))
    for (const q of asked) expect({ ...q, outputSec: 12, resolution: "4k" }).toEqual(witness())
  })
})

describe("routeFinishSizeRefusal", () => {
  it("a 4K finish of a 12 s draft the route finishes at 4K up to 10 s: its own sentence, naming 10", () => {
    const err = routeFinishSizeRefusal(route(upTo10, { explain: tooLong }), witness(12), "seedance-2-5-hd:12s:4k")
    expect(err).toMatchObject({ reason: "choice_not_offered", status: 422, choice: { setting: "resolution", value: "4k" }, maxDraftSec: 10, priceId: "seedance-2-5-hd:12s:4k" })
    expect(err?.message).toBe("A 4K finish is offered for drafts up to 10 seconds. Pick 1080p.")
  })

  it("a draft the route finishes at 4K, and any 1080p finish: not refused", () => {
    expect(routeFinishSizeRefusal(route(upTo10, { explain: tooLong }), witness(10), "seedance-2-5-hd:10s:4k")).toBeNull()
    expect(routeFinishSizeRefusal(route(upTo10, { explain: tooLong }), witness(12, "1080p"), "seedance-2-5-hd:12s")).toBeNull()
  })

  it("a route that never finishes at 4K: the size not offered, as before", () => {
    const err = routeFinishSizeRefusal(route(() => false, { explain: () => "finalize-resolution-not-offered" }), witness(8), "seedance-2-5-hd:8s:4k")
    expect(err).toMatchObject({ reason: "choice_not_offered", choice: { setting: "resolution", value: "4k" } })
    expect(err?.maxDraftSec).toBeUndefined()
    expect(err?.message).toBe("The 4K resolution isn't available for this model right now. Pick another resolution.")
  })

  it("the length is named only on the route's own reason: no reason (an older route), another one, or a throw is the size not offered", () => {
    for (const explain of [undefined, () => "something-else", () => { throw new Error("boom") }]) {
      const err = routeFinishSizeRefusal(route(upTo10, explain ? { explain } : {}), witness(12), "seedance-2-5-hd:12s:4k")
      expect(err?.maxDraftSec).toBeUndefined()
      expect(err?.message).toBe("The 4K resolution isn't available for this model right now. Pick another resolution.")
    }
  })

  it("the reason with no shorter draft the route finishes at 4K is the size not offered", () => {
    const err = routeFinishSizeRefusal(route(() => false, { explain: () => "finalize-4k-draft-too-long" }), witness(12), "seedance-2-5-hd:12s:4k")
    expect(err?.maxDraftSec).toBeUndefined()
    expect(err?.message).toMatch(/^The 4K resolution isn't available/)
  })

  it("a route that takes no finish at all keeps its own refusal (null here)", () => {
    expect(routeFinishSizeRefusal(route(() => false, { at1080: () => false, explain: tooLong }), witness(12), "seedance-2-5-hd:12s:4k")).toBeNull()
    expect(routeRefusesFinishSize(route(() => false, { at1080: () => false }), witness(12))).toBe(false)
  })
})
