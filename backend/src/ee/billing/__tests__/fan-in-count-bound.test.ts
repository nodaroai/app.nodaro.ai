// @test-units-by-name prices the node types it names (list, split-into-layers, combine-videos, segment-objects, assemble-narrated-video)
/**
 * The server's run estimate and the listing price a join fed by a fanned-out
 * source by COUNT, never clip by clip (decided 2026-12-24): a List of two
 * pictures through four chained Split into Layers at Max layers 99, bundled
 * into a Combine Videos, hands the join 2 × 99⁴ = 192,119,202 clips. They used
 * to be listed one by one in an array of that length; one more split (19
 * billion) is past what an array can hold, and the estimate failed. Each wire's clips are now
 * priced as a run (`videoUtilityEstimateUnits`), so the estimate is bounded in
 * time and memory and returns a finite number — the same number as listing
 * every clip, wherever listing them is possible.
 *
 * And a graph wired into itself (a cycle, which never runs) is counted once
 * per node, never walked endlessly.
 */
import { describe, expect, it } from "vitest"
import { CreditsService } from "../credits.js"
import { videoUtilityEstimateUnits, videoUtilityUnits, videoUtilityEstimateBody } from "../../../lib/video-utility-credits.js"

type N = { id: string; type: string; data?: Record<string, unknown> }
type E = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: Record<string, unknown> }

/** A List of two pictures → `depth` chained splits at `maxLayers` → a Bundle from the last split's Layers → Combine Videos. */
function splitsIntoJoin(depth: number, maxLayers: number): { nodes: N[]; edges: E[]; ids: Set<string> } {
  const pictures: N = { id: "l", type: "list", data: { items: "https://r2/a.png\nhttps://r2/b.png" } }
  const splits: N[] = Array.from({ length: depth }, (_, i) => ({ id: `s${i}`, type: "split-into-layers", data: { maxLayers } }))
  const join: N = { id: "join", type: "combine-videos", data: {} }
  const edges: E[] = [
    { source: "l", target: "s0", targetHandle: "image" },
    ...splits.slice(1).map((s, i) => ({ source: `s${i}`, target: s.id, sourceHandle: "layers", targetHandle: "image" })),
    { source: `s${depth - 1}`, target: "join", sourceHandle: "layers", targetHandle: "in", data: { outputMode: "all" } },
  ]
  const nodes = [pictures, ...splits, join]
  return { nodes, edges, ids: new Set(nodes.map((n) => n.id)) }
}

const timed = <T>(f: () => T): { value: T; ms: number } => {
  const started = performance.now()
  const value = f()
  return { value, ms: performance.now() - started }
}

describe("a join fed by a fanned-out source: priced by count", () => {
  for (const depth of [4, 5]) {
    it(`${depth} chained splits at 99 layers into a Combine Videos: the run estimate and the listing are finite, at once`, () => {
      const { nodes, edges, ids } = splitsIntoJoin(depth, 99)
      const run = timed(() => CreditsService.estimateWorkflowBaseCredits(nodes, edges, { runNodeIds: ids }))
      expect(Number.isFinite(run.value)).toBe(true)
      expect(run.value).toBeGreaterThan(2 * 99 ** depth)
      // Bounded: the per-clip listing built an array of every clip at depth 4, and could not at depth 5.
      expect(run.ms).toBeLessThan(5_000)
      const listing = timed(() => CreditsService.estimateWorkflowBaseListing(nodes, edges, "template"))
      expect(Number.isFinite(listing.value.preview)).toBe(true)
      expect(listing.value.preview).toBeGreaterThan(2 * 99 ** depth)
      expect(listing.ms).toBeLessThan(5_000)
    })
  }

  it("small enough to list clip by clip: the per-wire price is the per-clip price", () => {
    // 2 × 2⁴ = 32 clips: the join's units over 32 listed clips, and over one run of 32.
    const join = { id: "join", type: "combine-videos", data: { transition: "fade", transitionDuration: 0.5, trimStartFrames: 1, trimEndFrames: 2 } }
    for (const [sec, fps] of [[undefined, undefined], [6, 30], [0.5, 24]] as const) {
      const body = videoUtilityEstimateBody(join)!
      const perClip = videoUtilityUnits("combine-videos", { ...body, videoUrls: Array(32).fill(""), upstreamDurations: Array(32).fill(sec) }, Array(32).fill(fps))
      expect(videoUtilityEstimateUnits(join, [{ sec, fps, count: 32 }]), `${sec} s at ${fps} fps`).toBe(perClip)
    }
    // Two wires, one bundling 5 clips and one plain: the order and lengths as listed.
    const body = videoUtilityEstimateBody(join)!
    const listedClips = [4, 4, 4, 4, 4, 9]
    expect(videoUtilityEstimateUnits(join, [{ sec: 4, fps: 30, count: 5 }, { sec: 9, fps: 30, count: 1 }]))
      .toBe(videoUtilityUnits("combine-videos", { ...body, videoUrls: listedClips.map(() => ""), upstreamDurations: listedClips }, listedClips.map(() => 30)))
  })

  it("Assemble Narrated Video counts the clips on its video input, at most the 60 blocks a run takes", () => {
    const assemble = { id: "a", type: "assemble-narrated-video", data: {} }
    const blocks = (n: number) => videoUtilityUnits("assemble-narrated-video", { blocks: Array(n).fill({}) })
    expect(videoUtilityEstimateUnits(assemble, [{ sec: undefined, count: 3, targetHandle: "video" }, { sec: undefined, count: 9, targetHandle: "audio" }])).toBe(blocks(3))
    expect(videoUtilityEstimateUnits(assemble, [{ sec: undefined, count: 192_119_202, targetHandle: "video" }])).toBe(blocks(60))
    expect(videoUtilityEstimateUnits(assemble, [])).toBe(blocks(1))
  })
})

describe("a graph wired into itself (a cycle, which never runs)", () => {
  it("two Segment Objects wired Objects → each other's Image: the run estimate and the listing are finite", () => {
    const a: N = { id: "a", type: "segment-objects", data: { objects: ["the mug", "the lamp"], resolution: "1K" } }
    const b: N = { id: "b", type: "segment-objects", data: { objects: ["the cat"], resolution: "1K" } }
    const edges: E[] = [
      { source: "a", target: "b", sourceHandle: "objects", targetHandle: "image" },
      { source: "b", target: "a", sourceHandle: "objects", targetHandle: "image" },
    ]
    const run = CreditsService.estimateWorkflowBaseCredits([a, b], edges, { runNodeIds: new Set(["a", "b"]) })
    expect(Number.isFinite(run)).toBe(true)
    expect(Number.isFinite(CreditsService.estimateWorkflowBaseListing([a, b], edges, "template").preview)).toBe(true)
  })

  it("two Split into Layers wired Layers → each other's Image: the run estimate and the listing are finite", () => {
    const a: N = { id: "a", type: "split-into-layers", data: { maxLayers: 5 } }
    const b: N = { id: "b", type: "split-into-layers", data: { maxLayers: 7 } }
    const edges: E[] = [
      { source: "a", target: "b", sourceHandle: "layers", targetHandle: "image" },
      { source: "b", target: "a", sourceHandle: "layers", targetHandle: "image" },
    ]
    const run = CreditsService.estimateWorkflowBaseCredits([a, b], edges, { runNodeIds: new Set(["a", "b"]) })
    expect(Number.isFinite(run)).toBe(true)
    expect(Number.isFinite(CreditsService.estimateWorkflowBaseListing([a, b], edges, "template").preview)).toBe(true)
  })
})
