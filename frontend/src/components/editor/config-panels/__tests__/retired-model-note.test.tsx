import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { act, cleanup, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RETIRED_MODEL_NOTICE_TEMPLATE, RETIRED_VEO_EXTEND_TIER_LABELS, retiredVeoExtendTierNotice } from "@nodaro/shared/models"
import { filterCloneNodes, stripTransientRuntimeData } from "@nodaro/shared/workflow"
import { withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { flushPendingUndoSnapshot, useUndoRedoActions, useUndoRedoSubscription } from "@/hooks/use-undo-redo"
import { useUndoRedoStore } from "@/hooks/use-undo-redo-store"
import { orderNodesParentFirst } from "@/components/editor/workflow-editor/group-coords"
import { buildWorkflowDelta } from "@/lib/workflow-delta"
import { DICTS } from "@/lib/i18n/dicts"
import { useLocaleStore } from "@/lib/locale-store"
import type { WorkflowNode } from "@/types/nodes"
import { RetiredModelNote } from "../retired-model-note"

/**
 * A node saved on a retired video model loads on the model it runs as and
 * remembers, in its own data, the model it was saved on (`__retiredChoices`).
 * The note under its model reads that memory, so it lasts through a save and a
 * reload, until the person picks a model or closes the note. Opening the
 * workflow writes nothing.
 */

const at = { x: 0, y: 0 }
const node = (id: string, provider: string, type = "generate-video", extra: Record<string, unknown> = {}) =>
  ({ id, type, position: at, data: { label: id, provider, prompt: "a lighthouse", ...extra } }) as unknown as WorkflowNode

/** The model control's accessible name in the panels (`field.provider`). */
const MODEL = DICTS.en?.["field.provider"] ?? ""

const FAST = "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."

const st = () => useWorkflowStore.getState()
const dataOf = (id: string) => st().nodes.find((n) => n.id === id)!.data as Record<string, unknown>

/** The store's graph as the editor's full save writes it: the same steps, then JSON. */
const asSaved = () => {
  const cleaned = filterCloneNodes(st().nodes, st().edges, { filterSubWorkflow: true })
  return JSON.parse(JSON.stringify(withListedReferenceTaskTypes(stripTransientRuntimeData(orderNodesParentFirst(cleaned.nodes))))) as WorkflowNode[]
}

/** The note as a settings panel renders it: the node's live data, its model, the panel's write, beside the model control. */
function Panel({ id }: { readonly id: string }) {
  const data = useWorkflowStore((s) => s.nodes.find((n) => n.id === id)?.data)
  const update = useWorkflowStore((s) => s.updateNodeData)
  const provider = (data as Record<string, unknown> | undefined)?.provider
  return (
    <div>
      <button type="button" aria-label={MODEL}>{String(provider)}</button>
      <RetiredModelNote data={data} field="provider" value={provider} onUpdate={(patch) => update(id, patch)} />
    </div>
  )
}

const setLocale = (l: "he" | "en") => act(() => useLocaleStore.getState().setLocale(l))

let undo: () => void
let redo: () => void

beforeEach(() => {
  useUndoRedoStore.getState().clear()
  useWorkflowStore.setState({ isReadOnly: false, readOnlyReason: null })
  renderHook(() => useUndoRedoSubscription())
  const { result } = renderHook(() => useUndoRedoActions())
  undo = () => act(() => result.current.undo())
  redo = () => act(() => result.current.redo())
})

afterEach(() => {
  cleanup()
  setLocale("en")
  st().clearWorkflow()
})

describe("the load remembers the retired model on the node", () => {
  it("names the retired model the node is saved with and the model it runs as, and the load writes nothing", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3.1")], [])
    expect(dataOf("v").provider).toBe("veo3_lite")
    expect(dataOf("v").__retiredChoices).toEqual({ provider: "veo3.1" })
    expect(st().isDirty).toBe(false)
    render(<Panel id="v" />)
    expect(screen.getByTestId("retired-model-note").textContent).toBe(FAST)
  })

  it("a legacy Image to Video node, which its own load migration moves onto the running model, remembers it too", () => {
    st().loadWorkflow("wf-1", "Flow", [node("i", "veo3.1", "image-to-video")], [])
    const loaded = st().nodes.find((n) => n.id === "i")!
    expect(loaded.type).toBe("generate-video")
    expect(dataOf("i")).toMatchObject({ provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } })
  })

  it("an Extend Video node remembers Seedance 2 Extend", () => {
    st().loadWorkflow("wf-1", "Flow", [node("x", "seedance-2-extend", "extend-video")], [])
    render(<Panel id="x" />)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("Seedance 2 Extend is retired. It runs as Seedance 2.5 Extend, at Seedance 2.5 Extend's price.")
  })

  it("after a save and a reload, the note is read from the stored node alone", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3")], [])
    const stored = asSaved()
    // What the first ordinary save stores: the model it runs as, and the memory.
    expect(stored[0]!.data).toMatchObject({ provider: "veo3_lite", __retiredChoices: { provider: "veo3" } })
    st().clearWorkflow()
    st().loadWorkflow("wf-1", "Flow", stored, [])
    expect(dataOf("v")).toMatchObject({ provider: "veo3_lite", __retiredChoices: { provider: "veo3" } })
    render(<Panel id="v" />)
    expect(screen.getByTestId("retired-model-note").textContent).toBe("VEO 3.1 Quality is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.")
  })

  it("a graph adopted from another writer is read the same way, and a memory it no longer holds is gone", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3_lite")], [])
    st().reconcileFromRemote({ nodes: [node("v", "veo3.1")], edges: [], updatedAt: "2026-12-14T00:00:00Z", version: null, settings: null } as never)
    expect(dataOf("v")).toMatchObject({ provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } })
    // Another tab closed the note: the stored node has no memory, and nor does this one.
    st().reconcileFromRemote({ nodes: [node("v", "veo3_lite")], edges: [], updatedAt: "2026-12-14T00:01:00Z", version: null, settings: null } as never)
    expect(dataOf("v")).not.toHaveProperty("__retiredChoices")
  })

  it("is said in the interface language, with the models' names as they are", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3.1")], [])
    setLocale("he")
    render(<Panel id="v" />)
    const text = screen.getByTestId("retired-model-note").textContent ?? ""
    expect(text).toContain("VEO 3.1 Fast")
    expect(text).toContain("VEO 3.1 Lite")
    expect(text).toMatch(/[֐-׿]/)
    expect(screen.getByRole("button", { name: DICTS.he?.["vidcfg.retiredModelNoteClose"] })).toBeTruthy()
  })
})

describe("what shows nothing", () => {
  it("a node with no memory", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3_lite")], [])
    expect(dataOf("v")).not.toHaveProperty("__retiredChoices")
    render(<Panel id="v" />)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it("a memory whose node now holds another model", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "kling-4", "generate-video", { __retiredChoices: { provider: "veo3.1" } })], [])
    render(<Panel id="v" />)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it.each([42, "veo3.1", ["veo3.1"], null, { provider: 7 }, { provider: "kling-4" }, { provider: "veo3_lite" }])(
    "a stored memory of another shape (%j): no note, and the node loads and keeps it as it is",
    (junk) => {
      st().loadWorkflow("wf-1", "Flow", [node("v", "veo3_lite", "generate-video", { __retiredChoices: junk })], [])
      expect(dataOf("v").__retiredChoices).toEqual(junk)
      render(<Panel id="v" />)
      expect(screen.queryByTestId("retired-model-note")).toBeNull()
    },
  )
})

describe("the note's close button", () => {
  it("by mouse: forgets the memory, as one undo step; undo brings the note back and redo takes it away", async () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3.1")], [])
    render(<Panel id="v" />)
    await userEvent.click(screen.getByRole("button", { name: "Close note" }))
    expect(dataOf("v").__retiredChoices).toBeUndefined()
    expect(dataOf("v").provider).toBe("veo3_lite")
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
    expect(st().isDirty).toBe(true)
    flushPendingUndoSnapshot()
    expect(useUndoRedoStore.getState().past.length).toBe(1)
    // Stored without the memory, and so the note is gone after a reload too.
    expect(asSaved()[0]!.data).not.toHaveProperty("__retiredChoices")

    undo()
    expect(dataOf("v").__retiredChoices).toEqual({ provider: "veo3.1" })
    expect(screen.getByTestId("retired-model-note").textContent).toBe(FAST)
    redo()
    expect(dataOf("v").__retiredChoices).toBeUndefined()
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it.each(["{Enter}", " "])("by keyboard (%s): reached by Tab, and the focus goes back to the model", async (key) => {
    const user = userEvent.setup()
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3.1")], [])
    render(<Panel id="v" />)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: MODEL }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close note" }))
    await user.keyboard(key)
    expect(dataOf("v").__retiredChoices).toBeUndefined()
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: MODEL }))
  })

  it("leaves another field's memory as it is", async () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3_lite", "generate-video", { __retiredChoices: { provider: "veo3.1", model: "fast" } })], [])
    render(<Panel id="v" />)
    await userEvent.click(screen.getByRole("button", { name: "Close note" }))
    expect(dataOf("v").__retiredChoices).toEqual({ model: "fast" })
  })
})

describe("a copy of the node", () => {
  it("keeps the memory: it was made from a node saved on that model", () => {
    st().loadWorkflow("wf-1", "Flow", [node("v", "veo3.1")], [])
    act(() => st().duplicateNode("v"))
    const copy = st().nodes.find((n) => n.id !== "v")!
    expect((copy.data as Record<string, unknown>).__retiredChoices).toEqual({ provider: "veo3.1" })
  })
})

describe("the note's English", () => {
  it("is the API's and the MCP tools' sentence, word for word", () => {
    expect(DICTS.en?.["vidcfg.retiredModelRunsAs"]).toBe(RETIRED_MODEL_NOTICE_TEMPLATE)
  })
})

/**
 * VEO Extend's retired tiers (decided 2026-12-15): a VEO Extend node saved on
 * `fast` or `quality` loads on Lite and remembers the tier; the note under its
 * model says it runs as VEO Extend, through saves and reloads, until its close
 * button (VEO Extend has no tier to pick).
 */
describe("a VEO Extend node saved on a retired tier", () => {
  const extend = (id: string, data: Record<string, unknown> = {}) =>
    ({ id, type: "extend-video", position: at, data: { label: id, provider: "veo-extend", prompt: "keep walking", ...data } }) as unknown as WorkflowNode
  const TIER_FAST = "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price."
  const TIER_QUALITY = "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price."

  /** The Extend Video panel's two notes, as it renders them: the model's, then the tier's while the node is on VEO Extend. */
  function ExtendPanel({ id }: { readonly id: string }) {
    const data = useWorkflowStore((s) => s.nodes.find((n) => n.id === id)?.data) as Record<string, unknown> | undefined
    const update = useWorkflowStore((s) => s.updateNodeData)
    return (
      <div>
        <button type="button" aria-label={MODEL}>{String(data?.provider)}</button>
        <RetiredModelNote data={data} field="provider" value={data?.provider} onUpdate={(patch) => update(id, patch)} />
        <RetiredModelNote data={data} field="model" value={data?.provider === "veo-extend" ? data?.model : undefined} onUpdate={(patch) => update(id, patch)} />
      </div>
    )
  }

  it.each([["fast", TIER_FAST], ["quality", TIER_QUALITY], ["Quality", TIER_QUALITY]])(
    "%j: loads on lite, remembers the tier, writes nothing, and the note says it runs as VEO Extend",
    (model, sentence) => {
      st().loadWorkflow("wf-1", "Flow", [extend("x", { model })], [])
      expect(dataOf("x")).toMatchObject({ provider: "veo-extend", model: "lite", __retiredChoices: { model } })
      expect(st().isDirty).toBe(false)
      render(<ExtendPanel id="x" />)
      const notes = screen.getAllByTestId("retired-model-note")
      expect(notes).toHaveLength(1)
      expect(notes[0]!.textContent).toBe(sentence)
    },
  )

  it.each([["lite", "lite"], ["no tier", undefined], ["an empty tier", ""]])("%s: no memory, no note, and the tier is left as stored", (_label, model) => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", model === undefined ? {} : { model })], [])
    expect(dataOf("x")).not.toHaveProperty("__retiredChoices")
    expect(dataOf("x").model).toBe(model)
    render(<ExtendPanel id="x" />)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it("survives a save and a reload: the stored node holds lite and the memory, and the note is read from it alone", () => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "fast" })], [])
    const stored = asSaved()
    expect(stored[0]!.data).toMatchObject({ provider: "veo-extend", model: "lite", __retiredChoices: { model: "fast" } })
    st().clearWorkflow()
    st().loadWorkflow("wf-1", "Flow", stored, [])
    expect(dataOf("x")).toMatchObject({ model: "lite", __retiredChoices: { model: "fast" } })
    render(<ExtendPanel id="x" />)
    expect(screen.getByTestId("retired-model-note").textContent).toBe(TIER_FAST)
  })

  it("its close button forgets it, as one undo step; the save holds no memory, so a reload shows no note (closed stays closed)", async () => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "quality" })], [])
    const baseline = st().lastSavedSnapshot!
    render(<ExtendPanel id="x" />)
    await userEvent.click(screen.getByRole("button", { name: "Close note" }))
    // The delta save writes the closed node whole, as it sends it (JSON): Lite, and no memory.
    const delta = buildWorkflowDelta({ nodes: st().nodes, edges: st().edges }, baseline)
    expect(delta.upsertNodes.map((n) => n.id)).toEqual(["x"])
    const sent = JSON.parse(JSON.stringify(withListedReferenceTaskTypes(stripTransientRuntimeData(delta.upsertNodes)))) as WorkflowNode[]
    expect(sent[0]!.data).toMatchObject({ provider: "veo-extend", model: "lite" })
    expect(sent[0]!.data).not.toHaveProperty("__retiredChoices")
    expect(dataOf("x").__retiredChoices).toBeUndefined()
    expect(dataOf("x").model).toBe("lite")
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
    expect(st().isDirty).toBe(true)
    flushPendingUndoSnapshot()
    expect(useUndoRedoStore.getState().past.length).toBe(1)
    const stored = asSaved()
    expect(stored[0]!.data).toMatchObject({ provider: "veo-extend", model: "lite" })
    expect(stored[0]!.data).not.toHaveProperty("__retiredChoices")
    cleanup()
    st().clearWorkflow()
    st().loadWorkflow("wf-1", "Flow", stored, [])
    expect(dataOf("x")).not.toHaveProperty("__retiredChoices")
    render(<ExtendPanel id="x" />)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
  })

  it("by keyboard, the focus goes back to the model beside it", async () => {
    const user = userEvent.setup()
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "fast" })], [])
    render(<ExtendPanel id="x" />)
    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close note" }))
    await user.keyboard("{Enter}")
    expect(dataOf("x").__retiredChoices).toBeUndefined()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: MODEL }))
  })

  it("on another model the note hides and the memory stays; back on VEO Extend it shows again", () => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "fast" })], [])
    act(() => st().updateNodeData("x", { provider: "seedance-2-5-extend" }))
    render(<ExtendPanel id="x" />)
    expect(screen.queryByTestId("retired-model-note")).toBeNull()
    expect(dataOf("x").__retiredChoices).toEqual({ model: "fast" })
    act(() => st().updateNodeData("x", { provider: "veo-extend" }))
    expect(screen.getByTestId("retired-model-note").textContent).toBe(TIER_FAST)
  })

  it("a graph adopted from another writer is read the same way, and a memory it no longer holds is gone", () => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "lite" })], [])
    st().reconcileFromRemote({ nodes: [extend("x", { model: "fast" })], edges: [], updatedAt: "2026-12-15T00:00:00Z", version: null, settings: null } as never)
    expect(dataOf("x")).toMatchObject({ model: "lite", __retiredChoices: { model: "fast" } })
    st().reconcileFromRemote({ nodes: [extend("x", { model: "lite" })], edges: [], updatedAt: "2026-12-15T00:01:00Z", version: null, settings: null } as never)
    expect(dataOf("x")).not.toHaveProperty("__retiredChoices")
  })

  it("is said in the interface language: the tier's word translated, VEO Extend as it is", () => {
    st().loadWorkflow("wf-1", "Flow", [extend("x", { model: "fast" })], [])
    setLocale("he")
    render(<ExtendPanel id="x" />)
    const text = screen.getByTestId("retired-model-note").textContent ?? ""
    expect(text).toContain(DICTS.he?.["vidcfg.retiredVeoExtendFast"])
    expect(text).toContain("VEO Extend")
    expect(text).not.toContain("Fast")
    expect(text).toMatch(/[֐-׿]/)
  })

  it("names each tier in every language as VEO Extend and the tier's word, its English the API's name", () => {
    for (const [tier, label] of Object.entries(RETIRED_VEO_EXTEND_TIER_LABELS)) {
      const key = tier === "fast" ? "vidcfg.retiredVeoExtendFast" : "vidcfg.retiredVeoExtendQuality"
      expect(DICTS.en?.[key], tier).toBe(label)
      expect(retiredVeoExtendTierNotice(tier)?.fromLabel).toBe(label)
      for (const locale of ["de", "es", "he", "ja", "ko", "pt-BR"] as const) {
        const name = DICTS[locale]?.[key] ?? ""
        expect(name, `${locale} ${tier}`).toMatch(/^VEO Extend \S/)
        expect(name, `${locale} ${tier}`).not.toBe(label)
      }
    }
  })
})
