// @test-units-by-name prices videos behind Lists and a Collect; none is a unit
/**
 * A workflow saved through the API can hold what the editor never draws: a
 * wire whose handle is not a name, or that ends nowhere, a model that is a
 * number, thousands of Lists filled one from another.
 * A run's estimate and a published app's listed price answer for it as for any
 * other graph.
 */
import { withNamedHandles } from "@nodaro/render-rules"
import { describe, expect, it, vi } from "vitest"

// The price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { exposedListNodeIds } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { estimateWorkflowCredits, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PIC = "https://cdn.example/picture.png"
const { "bytedance-pro:5s:480p": fromPicture, "bytedance-pro:5s:720p": fromText } = STATIC_CREDIT_COSTS as Record<string, number>
const video: EstimateNode = { id: "v", type: "generate-video", data: { prompt: "a fox in the snow", provider: "bytedance-pro" } }

/** What a run is estimated at, and an app of the same graph listed from. */
async function figures(nodes: EstimateNode[], edges: EstimateEdge[]): Promise<number[]> {
  const { floor } = await estimateWorkflowListingRange(nodes, edges, { publishType: "app", replaceableMediaNodeIds: new Set() })
  return [await estimateWorkflowCredits(nodes, edges), floor.preview]
}

describe("a graph saved through the API", () => {
  it.each([["an object", { id: "image" }], ["a number", 3], ["true", true], ["a list", ["image"]]] as const)(
    "a wire out of a Collect whose handle is %s is a wire with none", async (_name, handle) => {
      const nodes: EstimateNode[] = [{ id: "pic", type: "upload-image", data: { url: PIC } }, { id: "all", type: "collect", data: {} }, video]
      const graph = (sourceHandle: unknown): EstimateEdge[] => [
        { source: "pic", target: "all", targetHandle: "in", sourceHandle: "image" },
        { source: "all", target: "v", targetHandle: "startFrame", sourceHandle } as EstimateEdge,
      ]
      expect(await figures(nodes, graph(handle))).toEqual(await figures(nodes, graph(undefined)))
      expect(await figures(nodes, graph("out-image"))).toEqual([fromPicture, fromPicture])
    })

  it.each([["null", null], ["a number", 3], ["nothing", undefined]] as const)("a wire that has %s at one end is none, beside the picture an app asks for", async (_name, end) => {
    const nodes: EstimateNode[] = [{ id: "pic", type: "upload-image", data: {} }, video]
    const drawn: EstimateEdge = { source: "pic", target: "v", sourceHandle: "image", targetHandle: "startFrame" }
    const listed = (...more: unknown[]) => estimateWorkflowListingRange(nodes, [drawn, ...more] as EstimateEdge[], { publishType: "app", replaceableMediaNodeIds: new Set(["pic"]) })
    const alone = await listed()
    expect([alone.floor.preview, alone.ceiling.preview]).toEqual([fromPicture, fromText])
    for (const wire of [{ source: "pic", target: end }, { source: end, target: "v", targetHandle: "startFrame" }]) expect(await listed(wire)).toEqual(alone)
  })

  it("a model that is no name is one not set, on a node of several too", async () => {
    const list: EstimateNode = { id: "l", type: "list", data: { columns: [{ id: "a", handleId: "a", name: "Prompt" }], rows: [["a fox"], ["a hare"]] } }
    const image = (data: Record<string, unknown>): EstimateNode => ({ id: "i", type: "generate-image", data: { prompt: "a fox", providers: ["nano-banana", "nano-banana-pro"], ...data } })
    const wire: EstimateEdge = { source: "l", sourceHandle: "a", target: "i", targetHandle: "prompt" }
    const plan = (data: Record<string, unknown>): EstimateNode => ({ id: "plan", type: "edit-plan", data: { mode: "clips", count: 5, ...data } })
    const from = async (...asked: Parameters<typeof estimateWorkflowListingRange>) => (await estimateWorkflowListingRange(...asked)).floor
    const app = { publishType: "app", replaceableMediaNodeIds: new Set<string>() } as const
    for (const provider of [7, { id: "nano-banana" }, ["nano-banana"]]) expect(await from([list, image({ provider })], [wire], app)).toEqual(await from([list, image({})], [wire], app))
    for (const providers of [5, "nano-banana", { length: 2 }]) expect(await from([plan({ providers })], [], app)).toEqual(await from([plan({})], [], app))
  })

  it.each([
    ["a writing model that is no name", "llm-chat", { prompt: "a fox" }, "llmModel", [7, ["a"], { id: "a" }]],
    ["platforms that are no list", "image-overlay", {}, "variants", [7, true, { length: 2 }]],
    ["a repeat that is no number, on a node of several models", "generate-image", { prompt: "a fox", providers: ["nano-banana", "nano-banana-pro"] }, "repeatCount", ["often", { count: 3 }, ["x", 2]]],
    ["a name that is no text", "text-prompt", { text: "a fox" }, "label", [7, true, { a: "fox" }]],
    ["columns that are no list", "list", { items: ["a fox", "a hare"] }, "columns", ["none", 7, { length: 2 }]],
  ] as const)("%s: listed as an app without it", async (_name, type, data, field, odd) => {
    const listed = (value?: unknown) => {
      const nodes: EstimateNode[] = [{ id: "odd", type, data: { ...data, ...(value !== undefined ? { [field]: value } : {}) } }, video]
      return estimateWorkflowListingRange(nodes, [], { publishType: "app", exposedListNodeIds: exposedListNodeIds(undefined, nodes), replaceableMediaNodeIds: new Set() })
    }
    const without = await listed()
    expect(without.floor.preview).toBeGreaterThan(0)
    for (const value of odd) expect(await listed(value)).toEqual(without)
  })

  it.each([1, "b"])("a List whose second column is named %j, wired by that: priced as the run reads the wire", async (name) => {
    const list: EstimateNode = {
      id: "l", type: "list",
      data: { columns: [{ id: "a", handleId: "a", name: "Picture", type: "image-url" }, { id: "b", handleId: name, name: "Spare", type: "image-url" }], rows: [[PIC, ""], [PIC, ""]] },
    }
    const edges = [{ source: "l", sourceHandle: name, target: "v", targetHandle: "startFrame" }] as unknown as EstimateEdge[]
    // A run takes its wires as the estimate does: a number names no column, so the first one is read.
    const reserved = reservedForVideo([list, video] as unknown as SimpleNode[], withNamedHandles(edges) as DrawnWire[], "v")
    expect(reserved).toEqual(typeof name === "number" ? [fromPicture, fromPicture] : [fromText])
    const total = reserved.reduce((a, b) => a + b, 0)
    expect(await figures([list, video], edges)).toEqual([total, total])
  })

  /** `n` Lists of a column each, filled one from another, the last on a video: it runs once for each of the first one's three pictures. */
  const chain = (n: number): [EstimateNode[], EstimateEdge[]] => {
    const list = (i: number): EstimateNode => ({
      id: `l${i}`, type: "list",
      data: { columns: [{ id: "c", handleId: "c", name: "Picture", type: "image-url", ...(i > 0 && { connectedSourceId: `l${i - 1}` }) }], rows: i > 0 ? [[""]] : [[PIC], [PIC], [PIC]] },
    })
    return [
      [...Array.from({ length: n }, (_, i) => list(i)), video],
      [
        ...Array.from({ length: n - 1 }, (_, i) => ({ source: `l${i}`, sourceHandle: "c", target: `l${i + 1}`, targetHandle: "c_in" })),
        { source: `l${n - 1}`, sourceHandle: "c", target: "v", targetHandle: "startFrame" },
      ],
    ]
  }

  it("two thousand Lists filled one from another run the video once per item of the first", async () => {
    expect(await figures(...chain(2_000))).toEqual([3 * fromPicture!, 3 * fromPicture!])
  })

  it("each of two thousand filled from the next, and by its older wire from the one after it", async () => {
    const [nodes, edges] = chain(2_000)
    const skipping = Array.from({ length: 1_998 }, (_, i): EstimateEdge => ({ source: `l${i}`, sourceHandle: "c", target: `l${i + 2}`, targetHandle: "in" }))
    expect(await figures(nodes, [...edges, ...skipping])).toEqual([3 * fromPicture!, 3 * fromPicture!])
  })

  /** `n` Modify Images on Each wires, each run by the pictures of the one before it and the first by a List of two; the last on a video. In a ring the last leads back to the first. */
  const edits = (n: number, ring = false): [EstimateNode[], EstimateEdge[]] => {
    const each = (source: string, target: string, targetHandle: string): EstimateEdge => ({ source, sourceHandle: "output", target, targetHandle, data: { outputMode: "each" } })
    const pictures: EstimateNode = { id: "two", type: "list", data: { columns: [{ id: "c", handleId: "c", name: "Picture", type: "image-url" }], rows: [[PIC], [PIC]] } }
    return [
      [pictures, ...Array.from({ length: n }, (_, i): EstimateNode => ({ id: `m${i}`, type: "modify-image", data: { prompt: "a hat" } })), video],
      [
        { source: "two", sourceHandle: "c", target: "m0", targetHandle: "image" },
        ...Array.from({ length: n - 1 }, (_, i) => each(`m${i}`, `m${i + 1}`, "image")),
        ...(ring ? [each(`m${n - 1}`, "m0", "references")] : []),
        each(`m${n - 1}`, "v", "startFrame"),
      ],
    ]
  }

  it.each([["two thousand", "row", 2_000, false], ["a thousand", "ring", 1_000, true]] as const)(
    "%s Modify Images in a %s are priced as two of them are, and one edit more for each further", async (_count, _shape, n, ring) => {
      const [[one], [two], [short]] = [await figures(...edits(1)), await figures(...edits(2)), await figures(...edits(2, ring))]
      const total = short! + (n - 2) * (two! - one!)
      expect(one).toBeGreaterThan(2 * fromPicture!)
      expect(await figures(...edits(n, ring))).toEqual([total, total])
    })

  /** `n` Trims of a clip in a row, each wired to the next `wires` times. */
  const cuts = (n: number, wires: number): [EstimateNode[], EstimateEdge[]] => [
    [{ id: "t0", type: "upload-video", data: { url: "https://cdn.example/clip.mp4", duration: 12, fps: 30 } }, ...Array.from({ length: n }, (_, i): EstimateNode => ({ id: `t${i + 1}`, type: "trim-video", data: {} }))],
    Array.from({ length: n * wires }, (_, i): EstimateEdge => ({ source: `t${Math.floor(i / wires)}`, sourceHandle: "video", target: `t${Math.floor(i / wires) + 1}`, targetHandle: "video" })),
  ]

  it("two thousand Trims in a row are estimated as as many of one", async () => {
    expect(await estimateWorkflowCredits(...cuts(2_000, 1))).toBe(2_000 * await estimateWorkflowCredits(...cuts(1, 1)))
  })

  it("forty Trims, each wired twice to the next, are priced as those wired once", async () => {
    expect(await figures(...cuts(40, 2))).toEqual(await figures(...cuts(40, 1)))
  })

  it("a List whose wire brings nothing over the pictures it brought before: a run is made from those", async () => {
    const list = (id: string, rows: string[][], connectedSourceId?: string): EstimateNode =>
      ({ id, type: "list", data: { columns: [{ id: "c", handleId: "c", name: "Picture", type: "image-url", ...(connectedSourceId && { connectedSourceId }) }], rows } })
    const edges: EstimateEdge[] = [{ source: "empty", sourceHandle: "c", target: "l", targetHandle: "c_in" }, { source: "l", sourceHandle: "c", target: "v", targetHandle: "startFrame" }]
    expect(await figures([list("empty", [[""]]), list("l", [[PIC], [PIC], [PIC]], "empty"), video], edges)).toEqual([3 * fromPicture!, 3 * fromPicture!])
  })

  it("an app whose user fills the first of them is listed at its items, and at a price per further one", async () => {
    const [nodes, edges] = chain(50)
    const settings = { presentationSettings: { inputItems: [{ type: "node", nodeId: "l0" }] } }
    const { floor, ceiling } = await estimateWorkflowListingRange(nodes, edges, {
      publishType: "app", replaceableMediaNodeIds: new Set(), exposedListNodeIds: exposedListNodeIds(settings, nodes as never), snapshotSettings: settings,
    })
    expect([floor.preview, floor.previewPerItem, ceiling.preview]).toEqual([3 * fromPicture!, fromPicture, Math.max(3 * fromPicture!, fromText!)])
  })
})
