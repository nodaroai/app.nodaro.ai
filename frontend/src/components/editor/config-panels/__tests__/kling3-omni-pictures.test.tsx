// @test-watches packages/shared/src/__tests__/fixtures/kling3-omni-pictures-parity.json
/**
 * A Kling 3 Omni run that sends its frames together with reference images is a
 * render of its own, on rows of its own, and every price the editor shows for
 * the node names the row its run is charged. The editor's half of the shared
 * list of cases (the server's: backend/src/routes/__tests__/kling3-omni-pictures.test.ts).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactFlowProvider } from "@xyflow/react"
import { MemoryRouter } from "react-router-dom"

/** The ids the node's own Run button asked the price of, newest last. */
const asked = vi.hoisted(() => [] as Array<string | null | undefined>)
vi.mock("@/ee/hooks/use-model-credits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/hooks/use-model-credits")>()),
  prefetchModelCredits: () => {},
  useModelCredits: (id: string | null | undefined) => (asked.push(id), 25),
}))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/hooks/use-auth")>()), useAuth: () => ({ user: { id: "u" } }) }))
// The node is drawn on its own: its pips and its resizer need a canvas.
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  Handle: () => null,
  NodeResizer: () => null,
  NodeToolbar: () => null,
}))

import { GenerateVideoNode } from "@/components/nodes/generate-video-node"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { nodeProps, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { getModelIdentifier } from "../helpers"

type Settings = Record<string, unknown>
interface Case { readonly name: string; readonly settings: Settings; readonly pictures: ReadonlyArray<readonly [string, string]>; readonly creditId: string }
const { cases: CASES } = JSON.parse(readFileSync(join(__dirname, "../../../../../../packages/shared/src/__tests__/fixtures/kling3-omni-pictures-parity.json"), "utf8")) as { cases: Case[] }

const picture = (n: number | string) => `https://cdn.example/${n}.png`
const video = (settings: Settings) => workflowNode("v", "generate-video", { label: "Clip", provider: "kling-3-omni", prompt: "a street at dusk", fieldMappings: {}, ...settings })
/** The node a picture comes from, and the output its wire leaves. */
function sourceOf(type: string, i: number): { readonly node: WorkflowNode; readonly pip: string } {
  const id = `s${i}`
  switch (type) {
    case "character": return { node: workflowNode(id, type, { label: "Mina", characterName: "Mina", sourceImageUrl: picture(i) }), pip: "characterRef" }
    case "location": return { node: workflowNode(id, type, { label: "The pier", locationName: "The pier", sourceImageUrl: picture(i) }), pip: "locationRef" }
    default: return { node: workflowNode(id, "upload-image", { label: id, url: type === "empty-upload" ? "" : picture(i) }), pip: "image" }
  }
}
function graphOf({ settings, pictures }: Pick<Case, "settings" | "pictures">): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const sources = pictures.map(([type], i) => sourceOf(type, i))
  return {
    nodes: [...sources.map((source) => source.node), video(settings)],
    edges: sources.map(({ node, pip }, i) => workflowEdge(node.id, "v", { id: `e${i}`, sourceHandle: pip, targetHandle: pictures[i]![1] })),
  }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  useWorkflowStore.setState({ nodes: [], edges: [] })
  vi.unstubAllGlobals()
})

/** The id the node on the canvas asks the price of. */
function askedOnCanvas({ nodes, edges }: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }): string | null | undefined {
  useWorkflowStore.setState({ nodes, edges })
  asked.length = 0
  const node = nodes.at(-1)!
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><ReactFlowProvider><GenerateVideoNode {...nodeProps({ id: node.id, type: node.type, data: node.data })} /></ReactFlowProvider></MemoryRouter>
    </QueryClientProvider>,
  )
  return asked.find((id) => id?.startsWith("kling-3-omni"))
}

describe("a Kling 3 Omni node is priced by the pictures its run sends", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const { nodes, edges } = graphOf(c)
    expect(getModelIdentifier(nodes.at(-1)!, edges, nodes)).toBe(c.creditId)
    expect(askedOnCanvas({ nodes, edges })).toBe(c.creditId)
  })

  it("a run of the whole workflow is priced for the pictures the run makes first", () => {
    const settings = { duration: 5 }
    const drawn = workflowNode("drawn", "generate-image", { label: "Drawn", prompt: "a hat" })
    const { nodes: [start, clip], edges } = graphOf({ settings, pictures: [["upload-image", "startFrame"]] })
    const nodes = [start!, drawn, clip!]
    const wires = [...edges, workflowEdge("drawn", "v", { id: "ref", sourceHandle: "image", targetHandle: "imageReferences" })]
    expect(getModelIdentifier(clip!, wires, nodes)).toBe("kling-3-omni:5s:720p:audio")
    expect(getModelIdentifier(clip!, wires, nodes, new Set(["drawn", "v"]))).toBe("kling-3-omni:frame-refs:5s:720p:audio")
  })

  it("with wires that are not known, the dearer of the two", () => {
    expect(getModelIdentifier(video({ duration: 5 }))).toBe("kling-3-omni:frame-refs:5s:720p:audio")
  })
})
