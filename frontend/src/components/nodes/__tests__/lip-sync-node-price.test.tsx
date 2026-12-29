// @test-watches tools/fixtures/per-second-price-cases.json
// @test-units-by-name renders only the lip-sync card, fed by an upload-audio node
/**
 * The price on a Lip Sync card is the figure its run is charged: the row of the
 * whole second of the audio wired to it (InfiniTalk's at the size it renders),
 * as the shared fixture states it for several lengths. A recording a hair past a
 * whole second is charged without that hair, which only the server's own
 * measurement can tell: until then the card counts the started second, as the
 * fixture's `estimated` says. It is the figure the Run
 * button, the server's estimate, the quote and the hold name too
 * (workflow-editor/__tests__/per-second-price-parity.test.ts and its backend half).
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as BaseNodeModule from "../base-node"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { nodeProps } from "@/test-utils/typed-mocks"

const store = vi.hoisted(() => ({ state: { nodes: [] as unknown[], edges: [] as unknown[], updateNodeData: () => {}, runSingleNode: () => {}, selectNode: () => {}, openFreeCut: () => {}, videoAutoplay: false } }))
/** Every id the card asked a price for, and the prices it is given. */
const asked = vi.hoisted(() => ({ ids: [] as string[], prices: {} as Record<string, number> }))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: Object.assign((selector: (s: Record<string, unknown>) => unknown) => selector(store.state), { getState: () => store.state }),
}))
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  useUpdateNodeInternals: () => () => {},
}))
vi.mock("@/ee/hooks/use-model-credits", () => ({
  useModelCredits: (id: string) => {
    asked.ids.push(id)
    return asked.prices[id]
  },
}))
vi.mock("@/hooks/use-seedance-ref-price", () => ({ useNodeVideoPrice: () => ({ quoted: false }) }))
vi.mock("@/hooks/use-unit-quote-credits", () => ({ useUnitQuoteCredits: () => undefined }))
vi.mock("@/hooks/use-result-aspect-ratio", () => ({ useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: () => {} }) }))
vi.mock("@/lib/audio-duration", () => ({ probeAudioDuration: async () => undefined }))
vi.mock("../base-node", () => ({
  BaseNode: ({ credits, creditsEstimate }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="card" data-credits={credits} data-estimate={String(creditsEstimate === true)} />
  ),
}))
vi.mock("../node-quick-strip", () => ({ NodeQuickStrip: () => null }))
vi.mock("../editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("../handle-with-popover", () => ({ HandleWithPopover: () => null, HANDLE_COLORS: {} }))
vi.mock("../edit-video-button", () => ({ EditVideoButton: () => null }))
vi.mock("@/components/editor/media-preview-modal", () => ({ MediaPreviewModal: () => null }))
vi.mock("@/components/ui/delete-confirmation-dialog", () => ({ DeleteConfirmationDialog: () => null }))

import { LipSyncNode } from "../lip-sync-node"

interface Case {
  readonly name: string
  readonly type: string
  readonly data: Record<string, unknown>
  readonly source?: { readonly seconds: number }
  readonly creditId: string
  readonly credits: number
  /** What the editor shows before the file is measured, where that is not the run's own figure. */
  readonly estimated?: { readonly creditId: string; readonly credits: number }
}
const { cases } = JSON.parse(readFileSync(resolve(__dirname, "../../../../../tools/fixtures/per-second-price-cases.json"), "utf8")) as { readonly cases: readonly Case[] }
const lipSync = cases.filter((c) => c.type === "lip-sync").map((c) => [c.name, c] as const)

/** The card of a Lip Sync with `data`, its audio `seconds` long (none wired when undefined). */
function card(data: Record<string, unknown>, seconds: number | undefined, prices: Record<string, number>) {
  const at = { position: { x: 0, y: 0 } }
  const node = { id: "x", type: "lip-sync", ...at, data: { label: "x", ...data } } as unknown as WorkflowNode
  const voice = { id: "src", type: "upload-audio", ...at, data: { label: "src", url: "https://m.test/voice.mp3", metadata: { durationSeconds: seconds } } } as unknown as WorkflowNode
  store.state.nodes = seconds === undefined ? [node] : [node, voice]
  store.state.edges = seconds === undefined ? [] : [{ id: "e", source: "src", target: "x", targetHandle: "audio" } as WorkflowEdge]
  asked.ids = []
  asked.prices = prices
  const { unmount } = render(<LipSyncNode {...nodeProps({ id: "x", type: "lip-sync", data: node.data as Record<string, unknown>, selected: false })} />)
  const shown = screen.getByTestId("card")
  const read = { credits: shown.getAttribute("data-credits"), estimate: shown.getAttribute("data-estimate") }
  unmount()
  return read
}

describe("the price on a Lip Sync card", () => {
  it("has cases of both models the fixture states by the second", () => {
    expect(new Set(lipSync.map(([, c]) => c.data.provider))).toEqual(new Set(["volcengine-lipsync", "infinitalk"]))
  })

  it.each(lipSync)("%s: the fixture's figure for the editor, not marked as an estimate", (_name, c) => {
    const { creditId, credits } = c.estimated ?? c
    expect(card(c.data, c.source!.seconds, { [creditId]: credits })).toEqual({ credits: String(credits), estimate: "false" })
    expect(new Set(asked.ids)).toEqual(new Set([creditId]))
  })

  it.each([
    [{ provider: "volcengine-lipsync" }, "volcengine-lipsync:300s"],
    [{ provider: "infinitalk", resolution: "480p" }, "infinitalk:480p:15s"],
    [{ provider: "infinitalk" }, "infinitalk:720p:15s"],
  ] as const)("%o with no audio yet: the longest audio it takes (%s)", (data, id) => {
    expect(card(data, undefined, { [id]: 77 }).credits).toBe("77")
  })
})
