import { afterEach, describe, expect, it, vi } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC, MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC, longestCatalogVideoSec } from "@nodaro/render-rules"
import {
  loadSurfaceAvailability,
  resetSurfaceAvailability,
  servedUgcClipCeilingSec,
  __resetSurfaceAvailabilityForTests,
} from "../surface-availability"
import { videoDepthQuotedSec } from "../video-utility-estimate"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/**
 * The editor plans a UGC Clip at the longest clip of the video models the
 * deployment renders UGC clips with, as the server's answer gives it
 * (`models.ugcClipCeilingSec` on GET /v1/surface/availability, decided
 * 2026-12-09) — the length the server's estimate and listing plan it at. Until
 * that answer is in, after a failed read, or where it names none: the longest
 * clip any catalog video model declares, as the server reads it then.
 */

afterEach(() => {
  __resetSurfaceAvailabilityForTests(null)
  vi.unstubAllGlobals()
})

function stubFetch(body: unknown): void {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body })))
}

const auth = async () => ({ Authorization: "Bearer t" })

const longestOf = (id: string) => Math.max(0, ...(MODEL_CATALOG[id]?.durations ?? []))
/** The deployment's ceiling the server serves here: 30 s, the longest clip of a catalog video model, beside the catalog's 60 s (PixVerse V7's). */
const SHORT = 30

describe("servedUgcClipCeilingSec", () => {
  it("undefined before the answer lands", () => {
    expect(servedUgcClipCeilingSec()).toBeUndefined()
  })

  it("the answer's ceiling, once it lands", async () => {
    stubFetch({ nodes: { denied: [] }, models: { denied: [], ugcClipCeilingSec: 12 } })
    await loadSurfaceAvailability(auth, "viewer-1")
    expect(servedUgcClipCeilingSec()).toBe(12)
  })

  it("none from a server that sends none, or a value no clip can be", async () => {
    for (const ugcClipCeilingSec of [undefined, 0, -3, "12", null]) {
      __resetSurfaceAvailabilityForTests(null)
      stubFetch({ nodes: { denied: [] }, models: { denied: [], ugcClipCeilingSec } })
      await loadSurfaceAvailability(auth, "viewer-1")
      expect(servedUgcClipCeilingSec(), String(ugcClipCeilingSec)).toBeUndefined()
    }
  })

  it("dropped with the rest of the answer on sign-out", async () => {
    stubFetch({ nodes: { denied: [] }, models: { denied: [], ugcClipCeilingSec: 12 } })
    await loadSurfaceAvailability(auth, "viewer-1")
    resetSurfaceAvailability()
    expect(servedUgcClipCeilingSec()).toBeUndefined()
  })
})

describe("a length-priced step after a UGC Clip is quoted at the served ceiling", () => {
  const node = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: {} }) as unknown as WorkflowNode
  const ugc = node("k", "ugc-clip")
  const depth = node("c", "video-depth")
  const edges = [{ id: "e", source: "k", target: "c", targetHandle: "video" }] as unknown as WorkflowEdge[]
  const quote = () => videoDepthQuotedSec(depth, [ugc, depth], edges, new Set(["k", "c"]))
  // The step's slack, or the quarter second a UGC clip declares past its length (no model declares its own overshoot).
  const SLACK = Math.max(MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC["video-depth"], LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)

  it("the case: a 30 s model's ceiling served, a 60 s model in the catalog", () => {
    expect(Object.keys(MODEL_CATALOG).some((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) === SHORT)).toBe(true)
    expect(longestCatalogVideoSec()).toBe(60)
    expect(SLACK).toBe(LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)
  })

  it("served: that ceiling (30 s) a quarter second past it", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], ugcClipCeilingSec: SHORT })
    expect(quote()).toBeCloseTo(30 + SLACK, 9)
  })

  it("none served (or no answer yet): the catalog's longest clip (60 s) a quarter second past it", () => {
    expect(quote()).toBeCloseTo(60 + SLACK, 9)
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(quote()).toBeCloseTo(60 + SLACK, 9)
  })
})
