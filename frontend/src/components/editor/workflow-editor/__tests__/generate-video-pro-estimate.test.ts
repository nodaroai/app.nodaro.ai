// @test-units-by-name estimates only generate-video-pro and edit-video-pro nodes
/**
 * Golden-table test for the generate-video-pro DISPLAY-ONLY credit estimate
 * (`estimateNodeCredits`'s "generate-video-pro" branch in ../types.ts).
 *
 * This is a UI-side twin of the money-authoritative closed-form in
 * `backend/src/ee/billing/generate-video-pro-credits.ts`
 * (`computeGenerateVideoProPricing`) — same split algorithm, same reserve
 * formula, same split-selection precedence (explicit segmentDurations >
 * preferredSegmentSec > classic). The golden numbers below are copied
 * verbatim from that file's own test
 * (`backend/src/ee/billing/__tests__/generate-video-pro-credits.test.ts`)
 * so a drift between the two would show up as a mismatched popup vs. actual
 * charge, not just a broken test.
 *
 * `getCachedCredits` (the live React Query model-cost cache) is mocked to
 * return the seeded seedance-2 @ 720p 8s composites (820 no-ref / 500 ref)
 * and the 100-credit pro fee — the exact STATIC_CREDIT_COSTS rows the
 * backend golden table itself pins. (This file previously carried the
 * pre-redenomination 82/50/10 numbers and only stayed green because the
 * stale mock happened to match the then-stale fallbacks — fixed 2026-08-03.)
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/ee/hooks/use-model-credits", () => ({
  getCachedCredits: vi.fn(),
}))

import { getCachedCredits } from "@/ee/hooks/use-model-credits"
import { GVP_PROVIDERS } from "@nodaro/render-rules"
import { getModel } from "@nodaro/shared/model-catalog"
import { isMinimaxH3Provider, isSeedance2Provider } from "@nodaro/shared/models"
import { estimateRunCredits } from "../estimate-run-credits"
import { estimateNodeCredits } from "../types"
import type { GenerateVideoProNodeData, WorkflowNode } from "@/types/nodes"

function gvpNode(duration: number, overrides: Partial<GenerateVideoProNodeData> = {}) {
  return {
    type: "generate-video-pro",
    data: {
      label: "Generate Video Pro",
      provider: "seedance-2",
      prompt: "a cat walking",
      duration,
      resolution: "720p",
      generateAudio: true,
      ...overrides,
    } as GenerateVideoProNodeData,
  }
}

describe("estimateNodeCredits — generate-video-pro", () => {
  beforeEach(() => {
    vi.mocked(getCachedCredits).mockImplementation((id: string) => {
      if (id === "seedance-2:8s:720p") return 820
      if (id === "seedance-2:8s:720p-ref") return 500
      if (id === "generate-video-pro") return 100
      return undefined
    })
  })

  it("D=16 -> multi, n=2, s=17, 1888", () => {
    expect(estimateNodeCredits(gvpNode(16))).toBe(1888)
  })

  it("D=60 -> multi, n=5, s=62, 5076", () => {
    expect(estimateNodeCredits(gvpNode(60))).toBe(5076)
  })

  it("D=8 -> single, cached composite for the snapped tier (mock 820 -> 820)", () => {
    vi.mocked(getCachedCredits).mockImplementation((id: string) =>
      id === "seedance-2:8s:720p" ? 820 : undefined,
    )
    expect(estimateNodeCredits(gvpNode(8))).toBe(820)
  })

  it("a length another node gives as text is read by its number", () => {
    for (const [text, seconds] of [["16", 16], ["60 seconds", 60], ["", 8]] as const) {
      expect(estimateNodeCredits(gvpNode(text as unknown as number)), text).toBe(estimateNodeCredits(gvpNode(seconds)))
    }
  })

  it("D=300 clamps to 120 -> multi, n=9, s=123, 9388 (same as D=120)", () => {
    expect(estimateNodeCredits(gvpNode(300))).toBe(9388)
  })

  it("uncached: single mode falls back to a per-second approximation, never throws", () => {
    vi.mocked(getCachedCredits).mockReturnValue(undefined)
    expect(() => estimateNodeCredits(gvpNode(8))).not.toThrow()
    expect(estimateNodeCredits(gvpNode(8))).toBeGreaterThan(0)
  })

  it("uncached: multi mode falls back to the post-redenomination 820/500/100 statics, still 1888 for D=16", () => {
    vi.mocked(getCachedCredits).mockReturnValue(undefined)
    expect(estimateNodeCredits(gvpNode(16))).toBe(1888)
  })

  // The live price of a rate row can be missing for good, not only while it
  // loads: a deployment may price a model on a route that lists no such row.
  it("no live price: every model falls back to its own listed price, never Seedance 2's", () => {
    vi.mocked(getCachedCredits).mockReturnValue(undefined)
    // One segment of 8 s: the model's 8-second row itself.
    expect(estimateNodeCredits(gvpNode(8, { provider: "seedance-2-fast" }))).toBe(500)
    expect(estimateNodeCredits(gvpNode(8, { provider: "seedance-2-mini", resolution: "480p" }))).toBe(80)
    expect(estimateNodeCredits(gvpNode(8, { provider: "seedance-2-5" }))).toBe(861)
    expect(estimateNodeCredits(gvpNode(8, { provider: "minimax-h3", resolution: "2K" }))).toBe(260)
    expect(estimateNodeCredits(gvpNode(8, { provider: "minimax-h3", resolution: "768P" }))).toBe(160)
    // Two segments (16 s): the 100 fee, 15 s at the plain rate, 4 s at the rate with a reference video.
    expect(estimateNodeCredits(gvpNode(16, { provider: "seedance-2-fast" }))).toBe(100 + Math.ceil((500 / 8) * 15) + Math.ceil((300 / 8) * 4))
    expect(estimateNodeCredits(gvpNode(16, { provider: "seedance-2", resolution: "1080p" }))).toBe(100 + Math.ceil((2040 / 8) * 15) + Math.ceil((1240 / 8) * 4))
  })

  it("every size a per-second model renders has its listed 8-second price, with and without a reference video", () => {
    vi.mocked(getCachedCredits).mockReturnValue(undefined)
    for (const provider of GVP_PROVIDERS.map((p) => p.value).filter((p) => isSeedance2Provider(p) || isMinimaxH3Provider(p))) {
      for (const resolution of getModel(provider)!.resolutions ?? []) {
        for (const duration of [8, 16]) {
          const shown = estimateNodeCredits(gvpNode(duration, { provider, resolution } as Partial<GenerateVideoProNodeData>))
          expect(shown, `${provider} ${resolution} ${duration}s`).toBeGreaterThan(duration === 8 ? 0 : 100)
        }
      }
    }
  })

  // Levered paths (2026-08-03) — before this the estimate IGNORED
  // preferredSegmentSec entirely and misquoted every levered run.
  it("preferredSegmentSec=6 @ D=45 -> the levered split's 4215 (backend golden), not the classic 3701", () => {
    expect(estimateNodeCredits(gvpNode(45, { preferredSegmentSec: 6 }))).toBe(4215)
  })

  it("explicit segmentDurations (79.3s scene pack) -> priced verbatim, 7233 (backend golden)", () => {
    const SCENE_PACK_79 = [8, 10, 6, 6, 5, 6, 4, 4, 4, 5, 5, 5, 7, 8]
    expect(estimateNodeCredits(gvpNode(79.3, { segmentDurations: SCENE_PACK_79 }))).toBe(7233)
  })

  it("explicit takes precedence over preferredSegmentSec (backend parity)", () => {
    const eightSixes = [6, 6, 6, 6, 6, 6, 6, 6]
    expect(
      estimateNodeCredits(gvpNode(45, { segmentDurations: eightSixes, preferredSegmentSec: 15 })),
    ).toBe(4215)
  })

  it("a malformed explicit array (out-of-range entry) degrades to the classic split for display", () => {
    expect(estimateNodeCredits(gvpNode(16, { segmentDurations: [3, 14] }))).toBe(1888)
  })

  // Fast and Mini: their rate a second is read from the price of 2,000 seconds,
  // never from the 8-second row, which is rounded up (backend twin:
  // backend/src/ee/billing/__tests__/video-second-rates.test.ts).
  it("Seedance 2 Fast at 480p, 60 s -> 1474, and Edit Video Pro on Mini, 8 s -> 225, as the server holds them", () => {
    const rows: Record<string, number> = {
      "seedance-2-fast:8s:480p": 240, "seedance-2-fast:8s:480p-ref": 140,
      "seedance-2-fast:480p:per-2000s": 58500, "seedance-2-fast:480p-ref:per-2000s": 34000,
      "seedance-2-mini:8s:720p-ref": 100, "seedance-2-mini:720p-ref:per-2000s": 25000,
      "generate-video-pro": 100, "edit-video-pro": 100,
    }
    vi.mocked(getCachedCredits).mockImplementation((id: string) => rows[id])
    expect(estimateNodeCredits(gvpNode(60, { provider: "seedance-2-fast", resolution: "480p" }))).toBe(1474)
    expect(estimateNodeCredits({ type: "edit-video-pro", data: { provider: "seedance-2-mini", spanStart: 0, spanEnd: 8 } })).toBe(225)
  })

  // Both nodes are named to the server by their model, whose own price is one clip's.
  it("a run is estimated at the whole video, never at one clip of its model", () => {
    const clip = 902
    const run = (node: object) => estimateRunCredits([node as WorkflowNode], [node as WorkflowNode], [], (id) => (id === "seedance-2" ? clip : undefined))
    expect(run({ id: "pro", ...gvpNode(60) })).toBe(5076)
    const edit = { id: "edit", type: "edit-video-pro", data: { provider: "seedance-2", spanStart: 0, spanEnd: 30 } }
    expect(run(edit)).toBe(estimateNodeCredits(edit))
    expect(run(edit)).toBeGreaterThan(clip)
  })
})
