import { describe, it, expect } from "vitest"
import {
  SECTION_FALLBACK_HEIGHT,
  sectionDownloadPlan,
  sectionHdHeights,
  sectionStepLabel,
  type SectionAttempt,
} from "../youtube-section.js"

/** A plan as `<step> @ <proxy>` lines — the order is the contract. */
const lines = (plan: SectionAttempt[]) => plan.map(({ step, proxy }) => `${sectionStepLabel(step)} @ ${proxy ?? "direct"}`)

/**
 * The order a part is tried in. Before it, each proxy ran HD and then its own
 * progressive fallback, so a proxy whose HD failed but whose android client
 * answered ended the part at 360p without the next proxy ever being asked for
 * HD. Now HD comes first through every proxy, at the asked height and then at
 * 720, and the progressive stream only after both.
 */
describe("sectionDownloadPlan", () => {
  it("1080 through every proxy, then 720 through every proxy, then progressive through every proxy", () => {
    expect(lines(sectionDownloadPlan(["p1", "p2"], 1080))).toEqual([
      "HD≤1080 @ p1",
      "HD≤1080 @ p2",
      "HD≤720 @ p1",
      "HD≤720 @ p2",
      "progressive @ p1",
      "progressive @ p2",
    ])
  })

  it("a direct download (no proxy configured) runs the same three steps once", () => {
    expect(lines(sectionDownloadPlan([null], 1080))).toEqual(["HD≤1080 @ direct", "HD≤720 @ direct", "progressive @ direct"])
  })

  it("an uncapped part tries uncapped HD, then 720", () => {
    expect(lines(sectionDownloadPlan([null], undefined))).toEqual(["HD @ direct", "HD≤720 @ direct", "progressive @ direct"])
  })

  it("a part asked at 720 or less gets one HD pass: nothing lower is worth a second", () => {
    expect(lines(sectionDownloadPlan(["p1", "p2"], 720))).toEqual(["HD≤720 @ p1", "HD≤720 @ p2", "progressive @ p1", "progressive @ p2"])
    expect(lines(sectionDownloadPlan(["p1"], 480))).toEqual(["HD≤480 @ p1", "progressive @ p1"])
  })

  it("a host other than YouTube keeps the order of before, attempt by attempt, and gets no 720 step", () => {
    // Instagram's chain: direct (free) first, then the paid pool. The free attempt's
    // progressive stream comes before any proxy is asked (yt-proxy.ts's policy).
    expect(lines(sectionDownloadPlan([null, "p1", "p2"], 1080, { youtube: false }))).toEqual([
      "HD≤1080 @ direct",
      "progressive @ direct",
      "HD≤1080 @ p1",
      "progressive @ p1",
      "HD≤1080 @ p2",
      "progressive @ p2",
    ])
    expect(sectionHdHeights(1080, false)).toEqual([1080])
    expect(sectionHdHeights(undefined, false)).toEqual([undefined])
  })

  it("on YouTube every HD step comes before every progressive step, whatever the proxies and height", () => {
    for (const proxies of [[null], ["a"], ["a", "b", "c"]]) {
      for (const h of [undefined, 2160, 1080, 721, 720, 360]) {
        const kinds = sectionDownloadPlan(proxies, h, { youtube: true }).map((a) => a.step.kind)
        expect(kinds.lastIndexOf("hd")).toBeLessThan(kinds.indexOf("progressive"))
        expect(kinds.filter((k) => k === "progressive")).toHaveLength(proxies.length)
      }
    }
  })
})

describe("sectionHdHeights", () => {
  it("the asked height, then 720 when it is above 720", () => {
    expect(SECTION_FALLBACK_HEIGHT).toBe(720)
    expect(sectionHdHeights(1080)).toEqual([1080, 720])
    expect(sectionHdHeights(2160)).toEqual([2160, 720])
    expect(sectionHdHeights(undefined)).toEqual([undefined, 720])
    expect(sectionHdHeights(720)).toEqual([720])
    expect(sectionHdHeights(360)).toEqual([360])
  })
})
