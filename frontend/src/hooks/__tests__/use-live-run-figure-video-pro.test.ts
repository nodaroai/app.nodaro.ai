/**
 * The Run price of an app's page, for an app with a Generate Video Pro node. The
 * page draws no node, so only the run's own total can ask the server what the
 * whole video is held at (a fee, every segment, the stills between them), and a
 * person is let press Run on that figure.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"

const server = vi.hoisted(() => ({ quote: vi.fn(), clips: vi.fn(), rows: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  estimateVideoProCredits: server.quote,
  estimateSeedanceRefCredits: server.clips,
  fetchBatchModelCreditCosts: server.rows,
}))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => true }))

import { forgetUnpricedModels, getCachedModelCredits, isModelUnpriced, prefetchModelCreditCosts } from "@/hooks/use-model-credit-cost"
import { queryClient } from "@/lib/query-client"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { useLiveRunFigure } from "../use-live-run-estimate"

/** What the server prices each row at here. A row that is not listed has no price. */
const ROWS: Record<string, number> = {
  "seedance-2": 1000, "seedance-2:8s:720p": 1000, "seedance-2:8s:720p-ref": 600,
  "seedance-2-5": 90_000,
  "generate-video-pro": 50, "edit-video-pro": 50,
}
const deps = { getCachedCredits: getCachedModelCredits, prefetchModelCredits: prefetchModelCreditCosts, isModelUnpriced }
const text = workflowNode("text", "text-prompt", { text: "a fox in the snow" })
const app = (type: "generate-video-pro" | "edit-video-pro", data: Record<string, unknown>) =>
  ({ nodes: [text, workflowNode("pro", type, data)], edges: [workflowEdge("text", "pro", { targetHandle: "prompt" })], enabled: true, signedIn: true })
const page = (first: ReturnType<typeof app>) => renderHook((graph: ReturnType<typeof app>) => useLiveRunFigure(graph, deps).total, { initialProps: first })

const NEW_NODE = { provider: "seedance-2", duration: 8, resolution: "720p", segmentMode: "long" }

beforeEach(() => {
  queryClient.clear()
  forgetUnpricedModels()
  server.rows.mockReset().mockImplementation(async (ids: string[]) => ({
    data: Object.fromEntries(ids.filter((id) => id in ROWS).map((id) => [id, ROWS[id]!])),
    missing: ids.filter((id) => !(id in ROWS)),
  }))
  // 200 a second.
  server.quote.mockReset().mockImplementation(async ({ duration }: { duration: number }) => ({ credits: duration * 200, upperBound: false }))
  server.clips.mockReset().mockRejectedValue(new Error("network"))
})

describe("the Run price of an app with a Generate Video Pro node, which no page draws", () => {
  it("is the server's price of the whole video, asked again for another length", async () => {
    const { result, rerender } = page(app("generate-video-pro", NEW_NODE))
    await waitFor(() => expect(result.current).toBe(1600))
    rerender(app("generate-video-pro", { ...NEW_NODE, duration: 24 }))
    await waitFor(() => expect(result.current).toBe(4800))
    expect(server.quote).toHaveBeenCalledTimes(2)
  })

  it("while that price cannot be had: counted from the rows, every one asked for", async () => {
    server.quote.mockRejectedValue(new Error("network"))
    const { result } = page(app("generate-video-pro", { ...NEW_NODE, duration: 16 }))
    // The fee, 15 s at the model's own rate, and 4 s that carry a reference.
    await waitFor(() => expect(result.current).toBe(50 + (1000 / 8) * 15 + (600 / 8) * 4))
  })

  it("and with a row of it priced nowhere: never below the model's own price", async () => {
    server.quote.mockRejectedValue(new Error("network"))
    const { result } = page(app("generate-video-pro", { ...NEW_NODE, provider: "seedance-2-5" }))
    await waitFor(() => expect(result.current).toBe(90_000))
  })

  it("a visitor who is not signed in is counted from the rows; signed in, the server is asked", async () => {
    const graph = app("generate-video-pro", NEW_NODE)
    const { result, rerender } = page({ ...graph, signedIn: false })
    await waitFor(() => expect(result.current).toBe(1000))
    expect(server.quote).not.toHaveBeenCalled()
    rerender(graph)
    await waitFor(() => expect(result.current).toBe(1600))
  })
})

it("an Edit Video Pro node, while the server's price of its run cannot be had: counted from the rows, every one asked for", async () => {
  const { result } = page(app("edit-video-pro", { provider: "seedance-2", spanStart: 4, spanEnd: 8 }))
  // The fee, and at the reference rate the 4 s it replaces, 1 s that covers the two joins and 2 s of picture on each side.
  await waitFor(() => expect(result.current).toBe(50 + (600 / 8) * (4 + 1 + 2 * 2)))
})
