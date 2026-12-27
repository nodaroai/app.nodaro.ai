/**
 * The editor's Present tab writes a card's choice into the saved node. A run reads some settings of a node before the
 * one a card offers: the several models of an image node before its `provider`. A run given the choice leaves them out
 * (`mergeNodeInputOverrides`), so the choice made on the saved node takes them off too, in one step of Undo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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

import { mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { videoRunSize } from "@nodaro/render-rules"
import { PresentationView } from "../presentation-view"
import { choiceOnSavedNode } from "../helpers"
import { getExposableFields } from "../exposable-fields"
import { useWorkflowStore, DEFAULT_PRESENTATION_SETTINGS, type PresentationSettings } from "@/hooks/use-workflow-store"
import { flushPendingUndoSnapshot, useUndoRedoActions, useUndoRedoSubscription } from "@/hooks/use-undo-redo"
import { useUndoRedoStore } from "@/hooks/use-undo-redo-store"
import type { WorkflowNode } from "@/types/nodes"

const savedData = () => useWorkflowStore.getState().nodes[0]!.data as Record<string, unknown>

/** Load the saved node as the editor does, then open its Present tab, which shows the one card. */
function open(type: string, field: string, data: Record<string, unknown>) {
  const node = { id: "n", type, position: { x: 0, y: 0 }, data: { label: "Step", prompt: "a lighthouse", ...data } } as unknown as WorkflowNode
  const settings = { ...DEFAULT_PRESENTATION_SETTINGS, inputItems: [{ type: "field", id: "f1", nodeId: "n", field }] } as PresentationSettings
  useWorkflowStore.getState().loadWorkflow("wf-1", "Flow", [node], [], undefined, undefined, settings)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/editor/wf-1"]}>
        <PresentationView mode="tab" isOwner />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Pick a row of the card's menu as a person does. */
async function pick(row: (text: string) => boolean) {
  await userEvent.click(screen.getByRole("combobox"))
  const option = (await screen.findAllByRole("option")).find((o) => row(o.textContent ?? ""))
  expect(option, "the menu lists the row").toBeTruthy()
  await userEvent.click(option!)
}

let undo: () => void
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))))
  // jsdom has neither.
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }))
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  useUndoRedoStore.getState().clear()
  useWorkflowStore.setState({ isReadOnly: false, readOnlyReason: null })
  renderHook(() => useUndoRedoSubscription())
  const { result } = renderHook(() => useUndoRedoActions())
  undo = () => act(() => result.current.undo())
})

afterEach(() => {
  cleanup()
  useWorkflowStore.getState().clearWorkflow()
  vi.unstubAllGlobals()
})

describe("a choice on a card of the editor's Present tab", () => {
  it("one model picked for an image node of several is the one it keeps, and Undo brings the several back", async () => {
    const several = { provider: "nano-banana", providers: ["nano-banana", "seedream-5"] }
    open("generate-image", "provider", several)
    const label = getExposableFields("generate-image").find((f) => f.key === "provider")?.options?.find((o) => o.value === "nano-banana-2")?.label
    expect(label).toBeTruthy()
    await pick((text) => text === label || text.startsWith(`${label}- `))
    expect(savedData().provider).toBe("nano-banana-2")
    expect(savedData().providers).toBeUndefined()
    act(() => flushPendingUndoSnapshot())
    expect(useUndoRedoStore.getState().past.length).toBe(1)
    undo()
    expect(savedData()).toMatchObject(several)
  })

  it.each(["mode", "kling3Mode"])("a size picked for a Kling 3.0 node that keeps its quality as %s is the one it renders", async (kept) => {
    open("generate-video", "resolution", { provider: "kling-3.0", [kept]: "std", duration: 5 })
    await pick((text) => text.startsWith("1080P"))
    expect(videoRunSize("kling-3.0", "text-to-video", savedData())).toBe("1080P")
  })

})

describe("what the choice writes", () => {
  const node = (type: string, data: Record<string, unknown>) => ({ type, data }) as unknown as WorkflowNode

  it.each([
    ["a setting its run reads as it is", "generate-video", { provider: "seedance-2-fast", resolution: "480p" }, { resolution: "720p" }, { resolution: "720p" }],
    ["the sound of a video that has one of its own", "text-to-video", { provider: "seedance-2-fast", sound: false }, { generateAudio: true }, { generateAudio: true, sound: undefined }],
    ["the sound of a model that reads its own alone", "text-to-video", { provider: "kling", sound: false }, { generateAudio: true }, { generateAudio: true }],
    ["a field cleared", "generate-video", { provider: "kling", resolution: "720p" }, { resolution: undefined }, { resolution: undefined }],
  ] as const)("%s", (_what, type, saved, chosen, written) => {
    expect(choiceOnSavedNode(node(type, { ...saved }), { ...chosen })).toStrictEqual(written)
  })

  it("the node then holds what a run given the choice reads", () => {
    for (const [type, saved, chosen] of [
      ["generate-image", { provider: "nano-banana", providers: ["nano-banana", "seedream-5"] }, { provider: "nano-banana-2" }],
      ["generate-video", { provider: "kling-3.0", kling3Mode: "pro" }, { resolution: "720P" }],
      ["text-to-video", { provider: "seedance-2-fast", kling3Sound: true, sound: true }, { generateAudio: false }],
    ] as const) {
      const held = { ...saved, ...choiceOnSavedNode(node(type, { ...saved }), { ...chosen }) }
      expect(JSON.parse(JSON.stringify(held))).toEqual(JSON.parse(JSON.stringify(mergeNodeInputOverrides(type, { ...saved }, { ...chosen }))))
    }
  })
})
