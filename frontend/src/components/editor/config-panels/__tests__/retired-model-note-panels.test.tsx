/**
 * The note under the model, in the three panels that offer a model a retired
 * one runs as: Generate Video (VEO 3.1 Lite), Generate Video Pro (VEO 3.1 Lite,
 * Seedance 2 Mini) and Extend Video (Seedance 2.5 Extend). A node saved on the
 * retired model loads on the model it runs as and remembers what it was saved
 * on; its panel names both. A person's pick of a model there, the running model
 * picked again included, forgets it in the same write; opening the panel never
 * does. The real model pickers (Radix's Select, the searchable model list),
 * opened and picked as a person does. While a source sets the node's model (a
 * Provider node wired into its Settings input, or the field's own source menu)
 * the panel shows that model alone, with no word about the node's own.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react"
import { act, cleanup, render as rtlRender, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { DICTS } from "@/lib/i18n/dicts"
import type { WorkflowNode } from "@/types/nodes"

vi.mock("@/hooks/use-free-video-limits", () => ({ useFreeVideoLimits: () => null }))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: "u" } }),
}))
vi.mock("@/hooks/queries/use-prompt-snippets-queries", () => ({ useSnippetPool: () => [] }))
vi.mock("@/ee/hooks/use-model-credits", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useModelCredits: () => 0,
  getCachedCredits: () => undefined,
  prefetchModelCredits: vi.fn(),
}))

import { ExtendVideoConfig, GenerateVideoConfig, GenerateVideoProConfig } from "../video-configs"
import { WiredSettingsScope } from "../wired-settings-context"

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Providers })
const MODEL = DICTS.en?.["field.provider"] ?? ""
const at = { x: 0, y: 0 }
const saved = (id: string, type: string, provider: string, extra: Record<string, unknown> = {}) =>
  ({ id, type, position: at, data: { label: id, provider, prompt: "a lighthouse", ...extra } }) as unknown as WorkflowNode

/** Load the node as the editor does, then hand its loaded data to the panel, with a spy for its writes. */
function loaded(type: string, provider: string, extra: Record<string, unknown> = {}) {
  useWorkflowStore.getState().loadWorkflow("wf-1", "Flow", [saved("n", type, provider, extra)], [])
  const data = useWorkflowStore.getState().nodes[0]!.data as Record<string, unknown>
  const onUpdate = vi.fn()
  const props: Record<string, unknown> = { data, onUpdate, nodes: [], edges: [], sources: [], fieldMappings: {}, onMapField: vi.fn(), nodeId: "n" }
  return { data, onUpdate, props }
}

/** A settings panel rendered with the loaded node's props. */
const show = (Panel: unknown, props: Record<string, unknown>) => render(createElement(Panel as ComponentType<Record<string, unknown>>, props))

/** Every write the panel made that touched the memory. */
const forgets = (onUpdate: ReturnType<typeof vi.fn>) =>
  onUpdate.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((patch) => Object.hasOwn(patch, "__retiredChoices"))

afterEach(() => {
  cleanup()
  useWorkflowStore.getState().clearWorkflow()
})

describe("Generate Video Pro", () => {
  it("a node saved on VEO 3.1 Fast says it runs as VEO 3.1 Lite; opening the panel forgets nothing", () => {
    const { data, onUpdate, props } = loaded("generate-video-pro", "veo3.1")
    expect(data).toMatchObject({ provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } })
    show(GenerateVideoProConfig, props)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.")
    expect(forgets(onUpdate)).toEqual([])
  })

  it("a node saved on Seedance 1.5 Pro says it runs as Seedance 2 Mini", () => {
    const { props } = loaded("generate-video-pro", "seedance")
    show(GenerateVideoProConfig, props)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("Seedance 1.5 Pro is retired. It runs as Seedance 2 Mini, at Seedance 2 Mini's price.")
  })

  it("a node saved on a live model says nothing", () => {
    const { props } = loaded("generate-video-pro", "veo3_lite")
    show(GenerateVideoProConfig, props)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it("picking another model forgets it in the same write", async () => {
    const { onUpdate, props } = loaded("generate-video-pro", "veo3.1")
    show(GenerateVideoProConfig, props)
    await userEvent.click(screen.getByRole("combobox", { name: MODEL }))
    await userEvent.click(await screen.findByRole("option", { name: "Seedance 2.0" }))
    expect(onUpdate).toHaveBeenCalledWith({ provider: "seedance-2", __retiredChoices: undefined })
  })

  it("picking the running model again, by mouse, forgets it", async () => {
    const { onUpdate, props } = loaded("generate-video-pro", "veo3.1")
    show(GenerateVideoProConfig, props)
    await userEvent.click(screen.getByRole("combobox", { name: MODEL }))
    await userEvent.click(await screen.findByRole("option", { name: "VEO 3.1 (Lite)" }))
    expect(onUpdate).toHaveBeenCalledWith({ __retiredChoices: undefined })
  })
})

describe("Extend Video", () => {
  it("a node saved on Seedance 2 Extend says it runs as Seedance 2.5 Extend; opening the panel forgets nothing", () => {
    const { onUpdate, props } = loaded("extend-video", "seedance-2-extend")
    show(ExtendVideoConfig, props)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("Seedance 2 Extend is retired. It runs as Seedance 2.5 Extend, at Seedance 2.5 Extend's price.")
    expect(forgets(onUpdate)).toEqual([])
  })

  it("picking the running model again, from the keyboard, forgets it", async () => {
    const user = userEvent.setup()
    const { onUpdate, props } = loaded("extend-video", "seedance-2-extend")
    show(ExtendVideoConfig, props)
    screen.getByRole("combobox", { name: MODEL }).focus()
    await user.keyboard("{Enter}")
    const current = await screen.findByRole("option", { name: "Seedance 2.5" })
    current.focus()
    await user.keyboard("{Enter}")
    expect(onUpdate).toHaveBeenCalledWith({ __retiredChoices: undefined })
  })

  it("picking another model forgets it in the same write", async () => {
    const { onUpdate, props } = loaded("extend-video", "seedance-2-extend")
    show(ExtendVideoConfig, props)
    await userEvent.click(screen.getByRole("combobox", { name: MODEL }))
    await userEvent.click(await screen.findByRole("option", { name: "Seedance 2.0" }))
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-0-extend", __retiredChoices: undefined }))
  })
})

describe("Extend Video on VEO Extend's retired tier (decided 2026-12-15)", () => {
  it.each([
    ["fast", "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price."],
    ["quality", "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price."],
  ])("a node saved on %j loads on lite and says it runs as VEO Extend; opening the panel forgets nothing", (model, sentence) => {
    const { data, onUpdate, props } = loaded("extend-video", "veo-extend", { model })
    expect(data).toMatchObject({ provider: "veo-extend", model: "lite", __retiredChoices: { model } })
    show(ExtendVideoConfig, props)
    expect(screen.getAllByTestId("retired-model-note").map((n) => n.textContent)).toEqual([sentence])
    expect(forgets(onUpdate)).toEqual([])
  })

  it("a node on Lite, or with no tier, says nothing", () => {
    for (const extra of [{ model: "lite" }, {}]) {
      const { props } = loaded("extend-video", "veo-extend", extra)
      show(ExtendVideoConfig, props)
      expect(screen.queryByTestId("retired-model-note"), JSON.stringify(extra)).toBeNull()
      cleanup()
      useWorkflowStore.getState().clearWorkflow()
    }
  })

  it("its close button forgets the tier, and the focus goes back to the model", async () => {
    const { onUpdate, props } = loaded("extend-video", "veo-extend", { model: "fast" })
    show(ExtendVideoConfig, props)
    await userEvent.click(screen.getByRole("button", { name: DICTS.en?.["vidcfg.retiredModelNoteClose"] }))
    expect(forgets(onUpdate)).toEqual([{ __retiredChoices: undefined }])
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: MODEL }))
  })

  it("picking another model writes the pick alone: the tier's memory stays (only its close forgets it)", async () => {
    const { onUpdate, props } = loaded("extend-video", "veo-extend", { model: "fast" })
    show(ExtendVideoConfig, props)
    await userEvent.click(screen.getByRole("combobox", { name: MODEL }))
    await userEvent.click(await screen.findByRole("option", { name: "Seedance 2.0" }))
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-0-extend" }))
    expect(forgets(onUpdate)).toEqual([])
  })
})

describe("Generate Video", () => {
  it("a node saved on VEO 3.1 Quality says it runs as VEO 3.1 Lite; opening the panel forgets nothing", () => {
    const { onUpdate, props } = loaded("generate-video", "veo3")
    show(GenerateVideoConfig, props)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("VEO 3.1 Quality is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.")
    expect(forgets(onUpdate)).toEqual([])
  })

  it("picking the running model again in the model list forgets it", async () => {
    const { onUpdate, props } = loaded("generate-video", "veo3")
    show(GenerateVideoConfig, props)
    await userEvent.click(screen.getByRole("combobox", { name: MODEL }))
    await userEvent.click(await screen.findByRole("option", { name: /VEO 3\.1 \(Lite\)/ }))
    expect(onUpdate).toHaveBeenCalledWith({ provider: "veo3_lite", __retiredChoices: undefined })
  })

  it("moved to Kling 3.0 by a preset, which keeps the memory: a pick in that model's own panel forgets it", async () => {
    const { data, onUpdate, props } = loaded("generate-video", "kling-3.0", { __retiredChoices: { provider: "veo3.1" } })
    expect(data).toMatchObject({ provider: "kling-3.0", __retiredChoices: { provider: "veo3.1" } })
    show(GenerateVideoConfig, props)
    await userEvent.click(await screen.findByRole("combobox", { name: DICTS.en?.["field.model"] }))
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
    expect(forgets(onUpdate)).toEqual([])
    await userEvent.click(await screen.findByRole("option", { name: /VEO 3\.1 \(Lite\)/ }))
    expect(onUpdate).toHaveBeenCalledWith({ provider: "veo3_lite", __retiredChoices: undefined })
  })
})

/**
 * A run of these two takes the model a source sets over the node's own, and the panel shows that model in place of
 * the model control. The note is about the node's own model, so it goes with that control, and the memory stays: with
 * the source gone the node runs its own model again, and the note says what that one replaced.
 */
describe.each([
  { type: "generate-video", Panel: GenerateVideoConfig, sets: "kling-4" },
  { type: "generate-video-pro", Panel: GenerateVideoProConfig, sets: "seedance-2" },
])("$type saved on VEO 3.1 Fast, its model set by a source ($sets)", ({ type, Panel, sets }) => {
  const NOTE = "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."
  const note = () => screen.queryByTestId("retired-model-note")?.textContent
  const control = () => screen.queryByRole("combobox", { name: MODEL })
  const memory = () => (useWorkflowStore.getState().nodes[0]!.data as Record<string, unknown>).__retiredChoices

  /** The node's panel in the scope the settings panel opens it in, with this node wired into its Settings input. */
  async function openWired(settingsNode: { type: string; data: Record<string, unknown> }) {
    const { data, onUpdate, props } = loaded(type, "veo3.1")
    useWorkflowStore.setState((s) => ({
      nodes: [...s.nodes, { id: "s", position: at, ...settingsNode } as unknown as WorkflowNode],
      edges: [{ id: "e", source: "s", target: "n", targetHandle: "settings" }],
    }))
    await act(async () => {
      render(<WiredSettingsScope nodeId="n" nodeType={type} data={data}>{createElement(Panel as unknown as ComponentType<Record<string, unknown>>, props)}</WiredSettingsScope>)
    })
    return { onUpdate }
  }

  it("a Provider node wired into its Settings input: no note, nothing forgotten, and the note is back once the wire is gone", async () => {
    const { onUpdate } = await openWired({ type: "provider", data: { label: "Provider", category: "video", provider: sets } })
    expect(control(), "the Provider's model stands in place of the control").toBeNull()
    expect(note()).toBeUndefined()
    expect(forgets(onUpdate)).toEqual([])
    expect(memory()).toEqual({ provider: "veo3.1" })

    act(() => useWorkflowStore.setState({ edges: [] }))
    expect(control()).not.toBeNull()
    expect(note()).toBe(NOTE)
  })

  it("another setting wired in (a Duration) leaves the model the node's own, so the note stays", async () => {
    await openWired({ type: "duration", data: { label: "Length", seconds: 8 } })
    expect(control()).not.toBeNull()
    expect(note()).toBe(NOTE)
  })

  it("a source chosen in the field's own menu: no note; back on Manual, the note is there", () => {
    const { onUpdate, props } = loaded(type, "veo3.1")
    const sources = [{ id: "s", type: "provider", label: "Provider", value: sets, providerCategory: "video" }]
    const panel = (fieldMappings: Record<string, unknown>) =>
      createElement(Panel as unknown as ComponentType<Record<string, unknown>>, { ...props, sources, fieldMappings })
    const { rerender } = render(panel({ provider: { sourceNodeId: "s" } }))
    expect(control()).toBeNull()
    expect(note()).toBeUndefined()
    expect(forgets(onUpdate)).toEqual([])

    rerender(panel({}))
    expect(control()).not.toBeNull()
    expect(note()).toBe(NOTE)
  })
})
