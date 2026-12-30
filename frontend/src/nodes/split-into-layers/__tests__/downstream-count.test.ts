import { describe, expect, it } from "vitest"
import { LAYER_SPLIT_MAX_LAYERS, layerSplitMaxLayers, layerSplitRunLayersDelivered, UNIT_LIST_RULES } from "@nodaro/render-rules"
import { runsOf } from "@/lib/run-counts"
import "@/components/editor/workflow-editor/video-run-start"
import { definition } from "../definition.generated"

/**
 * What the run estimate counts downstream of an Each wire from Layers, held to
 * what a run delivers (decided 2026-12-24): the layers the run's own rule
 * delivers for the node's settings (`layerSplitRunLayersDelivered`, the slice
 * the delivery keeps, named by the manifest's `listRule`), never above the
 * most layers one run makes (the manifest's `listLimit`, the run's own
 * LAYER_SPLIT_MAX_LAYERS.max), and counted, never built item by item — a
 * mistyped or hostile Max layers, or splits chained through one another,
 * costs no memory.
 */
const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data })
/** How often a run of `ids` executes the node, as every price in the editor counts it. */
const runsMade = (of: unknown, nodes: unknown, edges: unknown, ids: ReadonlySet<string>): number => runsOf(of as never, nodes as never, edges as never, ids)
const wire = (source: string, target: string, sourceHandle?: string) => ({ id: `${source}-${target}`, source, target, ...(sourceHandle ? { sourceHandle } : {}), targetHandle: "image" })
const up = node("up", "upscale-image")
const everyNode = (...ids: string[]) => new Set(ids)

describe("Split into Layers: the downstream count follows the layers a run delivers, never past what a run makes", () => {
  it("the Layers output is sized by the delivery's own rule, and its limit is the most layers a run takes", () => {
    const layers = definition.handles.outputs.find((o) => o.id === "layers") as { listRule?: keyof typeof UNIT_LIST_RULES; listLimit?: number } | undefined
    expect(layers?.listRule).toBe("layer-split-layers")
    expect(UNIT_LIST_RULES[layers!.listRule!]).toBe(layerSplitRunLayersDelivered)
    expect(layers?.listLimit).toBe(LAYER_SPLIT_MAX_LAYERS.max)
    expect(definition.defaultData.maxLayers).toBeLessThanOrEqual(LAYER_SPLIT_MAX_LAYERS.max)
  })

  it("any saved Max layers: the estimate counts exactly the layers the run would deliver", () => {
    // Each value as a hand-edited, API- or MCP-written node may hold it, and what the run reads it as.
    const table: Array<[unknown, number]> = [
      [true, 9], [[5], 9], [null, 9], ["", 9], ["1e2", 99], [Number.NaN, 9], [Number.POSITIVE_INFINITY, 9],
      [-1, 1], [2.5, 2], ["7", 7], [" 4 ", 4], [0, 1], [100, 99], [undefined, 9], [{}, 9],
    ]
    for (const [maxLayers, layers] of table) {
      const data = { maxLayers }
      const s = node("s", definition.type, data)
      const runs = runsMade(up, [s, up], [wire("s", "up", "layers")], everyNode("s", "up"))
      expect(layerSplitRunLayersDelivered(data), String(maxLayers)).toBe(layers)
      // One layer is one run (an Each wire over one item does not fan out).
      expect(runs, String(maxLayers)).toBe(Math.max(1, layerSplitRunLayersDelivered(data)))
    }
  })

  it("Nano Banana 3: the layers its run names, or, when the model decides, the most a run delivers", () => {
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ provider: "nano-banana-3", numLayers: 4 }, 3],
      [{ provider: "nano-banana-3", layerPrompts: ["bg", "a", "b"] }, 2],
      [{ provider: "nano-banana-3" }, LAYER_SPLIT_MAX_LAYERS.max],
      [{ provider: "nano-banana-3", maxLayers: 3 }, LAYER_SPLIT_MAX_LAYERS.max],
    ]
    for (const [data, layers] of cases) {
      const s = node("s", definition.type, data)
      expect(layerSplitRunLayersDelivered(data), JSON.stringify(data)).toBe(layers)
      expect(runsMade(up, [s, up], [wire("s", "up", "layers")], everyNode("s", "up")), JSON.stringify(data)).toBe(layers)
    }
  })

  it("two splits wired into each other (a cycle, which never runs): a finite count, no endless walk", () => {
    const a = node("a", definition.type, { maxLayers: 5 })
    const b = node("b", definition.type, { maxLayers: 7 })
    const edges = [wire("a", "b", "layers"), wire("b", "a", "layers"), wire("b", "up", "layers")]
    const nodes = [a, b, up]
    for (const target of nodes) {
      const runs = runsMade(target, nodes, edges, everyNode("a", "b", "up"))
      expect(Number.isFinite(runs), target.id).toBe(true)
      expect(runs).toBeGreaterThanOrEqual(1)
    }
  })

  it("a Max layers past the limit, however large, is quoted at the most a run makes", () => {
    for (const maxLayers of [100, 1e9, 2 ** 40, Number.MAX_VALUE]) {
      const s = node("s", definition.type, { maxLayers })
      expect(runsMade(up, [s, up], [wire("s", "up", "layers")], everyNode("s", "up")), String(maxLayers)).toBe(layerSplitMaxLayers(maxLayers))
      expect(layerSplitMaxLayers(maxLayers)).toBe(LAYER_SPLIT_MAX_LAYERS.max)
    }
  })

  it("splits chained through one another: the exact product, counted without building it", () => {
    // A List of three pictures → a split → each layer split again → each layer upscaled.
    const pictures = node("l", "list", { items: "https://r2/a.png\nhttps://r2/b.png\nhttps://r2/c.png" })
    const first = node("s1", definition.type, { maxLayers: 1e9 })
    const second = node("s2", definition.type, { maxLayers: 1e9 })
    const nodes = [pictures, first, second, up]
    const edges = [wire("l", "s1"), wire("s1", "s2", "layers"), wire("s2", "up", "layers")]
    const max = LAYER_SPLIT_MAX_LAYERS.max
    expect(runsMade(second, nodes, edges, everyNode("l", "s1", "s2", "up"))).toBe(3 * max)
    expect(runsMade(up, nodes, edges, everyNode("l", "s1", "s2", "up"))).toBe(3 * max * max)
  })

  it("five splits deep: past what an array can hold, still a finite exact count", () => {
    const pictures = node("l", "list", { items: "https://r2/a.png\nhttps://r2/b.png" })
    const splits = Array.from({ length: 5 }, (_, i) => node(`s${i}`, definition.type, { maxLayers: 1e9 }))
    const edges = [wire("l", "s0"), ...splits.slice(1).map((s, i) => wire(`s${i}`, s.id, "layers")), wire("s4", "up", "layers")]
    const runs = runsMade(up, [pictures, ...splits, up], edges, everyNode("l", "s0", "s1", "s2", "s3", "s4", "up"))
    expect(runs).toBe(2 * LAYER_SPLIT_MAX_LAYERS.max ** 5)
    expect(runs).toBeGreaterThan(2 ** 32)
    expect(() => Array.from({ length: runs })).toThrow(RangeError)
  })
})
