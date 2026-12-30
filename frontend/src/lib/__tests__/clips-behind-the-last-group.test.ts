/**
 * The runs of a node whose rows each send another clip are priced clip by clip, up to
 * as many as are told apart. How long the clips behind those are, the server alone
 * knows, so their runs are asked for as runs of a clip not known: at the worst case,
 * never at the price of another clip.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

import { estimateRunCreditLines, runModelIds } from "@/components/editor/workflow-editor/estimate-run-credits"
import { isSeedanceRefQuoteKey, parseSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const TOLD_APART = 32
const LONGEST = 15
/** A List of `rows` clips, those behind the last run told apart longer than all before, into the node. */
function canvas(rows: number, type: string, data: Record<string, unknown>, input: string, column = "video-url") {
  const files = Array.from({ length: rows }, (_, i) => `https://cdn.example/${i}-${i < TOLD_APART ? 4 : LONGEST}s.mp4`)
  const list = { id: "list", type: "list", position: { x: 0, y: 0 }, data: { columns: [{ id: "V", handleId: "V", name: "V", type: column }], rows: files.map((file) => [file]) } }
  const node = { id: "run", type, position: { x: 0, y: 0 }, data }
  const edges = [{ id: "a", source: "list", sourceHandle: "V", target: "run", targetHandle: input, data: { outputMode: "each" } }]
  return { node: node as unknown as WorkflowNode, nodes: [list, node] as unknown as WorkflowNode[], edges: edges as unknown as WorkflowEdge[] }
}
const quotesOf = ({ node, nodes, edges }: ReturnType<typeof canvas>) => runModelIds([node], nodes, edges, "browser").filter(isSeedanceRefQuoteKey).map((key) => parseSeedanceRefQuoteKey(key)!)
/** The server's answer: ten a second of the clip, and the longest there is for one it does not know. */
const priceOf = (id: string): number => {
  const asked = isSeedanceRefQuoteKey(id) ? parseSeedanceRefQuoteKey(id)! : undefined
  if (!asked) return 0
  return asked.unknownReferenceVideos ? 10 * LONGEST : 10 * Number(/-(\d+)s\.mp4/.exec(asked.referenceVideoUrls[0] ?? "")?.[1] ?? 0)
}

describe("a list of more clips than are priced one by one", () => {
  const video = { provider: "seedance-2-5", prompt: "a fox", duration: 5 }

  it("the figure is no less than what the runs hold", () => {
    const { node, nodes, edges } = canvas(40, "generate-video", video, "videoReferences")
    const holds = TOLD_APART * 40 + 8 * 10 * LONGEST
    expect(estimateRunCreditLines([node], nodes, edges, priceOf, "browser")[0]!.credits).toBe(holds)
    expect(estimateRunCreditLines([node], nodes, edges, priceOf, "server")[0]!.credits).toBe(holds)
  })

  it("starts with the first clip that is not told apart, and no sooner", () => {
    const isUnknown = (rows: number) => quotesOf(canvas(rows, "generate-video", video, "videoReferences")).filter((asked) => asked.unknownReferenceVideos)
    expect(isUnknown(TOLD_APART)).toEqual([])
    expect(isUnknown(TOLD_APART + 1).map((asked) => [asked.referenceVideoUrls, asked.unknownReferenceVideos])).toEqual([[[], 1]])
  })

  it("a node priced by its one file asks without the file, which the server gives no price for", () => {
    const quotes = quotesOf(canvas(40, "extend-video", { provider: "seedance-2-5-extend", duration: 5 }, "video"))
    expect(quotes).toHaveLength(TOLD_APART + 1)
    expect(quotes.filter((asked) => asked.runQuote!.params.videoUrl === undefined)).toHaveLength(1)
  })
})
