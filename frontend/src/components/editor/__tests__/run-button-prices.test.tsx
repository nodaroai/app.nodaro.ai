/**
 * What one press of Run costs is one figure on every Run button of a node: its
 * own, the settings panel's and the large prompt window's, the REAL ones against
 * the real workflow store. Each is the price of the clip or the picture the run
 * makes, on every model the node names (the default one when it names none), with
 * the pictures its run sends, once per item of a List behind it, and on the model
 * and at the length another node sets, whichever way it reaches the node. Drawing a node whose model comes through a
 * Teleport pair changes nothing it holds, so nothing its run sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactFlowProvider } from "@xyflow/react"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }),
}))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))
// A Pro video's price is the server's answer for its settings: here 100 a second, 7 more on Kling 4.0.
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  estimateVideoProCredits: async (run: { provider: string; duration: number }) => ({ credits: run.duration * 100 + (run.provider === "kling-4" ? 7 : 0), upperBound: false }),
}))
// A node is drawn on its own here: its pips and its resizer need a canvas, its toolbar is drawn in place.
vi.mock("@xyflow/react", async (orig) => ({
  ...(await orig<typeof import("@xyflow/react")>()),
  Handle: () => null,
  NodeResizer: () => null,
  NodeToolbar: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}))

import { ConfigPanel } from "@/components/editor/config-panel"
import { GenerateImageNode } from "@/components/nodes/generate-image-node"
import { GenerateVideoNode } from "@/components/nodes/generate-video-node"
import { GenerateVideoProNode } from "@/components/nodes/generate-video-pro-node"
import { PromptQuickEditModal } from "@/components/nodes/prompt-quick-edit-modal"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryKeys } from "@/lib/query-keys"
import { nodeProps, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowEdge } from "@/types/nodes"

/** What each id costs here; an id that is not listed has no price, and a button on it shows none. */
const PRICES: Record<string, number> = {
  "nano-banana": 3,
  "gpt-image-2-6-flare:medium:1K": 20,
  "gpt-image-2-6-flare-i2i:medium:1K:3ref": 31,
  "seedream-5-pro-i2i": 21,
  "gpt-image-2:2K": 45,
  "flux-2-klein:1MP:1ref": 57,
  "hailuo-2.3:6s": 88,
  "kling-turbo:5s": 176,
  "kling-turbo:10s": 352,
  "kling-3-omni:5s:720p:audio": 286,
  "kling-3-omni:frame-refs:5s:720p:audio": 616,
}

function client(): QueryClient {
  const made = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  for (const [id, credits] of Object.entries(PRICES)) made.setQueryData(queryKeys.credits.modelCost(id), credits)
  return made
}

const RUN = "run"
const pictures = [1, 2, 3].map((n) => workflowNode(`p${n}`, "upload-image", { url: `https://cdn.example.com/${n}.png` }))
const toReferences = pictures.map((p) => ({ id: `e-${p.id}`, source: p.id, sourceHandle: "image", target: RUN, targetHandle: "references" }) as WorkflowEdge)
const prompts = workflowNode("prompts", "list", { columns: [{ id: "c", name: "Prompt", type: "text", handleId: "c1" }], rows: [["a fox"], ["a hare"], ["an owl"]] })
const fromPrompts = [{ id: "e-list", source: "prompts", sourceHandle: "c1", target: RUN, targetHandle: "prompt" } as WorkflowEdge]
const image = (data: Record<string, unknown>) => workflowNode(RUN, "generate-image", { prompt: "a fox", fieldMappings: {}, ...data })

const video = (data: Record<string, unknown>) => workflowNode(RUN, "generate-video", { prompt: "a fox", fieldMappings: {}, ...data })
const banana = workflowNode("setting", "provider", { provider: "nano-banana" })
const ten = workflowNode("setting", "duration", { seconds: 10 })
/** How another node's setting reaches the node: nodes between them, wires, and what the node stores of it. */
const into = (targetHandle: string) => ({ between: [], edges: [workflowEdge("setting", RUN, { targetHandle })], saved: {} })
const teleported = {
  between: [workflowNode("send", "teleport-send"), workflowNode("receive", "teleport-receive")],
  edges: [workflowEdge("setting", "send"), workflowEdge("send", "receive", { data: { teleporter: true } }), workflowEdge("receive", RUN, { targetHandle: "settings" })],
  saved: {},
}
const mappedTo = (field: string) => ({ between: [], edges: [], saved: { fieldMappings: { [field]: { sourceNodeId: "setting" } } } })
const ways = (field: string) => [["a wire", into("settings")], ["a Teleport pair", teleported], ["a mapping", mappedTo(field)], ["its field's own input", into(`field-${field}`)]] as const

const SEVERAL = { provider: "gpt-image-2-6-flare", providers: ["gpt-image-2-6-flare", "seedream-5-pro"] }
const CASES = [
  { name: "an image with three pictures", nodes: [...pictures, image({ provider: "gpt-image-2-6-flare" })], edges: toReferences, credits: 31 },
  { name: "an image on two models with three pictures", nodes: [...pictures, image(SEVERAL)], edges: toReferences, credits: 31 + 21 },
  { name: "the same, made twice", nodes: [...pictures, image({ ...SEVERAL, repeatCount: 2 })], edges: toReferences, credits: 2 * (31 + 21) },
  { name: "an image that names no model, on the one its run uses", nodes: [image({ resolution: "2K", aspectRatio: "16:9" })], edges: [], credits: 45 },
  { name: "an image with three pictures on a model that takes one", nodes: [...pictures, image({ provider: "flux-2-klein", resolution: "1 MP" })], edges: toReferences, credits: 57 },
  { name: "an image behind a List of three prompts, on its own model for each", nodes: [prompts, image({ ...SEVERAL, provider: "nano-banana", providers: ["nano-banana", "seedream-5-pro"] })], edges: fromPrompts, credits: 3 * 3 },
  { name: "a video behind a List of three prompts", nodes: [prompts, workflowNode(RUN, "generate-video", { prompt: "a fox", provider: "hailuo-2.3", duration: 6, resolution: "768P", fieldMappings: {} })], edges: fromPrompts, credits: 3 * 88 },
  ...ways("provider").map(([way, { between, edges, saved }]) => (
    { name: `an image whose model comes through ${way}`, nodes: [banana, ...between, image({ provider: "gpt-image-2-6-flare", ...saved })], edges, credits: 3 })),
  ...ways("duration").map(([way, { between, edges, saved }]) => (
    { name: `a video whose length comes through ${way}`, nodes: [ten, ...between, video({ provider: "kling-turbo", duration: 5, ...saved })], edges, credits: 352 })),
  { name: "an image on two models, one model through a Teleport pair", nodes: [banana, ...teleported.between, image(SEVERAL)], edges: teleported.edges, credits: 3 },
  { name: "an image on two models, one model mapped onto it: a picture for each, on that one", nodes: [banana, image({ ...SEVERAL, ...mappedTo("provider").saved })], edges: [], credits: 2 * 3 },
]

const pictureInto = (id: string, targetHandle: string) => workflowEdge(id, RUN, { id: `e-${id}`, sourceHandle: "image", targetHandle })
const omni = video({ provider: "kling-3-omni", duration: 5 })
const OMNI_CASES = [
  { name: "a Kling 3 Omni video from a picture", nodes: [...pictures, omni], edges: [pictureInto("p1", "startFrame")], credits: 286 },
  { name: "the same with a reference image beside the picture", nodes: [...pictures, omni], edges: [pictureInto("p1", "startFrame"), pictureInto("p2", "imageReferences")], credits: 616 },
]

beforeEach(() => {
  // What the page reads of a browser that jsdom has not.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })))
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  useWorkflowStore.setState({ nodes: [], edges: [], selectedNodeId: null, promptEditNodeId: null, isDirty: false, isReadOnly: false })
})
afterEach(() => {
  cleanup()
  useWorkflowStore.setState({ nodes: [], edges: [], selectedNodeId: null, promptEditNodeId: null })
  vi.unstubAllGlobals()
})

const show = (surface: React.ReactNode) => render(
  <QueryClientProvider client={client()}>
    <MemoryRouter><ReactFlowProvider>{surface}</ReactFlowProvider></MemoryRouter>
  </QueryClientProvider>,
)
const buttonsNaming = (credits: number) => screen.queryAllByRole("button").filter((b) => new RegExp(`\\b${credits}\\b`).test(b.textContent ?? ""))

/** The node as the canvas draws it, with its run strip. */
function NodeOnCanvas() {
  const node = useWorkflowStore((s) => s.nodes.find((n) => n.id === RUN))
  if (!node) return null
  const Component = node.type === "generate-image" ? GenerateImageNode : node.type === "generate-video-pro" ? GenerateVideoProNode : GenerateVideoNode
  return <Component {...nodeProps({ id: RUN, type: node.type, data: node.data })} />
}

const NODE_AND_PANEL = [
  ["the node itself", {}, <NodeOnCanvas key="node" />],
  ["the settings panel", { selectedNodeId: RUN }, <ConfigPanel key="panel" />],
] as const

const itShowsOneOf = (cases: typeof CASES, open: object, surface: React.ReactNode) =>
  it.each(cases)("$name", async ({ nodes, edges, credits }) => {
    useWorkflowStore.setState({ nodes: [...nodes], edges: [...edges] })
    show(surface)
    await act(async () => { useWorkflowStore.setState(open) })
    expect(screen.queryAllByRole("button").map((b) => b.textContent)).not.toEqual([])
    expect(buttonsNaming(credits)).toHaveLength(1)
  })

describe.each([...NODE_AND_PANEL, ["the prompt window", { promptEditNodeId: RUN }, <PromptQuickEditModal key="window" />] as const])("the Run button of %s", (_name, open, surface) => {
  itShowsOneOf(CASES, open, surface)
})

// No menu lists this model: the prompt window moves such a node to one its own menu does.
describe.each(NODE_AND_PANEL)("the Run button of %s", (_name, open, surface) => {
  itShowsOneOf(OMNI_CASES, open, surface)
})

describe("the Run button of a Generate Video Pro node", () => {
  it.each([
    ...ways("duration").map(([way, reached]) => [`a length through ${way}`, ten, reached, 1000] as const),
    ...ways("provider").map(([way, reached]) => [`a model through ${way}`, workflowNode("setting", "provider", { provider: "kling-4" }), reached, 807] as const),
  ])("asks the price of the run it makes, with %s", async (_name, setting, { between, edges, saved }, credits) => {
    useWorkflowStore.setState({ nodes: [setting, ...between, workflowNode(RUN, "generate-video-pro", { prompt: "a fox", provider: "seedance-2", duration: 8, fieldMappings: {}, ...saved })], edges: [...edges] })
    show(<NodeOnCanvas />)
    await waitFor(() => expect(buttonsNaming(credits)).toHaveLength(1))
  })
})

describe("the run strip of a Generate Video Pro node on a model another node gives it", () => {
  const held = { provider: "minimax-h3", resolution: "768P", aspectRatio: "adaptive", duration: 8 }
  it.each([
    ["on a wire, moves the size and the ratio to ones the model lists", into("settings"), { resolution: "720p", aspectRatio: "16:9" }, /^720p/, /^16:9/],
    ["through a Teleport pair, keeps and names the ones the node holds", teleported, held, /^768P/, /^Adaptive$/],
  ] as const)("%s", async (_name, { between, edges }, kept, size, ratio) => {
    const veo = workflowNode("setting", "provider", { provider: "veo3_lite" })
    useWorkflowStore.setState({ nodes: [veo, ...between, workflowNode(RUN, "generate-video-pro", { prompt: "a fox", fieldMappings: {}, ...held })], edges: [...edges] })
    show(<NodeOnCanvas />)
    await waitFor(() => expect(buttonsNaming(800)).toHaveLength(1))
    expect(useWorkflowStore.getState().nodes.at(-1)?.data).toMatchObject(kept)
    expect(screen.getByRole("combobox", { name: "Resolution" }).textContent).toMatch(size)
    expect(screen.getByRole("combobox", { name: "Aspect" }).textContent).toMatch(ratio)
  })
})
