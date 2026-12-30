/**
 * The price of a node that lists run is the sum of what its runs cost: each
 * request the Run button sends is priced as a node of its own, with that
 * request's settings, pictures, clips and sounds and no list on the canvas, and
 * the prices together are the node's line in the estimate, whichever engine is to
 * make the runs. Every canvas of the shared cases is asked.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))

import { LIST_RUN_CASES } from "../../../../../../packages/render-rules/fixtures/list-run-cases"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { isSeedanceRefQuoteKey, parseSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { estimateRunCreditLines } from "../estimate-run-credits"
import { browserRunsOf } from "./list-run-requests"

/** A stand-in price of its own for every id, and for every quote by what it is asked for. */
function priceOf(id: string): number {
  const quote = isSeedanceRefQuoteKey(id) ? parseSeedanceRefQuoteKey(id) : undefined
  const asked = quote ? JSON.stringify([quote.provider, quote.resolution, quote.duration, quote.referenceVideoUrls, quote.unknownReferenceVideos, quote.soundtrackAudioUrl]) : id
  return 1 + [...asked].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99_991, 7)
}

const PRICED = new Set(["generate-video", "image-to-video", "text-to-video", "generate-image", "modify-image"])
const view = (name: string) => ({ name, url: `https://cdn.example/kira-${name}.png` })
/** Rows that name other views of a character: on a model charged by its pictures each run costs another number of them. */
const NAMED_PER_ROW = ["gpt-image-2-6-sunburst", "nano-banana"].map((provider) => ({
  name: `rows that mention one, three and no views of a character on ${provider}`,
  nodes: [
    { id: "kira", type: "character", data: { characterName: "Kira", sourceImageUrl: "https://cdn.example/kira.png", expressions: [view("smile"), view("frown"), view("laugh")] } },
    { id: "L", type: "list", data: { columns: [{ id: "W", handleId: "W", name: "Words", type: "text" }], rows: [["@kira:1:smile"], ["@kira:1:smile beside @kira:2:frown and @kira:3:laugh"], ["a street"]] } },
    { id: "run", type: "generate-image", data: { provider } },
  ],
  edges: [{ id: "a", source: "kira", sourceHandle: "characterRef", target: "run", targetHandle: "references" }, { id: "b", source: "L", sourceHandle: "W", target: "run", targetHandle: "prompt" }],
  node: "run",
  refused: undefined,
}))
/** A start frame, and in two of three rows a picture to refer to: a model that charges the two together apart has two prices for these runs. */
const FRAME_AND_REFERENCE = {
  name: "a picture to refer to beside a start frame, in some of the rows",
  nodes: [
    { id: "L", type: "list", data: { columns: [{ id: "W", handleId: "W", name: "Words", type: "text" }, { id: "P", handleId: "P", name: "Picture", type: "image-url" }], rows: [["w", "https://cdn.example/a.png"], ["x", ""], ["y", "https://cdn.example/c.png"]] } },
    { id: "start", type: "upload-image", data: { url: "https://cdn.example/start.png" } },
    { id: "run", type: "generate-video", data: { provider: "kling-3-omni", duration: 5, resolution: "720p" } },
  ],
  edges: [
    { id: "a", source: "L", sourceHandle: "W", target: "run", targetHandle: "prompt" },
    { id: "b", source: "L", sourceHandle: "P", target: "run", targetHandle: "imageReferences" },
    { id: "c", source: "start", sourceHandle: "image", target: "run", targetHandle: "startFrame" },
  ],
  node: "run",
  refused: undefined,
}
const cases = [...LIST_RUN_CASES.filter(({ nodes, node }) => PRICED.has(nodes.find(({ id }) => id === node)!.type)), ...NAMED_PER_ROW, FRAME_AND_REFERENCE]

/** The canvas of one request: its node alone, with everything the request names wired in from uploads. */
function canvasOf(body: Record<string, unknown>, path: string, node: WorkflowNode): { node: WorkflowNode; nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const isModify = node.type === "modify-image"
  const links = (value: unknown) => (Array.isArray(value) ? (value as string[]) : [])
  const wired: Array<[kind: string, url: string, pip: string]> = [
    ...(typeof body.imageUrl === "string" ? [["image", body.imageUrl, isModify ? "image" : "startFrame"] as [string, string, string]] : []),
    ...(typeof body.endFrameUrl === "string" ? [["image", body.endFrameUrl, "endFrame"] as [string, string, string]] : []),
    ...links(body.referenceImageUrls).map((url): [string, string, string] => ["image", url, node.type === "generate-image" || isModify ? "references" : "imageReferences"]),
    ...links(body.referenceVideoUrls).map((url): [string, string, string] => ["video", url, "videoReferences"]),
    ...links(body.referenceAudioUrls).map((url): [string, string, string] => ["audio", url, "audioReferences"]),
  ]
  const { provider, duration, aspectRatio, resolution, quality } = body
  const given = Object.fromEntries(Object.entries({ provider, duration, aspectRatio, resolution, quality }).filter(([, value]) => value !== undefined))
  const { fieldMappings: _mapped, referenceImageOrder: _order, connectedRefImageOrder: _older, repeatCount: _repeats, providers: _models, ...own } = node.data as Record<string, unknown>
  const type = PRICED.has(node.type ?? "") && node.type?.endsWith("video") ? "generate-video" : node.type
  const alone = { ...node, type, data: { ...own, ...given } } as WorkflowNode
  const uploads = wired.map(([kind, url], i) => ({ id: `u${i}`, type: `upload-${kind}`, position: { x: 0, y: 0 }, data: { url } })) as unknown as WorkflowNode[]
  const edges = wired.map(([kind, , pip], i) => ({ id: `w${i}`, source: `u${i}`, sourceHandle: kind, target: node.id, targetHandle: pip })) as WorkflowEdge[]
  return { node: alone, nodes: [...uploads, alone], edges }
}

describe("the price of a node is the sum of the prices of its runs", () => {
  it("asks more than fifty canvases", () => expect(cases.length).toBeGreaterThan(50))

  it.each(cases)("$name", async (canvas) => {
    const nodes = canvas.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
    const edges = canvas.edges as unknown as WorkflowEdge[]
    const node = nodes.find(({ id }) => id === canvas.node)!
    const runs = await browserRunsOf(canvas, canvas.node)
    const alone = runs.flatMap(({ body, path }) => (body ? [canvasOf(body, path!, node)] : []))
    const costs = alone.map((one) => estimateRunCreditLines([one.node], one.nodes, one.edges, priceOf, "browser")[0]!.credits)
    const shown = (["browser", "server"] as const).map((engine) => estimateRunCreditLines([node], nodes, edges, priceOf, engine)[0]!.credits)
    const sum = costs.reduce((all, cost) => all + cost, 0)
    // A row that its node turns away before it starts costs nothing, and is still counted: the price may only be above.
    if (canvas.refused) expect(Math.min(...shown)).toBeGreaterThan(sum)
    else expect(shown).toEqual([sum, sum])
  }, scaledTimeout(10_000))
})

describe("a batch whose takes are not equally long", () => {
  const clip = (sec: number) => ({ url: `https://cdn.example/1280x720-${sec}s.mp4`, duration: sec, timestamp: "t", jobId: `j${sec}` })
  const at = (one: object) => ({ position: { x: 0, y: 0 }, ...one }) as unknown as WorkflowNode
  const edit = at({ id: "run", type: "video-to-video", data: { provider: "wan-videoedit", prompt: "x", resolution: "720p" } })
  const batch = (shown: number, ...takes: ReturnType<typeof clip>[]) => {
    const urls = takes.map(({ url }) => url)
    return at({ id: "vid", type: "trim-video", data: { generatedVideoUrl: urls[shown], generatedResults: takes, activeResultIndex: shown, __listResults: urls, __alignedListResults: urls } })
  }
  const wire = [{ id: "a", source: "vid", sourceHandle: "video", target: "run", targetHandle: "video", data: { outputMode: "each" } }] as unknown as WorkflowEdge[]
  const lineOf = (source: WorkflowNode, engine: "browser" | "server") => estimateRunCreditLines([edit], [source, edit], wire, priceOf, engine)[0]!.credits

  it.each(["browser", "server"] as const)("costs what its takes cost one by one, whichever the card shows (%s)", (engine) => {
    const [short, long] = [clip(5), clip(10)].map((one) => lineOf(batch(0, one), engine))
    expect(short).not.toBe(long)
    expect(lineOf(batch(0, clip(5), clip(10)), engine)).toBe(short! + long!)
    expect(lineOf(batch(1, clip(5), clip(10)), engine)).toBe(short! + long!)
  })
})
