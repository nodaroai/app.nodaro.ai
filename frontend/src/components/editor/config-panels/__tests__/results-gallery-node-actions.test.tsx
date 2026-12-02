/**
 * The settings panel's Latest results offer what a node type adds to the
 * actions of its shown result, under Save to Library: a Voice Design node's
 * Save voice, the same action the node itself draws. Another node type gets
 * nothing added.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

vi.mock("@/components/presentation/output-cards/shared", () => ({ downloadFile: vi.fn() }))
/** The nodes the store holds: the gallery's node is read from it by id. */
const store = vi.hoisted(() => ({ nodes: [] as Array<{ id: string; type: string; data: unknown }> }))
vi.mock("@/hooks/use-workflow-store", () => {
  const state = {
    setWorkflowThumbnail: () => {},
    updateNodeData: () => {},
    get nodes() {
      return store.nodes
    },
  }
  return { useWorkflowStore: Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state }) }
})
vi.mock("@/components/editor/save-to-library-button", () => ({
  SaveToLibraryButton: () => <button type="button">Save to Library</button>,
}))
vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("../job-config-display", () => ({ JobConfigDisplay: () => null }))

const hooks = vi.hoisted(() => ({
  status: undefined as { enabled: boolean; upgradeRequired?: boolean; limit: number; used: number } | undefined,
  voices: undefined as Array<{ elevenlabsVoiceId: string }> | undefined,
}))
vi.mock("@/hooks/use-voice-clones", () => ({
  useSavedVoicesStatus: () => ({ data: hooks.status }),
  useVoiceClones: () => ({ data: hooks.voices }),
  useSaveDesignedVoice: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

import { ResultsGallery } from "../results-gallery"

const JOB = "11111111-2222-4333-8444-555555555555"
const VOICE = "voiceDDDDeeeeFFFFggg2"

const voiceDesign = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  label: "Voice Design",
  text: "",
  voiceDescription: "",
  fieldMappings: {},
  executionStatus: "completed",
  generatedResults: [{ url: "https://cdn.example.com/a.mp3", jobId: JOB, timestamp: "2026-12-01T10:00:00.000Z" }],
  activeResultIndex: 0,
  ...over,
})

/** The gallery of the node `n1`, as the store holds it. */
function show(nodeType: string, data: Record<string, unknown>) {
  store.nodes = [{ id: "n1", type: nodeType, data }]
  render(<ResultsGallery nodeId="n1" nodeType={nodeType} nodeData={data} onUpdate={() => {}} />)
}

beforeEach(() => {
  Object.assign(hooks, { status: { enabled: true, upgradeRequired: false, limit: 2, used: 0 }, voices: [] })
  store.nodes = []
})
afterEach(cleanup)

describe("ResultsGallery: what a node type adds to its result's actions", () => {
  it("offers Save voice for a Voice Design node's shown result, under Save to Library", () => {
    show("voice-design", voiceDesign())
    const library = screen.getByRole("button", { name: "Save to Library" })
    const save = screen.getByRole("button", { name: "Save voice" })
    expect(library.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Lined up with the actions above it, as the panel draws them: not centred like on the card.
    expect(save.className.split(/\s+/)).not.toContain("justify-center")
  })

  it("shows there the voice the result was saved as", () => {
    hooks.voices = [{ elevenlabsVoiceId: VOICE }]
    show("voice-design", voiceDesign({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } }))
    expect(screen.getByRole("button", { name: /Saved: Narrator/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save voice" })).toBeNull()
  })

  it("offers nothing where the deployment has saved voices switched off", () => {
    hooks.status = { enabled: false, limit: 2, used: 0 }
    show("voice-design", voiceDesign())
    expect(screen.getByRole("button", { name: "Save to Library" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save voice" })).toBeNull()
  })

  it("adds nothing to another node type's result", () => {
    show("text-to-speech", { generatedResults: [{ url: "https://cdn.example.com/a.mp3", jobId: JOB, timestamp: "t" }], activeResultIndex: 0 })
    expect(screen.getByRole("button", { name: "Save to Library" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save voice" })).toBeNull()
  })

  it("adds nothing for a node the store no longer holds", () => {
    const data = voiceDesign()
    store.nodes = []
    render(<ResultsGallery nodeId="n1" nodeType="voice-design" nodeData={data} onUpdate={() => {}} />)
    expect(screen.getByRole("button", { name: "Save to Library" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save voice" })).toBeNull()
  })
})
