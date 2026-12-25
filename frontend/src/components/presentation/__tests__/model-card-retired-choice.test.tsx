/**
 * A node saved on a retired video model remembers it (`__retiredChoices`, lib/retired-choices.ts), and a person's
 * pick of a model on that node forgets it, the model it already runs picked again included. Here the pick is made on
 * the model's CARD, through the real presentation view, the real stores and the real select, for each node type the
 * note is shown on: Generate Video and Generate Video Pro draw the card with a renderer of their own, Extend Video
 * with the generic field card (config-field-renderer.tsx).
 *
 *  - The editor's Present tab writes the saved node: the pick and the forgetting in one write, one step of Undo.
 *  - Full screen (a shared presentation, an app's runner) writes a run's input: the model alone, never the memory.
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

import { PresentationView } from "../presentation-view"
import { getExposableFields } from "../exposable-fields"
import { usePresentationStore } from "@/hooks/use-presentation-store"
import { useWorkflowStore, DEFAULT_PRESENTATION_SETTINGS, type PresentationSettings } from "@/hooks/use-workflow-store"
import { flushPendingUndoSnapshot, useUndoRedoActions, useUndoRedoSubscription } from "@/hooks/use-undo-redo"
import { useUndoRedoStore } from "@/hooks/use-undo-redo-store"
import { noticeOfRetiredChoice } from "@/lib/retired-choices"
import { RETIRED_NOTE_NODES } from "@/lib/__tests__/retired-note-nodes.fixture"
import type { WorkflowNode } from "@/types/nodes"

/** The presentation shows one card: the node's model. */
const SETTINGS = {
  ...DEFAULT_PRESENTATION_SETTINGS,
  inputItems: [{ type: "field", id: "f1", nodeId: "n", field: "provider" }],
} as PresentationSettings

const savedData = () => useWorkflowStore.getState().nodes[0]!.data as Record<string, unknown>
const runInputs = () => usePresentationStore.getState().inputValues

/** Load the saved node as the editor does, then open its presentation. */
function open(mode: "tab" | "fullscreen", type: string, data: Record<string, unknown>) {
  const node = { id: "n", type, position: { x: 0, y: 0 }, data: { label: "Clip", prompt: "a lighthouse", ...data } } as unknown as WorkflowNode
  useWorkflowStore.getState().loadWorkflow("wf-1", "Flow", [node], [], undefined, undefined, SETTINGS)
  if (mode === "fullscreen") {
    usePresentationStore.setState({
      nodes: useWorkflowStore.getState().nodes, edges: [], inputValues: {}, nodeStates: {}, executionStatus: "idle", presentationSettings: SETTINGS,
    } as never)
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[mode === "tab" ? "/editor/wf-1" : "/present/token"]}>
        <PresentationView mode={mode} isOwner={mode === "tab"} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openMenu = () => userEvent.click(screen.getByRole("combobox", { name: "Model" }))

/** Pick a model on the card as a person does: open its menu, click the model's row. */
async function pick(type: string, model: string) {
  const label = getExposableFields(type).find((f) => f.key === "provider")?.options?.find((o) => o.value === model)?.label
  expect(label, `${type} offers ${model}`).toBeTruthy()
  await openMenu()
  // A row may say a line about the model after its name ("Kling 4.0- …").
  const row = (await screen.findAllByRole("option")).find((o) => o.textContent === label || o.textContent?.startsWith(`${label}- `))
  expect(row, `the menu lists ${label}`).toBeTruthy()
  await userEvent.click(row!)
}

let undo: () => void
/** How many steps of Undo the writes so far make. */
function undoSteps(): number {
  act(() => flushPendingUndoSnapshot())
  return useUndoRedoStore.getState().past.length
}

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
  usePresentationStore.setState({ nodes: [], edges: [], inputValues: {}, nodeStates: {} } as never)
  vi.unstubAllGlobals()
})

describe.each(RETIRED_NOTE_NODES)("the Present tab's model card of a $type node saved on $retired", ({ type, retired, runsAs, other }) => {
  const HELD = { provider: runsAs, __retiredChoices: { provider: retired } }

  it("another model picked forgets the retired one in the same write, and it never comes back", async () => {
    open("tab", type, { provider: retired })
    expect(savedData()).toMatchObject(HELD)

    await pick(type, other)
    expect(savedData().provider).toBe(other)
    expect(savedData().__retiredChoices).toBeUndefined()
    expect(undoSteps()).toBe(1)
    undo()
    expect(savedData()).toMatchObject(HELD)

    // Picked again, then back to the model the retired one runs as: a model the person chose, so no note.
    await pick(type, other)
    await pick(type, runsAs)
    expect(savedData().provider).toBe(runsAs)
    expect(noticeOfRetiredChoice(savedData(), "provider", savedData().provider)).toBeUndefined()
  })

  it("the model it already runs, picked again, forgets the retired one", async () => {
    open("tab", type, { provider: retired })
    await pick(type, runsAs)
    expect(savedData().provider).toBe(runsAs)
    expect(savedData().__retiredChoices).toBeUndefined()
    expect(undoSteps()).toBe(1)
    undo()
    expect(savedData()).toMatchObject(HELD)
  })

  it("opening the tab, and the menu closed with no pick, writes nothing", async () => {
    open("tab", type, { provider: retired })
    const before = useWorkflowStore.getState().nodes
    await openMenu()
    await screen.findAllByRole("option")
    await userEvent.keyboard("{Escape}")
    expect(screen.queryByRole("option")).toBeNull()
    expect(useWorkflowStore.getState().nodes).toBe(before)
    expect(useWorkflowStore.getState().isDirty).toBe(false)
  })
})

describe.each(RETIRED_NOTE_NODES)("the same card in full screen, on a $type node that remembers $retired", ({ type, retired, runsAs, other }) => {
  it("a pick is the run's input, the model alone, and the saved node keeps its memory", async () => {
    open("fullscreen", type, { provider: retired })
    const published = usePresentationStore.getState().nodes
    const saved = useWorkflowStore.getState().nodes

    // The model it already runs, picked again: nothing for a run to hear.
    await pick(type, runsAs)
    expect(runInputs()).toEqual({})

    await pick(type, other)
    expect(runInputs()).toEqual({ n: { provider: other } })
    expect(usePresentationStore.getState().nodes).toBe(published)
    expect(useWorkflowStore.getState().nodes).toBe(saved)
    expect(savedData()).toMatchObject({ provider: runsAs, __retiredChoices: { provider: retired } })
  })
})

describe("a VEO Extend node saved on its retired Fast tier", () => {
  const TIER = { model: "lite", __retiredChoices: { model: "fast" } }

  it("in the Present tab, another model picked leaves the tier's memory to the tier's own note, as the settings do", async () => {
    open("tab", "extend-video", { provider: "veo-extend", model: "fast" })
    expect(savedData()).toMatchObject({ provider: "veo-extend", ...TIER })
    await pick("extend-video", "seedance-2-0-extend")
    expect(savedData()).toMatchObject({ provider: "seedance-2-0-extend", ...TIER })
  })

  it("in full screen, a pick reaches the run as the model alone", async () => {
    open("fullscreen", "extend-video", { provider: "veo-extend", model: "fast" })
    await pick("extend-video", "seedance-2-0-extend")
    expect(runInputs()).toEqual({ n: { provider: "seedance-2-0-extend" } })
  })
})
