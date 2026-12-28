/**
 * Video nodes in the settings panel, the REAL one against the real workflow
 * store. The panel stays mounted while the selection moves between nodes of one
 * type: a node selected right after one on another model is opened, not switched
 * to another model, so the clip its run makes, and its price, stay as they were.
 * And every dropdown of these panels says what it sets, not its value alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactFlowProvider } from "@xyflow/react"
import { MemoryRouter } from "react-router-dom"
import { videoRunLength, videoRunSize } from "@nodaro/render-rules"
import type { SceneNodeType } from "@/types/nodes"

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }),
}))

import { ConfigPanel } from "@/components/editor/config-panel"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { workflowNode } from "@/test-utils/typed-mocks"

const select = (selectedNodeId: string) => act(async () => { useWorkflowStore.setState({ selectedNodeId }) })
const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><ReactFlowProvider><ConfigPanel /></ReactFlowProvider></MemoryRouter>
  </QueryClientProvider>,
)

beforeEach(() => {
  // What the panel's page reads of a browser that jsdom has not.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })))
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  useWorkflowStore.setState({ nodes: [], edges: [], selectedNodeId: null, isDirty: false, isReadOnly: false })
})
afterEach(() => {
  cleanup()
  useWorkflowStore.setState({ nodes: [], edges: [], selectedNodeId: null })
  vi.unstubAllGlobals()
})

describe("a video node selected right after one on another model", () => {
  it.each([
    ["generate-video", "kling-3.0", { resolution: "4k", duration: 90 }, "1080P", 15],
    ["generate-video", "wan-3", { resolution: "720p", duration: 90 }, "720p", 30],
    ["generate-video", "happywan", { resolution: "720p", duration: 90 }, "720p", 45],
    ["generate-video", "veo3_lite", { resolution: "1080p", duration: 7 }, "1080p", 6],
    ["generate-video", "gemini-omni-video", { resolution: "1080p", duration: 7 }, "1080p", 6],
    ["generate-video", "ltx-2.3-fast", { resolution: "4k", duration: 20 }, "4k", 10],
    // A scene of a story laid out on the canvas: VEO 3.1 Lite, as many seconds as the scene.
    ["image-to-video", "veo3_lite", { duration: 7 }, "720p", 6],
  ] as const)("%s on %s, stored at %o, still makes %s, %d s", async (type: SceneNodeType, provider, stored, size, seconds) => {
    const lane = type === "image-to-video" ? type : "text-to-video"
    const clip = () => {
      const data = useWorkflowStore.getState().nodes.find((n) => n.id === "second")!.data as Record<string, unknown>
      return [videoRunSize(provider, lane, data), videoRunLength(provider, lane, data)]
    }
    useWorkflowStore.setState({
      nodes: [workflowNode("first", type, { provider: "seedance-2-5", resolution: "720p", duration: 5, fieldMappings: {} }), workflowNode("second", type, { provider, ...stored, fieldMappings: {} })],
    })
    expect(clip()).toEqual([size, seconds])
    open()
    await select("first")
    await select("second")
    expect(clip()).toEqual([size, seconds])
  })
})

describe("the dropdowns of a video node's panel", () => {
  it.each([
    ["speech-to-video", {}, ["Resolution"]],
    ["generate-video", { provider: "veo3_lite" }, ["Generation Mode"]],
    ["image-to-video", { provider: "veo3_lite" }, ["Generation Mode"]],
    ["switchx", {}, ["Mode", "Resolution"]],
  ] as const)("%s %o: each has a name", async (type: SceneNodeType, data, names) => {
    useWorkflowStore.setState({ nodes: [workflowNode("n", type, { prompt: "", ...data, fieldMappings: {} })] })
    open()
    await select("n")
    for (const name of names) expect(await screen.findByRole("combobox", { name })).toBeInTheDocument()
    for (const dropdown of screen.getAllByRole("combobox")) expect(dropdown).toHaveAccessibleName()
  })
})
