import { describe, it, expect } from "vitest"
import { renderHook } from "@testing-library/react"
import { estimateRunCreditLines, estimateRunCredits, runModelIds } from "../estimate-run-credits"
import { NO_RERUNS } from "../priced-run"
import { getCostFactors } from "../types"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { getCachedModelCredits } from "@/hooks/use-model-credit-cost"
import { useNodeVideoPrice } from "@/hooks/use-seedance-ref-price"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"

/**
 * A Seedance run with reference video(s) is billed input + output seconds, so
 * the run estimate (Execute badge, run confirm, precheck, app runner) prices it
 * at the server's quote from the probed clips — the quote key is in the ids it
 * fetches, and a cached quote wins over the row price.
 */

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as unknown as WorkflowNode

const upload = node("clip", "upload-video", { url: "https://cdn.example/clip.mp4" })
const gv = node("gv", "generate-video", { provider: "seedance-2-5", duration: 8, resolution: "720p" })
const edges = [{ id: "e", source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" } as WorkflowEdge]
const all = [upload, gv]

describe("run estimate — Seedance reference-video quote", () => {
  const key = seedanceRefQuoteKeyFor(gv, all, edges)!
  const row = getModelIdentifier(gv, edges, all)

  it("fetches the node's quote key along with its row", () => {
    expect(runModelIds([gv], all, edges)).toEqual(expect.arrayContaining([row, key]))
  })

  it("prices the node at its cached quote, not the row", () => {
    const cached = (id: string) => (id === key ? 1911 : id === row ? 760 : undefined)
    expect(estimateRunCredits([gv], all, edges, cached)).toBe(1911)
  })

  it("falls back to the row while the quote is not cached", () => {
    expect(estimateRunCredits([gv], all, edges, (id) => (id === row ? 760 : undefined))).toBe(760)
  })

  it("a whole run that re-renders the clip's source quotes the clip as unknown (a different key)", () => {
    const producer = node("clip", "generate-video", { provider: "kling-3.0", duration: 5, generatedVideoUrl: "https://cdn.example/old.mp4" })
    const whole = [producer, gv]
    const single = seedanceRefQuoteKeyFor(gv, whole, edges)!
    const rerun = seedanceRefQuoteKeyFor(gv, whole, edges, new Set(["clip", "gv"]))!
    expect(rerun).not.toBe(single)
    expect(runModelIds(whole, whole, edges)).toContain(rerun)
  })
})

// An Extend Video charged for the seconds of the clip it sends is priced by its
// row once per second of the run; the server's quote has counted them already.
describe("run estimate — an Extend Video quoted on its clip", () => {
  const source = node("clip", "upload-video", { url: "https://cdn.example/clip.mp4", metadata: { durationSeconds: 8, mediaUrl: "https://cdn.example/clip.mp4" } })
  const wire = [{ id: "e", source: "clip", target: "ex", sourceHandle: "video", targetHandle: "video" } as WorkflowEdge]

  it.each([
    ["Seedance 2.5", { provider: "seedance-2-5-extend" }],
    ["Seedance 2.5 Flash", { provider: "seedance-2-5-flash-extend" }],
    ["HappyWan", { provider: "happywan-extend" }],
    ["HappyWan Prime", { provider: "happywan-prime-extend" }],
    ["Muse Video 2.0", { provider: "muse-video-2-extend" }],
    ["no model saved: the node's default", {}],
  ])("%s: its confirm and the Execute total show the node's own figure", (_name, data) => {
    const ex = node("ex", "extend-video", { prompt: "keep going", duration: 8, ...data })
    const graph = [source, ex]
    expect(getCostFactors(ex, graph, wire, NO_RERUNS).units).toBeGreaterThan(1)

    queryClient.setQueryData(queryKeys.credits.seedanceRef(seedanceRefQuoteKeyFor(ex, graph, wire)!), { credits: 1911, min: 1911, exact: true })
    useWorkflowStore.setState({ nodes: graph, edges: wire })
    const shown = renderHook(() => useNodeVideoPrice("ex", 0)).result.current.runCredits
    expect(shown).toBe(1911)
    for (const engine of ["browser", "server"] as const) {
      expect(estimateRunCreditLines([ex], graph, wire, getCachedModelCredits, engine)[0]!.credits, engine).toBe(shown)
    }
  })
})
