// @test-watches packages/shared/src/__tests__/fixtures/video-picture-sources.json frontend/src/nodes/** backend/src/nodes/**
/**
 * With no resolution set, Seedance v1 Lite and Pro render 480p from a picture
 * and 720p from text, at two prices. The run goes from the picture that
 * ARRIVES: an empty upload, or an image no node has made yet, is a wire with
 * nothing on it. So the Run button, the run total and the size shown count a
 * wired frame only when its source holds a picture, or makes one in the same
 * run. Held here to the editor's own run — its plan, its rows, and the route
 * and settings each one sends — for each source a start frame can be wired to.
 * The server's half: generate-video-picture-sources.test.ts, over the same
 * fixture.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"

const sent = vi.hoisted(() => [] as Array<{ nodeType: "image-to-video" | "text-to-video"; provider?: string; duration?: number; resolution?: string }>)
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateVideo: async (o: { provider?: string; duration?: number; resolution?: string }) => (sent.push({ ...o, nodeType: "image-to-video" }), { jobId: "j" }),
  textToVideo: async (_prompt: string, provider?: string, _userId?: string, o?: { duration?: number; resolution?: string }) =>
    (sent.push({ ...o, provider, nodeType: "text-to-video" }), { jobId: "j" }),
}))
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), "https://cdn.example.com/clip.mp4"),
}))

import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { planFanOut } from "@nodaro/shared/workflow"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { enumerableSourceHandles, isValidWorkflowConnection } from "@/lib/connection-validation"
import { videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { NODE_DEF_MAP, type WorkflowEdge, type WorkflowNode } from "@/types/nodes"
import { wholeRunExecutable } from "../estimate-run-credits"
import { executeNode } from "../execute-node"
import { executeNodeForList } from "../list-execution"
import { getListFanOutForNode } from "../node-input-resolver"

interface SourceCase {
  readonly name: string
  readonly pip: string | null
  readonly nodes: ReadonlyArray<{ id: string; type: string; data: Record<string, unknown>; parentId?: string }>
  readonly edges?: ReadonlyArray<Omit<WorkflowEdge, "id">>
  readonly made?: Readonly<Record<string, Record<string, unknown>>>
  readonly mixed?: boolean
}
const { cases: SOURCES, held: HELD } = JSON.parse(
  readFileSync(join(__dirname, "../../../../../../packages/shared/src/__tests__/fixtures/video-picture-sources.json"), "utf8"),
) as { cases: SourceCase[]; held: Array<{ name: string; data: Record<string, unknown> }> }

const nodeOf = (n: SourceCase["nodes"][number]) => ({ position: { x: 0, y: 0 }, ...n }) as unknown as WorkflowNode
const videoNode = (provider: string) => nodeOf({ id: "v", type: "generate-video", data: { label: "Clip", prompt: "a fox in the snow", provider } })
const edgesOf = ({ pip, edges = [] }: SourceCase, targetHandle: string) =>
  [...edges, { source: "src", target: "v", sourceHandle: pip, targetHandle }].map((e, i) => ({ id: `e${i}`, ...e }) as WorkflowEdge)
const ctx = {
  userId: "u1", projectId: "p1", trackInterval: (i: unknown) => i, untrackInterval: () => {}, save: vi.fn(), setIsRunning: vi.fn(),
  isWorkflowStale: () => false, isStorageError: () => false, setShowStorageExceeded: vi.fn(), setStorageExceededData: vi.fn(), setShowInsufficientCredits: vi.fn(),
} as never

/** Run on the video node, as its Run button does: the price ids of what it sends, the dearest (from text) last. */
async function runIds(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): Promise<string[]> {
  sent.length = 0
  useWorkflowStore.setState({ nodes, edges })
  const plan = planFanOut(getListFanOutForNode(node, nodes, edges), node.type ?? "", node.data as Record<string, unknown>)
  await (plan ? executeNodeForList(node, plan.items, ctx, plan) : executeNode(node, ctx))
  return [...new Set(sent.map(({ provider = "", nodeType, duration, resolution }) => videoGenerationCreditId({ provider, nodeType, duration, resolution })))].sort()
}

beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

describe.each(["bytedance-lite", "bytedance-pro"])("%s, no resolution set: the quote is what the editor's run is charged", (provider) => {
  it.each(SOURCES)("$name", async (source) => {
    const video = videoNode(provider)
    const nodes = [...source.nodes.map(nodeOf), video]
    const edges = edgesOf(source, "startFrame")
    // A whole run first makes what its nodes can make.
    const finished = nodes.map((n) => ({ ...n, data: { ...n.data, ...source.made?.[n.id] } }) as WorkflowNode)
    const whole = new Set(wholeRunExecutable(nodes).map((n) => n.id))
    for (const [run, graph, reruns] of [["alone", nodes, undefined], ["whole", finished, whole]] as const) {
      const ids = await runIds(video, graph, edges)
      // Where one row runs from a picture and another from text, all are quoted at the dearer.
      expect(ids.length, run).toBe(source.mixed ? 2 : 1)
      expect(getModelIdentifier(video, edges, nodes, reruns), run).toBe(ids.at(-1))
    }
  })
})

// As in a workflow's run: a model that cannot end on a picture alone starts from it.
it("an end frame alone starts the clip on a model that needs a start frame", async () => {
  const source = SOURCES.find((c) => c.name === "an upload with its file")!
  const video = videoNode("bytedance-pro")
  const nodes = [...source.nodes.map(nodeOf), video]
  const edges = edgesOf(source, "endFrame")
  expect(await runIds(video, nodes, edges)).toEqual([getModelIdentifier(video, edges, nodes)])
  expect(sent).toMatchObject([{ nodeType: "image-to-video", startFrameUrl: source.nodes[0]!.data.url }])
  expect(sent[0]).not.toHaveProperty("endFrameUrl", source.nodes[0]!.data.url)
})

describe("whatever the canvas lets onto a frame or a reference image", () => {
  it("is no picture while its node is new: a source the rule does not know would be quoted as one", () => {
    const counted: string[] = []
    const accepted = new Set<string>()
    for (const [type, definition] of NODE_DEF_MAP) {
      // A wire that names no output stands for the ones a node gets as it is filled in (a List's columns).
      for (const sourceHandle of [null, ...enumerableSourceHandles(type, definition.outputs)]) for (const targetHandle of ["startFrame", "endFrame", "imageReferences"]) {
        const wire = { source: "src", target: "v", sourceHandle, targetHandle }
        if (!isValidWorkflowConnection(wire, (id) => (id === "src" ? type : "generate-video"))) continue
        accepted.add(type)
        const start = videoRunStart("v", [nodeOf({ id: "src", type, data: definition.defaultData as Record<string, unknown> })], [{ id: "e", ...wire }])
        if (start !== "text") counted.push(`${type}.${sourceHandle} into ${targetHandle}`)
      }
    }
    expect(counted).toEqual([])
    // The rule is asked about the sources it exists for, not about none.
    for (const type of ["upload-image", "generate-image", "list", "group", "collect", "reduce", "ugc-creator", "site-capture"]) expect(accepted, type).toContain(type)
  })

  it("a cut list's frames are made only with its Frames setting on: the rule knows them by their outputs' names", () => {
    const cuts = [...NODE_DEF_MAP].filter(([type, { outputs }]) => enumerableSourceHandles(type, outputs).some((pip) => pip === "firstFrames" || pip === "lastFrames"))
    expect(cuts).not.toEqual([])
    for (const [type, { defaultData }] of cuts) expect(defaultData, type).toMatchObject({ frames: false })
  })

  it("is never quoted below the run: each output of a picture node is read by itself, whatever is left on the node", async () => {
    const below: string[] = []
    const above: string[] = []
    const video = videoNode("bytedance-pro")
    for (const [type, definition] of NODE_DEF_MAP) for (const pip of [null, ...enumerableSourceHandles(type, definition.outputs), ...(type === "image-overlay" ? ["variant:instagram-story"] : [])]) {
      if (!isValidWorkflowConnection({ source: "src", target: "v", sourceHandle: pip, targetHandle: "startFrame" }, (id) => (id === "src" ? type : "generate-video"))) continue
      for (const { name, data } of HELD) {
        const nodes = [nodeOf({ id: "src", type, data: { ...definition.defaultData, ...data } }), video]
        const edges = edgesOf({ name, pip, nodes: [] }, "startFrame")
        const [due] = await runIds(video, nodes, edges)
        const asked = getModelIdentifier(video, edges, nodes)
        if (asked !== due) (due?.endsWith("720p") ? below : above).push(`${type}.${pip}, holding ${name}`)
      }
    }
    expect(below).toEqual([])
    expect(above).toEqual([])
  })
})
