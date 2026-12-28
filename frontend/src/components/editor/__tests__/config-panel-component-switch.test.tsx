// @test-units-by-name it opens two Component nodes' panels, which are no units
/**
 * The panel stays mounted while the selection moves between nodes of one type. A
 * Component node's panel is each node's own: selecting another component refreshes
 * that one's inputs and price, and shows none of the first one's. The REAL panel
 * against the real workflow store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactFlowProvider } from "@xyflow/react"
import { MemoryRouter } from "react-router-dom"
import type { ComponentMetadata } from "@nodaro/shared/apps"

const api = vi.hoisted(() => ({ published: vi.fn() }))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }),
}))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), getPublishedApp: api.published }))

import { ConfigPanel } from "@/components/editor/config-panel"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { nodeOf } from "@/test-utils/typed-mocks"

const metadata = (input: string): ComponentMetadata => ({
  inputs: [{ id: `${input}-in`, name: input, type: "image", required: true, fieldKey: "url" }], outputs: [], exposedSettings: [],
})
const component = (id: string, appSlug: string) =>
  nodeOf(id, "component", { label: appSlug, appSlug, pinnedVersion: 1, estimatedCredits: 1, exposedSettings: {}, componentMetadata: { inputs: [], outputs: [], exposedSettings: [] } })
const LISTED: Record<string, { estimatedCredits: number; componentMetadata: ComponentMetadata }> = {
  portrait: { estimatedCredits: 66, componentMetadata: metadata("Portrait picture") },
  landscape: { estimatedCredits: 33, componentMetadata: metadata("Landscape picture") },
}
const select = (selectedNodeId: string) => act(async () => { useWorkflowStore.setState({ selectedNodeId }) })
const prices = () => useWorkflowStore.getState().nodes.map((n) => n.data.estimatedCredits)

beforeEach(() => {
  // What the panel's page reads of a browser that jsdom has not.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })))
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  api.published.mockImplementation(async (slug: string) => LISTED[slug])
  useWorkflowStore.setState({ nodes: [component("a", "portrait"), component("b", "landscape")], edges: [], selectedNodeId: null, isDirty: false, isReadOnly: false })
})
afterEach(() => {
  cleanup()
  useWorkflowStore.setState({ nodes: [], edges: [], selectedNodeId: null })
  vi.unstubAllGlobals()
})

describe("a Component node's panel, from one component straight to another", () => {
  it("each refreshes its own inputs and price", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><ReactFlowProvider><ConfigPanel /></ReactFlowProvider></MemoryRouter>
      </QueryClientProvider>,
    )
    await select("a")
    expect(await screen.findByText("Portrait picture")).toBeInTheDocument()
    await select("b")
    expect(await screen.findByText("Landscape picture")).toBeInTheDocument()
    expect(screen.queryByText("Portrait picture")).toBeNull()
    expect(prices()).toEqual([66, 33])
  })
})
