// @test-units-by-name the use-case node the figures are of
/**
 * A use-case node's button and panel show what its Run is confirmed at: the
 * browser makes that run, so a list wired to the node counts as the browser
 * reads it.
 */
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  isModelRefused: () => false,
  getCachedModelCredits: () => undefined,
  prefetchModelCreditCosts: async () => undefined,
}))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), hasCredits: () => true }))

import { estimateRunCredits, usecaseNodeCredits } from "@/components/editor/workflow-editor/estimate-run-credits"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryClient } from "@/lib/query-client"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { useUseCaseCredits } from "../use-use-case-credits"

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
const n = (id: string, type: string, data: Record<string, unknown> = {}, parentId?: string) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data }, ...(parentId && { parentId }) }) as unknown as WorkflowNode
const each = (sourceHandle: string) => [{ id: "e", source: "from", sourceHandle, target: "node", targetHandle: "media", data: { outputMode: "each" } }] as unknown as WorkflowEdge[]
const node = n("node", "tighten-episode", { captions: false })
const recording = (i: number) => `https://cdn.example.com/${i}.mp4`
const upload = (i: number, parentId?: string) => n(`take${i}`, "upload-video", { url: recording(i), metadata: { durationSeconds: 60 } }, parentId)
const list = (rows: number) =>
  n("from", "list", { columns: [{ id: "c1", name: "Recording", handleId: "c1", type: "video-url" }], rows: Array.from({ length: rows }, (_, i) => [recording(i)]) })

describe("a use-case node's price", () => {
  beforeEach(() => queryClient.clear())

  it.each<[string, WorkflowNode[], WorkflowNode[], WorkflowEdge[]]>([
    ["a Group of three recordings", [n("from", "group"), upload(1, "from"), node], [n("from", "group"), upload(1, "from"), upload(2, "from"), upload(3, "from"), node], each("out-video")],
    ["a List of three", [list(1), node], [list(3), node], each("c1")],
  ])("on %s: the button, the panel and the confirmation count each run", (_, one, three, edges) => {
    const priced = (nodes: WorkflowNode[]) => {
      useWorkflowStore.setState({ nodes, edges })
      const shown = renderHook(() => useUseCaseCredits("node"), { wrapper }).result.current
      const confirmed = estimateRunCredits([node], nodes, edges, () => undefined, "browser")
      expect({ shown, line: usecaseNodeCredits("node", nodes, edges, () => undefined) }).toEqual({ shown: confirmed, line: confirmed })
      return shown
    }
    const [single, several] = [priced(one), priced(three)]
    expect(single).toBeGreaterThan(0)
    expect(several).toBe(3 * single)
  })
})
