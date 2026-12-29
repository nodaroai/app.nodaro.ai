/**
 * The price of an image node's own Run is that of the request the Run then
 * sends: on the model it runs on when the node names none, and with the pictures
 * it sends, which are no more than the model takes. A workflow's run of the same
 * node is priced its own way in both.
 *
 * Presses the real Run beside the real price id; only the request is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

interface Sent { readonly provider?: string; readonly resolution?: string; readonly quality?: string; readonly pictures: number }
const sent = vi.hoisted(() => [] as unknown[])
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("@/lib/api")>()
  const generateImage: typeof api.generateImage = async (_prompt, references, provider, _characters, _ratio, _user, resolution, quality) =>
    (sent.push({ provider, resolution, quality, pictures: references?.length ?? 0 }), { jobId: "job" })
  // The picture it edits goes beside its references.
  const modifyImage: typeof api.modifyImage = async (_image, _prompt, provider, _user, references, options) =>
    (sent.push({ provider, resolution: options?.resolution, quality: options?.quality, pictures: 1 + (references?.length ?? 0) }), { jobId: "job" })
  return { ...api, generateImage, modifyImage }
})
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), "https://cdn.example/fox.png"),
}))

import { buildCreditModelIdentifier } from "@nodaro/shared/credits"
import { imageReferenceLimit, T2I_TO_I2I_VARIANT } from "@nodaro/shared/models"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"

import { runModelIds } from "../estimate-run-credits"
import { executeNode } from "../execute-node"

/** The id a request is held on: the model's edit once it carries a picture, by the pictures it carries. */
const heldOn = ({ provider = "", resolution, quality, pictures }: Sent) =>
  buildCreditModelIdentifier((pictures > 0 && T2I_TO_I2I_VARIANT[provider]) || provider, quality, resolution, undefined, undefined, pictures)

/** An image node with this many pictures wired in: its first is the one a Modify Image edits. */
function graphOf(type: "generate-image" | "modify-image", data: Record<string, unknown>, pictures: number) {
  const photos = Array.from({ length: pictures }, (_, i) => workflowNode(`p${i}`, "upload-image", { url: `https://cdn.example/${i}.png` }))
  const node = workflowNode("run", type, { prompt: "a fox in the snow", ...data })
  const edges = photos.map((photo, i) => workflowEdge(photo.id, "run", { sourceHandle: "image", targetHandle: type === "modify-image" && i === 0 ? "image" : "references" }))
  return { node, nodes: [...photos, node], edges }
}

async function press({ node, nodes, edges }: ReturnType<typeof graphOf>): Promise<Sent> {
  useWorkflowStore.setState({ nodes, edges })
  await executeNode(node, executionContext())
  expect(sent).toHaveLength(1)
  return sent[0] as Sent
}
const ownRunId = ({ node, nodes, edges }: ReturnType<typeof graphOf>) => getModelIdentifier(node, edges, nodes)

beforeEach(() => {
  sent.length = 0
})

describe("an image node that names no model is priced on the one its own Run uses", () => {
  it.each([
    [{}, "gpt-image-2"],
    [{ resolution: "2K", aspectRatio: "9:16" }, "gpt-image-2:2K"],
    // A ratio the model does not draw: the own Run kept the model, and now takes the one a workflow's run takes.
    [{ resolution: "2K", aspectRatio: "21:9" }, "gpt-image-2-6-sunburst:medium:2K"],
  ])("Generate Image, %j", async (data, id) => {
    const graph = graphOf("generate-image", data, 0)
    expect(heldOn(await press(graph))).toBe(id)
    expect(ownRunId(graph)).toBe(id)
  })

  it("Generate Image with a picture: on that model's edit", async () => {
    const graph = graphOf("generate-image", {}, 1)
    expect(ownRunId(graph)).toBe(heldOn(await press(graph)))
  })

  it("a workflow's run of it: on the model that draws its ratio", () => {
    const idAt = (aspectRatio: string) => {
      const { node, nodes, edges } = graphOf("generate-image", { aspectRatio }, 0)
      return runModelIds([node], nodes, edges)[0]
    }
    expect(idAt("16:9")).toBe("gpt-image-2")
    expect(idAt("21:9")).toBe("gpt-image-2-6-sunburst:medium:1K")
  })

  it("a Reference Board: on its own default, which draws its ratio on either run", () => {
    const board = (aspectRatio: string) => workflowNode("run", "reference-board", { aspectRatio, resolution: "2K" })
    expect(getModelIdentifier(board("16:9"), [], [])).toBe("gpt-image-2:2K")
    expect(getModelIdentifier(board("21:9"), [], [])).toBe("gpt-image-2-6-sunburst:medium:2K")
  })
})

describe("a model priced by its pictures is priced for those its own Run sends", () => {
  const MODELS = ["flux-2-klein", "flux-2-pro", "flux-2-max"]
  it.each(MODELS.flatMap((provider) => [1, 2, 4, 9].map((pictures) => [provider, pictures] as const)))("Generate Image on %s, %i wired", async (provider, pictures) => {
    const graph = graphOf("generate-image", { provider, resolution: "2 MP" }, pictures)
    const run = await press(graph)
    expect(run.pictures).toBe(Math.min(pictures, imageReferenceLimit(provider)))
    expect(ownRunId(graph)).toBe(heldOn(run))
  })

  it.each([1, 3, 7])("Modify Image on flux-2-pro, %i wired: the picture it edits, and the others up to the limit", async (pictures) => {
    const graph = graphOf("modify-image", { provider: "flux-2-pro", resolution: "1 MP" }, pictures)
    const run = await press(graph)
    expect(run.pictures).toBe(1 + Math.min(pictures - 1, imageReferenceLimit("flux-2-pro")))
    expect(ownRunId(graph)).toBe(heldOn(run))
  })

  // It was priced with every picture wired, and sent them all, until a workflow's run kept to the canvas limit too.
  it("a workflow's run is priced as the own one", () => {
    const { node, nodes, edges } = graphOf("generate-image", { provider: "flux-2-klein", resolution: "2 MP" }, 4)
    expect(runModelIds([node], nodes, edges)[0]).toBe(buildCreditModelIdentifier("flux-2-klein", undefined, "2 MP", undefined, undefined, imageReferenceLimit("flux-2-klein")))
  })
})
