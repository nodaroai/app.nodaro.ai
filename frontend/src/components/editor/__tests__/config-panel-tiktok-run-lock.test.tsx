// @test-units-by-name reads only the social post definitions it names
/**
 * TikTok asks that a post cannot be published while a required choice is
 * missing: the panel's Run button is locked until it is made, as the node's
 * own Run button is. The REAL panel against the real workflow store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/supabase", () => {
  const auth = {
    getUser: () => Promise.resolve({ data: { user: null } }),
    getSession: () => Promise.resolve({ data: { session: null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }
  const from = () => {
    const q: Record<string, unknown> = {}
    for (const m of ["select", "eq", "in", "order", "limit", "single", "maybeSingle", "is", "neq", "gte", "lte", "match", "filter"]) q[m] = () => q
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve)
    return q
  }
  const client = { auth, from, channel: () => ({ on() { return this }, subscribe() { return this } }), removeChannel() {} }
  return { createClient: () => client }
})

import { ConfigPanel } from "@/components/editor/config-panel"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { NODE_DEFINITIONS } from "@/types/nodes"

const runSingleNode = vi.fn()

function mountPanel(type: string, data: Record<string, unknown>) {
  const defaults = NODE_DEFINITIONS.find((d) => d.type === type)!.defaultData as Record<string, unknown>
  const node = { id: "A", type, position: { x: 0, y: 0 }, data: { ...defaults, ...data } }
  useWorkflowStore.setState({ nodes: [node], edges: [], selectedNodeId: "A", isDirty: false, isReadOnly: false, runSingleNode } as never)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfigPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return screen.getByRole("button", { name: /Run This Node/ }) as HTMLButtonElement
}

beforeEach(() => {
  runSingleNode.mockReset()
  globalThis.fetch = vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))) as never
  const g = globalThis as Record<string, unknown>
  if (typeof window.matchMedia !== "function") {
    ;(window as unknown as Record<string, unknown>).matchMedia = (q: string) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })
  }
  if (typeof g.ResizeObserver !== "function") g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  if (typeof g.IntersectionObserver !== "function") g.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
})

afterEach(cleanup)

describe.each([
  ["tiktok-post", {}],
  ["publish-social", { platform: "tiktok" }],
])("the panel's Run button on a %s node posting to TikTok", (type, base) => {
  it.each([
    ["nobody chose who can see the post", {}],
    ["disclosure is on with nothing ticked", { privacy: "public", discloseContent: true }],
    ["branded content is private", { privacy: "private", discloseContent: true, brandedContent: true }],
  ])("is locked while %s", (_why, tiktok) => {
    const button = mountPanel(type, { ...base, tiktok })
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(runSingleNode).not.toHaveBeenCalled()
  })

  it("runs once every choice is made", () => {
    const button = mountPanel(type, { ...base, tiktok: { privacy: "public", discloseContent: true, yourBrand: true } })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(runSingleNode).toHaveBeenCalledWith("A")
  })
})

it.each([
  ["a post to another network", "x-post", {}],
  ["a search on TikTok, which posts nothing", "social-search", { platform: "tiktok", query: "cats" }],
])("leaves the Run button of %s alone", (_what, type, data) => {
  expect(mountPanel(type, data).disabled).toBe(false)
})
