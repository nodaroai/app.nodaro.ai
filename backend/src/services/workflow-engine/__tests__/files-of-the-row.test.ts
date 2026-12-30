/** Files that a step puts in an order set on it, or reads off its wires itself. */
import { describe, expect, it } from "vitest"

import { buildPayload } from "../payload-builder.js"
import { resolveNodeInputs } from "../input-resolver.js"
import type { SimpleEdge, SimpleNode } from "../types.js"

const url = (name: string) => `https://cdn.example.com/${name}`
const list = (id: string, type: string, ...values: string[]): SimpleNode => ({ id, type: "list", data: { columns: [{ id: "c", handleId: "c", name: "c", type }], rows: values.map((value) => [value]) } })
const holding = (id: string, type: string, link: string): SimpleNode => ({ id, type, data: { url: link } })
const wire = (source: string, targetHandle: string, sourceHandle: string, outputMode?: string): SimpleEdge => ({ id: `${source}-${sourceHandle}`, source, target: "run", sourceHandle, targetHandle, ...(outputMode && { data: { outputMode } }) })

function sent(run: SimpleNode, others: SimpleNode[], edges: SimpleEdge[], row?: number): Record<string, unknown> {
  const nodes = [...others, run]
  const inputs = resolveNodeInputs(run, edges, {}, nodes, undefined, row, row === undefined ? [] : [edges.at(-1)!.id])
  return buildPayload(run, "job", inputs, undefined, { nodes, edges, nodeStates: {}, ...(row !== undefined && { listRow: row }) } as never).payload as unknown as Record<string, unknown>
}

describe("an order set on a step keeps every file of a source", () => {
  const L = list("L", "audio-url", url("1.mp3"), url("2.mp3"))
  const one = holding("one", "upload-audio", url("one.mp3"))
  const last = holding("last", "upload-audio", url("last.mp3"))
  const edges = [wire("L", "in", "c", "all"), wire("one", "in", "audio"), wire("last", "in", "audio")]

  it("Mix Audio: a Bundle stays together, and a source the order does not name comes last", () => {
    expect(sent({ id: "run", type: "mix-audio", data: { trackOrder: ["one", "L"] } }, [L, one, last], edges).audioUrls).toEqual(["one.mp3", "1.mp3", "2.mp3", "last.mp3"].map(url))
  })
  it("Combine Audio", () => {
    const { segments } = sent({ id: "run", type: "combine-audio", data: { segmentOrder: ["one", "L"] } }, [L, one, last], edges) as { segments: { url: string }[] }
    expect(segments.map((segment) => segment.url)).toEqual(["one.mp3", "1.mp3", "2.mp3", "last.mp3"].map(url))
  })
  it("Combine Videos", () => {
    const clips = list("L", "video-url", url("1.mp4"), url("2.mp4"))
    const clip = holding("one", "upload-video", url("one.mp4"))
    expect(sent({ id: "run", type: "combine-videos", data: { clipOrder: ["one", "L"] } }, [clips, clip], [wire("L", "in", "c", "all"), wire("one", "in", "video")]).videoUrls).toEqual(["one.mp4", "1.mp4", "2.mp4"].map(url))
  })
})

describe("a run of a list reads its own row", () => {
  it("3D Scene: the row's picture and clip, each with what is set for its source", () => {
    const L: SimpleNode = { id: "L", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "p", type: "image-url" }, { id: "v", handleId: "v", name: "v", type: "video-url" }], rows: [[url("a.png"), url("a.mp4")], [url("b.png"), url("b.mp4")]] } }
    const run: SimpleNode = { id: "run", type: "generate-3d-scene", data: { scenePrompt: "a street", referenceRoles: { L: "layout" } } }
    const { references } = sent(run, [L], [wire("L", "references", "p"), wire("L", "references", "v")], 1) as { references: unknown[] }
    expect(references).toEqual([
      { id: "L", url: url("b.png"), kind: "image", role: "layout" },
      { id: "L-2", url: url("b.mp4"), kind: "video", role: "layout" },
    ])
  })
  it("Text to Audio: the row's words on Audio Style", () => {
    const L = list("L", "text", "slow and warm", "fast and bright")
    const run: SimpleNode = { id: "run", type: "text-to-audio", data: { prompt: "a sound" } }
    const said = [0, 1].map((row) => String(sent(run, [L], [wire("L", "audio-style", "c")], row).prompt))
    expect(said[0]).toContain("slow and warm")
    expect(said[1]).toContain("fast and bright")
    expect(said[1]).not.toContain("slow")
  })
})
