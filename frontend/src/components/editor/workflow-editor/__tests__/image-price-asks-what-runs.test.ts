/**
 * The price of an image node's own Run is that of the request the Run then
 * sends: on the model it runs on when the node names none, and with the pictures
 * it sends, which are no more than the model takes. A workflow's run of the same
 * node is priced its own way in both.
 *
 * Presses the real Run beside the real price id; only the request is stubbed.
 */
import { describe, expect, it, vi } from "vitest"

interface Sent { readonly provider?: string; readonly resolution?: string; readonly quality?: string; readonly pictures: number; readonly references: readonly string[] }
const sent = vi.hoisted(() => [] as unknown[])
type Format = "legacy" | "hybrid"
/** How a prompt is written: hybrid in the app, legacy in tests and where a deployment asks for it. */
const written = vi.hoisted(() => ({ format: "legacy" as Format }))
vi.mock("@/lib/image-reference-format", () => ({ get IMAGE_REFERENCE_FORMAT() { return written.format } }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("@/lib/api")>()
  const generateImage: typeof api.generateImage = async (_prompt, references, provider, _characters, _ratio, _user, resolution, quality) =>
    (sent.push({ provider, resolution, quality, pictures: references?.length ?? 0, references: references ?? [] }), { jobId: "job" })
  // The picture it edits goes beside its references.
  const modifyImage: typeof api.modifyImage = async (_image, _prompt, provider, _user, references, options) =>
    (sent.push({ provider, resolution: options?.resolution, quality: options?.quality, pictures: 1 + (references?.length ?? 0), references: references ?? [] }), { jobId: "job" })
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
import { nodeOf, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { LocationNodeData } from "@/types/nodes"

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
  sent.length = 0
  useWorkflowStore.setState({ nodes, edges })
  await executeNode(node, executionContext())
  expect(sent).toHaveLength(1)
  return sent[0] as Sent
}
const ownRunId = ({ node, nodes, edges }: ReturnType<typeof graphOf>) => getModelIdentifier(node, edges, nodes)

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

describe("a place that is named goes with the picture named, never with a reference photo", () => {
  const PHOTOS = ["wide", "interior", "exterior", "detail", "moodBoard"] as const
  const at = (name: string) => `https://cdn.example/${name}.png`

  /**
   * What its own Run sends of a place, in each of these formats, once what is
   * wired beside it (a character to a Generate Image, a style picture) is found
   * to go too and the price it asks for to be that request's.
   */
  async function sends(type: "generate-image" | "modify-image", provider: string, photos: number, prompt: string, place: Partial<LocationNodeData> = {}, formats: readonly Format[] = ["legacy", "hybrid"], connectedMediaOrder?: readonly string[]) {
    const { node, nodes, edges } = graphOf(type, { provider, resolution: provider === "flux-2-pro" ? "1 MP" : undefined, prompt, connectedMediaOrder }, type === "modify-image" ? 1 : 0)
    const harbour = nodeOf("harbour", "location", {
      locationName: "Harbour", sourceImageUrl: at("harbour"), weather: [{ name: "rain", url: at("rain") }],
      referencePhotos: PHOTOS.slice(0, photos).map((kind) => ({ kind, url: at(kind) })), ...place,
    })
    const beside = [
      ...(type === "generate-image" ? [nodeOf("kira", "character", { characterName: "Kira", sourceImageUrl: at("kira") })] : []),
      workflowNode("style", "upload-image", { url: at("style") }),
    ]
    const graph = {
      node, nodes: [harbour, ...beside, ...nodes],
      edges: [
        ...edges,
        workflowEdge("harbour", "run", { sourceHandle: "locationRef", targetHandle: "assets" }),
        ...beside.map(({ id }) => workflowEdge(id, "run", id === "kira" ? { sourceHandle: "characterRef", targetHandle: "assets" } : { sourceHandle: "image", targetHandle: "references" })),
      ],
    }
    const others = beside.map(({ id }) => at(id))
    const pictures: string[][] = []
    for (const format of formats) {
      written.format = format
      const run = await press(graph)
      expect(ownRunId(graph), `${format}: ${prompt}`).toBe(heldOn(run))
      expect(run.references.filter((url) => others.includes(url)), `${format}: ${prompt}`).toEqual(others)
      pictures.push(run.references.filter((url) => !others.includes(url)))
    }
    expect(new Set(pictures.map(String)).size, prompt).toBe(1)
    return pictures[0]!
  }

  const EDITS = ["gpt-image-2-6-flare-i2i", "kling-image-4-i2i", "flux-2-pro"]
  it.each(EDITS.flatMap((provider) => [0, 1, 2, 5].map((photos) => [provider, photos] as const)))("Modify Image on %s, %i photos", async (provider, photos) => {
    const run = (prompt: string) => sends("modify-image", provider, photos, prompt)
    expect(await run("the boats of @harbour:1")).toEqual([at("harbour")])
    expect(await run("the boats of @harbour:1:weather/rain")).toEqual([at("rain")])
    expect(await run("@harbour:1 as it is, @harbour:2:weather/rain beside it")).toEqual([at("harbour"), at("rain")])
    // A mention that gives a role is one where the prompt is written in the app's format.
    const inTheApp = (prompt: string) => sends("modify-image", provider, photos, prompt, {}, ["hybrid"])
    expect(await inTheApp("behind the boats @harbour:1:background")).toEqual([at("harbour")])
    expect(await inTheApp("the boats in @harbour:1:weather/rain:lighting")).toEqual([at("rain")])
    // This Run picks no variant by the words.
    expect(await run("the boats of @harbour:1 in the rain")).toEqual([at("harbour")])
    // Not named, it goes with every photo. FLUX.2 [pro] takes four pictures, too few for those.
    if (provider !== "flux-2-pro" || photos < 2) expect(await run("a street in the rain")).toEqual([at("harbour"), ...PHOTOS.slice(0, photos).map(at)])
  })

  it.each(EDITS)("Modify Image on %s, whatever else the place has a picture for", async (provider) => {
    const looks = ["dawn", "noon", "dusk", "night"].map((name) => ({ name, url: at(name) }))
    for (const [place, plain] of [[{ timeOfDay: looks }, "harbour"], [{ sourceImageUrl: at("rain") }, "rain"], [{ defaultAssetUrl: at("rain") }, "harbour"]] as const) {
      expect(await sends("modify-image", provider, 1, "the boats of @harbour:1", place)).toEqual([at(plain)])
      expect(await sends("modify-image", provider, 1, "the boats of @harbour:1:weather/rain", place)).toEqual([at("rain")])
    }
  })

  // Its wire brings the main picture, whatever the card shows, with an order saved for what is wired or without.
  it.each(EDITS)("Modify Image on %s, a place whose card shows another picture", async (provider) => {
    const shown = { defaultAssetUrl: at("elsewhere") }
    for (const [prompt, picture] of [["a street", "harbour"], ["the boats of @harbour:1", "harbour"], ["the boats of @harbour:1:weather/rain", "rain"]] as const) {
      expect(await sends("modify-image", provider, 0, prompt, shown), prompt).toEqual([at(picture)])
      expect(await sends("modify-image", provider, 0, prompt, shown, undefined, ["p0", "harbour", "style"]), prompt).toEqual([at(picture)])
    }
  })

  // No mention can say a name without a Latin letter or a digit: a variant of such a name stays out, and a place of such a
  // name goes with its variants too.
  it.each(EDITS)("Modify Image on %s, with names that no mention can say", async (provider) => {
    const geshem = { name: "גשם", url: at("geshem") }
    for (const prompt of ["the boats of @harbour:1", "a street"]) {
      for (const place of [{ weather: [geshem] }, { weather: [geshem], defaultAssetUrl: geshem.url }]) expect(await sends("modify-image", provider, 0, prompt, place), prompt).toEqual([at("harbour")])
    }
    expect(await sends("modify-image", provider, 1, "a street", { locationName: "נמל" })).toEqual([at("harbour"), at("rain"), at("wide")])
    expect(await sends("modify-image", provider, 1, "a street", { locationName: "נמל", weather: [geshem] })).toEqual([at("harbour"), at("wide")])
    // One with no name yet goes by its card's title.
    const unnamed = { locationName: "", label: "Old Harbour" }
    expect(await sends("modify-image", provider, 1, "a street", unnamed)).toEqual([at("harbour"), at("wide")])
    expect(await sends("modify-image", provider, 1, "the boats of @old-harbour:1", unnamed)).toEqual([at("harbour")])
  })

  // Beside a character it goes with its photos, as in a workflow run.
  it.each([0, 1, 5])("Generate Image, %i photos", async (photos) => {
    const run = (prompt: string, place: Partial<LocationNodeData> = {}) => sends("generate-image", "gpt-image-2-6-flare", photos, prompt, place)
    const all = PHOTOS.slice(0, photos).map(at)
    expect(await run("the boats of @harbour:1")).toEqual([at("harbour")])
    expect(await run("@harbour:1 beside @harbour:2:weather/rain")).toEqual([at("harbour"), at("rain")])
    // This Run picks no variant by the words.
    expect(await run("a street in the rain")).toEqual([at("harbour"), ...all])
    expect(await run("a street", { locationName: "נמל" })).toEqual([at("harbour"), at("rain"), ...all])
    expect(await run("a street", { defaultAssetUrl: at("elsewhere") })).toEqual([at("harbour"), ...all])
  })
})
