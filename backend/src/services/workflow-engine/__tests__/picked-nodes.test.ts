/** The node picked in a panel says which of the wires a run reads; what it reads is that wire's own, by the row of the run. */
import { describe, expect, it } from "vitest"

import { resolveNodeInputs } from "../input-resolver.js"
import type { SimpleEdge, SimpleNode } from "../types.js"

const url = (name: string) => `https://cdn.example.com/${name}`
const picture = (id: string): SimpleNode => ({ id, type: "upload-image", data: { url: url(`${id}.png`) } })
const pictures = (id: string, ...names: string[]): SimpleNode => ({ id, type: "list", data: { columns: [{ id: "c", handleId: "c", name: "c", type: "image-url" }, { id: "w", handleId: "w", name: "w", type: "text" }], rows: names.map((name) => [name && url(name), "words"]) } })
const wire = (source: string, targetHandle: string, sourceHandle = "image"): SimpleEdge => ({ id: `${source}-${targetHandle}`, source, target: "run", sourceHandle, targetHandle })
const run = (type: string, data: Record<string, unknown> = {}): SimpleNode => ({ id: "run", type, data })
const read = (node: SimpleNode, others: SimpleNode[], edges: SimpleEdge[], row?: number, driving: string[] = []) => resolveNodeInputs(node, edges, {}, [...others, node], undefined, row, driving)

describe.each(["lip-sync", "speech-to-video"])("the picture picked on %s", (type) => {
  const both = [wire("a", "image"), wire("b", "image")]

  it("is the one its own wire brings, whichever was drawn last", () => {
    expect(read(run(type, { selectedImageNodeId: "a" }), [picture("a"), picture("b")], both).imageUrl).toBe(url("a.png"))
    expect(read(run(type, { selectedImageNodeId: "b" }), [picture("a"), picture("b")], both).imageUrl).toBe(url("b.png"))
    expect(read(run(type), [picture("a"), picture("b")], both).imageUrl).toBe(url("b.png"))
  })
  it("is the row of a picked List, and nothing where that row is empty", () => {
    const L = pictures("L", "1.png", "", "3.png")
    const made = (row: number) => read(run(type, { selectedImageNodeId: "L" }), [L], [wire("L", "image", "c")], row, ["L-image"]).imageUrl
    expect([0, 1, 2].map(made)).toEqual([url("1.png"), undefined, url("3.png")])
  })
  it("fills the input when it is not wired and nothing else is, and never takes the place of a wire", () => {
    const node = run(type, { selectedImageNodeId: "a" })
    expect(read(node, [picture("a")], []).imageUrl).toBe(url("a.png"))
    expect(read(node, [picture("a"), picture("b")], [wire("b", "image")]).imageUrl).toBe(url("b.png"))
  })
})

describe("the first frame picked on Generate Video", () => {
  const node = run("generate-video", { selectedStartFrameNodeId: "a" })
  it("comes after the Start Frame wire and ahead of a picture on an input that names no place", () => {
    expect(read(node, [picture("a"), picture("b")], [wire("b", "startFrame")])).toMatchObject({ startFrameUrl: url("b.png") })
    expect(read(node, [picture("a"), picture("b")], [wire("b", "startFrame")]).imageUrl).toBeUndefined()
    expect(read(node, [picture("a"), picture("b")], [wire("b", "in")]).imageUrl).toBe(url("a.png"))
  })
  it("a List picked there keeps the row of the run", () => {
    const L = pictures("L", "1.png", "2.png")
    expect(read(run("generate-video", { selectedStartFrameNodeId: "L" }), [L], [wire("L", "in", "c")], 1, ["L-in"]).imageUrl).toBe(url("2.png"))
  })
})
