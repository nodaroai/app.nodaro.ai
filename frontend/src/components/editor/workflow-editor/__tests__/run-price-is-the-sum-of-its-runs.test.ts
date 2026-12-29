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
const cases = LIST_RUN_CASES.filter(({ nodes, node }) => PRICED.has(nodes.find(({ id }) => id === node)!.type))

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
  })
})
