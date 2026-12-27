/**
 * The Resolution card on an app's two pages, the desktop runner and the phone's, reads the run the page starts: from
 * the picture on the video's start frame, one the app makes itself included, or from the prompt alone, and with the
 * inputs it holds. Hailuo 02 Standard renders 512P from a picture only, and 768P from text; a card not told of the run
 * would offer 512P either way.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/supabase", () => {
  const auth = {
    getUser: () => Promise.resolve({ data: { user: null } }),
    getSession: () => Promise.resolve({ data: { session: null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: () => Promise.resolve({}),
  }
  const from = () => {
    const q: Record<string, unknown> = {}
    for (const m of ["select", "eq", "in", "order", "limit", "single", "maybeSingle", "is", "neq", "gte", "lte", "match", "filter"]) q[m] = () => q
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve)
    return q
  }
  const client = { auth, from, channel: () => ({ on() { return this }, subscribe() { return this } }), removeChannel() {} }
  return { createClient: () => client, supabase: client }
})
vi.mock("@/hooks/use-auth", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, useAuth: () => ({ user: { id: "u1", email: "runner@example.com" }, loading: false, signOut: () => {} }) }
})

import { MobileAppShell } from "@/components/app-runner/mobile-app-shell"
import { PresentationView } from "../presentation-view"
import { usePresentationStore } from "@/hooks/use-presentation-store"
import { useAppRunnerStore } from "@/hooks/use-app-runner-store"
import { DEFAULT_PRESENTATION_SETTINGS, type PresentationSettings } from "@/hooks/use-workflow-store"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowNode } from "@/types/nodes"

const presentationSettings = { ...DEFAULT_PRESENTATION_SETTINGS, inputItems: [{ type: "field", id: "f1", nodeId: "v", field: "resolution" }] } as PresentationSettings
const NOOP = () => {}
const runSlots = {
  activeSlotId: null, slots: [], versions: [], selectedVersion: null, latestVersion: 1, isLoadingRun: false, inputsReadOnlyValue: false, newRunAction: "new",
  setSelectedVersion: NOOP, handleCreateNew: NOOP, handleDuplicateSlot: NOOP, handleHeaderAction: NOOP, handleRenameSlot: NOOP, handleRequestDelete: NOOP, handleSelectSlot: NOOP, launch: NOOP,
}

const PAGES: ReadonlyArray<readonly [string, (app: object) => ReactNode]> = [
  ["the desktop page", () => <PresentationView mode="fullscreen" isOwner={false} onNewRun={NOOP} newRunAction="new" />],
  ["the phone's page", (app) => <MobileAppShell app={app as never} user={{ id: "u1" } as never} runSlots={runSlots as never} cancel={NOOP} />],
]

const HAILUO_512 = { provider: "hailuo-standard", resolution: "512P", duration: 6 }

/** The app's page over a video, `picture` wired into its start frame, with the inputs a run of it holds. */
async function open(page: (app: object) => ReactNode, { video = HAILUO_512, picture, inputValues = {} }: { video?: object; picture?: WorkflowNode; inputValues?: Record<string, Record<string, unknown>> } = {}) {
  const nodes = [...(picture ? [picture] : []), workflowNode("v", "generate-video", { prompt: "waves", ...video })]
  const edges = picture ? [workflowEdge(picture.id, "v", { targetHandle: "startFrame" })] : []
  const app = { id: "app", name: "Waves", slug: "waves", snapshotNodes: nodes, snapshotEdges: edges, snapshotSettings: { presentationSettings } }
  useAppRunnerStore.setState({ slug: "waves", app: app as never, inputValues })
  usePresentationStore.setState({ nodes, edges, inputValues, nodeStates: {}, executionStatus: "idle", presentationSettings } as never)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/waves"]}>{page(app)}</MemoryRouter>
    </QueryClientProvider>,
  )
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
}

/** The size the card shows, then the ones its menu offers. */
async function card() {
  const select = screen.getByRole("combobox", { name: "Resolution" })
  const shown = select.textContent
  fireEvent.keyDown(select, { key: "Enter" })
  return { shown, offered: (await screen.findAllByRole("option")).map((o) => o.textContent) }
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))))
  // jsdom has neither.
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, onchange: null, addListener: NOOP, removeListener: NOOP, addEventListener: NOOP, removeEventListener: NOOP, dispatchEvent: () => false }))
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each(PAGES)("a video's Resolution card on %s", (_name, page) => {
  it("a run from text: 768P, and no 512P", async () => {
    await open(page)
    expect(await card()).toEqual({ shown: "768P", offered: ["768P"] })
    expect(usePresentationStore.getState().inputValues).toEqual({})
  })

  it.each([
    ["the app's own picture", workflowNode("pic", "upload-image", { url: "https://cdn.example/a.png" })],
    ["a picture its user adds first", workflowNode("pic", "upload-image", { url: "", presentationInput: true })],
    ["a picture the app makes", workflowNode("pic", "generate-image", { prompt: "a beach", provider: "nano-banana-2" })],
  ])("a run from %s: the 512P it is saved at, offered", async (_picture, picture) => {
    await open(page, { picture })
    expect(await card()).toEqual({ shown: "512P", offered: ["512P", "768P"] })
    expect(usePresentationStore.getState().inputValues).toEqual({})
  })

  it("Kling 3.0: the size of the quality the app was saved with, or the one a run of it asks for", async () => {
    const video = { provider: "kling-3.0", mode: "pro", resolution: "720P", duration: 5 }
    await open(page, { video })
    expect(await card()).toEqual({ shown: "1080P", offered: ["720P", "1080P"] })
    cleanup()
    // An earlier run's inputs hold the size alone: its run sets the quality that renders it.
    await open(page, { video, inputValues: { v: { resolution: "720P" } } })
    expect((await card()).shown).toBe("720P")
  })
})
