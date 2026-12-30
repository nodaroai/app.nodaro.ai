import { describe, expect, it } from "vitest"
import { OBJECT_SEGMENT_MAX_OBJECTS, OBJECT_SEGMENT_OBJECTS, objectSegmentImagesHeld, UNIT_LIST_RULES } from "@nodaro/render-rules"
import { runsOf } from "@/lib/run-counts"
import "@/components/editor/workflow-editor/video-run-start"
import { definition } from "../definition.generated"

/**
 * What the run estimate counts downstream of an Each wire from Objects, held to
 * what the node itself holds credits for (decided 2026-12-24): before a first
 * run, one run of the next node per object named — the same count the node's
 * own price is held for (`objectSegmentImagesHeld`), so the two never drift.
 * With no names (a marked picture alone), the most one run makes — what the
 * node holds for then (decided 2026-12-24). Through the manifest's
 * `listRule: "object-segment-cutouts"` (UNIT_LIST_OUTPUTS → UNIT_LIST_RULES),
 * the node's own run rule, never a type named in the estimate.
 */
const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data })
/** How often a run of `ids` executes the node, as every price in the editor counts it. */
const runsMade = (of: unknown, nodes: unknown, edges: unknown, ids: ReadonlySet<string>): number => runsOf(of as never, nodes as never, edges as never, ids)
const objectsWire = { id: "s-up", source: "s", target: "up", sourceHandle: "objects", targetHandle: "image" }
const up = node("up", "upscale-image")
const NAMES = ["the mug", "the lamp", "the cat", "the chair", "the plant", "the book"]

describe("Segment Objects: the downstream count follows the objects named", () => {
  it("the Objects output is sized by the node's own hold rule, never past the most objects a run takes", () => {
    const objects = definition.handles.outputs.find((o) => o.id === "objects") as { listRule?: keyof typeof UNIT_LIST_RULES; listLimit?: number } | undefined
    expect(objects?.listRule).toBe("object-segment-cutouts")
    expect(UNIT_LIST_RULES[objects!.listRule!]).toBe(objectSegmentImagesHeld)
    expect(objects?.listLimit).toBe(OBJECT_SEGMENT_MAX_OBJECTS)
    expect(objects?.listLimit).toBe(OBJECT_SEGMENT_OBJECTS.max)
    expect(definition.defaultData.objects).toEqual([])
  })

  it("more names than a run takes (the run is refused): quoted at the most a run takes, as the node's own hold is", () => {
    for (const count of [7, 50, 100_000]) {
      const data = { objects: Array.from({ length: count }, (_, i) => `object ${i + 1}`), resolution: "1K" }
      const s = node("s", definition.type, data)
      const runs = runsMade(up, [s, up], [objectsWire], new Set(["s", "up"]))
      expect(runs, `${count} names`).toBe(OBJECT_SEGMENT_MAX_OBJECTS)
      expect(runs).toBe(objectSegmentImagesHeld(data))
    }
  })

  for (let count = 1; count <= NAMES.length; count++) {
    it(`${count} name(s): the next node runs ${count} time(s), the cutouts the node is held for`, () => {
      const data = { objects: NAMES.slice(0, count), resolution: "1K" }
      const s = node("s", definition.type, data)
      const runs = runsMade(up, [s, up], [objectsWire], new Set(["s", "up"]))
      expect(runs).toBe(count)
      expect(runs).toBe(objectSegmentImagesHeld(data))
    })
  }

  it("run once per picture: the pictures times the cutouts held per run", () => {
    const pictures = node("l", "list", { items: "https://r2/a.png\nhttps://r2/b.png" })
    const intoSegment = { id: "l-s", source: "l", target: "s", targetHandle: "image" }
    const data = { objects: NAMES.slice(0, 3), resolution: "2K" }
    const s = node("s", definition.type, data)
    expect(runsMade(up, [pictures, s, up], [intoSegment, objectsWire], new Set(["l", "s", "up"]))).toBe(2 * objectSegmentImagesHeld(data))
  })

  it("no names (a marked picture alone): the most one run makes, exactly what the node holds for", () => {
    for (const objects of [[], undefined, null]) {
      const data = { objects, resolution: "1K" }
      const s = node("s", definition.type, data)
      const runs = runsMade(up, [s, up], [objectsWire], new Set(["s", "up"]))
      expect(runs, JSON.stringify(objects)).toBe(objectSegmentImagesHeld(data))
      expect(runs).toBe(OBJECT_SEGMENT_MAX_OBJECTS)
    }
  })

  it("names saved in any shape: the downstream count is the node's own hold, whatever the value", () => {
    for (const objects of ["the mug", 3, true, { a: 1 }, ["", "  "], ["a", 5, null], [["the mug"]]]) {
      const data = { objects, resolution: "1K" }
      const s = node("s", definition.type, data)
      const held = objectSegmentImagesHeld(data)
      const runs = runsMade(up, [s, up], [objectsWire], new Set(["s", "up"]))
      // A hold of one is one run (an Each wire over one item does not fan out).
      expect(runs, JSON.stringify(objects)).toBe(Math.max(1, held))
    }
  })

  it("after a run, the cutouts it made replace the count", () => {
    const data = { objects: [], resolution: "1K", generatedObjectUrls: ["https://r2/a.png", "https://r2/b.png"] }
    const s = node("s", definition.type, data)
    expect(runsMade(up, [s, up], [objectsWire], new Set(["up"]))).toBe(2)
  })

  it("two Segment Objects wired into each other (a cycle, which never runs): a finite count, no endless walk", () => {
    const a = node("a", definition.type, { objects: NAMES.slice(0, 2) })
    const b = node("b", definition.type, { objects: NAMES.slice(0, 3) })
    const edges = [
      { id: "a-b", source: "a", target: "b", sourceHandle: "objects", targetHandle: "image" },
      { id: "b-a", source: "b", target: "a", sourceHandle: "objects", targetHandle: "image" },
      { id: "b-up", source: "b", target: "up", sourceHandle: "objects", targetHandle: "image" },
    ]
    const nodes = [a, b, up]
    for (const target of nodes) {
      const runs = runsMade(target, nodes, edges, new Set(["a", "b", "up"]))
      expect(Number.isFinite(runs), target.id).toBe(true)
      expect(runs).toBeGreaterThanOrEqual(1)
    }
  })
})
