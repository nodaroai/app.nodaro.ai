/**
 * The price of a node whose every row sends another clip: one quote for each, more
 * than the server answers in a minute. The ones it turns down for a moment are asked
 * again while the canvas stays as it is, so that the button has its figure in the end.
 */
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"

const PER_MINUTE = 30
const server = vi.hoisted(() => ({ asked: [] as number[], failure: "rate_limit_exceeded", isDown: false }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchBatchModelCreditCosts: async (models: string[]) => ({ data: Object.fromEntries(models.map((model) => [model, 7])), missing: [] }),
  estimateSeedanceRefCredits: async () => {
    server.asked.push(Date.now())
    const inLastMinute = server.asked.filter((at) => at > Date.now() - 60_000).length
    if (server.isDown || inLastMinute > PER_MINUTE) throw Object.assign(new Error("not now"), { code: server.failure })
    return { credits: 100, min: 100, exact: true }
  },
}))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), hasCredits: () => true }))

import "@/components/editor/workflow-editor/video-run-start"
import { forgetUnpricedModels } from "@/hooks/use-model-credit-cost"
import { queryClient } from "@/lib/query-client"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { unlikeRunsCanvas, useUnlikeRunsPrice } from "../use-unlike-runs-credits"

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
const CLIPS = 32
const list = { id: "list", type: "list", position: { x: 0, y: 0 }, data: { columns: [{ id: "V", handleId: "V", name: "V", type: "video-url" }], rows: Array.from({ length: CLIPS }, (_, i) => [`https://cdn.example/${i}.mp4`]) } }
const extend = { id: "run", type: "extend-video", position: { x: 0, y: 0 }, data: { provider: "seedance-2-5-extend", duration: 5 } }
const NODES = [list, extend] as unknown as WorkflowNode[]
const EDGES = [{ id: "a", source: "list", sourceHandle: "V", target: "run", targetHandle: "video", data: { outputMode: "each" } }] as unknown as WorkflowEdge[]
const canvas = unlikeRunsCanvas(NODES[1], NODES, EDGES)
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  queryClient.clear()
  forgetUnpricedModels()
  Object.assign(server, { asked: [], isDown: false })
})
afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe("a node whose runs each send another clip", () => {
  it("has its figure once the server answers again", async () => {
    expect(canvas).toBeDefined()
    const { result } = renderHook(() => useUnlikeRunsPrice("run", canvas), { wrapper })
    await pass(1_000)
    expect(server.asked).toHaveLength(CLIPS)
    expect(result.current.credits).toBe(0)
    await pass(80_000)
    expect(result.current.credits).toBe(CLIPS * 100)
  })

  it("is not asked for without end while the server is down, nor after the button is gone", async () => {
    server.isDown = true
    const { unmount } = renderHook(() => useUnlikeRunsPrice("run", canvas), { wrapper })
    await pass(600_000)
    const asked = server.asked.length
    expect(asked).toBeLessThanOrEqual(CLIPS * 7)
    unmount()
    await pass(600_000)
    expect(server.asked).toHaveLength(asked)
  })
})
