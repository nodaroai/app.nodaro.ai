// @test-units-by-name prices the node types it names (ugc-clip, video-depth, combine-videos)
/**
 * The run estimate plans a UGC Clip at the longest clip of the video models
 * the deployment renders UGC clips with (`PluginUgcService.clipModels`,
 * decided 2026-12-09), and at the longest clip any catalog video model
 * declares when nothing is registered. A length-priced step after it (here a
 * Video Depth, priced by the seconds of its clip, and a Combine Videos) is
 * quoted from that length plus the step's slack, as the editor's quote is.
 * Read on the step's own line of the estimate, at a price table whose rows
 * name their size (a `…:<N>s` row costs N, any other row 1), so the line is
 * the seconds the step is quoted at.
 */
import { afterEach, describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC, MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC, longestCatalogVideoSec } from "@nodaro/render-rules"
import { CreditsService, type ChargedPriceTable } from "../credits.js"
import { adoptUgcClipModels, clearUgcClipCeiling } from "../../../lib/private-plugins/ugc-clip-ceiling-registry.js"

const SIZED_ROWS: ChargedPriceTable = {
  base: (id) => {
    const m = /:(\d+)[sm]$/.exec(id) ?? /:per-(\d+)s$/.exec(id)
    return m ? Number(m[1]) : 1
  },
  charge: (_id, base) => base,
}

const longestOf = (id: string) => Math.max(0, ...(MODEL_CATALOG[id]?.durations ?? []))
/** The model the deployment registers here: its longest clip is 30 s, while the catalog's longest is 60 s (PixVerse V7's). Picked by its length, never named. */
const SHORT_ID = Object.keys(MODEL_CATALOG).find((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) === 30)!

/** The Video Depth's own line of the estimate of `UGC Clip -> Video Depth`, a whole run. */
function depthLine(): number | undefined {
  const nodes = [{ id: "k", type: "ugc-clip", data: {} }, { id: "c", type: "video-depth", data: {} }]
  const edges = [{ source: "k", target: "c", targetHandle: "video" }]
  let line: number | undefined
  CreditsService.estimateWorkflowCreditsAt(SIZED_ROWS, nodes, edges, undefined, (id, credits) => {
    if (id === "c") line = (line ?? 0) + credits
  })
  return line
}

/** The Combine Videos' own line of the estimate of two UGC Clips joined, a whole run. */
function combineLine(): number | undefined {
  const nodes = [{ id: "k1", type: "ugc-clip", data: {} }, { id: "k2", type: "ugc-clip", data: {} }, { id: "c", type: "combine-videos", data: {} }]
  const edges = [{ source: "k1", target: "c", targetHandle: "in" }, { source: "k2", target: "c", targetHandle: "in" }]
  let line: number | undefined
  CreditsService.estimateWorkflowCreditsAt(SIZED_ROWS, nodes, edges, undefined, (id, credits) => {
    if (id === "c") line = (line ?? 0) + credits
  })
  return line
}

/** Video Depth reads a UGC clip its slack past the ceiling, or the quarter second a UGC clip declares past its length. */
const DEPTH_SLACK = Math.max(MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC["video-depth"], LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)

afterEach(() => clearUgcClipCeiling())

describe("the run estimate plans a UGC Clip at the deployment's ceiling", () => {
  it("the case: a 30 s model registered, a 60 s model in the catalog", () => {
    expect(longestOf(SHORT_ID)).toBe(30)
    expect(longestCatalogVideoSec()).toBe(60)
    expect(DEPTH_SLACK).toBe(LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)
  })

  it("nothing registered: the step after it is quoted at the catalog's longest clip (60 s) a quarter second past it: 61 s", () => {
    expect(depthLine()).toBe(Math.ceil(60 + DEPTH_SLACK))
    expect(depthLine()).toBe(61)
  })

  it("registered: the step after it is quoted at the registered model's longest clip (30 s) a quarter second past it: 31 s", () => {
    expect(adoptUgcClipModels({ clipModels: () => [SHORT_ID] })).toBe(30)
    expect(depthLine()).toBe(Math.ceil(30 + DEPTH_SLACK))
    expect(depthLine()).toBe(31)
  })

  it("registered: a join of UGC clips is quoted below the unregistered figure", () => {
    const fallback = combineLine()!
    adoptUgcClipModels({ clipModels: () => [SHORT_ID] })
    expect(combineLine()!).toBeLessThan(fallback)
  })

  it("registering the catalog's longest model changes nothing", () => {
    const fallback = depthLine()
    const top = Object.keys(MODEL_CATALOG).find((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) === longestCatalogVideoSec())!
    adoptUgcClipModels({ clipModels: () => [top] })
    expect(depthLine()).toBe(fallback)
  })
})
