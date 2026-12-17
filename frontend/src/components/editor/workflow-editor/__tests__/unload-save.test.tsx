import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

vi.mock("@xyflow/react", () => ({
  applyNodeChanges: vi.fn((_changes, nodes) => nodes),
  applyEdgeChanges: vi.fn((_changes, edges) => edges),
  addEdge: vi.fn((connection, edges) => [...edges, connection]),
}))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useReviewModel } from "@/hooks/use-review-model"
import { useReviewEdits } from "@/hooks/use-review-edits"
import { resetUndoStacks } from "@/lib/edl-review/undo-stack"
import { unloadNeedsPrompt, unloadSaveRequest } from "../unload-save"

/**
 * The editor's unload handlers with a review edit still pending (F1). The
 * inspector writes its edits debounced; the browser fires `beforeunload`
 * before `pagehide`, and both editor handlers read the store there. They must
 * write the pending edit first, or the last edit before a reload is lost.
 */
const PLAN = {
  version: 1,
  clock: "master",
  sources: [{ id: "cam", url: "https://cdn.test/cam.mp4", kind: "video" }],
  segments: [
    { id: "s0", inMs: 0, outMs: 4000, video: "cam" },
    { id: "s1", inMs: 5000, outMs: 9000, video: "cam" },
  ],
  dropped: [{ inMs: 4000, outMs: 5000, reason: "filler" }],
}
const TRANSCRIPT = {
  version: 1,
  words: [
    { text: "So", startMs: 100, endMs: 400, speaker: "A" },
    { text: "the", startMs: 500, endMs: 800, speaker: "A" },
  ],
}
const at = { x: 0, y: 0 }
const AUTH = { projectId: "p1", supabaseUrl: "https://db.test", supabaseKey: "anon", token: "tok" }

function load() {
  useWorkflowStore.setState({
    nodes: [
      { id: "tr", type: "transcribe", position: at, data: { generatedJson: TRANSCRIPT } },
      { id: "plan", type: "edit-plan", position: at, data: { mode: "tighten", generatedJson: PLAN } },
      { id: "cut", type: "apply-edl", position: at, data: { quality: "proxy" } },
    ] as never,
    edges: [
      { id: "t", source: "tr", sourceHandle: "json", target: "plan", targetHandle: "transcript" },
      { id: "e", source: "plan", sourceHandle: "edl", target: "cut", targetHandle: "edl" },
    ] as never,
    isReadOnly: false,
    isDirty: false,
    workflowId: "wf-1",
    loadedUpdatedAt: null,
    saveRefusedFor: null,
  } as never)
}

function useEdits() {
  return useReviewEdits(useReviewModel("cut"))
}

beforeEach(() => {
  vi.useFakeTimers()
  resetUndoStacks()
  load()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the editor's unload handlers write a pending review first", () => {
  it("the keepalive save carries the last edit, made inside the write's idle window", () => {
    const { result } = renderHook(useEdits)
    act(() => result.current.cutRange({ inMs: 100, outMs: 400 }))
    // Nothing else was dirty, and the debounced write has not landed.
    const request = unloadSaveRequest(AUTH)
    expect(request).not.toBeNull()
    const body = JSON.parse(request!.init.body as string) as { nodes: Array<{ id: string; data: Record<string, unknown> }> }
    const plan = body.nodes.find((n) => n.id === "plan")!
    expect(plan.data.editedEdl).toMatchObject({ v: 1, kind: "edl" })
  })

  it("the leave prompt shows when the only change is a pending review", () => {
    const { result } = renderHook(useEdits)
    act(() => result.current.cutRange({ inMs: 100, outMs: 400 }))
    expect(unloadNeedsPrompt()).toBe(true)
  })

  it("with nothing pending and nothing dirty, neither saves nor prompts", () => {
    renderHook(useEdits)
    expect(unloadSaveRequest(AUTH)).toBeNull()
    expect(unloadNeedsPrompt()).toBe(false)
  })

  it("a refused or read-only workflow is never saved on unload", () => {
    useWorkflowStore.setState({ isDirty: true, saveRefusedFor: "wf-1" } as never)
    expect(unloadSaveRequest(AUTH)).toBeNull()
    useWorkflowStore.setState({ saveRefusedFor: null, isReadOnly: true } as never)
    expect(unloadSaveRequest(AUTH)).toBeNull()
  })
})

/**
 * The keepalive PATCH replaces the whole `settings` column, exactly as the
 * normal save does — so it too must write the column as the server holds it,
 * with the editor's four keys over it. Rebuilding it from the four keys erased
 * an assistant's conversation record (`mcpConversation`) and a month's hub
 * marker (`mcpHub`) whenever a tab was closed mid-edit.
 */
describe("the unload save keeps the settings keys the editor does not manage", () => {
  const conversation = {
    client: "claude-code",
    clientName: "Claude Code (nodaro)",
    key: null,
    startedAt: "2026-11-09T18:00:00.000Z",
    lastActivityAt: "2026-11-09T18:05:00.000Z",
    steps: 1,
  }

  function storedWith(storedSettings: Record<string, unknown>) {
    const st = useWorkflowStore.getState()
    useWorkflowStore.setState({
      isDirty: true,
      lastSavedSnapshot: {
        nodes: st.nodes,
        edges: st.edges,
        name: "W",
        characterDefinitions: [],
        flowPromptTemplates: {},
        presentationSettings: st.presentationSettings,
        savedViewport: null,
        storedSettings,
      },
    } as never)
  }

  function sentSettings(): Record<string, unknown> {
    const request = unloadSaveRequest(AUTH)
    expect(request).not.toBeNull()
    return (JSON.parse(request!.init.body as string) as { settings: Record<string, unknown> }).settings
  }

  it("an MCP conversation flow keeps settings.mcpConversation", () => {
    storedWith({ mcpConversation: conversation, viewport: null })
    expect(sentSettings().mcpConversation).toEqual(conversation)
  })

  it("a month's hub keeps settings.mcpHub", () => {
    storedWith({ mcpHub: { month: "2026-11" } })
    expect(sentSettings().mcpHub).toEqual({ month: "2026-11" })
  })

  it("the editor's own keys are this tab's, not the stored copies", () => {
    storedWith({ mcpConversation: conversation, flowPromptTemplates: { plan: "stored" } })
    useWorkflowStore.setState({ flowPromptTemplates: { plan: "edited here" } } as never)
    const settings = sentSettings()
    expect(settings.flowPromptTemplates).toEqual({ plan: "edited here" })
    expect(settings.mcpConversation).toEqual(conversation)
    expect(Object.keys(settings).sort()).toEqual(["characterDefinitions", "flowPromptTemplates", "mcpConversation", "presentationSettings", "viewport"])
  })
})

/**
 * What a deployment's wallet said when it declined a run stays with the run
 * and its person: the unload save, like every other save, stores none of it
 * (a saved graph is what an app or a template hands to others).
 */
describe("the unload save never stores what a deployment's wallet said", () => {
  const REFUSAL = { reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
  const sentNodes = () => (JSON.parse(unloadSaveRequest(AUTH)!.init.body as string) as { nodes: Array<{ id: string; data: Record<string, unknown> }> }).nodes

  it("drops the refusals from the nodes it sends, and the editor keeps them", () => {
    // A person's own value of the same name, inside a result: saved as it stands.
    const own = { walletRefusal: { reason: "a field of my own" } }
    const declined = {
      quality: "proxy",
      errorMessage: "The shared wallet could not authorize this generation.",
      errorHint: { kind: "credits", code: "external_wallet_denied", ...REFUSAL },
      walletRefusal: REFUSAL,
      __listWalletRefusals: [REFUSAL],
      __listResultStamps: [{ jobId: "j1", walletRefusal: REFUSAL }],
      generatedResults: [
        { url: "https://r2/a.mp4", failedClipsWalletRefusal: REFUSAL, failedClipList: [{ index: 1, walletRefusal: REFUSAL }] },
        { url: "https://r2/b.mp4", json: own },
      ],
    }
    useWorkflowStore.setState({
      isDirty: true,
      nodes: useWorkflowStore.getState().nodes.map((n) => (n.id === "cut" ? { ...n, data: declined } : n)),
    } as never)
    expect(sentNodes().find((n) => n.id === "cut")!.data).toEqual({
      quality: "proxy",
      errorMessage: "The shared wallet could not authorize this generation.",
      errorHint: { kind: "credits", code: "external_wallet_denied" },
      __listResultStamps: [{ jobId: "j1" }],
      generatedResults: [
        { url: "https://r2/a.mp4", failedClipList: [{ index: 1 }] },
        { url: "https://r2/b.mp4", json: own },
      ],
    })
    expect(useWorkflowStore.getState().nodes.find((n) => n.id === "cut")!.data).toEqual(declined)
  })

  it("sends a graph that holds none exactly as it stands", () => {
    useWorkflowStore.setState({ isDirty: true } as never)
    expect(sentNodes()).toEqual(JSON.parse(JSON.stringify(useWorkflowStore.getState().nodes)))
  })
})

describe("workflow-editor-main's beforeunload handlers go through unload-save", () => {
  const source = readFileSync(join(__dirname, "..", "workflow-editor-main.tsx"), "utf8")

  it("the save handler builds its request with unloadSaveRequest", () => {
    const start = source.indexOf("// Flush save on page unload")
    const handler = source.slice(start, source.indexOf('window.addEventListener("beforeunload"', start))
    expect(handler).toMatch(/unloadSaveRequest\(/)
    expect(handler).not.toMatch(/useWorkflowStore\.getState\(\)/)
  })

  it("the prompt handler asks unloadNeedsPrompt", () => {
    const start = source.indexOf("function handleBeforeUnload(e: BeforeUnloadEvent)")
    const handler = source.slice(start, source.indexOf("e.preventDefault()", start))
    expect(handler).toMatch(/unloadNeedsPrompt\(\)/)
    expect(handler).not.toMatch(/useWorkflowStore\.getState\(\)/)
  })
})
