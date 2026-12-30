// @test-units-by-name looks up only the generate-image and modify-image entries it names
/**
 * An edit priced by its source picture's size (decided 2026-12-29). Its estimate
 * reads no size from the workflow: the editor's canvas and an app's page both
 * price the picture the run will send from what the server answered for that
 * exact address this session (lib/stored-image-sizes.ts), and show the larger
 * price until it has. A size written into a node changes nothing anywhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/use-model-credit-cost", () => ({
  isModelRefused: () => false,
  isModelEstimate: () => false,
  refusedModelMessage: () => undefined,
  getCachedModelCredits: () => undefined,
  prefetchModelCreditCosts: vi.fn(async () => {}),
  isModelUnpriced: () => false,
  useModelCreditCost: vi.fn(),
  useModelCredits: () => 0,
  fetchModelCredits: vi.fn(),
}))

import { applyRunInputValues, computeLiveRunEstimate } from "../use-live-run-estimate"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { forgetStoredImageSizes, noteStoredImages, setStoredImageSizeFetcher, type StoredImageSizeAnswer } from "@/lib/stored-image-sizes"
import { NODE_DEFINITIONS, type WorkflowEdge, type WorkflowNode } from "@/types/nodes"
import { NODE_QUICK_CONFIGS, quickConfigChoicePatch } from "@/components/nodes/node-quick-configs"

const SAMPLE = "https://cdn.example.com/sample.png"
const MINE = "https://cdn.example.com/mine.png"
const TWO_K = "ideogram-4-6-dev-i2i:2K"
const FOUR_K = "ideogram-4-6-dev-i2i:4K"
const SMALL = { width: 1024, height: 768 }
const BIG = { width: 3840, height: 2160 }
/** A small size written by hand wherever a workflow could carry one. */
const forged = (url: string) => ({ url, width: 64, height: 64 })

const graph = (upload: Record<string, unknown> = {}, edit: Record<string, unknown> = {}) => ({
  nodes: [
    { id: "up", type: "upload-image", position: { x: 0, y: 0 }, data: { label: "Photo", url: SAMPLE, r2Url: SAMPLE, generatedResults: [{ url: SAMPLE, jobId: "upload-1" }], activeResultIndex: 0, ...upload } },
    { id: "gen", type: "generate-image", position: { x: 0, y: 0 }, data: { label: "Edit", provider: "ideogram-4-6-dev", prompt: "the same poster in snow", resolution: "2K", ...edit } },
  ] as unknown as WorkflowNode[],
  edges: [{ id: "e", source: "up", target: "gen", sourceHandle: "image", targetHandle: "references" }] as unknown as WorkflowEdge[],
})
const editorId = ({ nodes, edges }: ReturnType<typeof graph>) => getModelIdentifier(nodes[1]!, edges, nodes)
const appRows = (app: ReturnType<typeof graph>, inputValues?: Record<string, Record<string, unknown>>) =>
  computeLiveRunEstimate({ ...app, inputValues }, () => undefined).uncachedModelIds

/** What the lookup route would answer, and what it was asked. */
let files: Record<string, { width: number; height: number }>
let asked: string[][]
beforeEach(() => {
  vi.useFakeTimers()
  forgetStoredImageSizes()
  files = {}
  asked = []
  setStoredImageSizeFetcher(async (urls): Promise<StoredImageSizeAnswer[]> => {
    asked.push([...urls])
    return urls.map((url) => (files[url] ? { url, ...files[url] } : { url }))
  })
})
afterEach(() => {
  setStoredImageSizeFetcher(null)
  forgetStoredImageSizes()
  vi.useRealTimers()
})
const answered = () => vi.advanceTimersByTimeAsync(100)

describe("the editor's own canvas", () => {
  it("the upload's answer prices the picture: the price the run holds for the stored file", () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    expect(editorId(graph())).toBe(TWO_K)
    forgetStoredImageSizes()
    noteStoredImages({ url: SAMPLE, ...BIG })
    expect(editorId(graph())).toBe(FOUR_K)
  })

  it("a picture nothing answered for yet: the larger price, then the server's answer", async () => {
    files[SAMPLE] = SMALL
    expect(editorId(graph())).toBe(FOUR_K)
    await answered()
    expect(asked).toEqual([[SAMPLE]])
    expect(editorId(graph())).toBe(TWO_K)
  })

  it("the server does not know the file: the larger price stays", async () => {
    expect(editorId(graph())).toBe(FOUR_K)
    await answered()
    expect(editorId(graph())).toBe(FOUR_K)
  })

  it("an answer for another address prices nothing", () => {
    noteStoredImages({ url: MINE, ...SMALL })
    expect(editorId(graph())).toBe(FOUR_K)
  })

  it("a size written into the workflow does not move this estimate: a 4K file stays at the larger price", async () => {
    files[SAMPLE] = BIG
    const written = graph({
      storedImage: forged(SAMPLE),
      width: 64,
      height: 64,
      metadata: { width: 64, height: 64, storedImage: forged(SAMPLE) },
      generatedResults: [{ url: SAMPLE, jobId: "upload-1", width: 64, height: 64, storedImage: forged(SAMPLE) }],
    })
    expect(editorId(written)).toBe(FOUR_K)
    expect(appRows(written)).toEqual([FOUR_K])
    expect(appRows(written, {})).toEqual([FOUR_K])
    await answered()
    expect(editorId(written)).toBe(FOUR_K)
    expect(appRows(written, {})).toEqual([FOUR_K])
    // And with no answer at all, ever.
    files = {}
    forgetStoredImageSizes()
    expect(editorId(written)).toBe(FOUR_K)
    await answered()
    expect(editorId(written)).toBe(FOUR_K)
  })

  it("a mention in the prompt may put another picture first: the larger price", () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    expect(editorId(graph({}, { prompt: "@photo:1 in snow" }))).toBe(FOUR_K)
  })

  it("a run the editor starts prices the canvas as it is", () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    const app = graph({ presentationInput: true })
    expect(applyRunInputValues(app.nodes, undefined)).toBe(app.nodes)
    expect(appRows(app)).toEqual([TWO_K])
  })
})

// The run chooses the picture it measures in its own build; the editor names it only where one plain
// wire can bring it. Each of these once showed the smaller price while the run held the larger.
describe("graphs in which the editor cannot name the picture the run measures", () => {
  const up = (id: string, url: string) => ({ id, type: "upload-image", position: { x: 0, y: 0 }, data: { label: id, url, r2Url: url, generatedResults: [{ url, jobId: `upload-${id}` }], activeResultIndex: 0 } })
  const wire = (source: string, targetHandle: string, n: number) => ({ id: `e${n}`, source, target: "gen", sourceHandle: "image", targetHandle })
  const priced = (type: string, provider: string, edges: ReturnType<typeof wire>[], data: Record<string, unknown> = {}) => {
    const nodes = [up("small", SAMPLE), up("big", MINE), { id: "gen", type, position: { x: 0, y: 0 }, data: { label: "Edit", provider, prompt: "the same poster in snow", resolution: "2K", ...data } }] as unknown as WorkflowNode[]
    return getModelIdentifier(nodes[2]!, edges as unknown as WorkflowEdge[], nodes)
  }
  beforeEach(() => noteStoredImages({ url: SAMPLE, ...SMALL }, { url: MINE, ...BIG }))

  it("the plain graphs are still exact", () => {
    expect(priced("generate-image", "ideogram-4-6-dev", [wire("small", "references", 1)])).toBe(TWO_K)
    expect(priced("generate-image", "ideogram-4-6-dev", [wire("big", "references", 1), wire("small", "references", 2)])).toBe(FOUR_K)
    expect(priced("modify-image", "ideogram-4-6-dev-i2i", [wire("small", "image", 1)])).toBe(TWO_K)
  })

  it.each([
    ["Modify Image with a small picture on a first `image` wire and a large one on a second", "modify-image", "ideogram-4-6-dev-i2i", [wire("small", "image", 1), wire("big", "image", 2)], {}],
    ["Modify Image with its own large image url beside a small `references` picture", "modify-image", "ideogram-4-6-dev-i2i", [wire("small", "references", 1)], { imageUrl: MINE }],
    ["Modify Image with its own large image url beside a small `image` picture", "modify-image", "ideogram-4-6-dev-i2i", [wire("small", "image", 1)], { imageUrl: MINE }],
    ["Generate Image with a small picture on an `image` wire ahead of a large `references` one", "generate-image", "ideogram-4-6-dev", [wire("small", "image", 1), wire("big", "references", 2)], {}],
    ["Generate Image with a character of its own", "generate-image", "ideogram-4-6-dev", [wire("small", "references", 1)], { characterDefinitionIds: ["c1"] }],
    ["Generate Image with a mapped prompt", "generate-image", "ideogram-4-6-dev", [wire("small", "references", 1)], { fieldMappings: { prompt: { sourceNodeId: "notes" } } }],
    ["Generate Image with a reference to another node's text", "generate-image", "ideogram-4-6-dev", [wire("small", "references", 1)], { prompt: "the poster {Notes}" }],
  ] as const)("%s: the larger price", (_name, type, provider, edges, data) => {
    expect(priced(type, provider, [...edges], data)).toBe(FOUR_K)
  })
})

describe("an app's page", () => {
  it("the author's fixed picture is the file every run sends: priced by the server's answer for it", async () => {
    files[SAMPLE] = SMALL
    const app = graph()
    expect(appRows(app, {})).toEqual([FOUR_K])
    await answered()
    expect(appRows(app, {})).toEqual([TWO_K])
    expect(applyRunInputValues(app.nodes, {})[0]).toBe(app.nodes[0])
  })

  it("its user's own picture is priced by its own upload's answer, never by the sample's", async () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    const app = graph({ presentationInput: true })
    // Still the sample: that is the picture this run would send.
    expect(appRows(app, {})).toEqual([TWO_K])
    // Replaced by a picture nothing answered for yet: the larger price.
    files[MINE] = BIG
    expect(appRows(app, { up: { url: MINE } })).toEqual([FOUR_K])
    await answered()
    expect(asked).toEqual([[MINE]])
    expect(appRows(app, { up: { url: MINE } })).toEqual([FOUR_K])
    // A small one of the user's own, answered by its upload.
    const small = "https://cdn.example.com/mine-small.png"
    noteStoredImages({ url: small, ...SMALL })
    expect(appRows(app, { up: { url: small } })).toEqual([TWO_K])
  })

  it("a link that is no stored file of ours: the larger price", async () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    const app = graph({ presentationInput: true })
    const outside = "https://elsewhere.example/p.png"
    expect(appRows(app, { up: { url: outside } })).toEqual([FOUR_K])
    await answered()
    expect(appRows(app, { up: { url: outside } })).toEqual([FOUR_K])
  })

  it("an input its user has still to fill: the larger price, whatever the author's sample is", async () => {
    noteStoredImages({ url: SAMPLE, ...SMALL })
    // The input holds no address of its own; the picture it shows is the author's sample.
    const app = graph({ presentationInput: true, url: "", r2Url: "" })
    // In the editor that sample is the picture a run sends.
    expect(appRows(app)).toEqual([TWO_K])
    // On the page the run waits for the user's picture: the sample prices nothing.
    expect(appRows(app, {})).toEqual([FOUR_K])
    await answered()
    expect(appRows(app, {})).toEqual([FOUR_K])
    // Filled with a small picture of the user's own.
    const small = "https://cdn.example.com/mine-small.png"
    noteStoredImages({ url: small, ...SMALL })
    expect(appRows(app, { up: { url: small } })).toEqual([TWO_K])
  })
})

// The nodes as the editor makes them: the type's own default data, with the model picked the way each
// control writes it.
describe("nodes as the editor writes them", () => {
  const defaults = (type: string) => ({ ...(NODE_DEFINITIONS.find((d) => d.type === type)!.defaultData as Record<string, unknown>) })
  const quickPick = (type: string, model: string, data: Record<string, unknown>) =>
    ({ ...data, ...quickConfigChoicePatch(NODE_QUICK_CONFIGS()[type]!.find((c) => c.field === "provider")!, model, data) })
  const WRITES: ReadonlyArray<readonly [name: string, type: string, handle: string, data: () => Record<string, unknown>]> = [
    // The config panel's model picker keeps its choice as a list.
    ["Generate Image, model picked in the config panel", "generate-image", "references", () => ({ ...defaults("generate-image"), providers: ["ideogram-4-6-dev"], provider: "ideogram-4-6-dev", aspectRatio: "auto" })],
    ["Generate Image, model picked on the quick strip", "generate-image", "references", () => ({ ...quickPick("generate-image", "ideogram-4-6-dev", defaults("generate-image")), aspectRatio: "auto" })],
    ["Generate Image, picked in the panel and then on the strip", "generate-image", "references", () => ({ ...quickPick("generate-image", "ideogram-4-6-dev", { ...defaults("generate-image"), providers: ["gpt-image-2"], provider: "gpt-image-2" }), aspectRatio: "auto" })],
    ["Modify Image, model picked in the config panel", "modify-image", "image", () => ({ ...defaults("modify-image"), provider: "ideogram-4-6-dev-i2i" })],
    ["Modify Image, model picked on the quick strip", "modify-image", "image", () => quickPick("modify-image", "ideogram-4-6-dev-i2i", defaults("modify-image"))],
  ]
  const upload = (id: string, url: string) => ({ id, type: "upload-image", position: { x: 0, y: 0 }, data: { label: id, url, r2Url: url, generatedResults: [{ url, jobId: `upload-${id}` }], activeResultIndex: 0 } })
  const madeBy = (id: string, url: string) => ({ id, type: "generate-image", position: { x: 0, y: 0 }, data: { ...defaults("generate-image"), prompt: "a poster", generatedImageUrl: url, generatedResults: [{ url, jobId: `job-${id}` }], activeResultIndex: 0, executionStatus: "completed" } })
  const build = (type: string, handle: string, data: Record<string, unknown>, source: Record<string, unknown>) => {
    const nodes = [source, { id: "gen", type, position: { x: 0, y: 0 }, data: { ...data, prompt: "the same poster in snow" } }] as unknown as WorkflowNode[]
    const edges = [{ id: "e", source: source.id, target: "gen", sourceHandle: "image", targetHandle: handle }] as unknown as WorkflowEdge[]
    return { nodes, edges }
  }
  const SMALL_ID = /^ideogram-4-6-dev-i2i(:(1K|2K))?$/
  beforeEach(() => noteStoredImages({ url: SAMPLE, ...SMALL }, { url: MINE, ...BIG }))

  it.each(WRITES)("%s, one upload wired: the price of that file", (_name, type, handle, data) => {
    const small = build(type, handle, data(), upload("up", SAMPLE))
    const big = build(type, handle, data(), upload("up", MINE))
    expect(getModelIdentifier(small.nodes[1]!, small.edges, small.nodes)).toMatch(SMALL_ID)
    expect(getModelIdentifier(big.nodes[1]!, big.edges, big.nodes)).toBe(FOUR_K)
    // And as a whole run, on the canvas and on an app's page: an upload is not made again.
    expect(appRows(small as never)).toEqual([expect.stringMatching(SMALL_ID)])
    expect(appRows(small as never, {})).toEqual([expect.stringMatching(SMALL_ID)])
  })

  it.each(WRITES)("%s, a picture another node made wired: the node's own figure is that file's; a whole run makes the picture again and shows the larger price", (_name, type, handle, data) => {
    const small = build(type, handle, data(), madeBy("src", SAMPLE))
    expect(getModelIdentifier(small.nodes[1]!, small.edges, small.nodes)).toMatch(SMALL_ID)
    const big = build(type, handle, data(), madeBy("src", MINE))
    expect(getModelIdentifier(big.nodes[1]!, big.edges, big.nodes)).toBe(FOUR_K)
    // A whole run, and an app's run, make the source again: its size is not known ahead.
    for (const rows of [appRows(small as never), appRows(small as never, {})]) {
      expect(rows.filter((id) => id.startsWith("ideogram-4-6-dev"))).toEqual([FOUR_K])
    }
  })
})
