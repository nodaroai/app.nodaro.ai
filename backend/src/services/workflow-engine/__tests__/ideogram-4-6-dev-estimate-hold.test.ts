// @test-units-by-name prices only the Generate Image and Reference Board nodes it builds by name
import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Ideogram 4.6 Dev on a server-run workflow: the estimate of a Generate Image
 * node is never below the id the run holds (decided 2026-12-29).
 *
 * An edit on Auto is priced by the first picture it sends. The run reads the
 * stored file (`buildPayloadWithSourceSize`, the real builder, on the inputs
 * the real resolver assembles from the graph, with only the file read
 * stubbed). This estimate reads no size from the graph's own data: a
 * `storedImage` or any other size a workflow carries is whatever its writer
 * put there. The server's estimate (`imageNodeGraphFacts`) is handed no
 * lookup of stored files' sizes, so it quotes the larger size and the run
 * settles on the picture it measured. The editor's estimate is handed one
 * that holds only what the server answered for an address; where it knows the
 * address the first picture is sent from, its id IS the one the run holds,
 * and in every other case it is never below it. With a ratio named all name
 * the same id.
 */

const { mockProbe } = vi.hoisted(() => ({ mockProbe: vi.fn() }))
vi.mock("@/lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/image-source-size.js")>()),
  probeImageDisplaySize: mockProbe,
}))

// The run stores the picture it follows first and reads the stored bytes
// (lib/auto-source-input.ts): here the same answers as the file read, on the
// same address unless a test says the picture was copied.
const { mockCopies } = vi.hoisted(() => ({ mockCopies: new Map<string, string>() }))
vi.mock("@/lib/auto-source-input.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/auto-source-input.js")>()
  return {
    ...actual,
    storeAutoSourceWaiting: vi.fn(async (url: string, opts: { jobId?: string }) => {
      const size = await mockProbe(url, opts)
      if (!size) throw new actual.AutoSourceUnreadableSizeError()
      return { url: mockCopies.get(url) ?? url, size, copied: mockCopies.has(url) }
    }),
  }
})

import { buildPayloadWithSourceSize } from "../source-size-build.js"
import type { SimpleEdge, SimpleNode } from "../types.js"
import { serverRunsOf } from "../video-run-start.js"
import { getNodeModelIdentifier, imageNodeGraphFacts } from "../../../ee/billing/credits.js"
import { firstSentImageSize, type StoredImageLookup } from "@nodaro/shared/workflow"
import { resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../output-extractor.js"
import { seededFromSavedData } from "../saved-data.js"

const PHOTO = "https://media.nodaro.ai/photo.png"
const SECOND = "https://media.nodaro.ai/second.png"

/** An upload as the editor writes it: the file's url, the size its upload measured, and its result row. */
const upload = (id: string, width: number, height: number, url = PHOTO, more: Record<string, unknown> = {}): SimpleNode => ({
  id,
  type: "upload-image",
  data: { url, r2Url: url, externalUrl: "", metadata: { width, height, format: "png" }, generatedResults: [{ url, jobId: "upload-1", width, height }], activeResultIndex: 0, ...more },
})
const generate = (data: Record<string, unknown>): SimpleNode => ({ id: "gen", type: "generate-image", data: { prompt: "the same poster in snow", provider: "ideogram-4-6-dev", ...data } })
const wire = (source: string): SimpleEdge => ({ id: `e-${source}`, source, target: "gen", targetHandle: "references" } as SimpleEdge)

const factsOf = (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[], rerunIds?: ReadonlySet<string>) =>
  imageNodeGraphFacts(node as never, nodes as never, edges as never, serverRunsOf(nodes, edges, rerunIds ?? new Set([node.id])).itemsOnWire, rerunIds)
const estimateId = (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[]) =>
  getNodeModelIdentifier(node as never, factsOf(node, nodes, edges) as never)
/** The editor's estimate: the same id rule, with the sizes the server answered by address. */
const editorEstimateId = (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[], sizeOf: StoredImageLookup | undefined, reruns?: ReadonlySet<string>) =>
  getNodeModelIdentifier(node as never, {
    ...factsOf(node, nodes, edges, reruns),
    firstSentImage: firstSentImageSize(node.id, node.data, nodes as never, edges as never, reruns, sizeOf),
  } as never)
const held = async (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[], urls: string[]) =>
  buildPayloadWithSourceSize(node, "job-1", { referenceImageUrls: urls }, "usage-1", { nodes, edges, runUserId: "u1" } as never)

/** The model's sizes by price: 1K and 2K at one price, 4K above it. */
const priceRank = (id: string | undefined) => (id?.endsWith(":4K") ? 2 : 1)
/** The estimate is never below what the run holds, and on the same model. */
const expectNotBelow = (estimate: string, heldId: string | undefined) => {
  expect(estimate.split(":")[0]).toBe(heldId?.split(":")[0])
  expect(priceRank(estimate)).toBeGreaterThanOrEqual(priceRank(heldId))
}

beforeEach(() => {
  vi.clearAllMocks()
  mockCopies.clear()
})

// ── The invariant, on one graph ──────────────────────────────────────────────
// The files that exist, by address, with their true sizes: what the run's read answers, and all a
// lookup of server answers can ever hold.
const SMALL_FILE = "https://media.nodaro.ai/small.png"
const BIG_FILE = "https://media.nodaro.ai/big.png"
const FILES: Record<string, { width: number; height: number }> = {
  [SMALL_FILE]: { width: 1024, height: 768 },
  [BIG_FILE]: { width: 3840, height: 2160 },
}
const truth: StoredImageLookup = (url) => FILES[url]
/** The run's hold, from the graph alone: the real resolver's inputs into the real builder. */
const heldFromGraph = async (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[]) => {
  mockProbe.mockImplementation(async (url: string) => FILES[url])
  // Every other node as a run that does not run it reads it: its saved output, seeded as the engine seeds it.
  const states = Object.fromEntries(
    nodes.filter((n) => n.id !== node.id).map((n) => [n.id, seededFromSavedData(extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n))]),
  )
  const inputs = resolveNodeInputs(node, edges, states, nodes)
  const built = await buildPayloadWithSourceSize(node, "job-1", inputs, "usage-1", { nodes, edges, runUserId: "u1" } as never)
  return { id: built.modelIdentifier, first: mockProbe.mock.calls[0]?.[0] as string | undefined }
}
/** A small size written by hand wherever a workflow could carry one. */
const FORGED = { url: BIG_FILE, width: 64, height: 64 }
const forged = (node: SimpleNode): SimpleNode => ({
  ...node,
  data: {
    ...node.data,
    storedImage: FORGED,
    width: 64,
    height: 64,
    metadata: { width: 64, height: 64, storedImage: FORGED },
    generatedResults: ((node.data.generatedResults as Array<Record<string, unknown>> | undefined) ?? []).map((row) => ({ ...row, width: 64, height: 64, storedImage: { ...FORGED, url: row.url } })),
  },
})
const up = (id: string, url: string, more: Record<string, unknown> = {}): SimpleNode => ({
  id,
  type: "upload-image",
  data: { url, r2Url: url, externalUrl: "", metadata: {}, generatedResults: [{ url, jobId: `upload-${id}` }], activeResultIndex: 0, ...more },
})
const made = (id: string, url: string): SimpleNode => ({ id, type: "modify-image", data: { generatedImageUrl: url, generatedResults: [{ url, jobId: `job-${id}` }], activeResultIndex: 0 } })

type Graph = { nodes: SimpleNode[]; edges: SimpleEdge[]; node: SimpleNode }
const graphOf = (sources: SimpleNode[], wires: SimpleEdge[], data: Record<string, unknown> = {}): Graph => {
  const node = generate({ resolution: "2K", ...data })
  return { nodes: [...sources, node], edges: wires, node }
}
const GRAPHS: ReadonlyArray<readonly [string, () => Graph, { first: string; exact: boolean }]> = [
  ["one small upload", () => graphOf([up("a", SMALL_FILE)], [wire("a")]), { first: SMALL_FILE, exact: true }],
  ["one 4K upload", () => graphOf([up("a", BIG_FILE)], [wire("a")]), { first: BIG_FILE, exact: true }],
  ["a picture another node made", () => graphOf([made("a", SMALL_FILE)], [wire("a")]), { first: SMALL_FILE, exact: true }],
  ["two wired pictures, the small one first", () => graphOf([up("a", SMALL_FILE), up("b", BIG_FILE)], [wire("a"), wire("b")]), { first: SMALL_FILE, exact: true }],
  ["two wired pictures, the 4K one first", () => graphOf([up("a", SMALL_FILE), up("b", BIG_FILE)], [wire("b"), wire("a")]), { first: BIG_FILE, exact: true }],
  ["an upload with a 4K picture wired into it, its address copied onto the upload", () =>
    graphOf([made("big", BIG_FILE), up("a", BIG_FILE, { r2Url: SMALL_FILE, generatedResults: [{ url: SMALL_FILE, jobId: "upload-a" }] })], [{ id: "e-in", source: "big", target: "a", targetHandle: "in" } as SimpleEdge, wire("a")]),
    { first: BIG_FILE, exact: false }],
  ["a base image on the node ahead of the wire", () => graphOf([up("a", SMALL_FILE)], [wire("a")], { baseImageUrl: BIG_FILE }), { first: BIG_FILE, exact: false }],
  ["the node's own reference picture beside the wire", () => graphOf([up("a", SMALL_FILE)], [wire("a")], { referenceImageUrls: [BIG_FILE] }), { first: "", exact: false }],
  ["a mention in the prompt", () => graphOf([up("a", SMALL_FILE)], [wire("a")], { prompt: "put @poster:1 in snow" }), { first: SMALL_FILE, exact: false }],
]

describe("Ideogram 4.6 Dev: the estimate and the hold, from one graph", () => {
  describe.each(GRAPHS)("%s", (_name, graph, expected) => {
    it("the run reads the picture the graph sends first", async () => {
      const g = graph()
      const run = await heldFromGraph(g.node, g.nodes, g.edges)
      if (expected.first) expect(run.first).toBe(expected.first)
      if (run.first) expect(run.id).toBe(`ideogram-4-6-dev-i2i:${FILES[run.first]!.width > 2048 ? "4K" : "2K"}`)
    })

    it("the editor's estimate, with every stored file's size known, is exact where the graph settles the first picture and never below the hold", async () => {
      const g = graph()
      const run = await heldFromGraph(g.node, g.nodes, g.edges)
      const estimate = editorEstimateId(g.node, g.nodes, g.edges, truth)
      expectNotBelow(estimate, run.id)
      if (expected.exact) expect(estimate).toBe(run.id)
      else expect(estimate).toBe("ideogram-4-6-dev-i2i:4K")
    })

    it("no estimate is below the hold: the server's, the editor's with no answer, with the answer for another address only, and with a run of the source in the set", async () => {
      const g = graph()
      const run = await heldFromGraph(g.node, g.nodes, g.edges)
      const lookups: ReadonlyArray<StoredImageLookup | undefined> = [
        undefined,
        () => undefined,
        // Known: every address but the one sent first.
        (url) => (url === run.first ? undefined : FILES[url]),
        // An answer that is no size.
        () => ({ width: 0, height: 0 }),
      ]
      expectNotBelow(estimateId(g.node, g.nodes, g.edges), run.id)
      expect(estimateId(g.node, g.nodes, g.edges)).toBe("ideogram-4-6-dev-i2i:4K")
      for (const sizeOf of lookups) {
        const estimate = editorEstimateId(g.node, g.nodes, g.edges, sizeOf)
        expectNotBelow(estimate, run.id)
        expect(estimate).toBe("ideogram-4-6-dev-i2i:4K")
      }
      const all = new Set(g.nodes.map((n) => n.id))
      expectNotBelow(editorEstimateId(g.node, g.nodes, g.edges, truth, all), run.id)
    })

    it("a size written into the workflow changes no estimate", async () => {
      const g = graph()
      const written = { ...g, nodes: g.nodes.map((n) => (n.id === "gen" ? n : forged(n))) }
      const run = await heldFromGraph(written.node, written.nodes, written.edges)
      for (const sizeOf of [undefined, truth, () => undefined] as ReadonlyArray<StoredImageLookup | undefined>) {
        expect(editorEstimateId(written.node, written.nodes, written.edges, sizeOf)).toBe(editorEstimateId(g.node, g.nodes, g.edges, sizeOf))
        expectNotBelow(editorEstimateId(written.node, written.nodes, written.edges, sizeOf), run.id)
      }
      expect(estimateId(written.node, written.nodes, written.edges)).toBe("ideogram-4-6-dev-i2i:4K")
      expect(factsOf(written.node, written.nodes, written.edges).firstSentImage).toBeUndefined()
    })
  })

  it("a 4K file under a hand-written small size is held at 4K and estimated at 4K by everyone", async () => {
    const g = graphOf([forged(up("a", BIG_FILE))], [wire("a")])
    const run = await heldFromGraph(g.node, g.nodes, g.edges)
    expect(run.id).toBe("ideogram-4-6-dev-i2i:4K")
    expect(estimateId(g.node, g.nodes, g.edges)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(editorEstimateId(g.node, g.nodes, g.edges, truth)).toBe("ideogram-4-6-dev-i2i:4K")
    expect(editorEstimateId(g.node, g.nodes, g.edges, undefined)).toBe("ideogram-4-6-dev-i2i:4K")
  })
})

describe("Ideogram 4.6 Dev on a server workflow: the estimate is never below the hold", () => {
  it.each([
    ["1024x768, ratio unset, 2K", { resolution: "2K" }, [1024, 768], "ideogram-4-6-dev-i2i:2K"],
    ["1024x768, Auto, 1K", { aspectRatio: "auto", resolution: "1K" }, [1024, 768], "ideogram-4-6-dev-i2i:1K"],
    ["1024x768, Auto, 4K asked", { aspectRatio: "auto", resolution: "4K" }, [1024, 768], "ideogram-4-6-dev-i2i:2K"],
    ["3000x4000, ratio unset, 2K", { resolution: "2K" }, [3000, 4000], "ideogram-4-6-dev-i2i:4K"],
    ["3000x4000, a ratio named, 2K", { aspectRatio: "3:4", resolution: "2K" }, [3000, 4000], "ideogram-4-6-dev-i2i:2K"],
  ] as const)("one wired picture of %s", async (_name, data, [width, height], id) => {
    const node = generate(data)
    const nodes = [upload("up", width, height), node]
    const edges = [wire("up")]
    mockProbe.mockResolvedValue({ width, height })
    const built = await held(node, nodes, edges, [PHOTO])
    expect(built.modelIdentifier).toBe(id)
    // A ratio named: the size asked, the same in both. On Auto the estimate reads no size off the
    // canvas (no node states its stored file's), so it quotes the larger size the run can hold.
    const estimate = estimateId(node, nodes, edges)
    expect(estimate).toBe("aspectRatio" in data && data.aspectRatio !== "auto" ? built.modelIdentifier : "ideogram-4-6-dev-i2i:4K")
    expectNotBelow(estimate, built.modelIdentifier)
    // The picture the run measured is the one it sends first.
    if (!("aspectRatio" in data) || data.aspectRatio === "auto") expect(mockProbe).toHaveBeenCalledWith(PHOTO, { userId: "u1", jobId: "job-1" })
  })

  it("a picture on another host is copied into the job's folder: the run is priced on the copy and sends it, beside the node's own link", async () => {
    const outside = "https://pictures.example.org/p.png"
    const copy = "https://media.nodaro.ai/tmp/provider-input/job-1/outside-input-1.png"
    mockCopies.set(outside, copy)
    mockProbe.mockResolvedValue({ width: 1024, height: 768 })
    const node = generate({ resolution: "2K" })
    const built = await held(node, [node], [], [outside])
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(built.payload).toMatchObject({ referenceImageUrls: [outside], autoSourceUrl: outside, autoSourceStoredUrl: copy })
  })

  it("a Modify Image node follows its source the same way", async () => {
    const outside = "https://pictures.example.org/p.png"
    const copy = "https://media.nodaro.ai/tmp/provider-input/job-1/outside-input-2.png"
    mockCopies.set(outside, copy)
    mockProbe.mockResolvedValue({ width: 3000, height: 4000 })
    const node: SimpleNode = { id: "gen", type: "modify-image", data: { prompt: "x", provider: "ideogram-4-6-dev-i2i", resolution: "2K", imageUrl: outside } }
    const built = await buildPayloadWithSourceSize(node, "job-1", {}, "usage-1", { nodes: [node], edges: [], runUserId: "u1" } as never)
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:4K")
    expect(built.payload).toMatchObject({ imageUrl: outside, autoSourceUrl: outside, autoSourceStoredUrl: copy })
  })

  // The size on a made picture's result is the on-screen copy's (a 3840x2160 file reads as 2048x1152,
  // or 320x180), so the estimate never reads it: it quotes the 4K hold, which the run then settles.
  it("the estimate quotes the 4K hold for a picture another node made, whether or not it is made again in the run", async () => {
    const node = generate({ resolution: "2K" })
    for (const [width, height] of [[320, 180], [2048, 1152], [1024, 768]] as const) {
      const source: SimpleNode = { id: "up", type: "generate-image", data: { generatedResults: [{ url: PHOTO, width, height }], activeResultIndex: 0 } }
      const facts = (reruns: string[]) => factsOf(node, [source, node], [wire("up")], new Set(reruns))
      expect(getNodeModelIdentifier(node as never, facts(["gen"]) as never)).toBe("ideogram-4-6-dev-i2i:4K")
      expect(getNodeModelIdentifier(node as never, facts(["up", "gen"]) as never)).toBe("ideogram-4-6-dev-i2i:4K")
    }
    // The file is 3840x2160: the run measures it and holds 4K, the size the estimate quoted.
    mockProbe.mockResolvedValue({ width: 3840, height: 2160 })
    const source: SimpleNode = { id: "up", type: "generate-image", data: { generatedResults: [{ url: PHOTO, width: 2048, height: 1152 }], activeResultIndex: 0 } }
    expect((await held(node, [source, node], [wire("up")], [PHOTO])).modelIdentifier).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("the estimate quotes the 4K hold when a Character is wired beside a small upload: its picture can be the first one sent", async () => {
    const node = generate({ resolution: "2K" })
    const nodes = [upload("up", 1024, 768), { id: "maya", type: "character", data: { defaultAssetUrl: SECOND } } as SimpleNode, node]
    const assets = { id: "e-maya", source: "maya", target: "gen", targetHandle: "assets" } as SimpleEdge
    expect(estimateId(node, nodes, [wire("up"), assets])).toBe("ideogram-4-6-dev-i2i:4K")
  })

  // Both engines send an upload's `url`, else the picture it shows. Each case below leaves the
  // upload's measured size (a small file's) on the node while the picture it sends is a 4K one.
  it.each([
    ["a 4K picture wired into the upload replaces the url it sends", (): { nodes: SimpleNode[]; edges: SimpleEdge[] } => {
      const big: SimpleNode = { id: "big", type: "generate-image", data: { generatedResults: [{ url: SECOND, width: 2048, height: 1152 }], activeResultIndex: 0 } }
      return { nodes: [big, upload("up", 1024, 768, PHOTO, { url: SECOND, externalUrl: SECOND })], edges: [{ id: "e-in", source: "big", target: "up", targetHandle: "in" } as SimpleEdge] }
    }],
    ["the url it sends is not the uploaded file's", () => ({ nodes: [upload("up", 1024, 768, PHOTO, { url: SECOND })], edges: [] })],
    ["a link pasted in as it is, its result sized from the drawn copy", () => ({
      nodes: [{ id: "up", type: "upload-image", data: { url: SECOND, externalUrl: SECOND, r2Url: "", metadata: {}, generatedResults: [{ url: SECOND, jobId: "upload-url-1", width: 2048, height: 1152 }], activeResultIndex: 0 } } as SimpleNode],
      edges: [],
    })],
    ["a picture placed from the Library with a size it was saved with", () => ({ nodes: [{ id: "up", type: "upload-image", data: { url: SECOND, r2Url: SECOND, metadata: { width: 1024, height: 768 }, assetId: "asset-1" } } as SimpleNode], edges: [] })],
  ] as const)("an upload that sends a 4K picture: %s", async (_name, graph) => {
    const node = generate({ resolution: "2K" })
    const { nodes, edges } = graph()
    const all = [...nodes, node]
    const wires = [...edges, wire("up")]
    // The file the upload sends is 3840x2160: the run measures it and holds 4K.
    mockProbe.mockResolvedValue({ width: 3840, height: 2160 })
    const built = await held(node, all, wires, [SECOND])
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:4K")
    expectNotBelow(estimateId(node, all, wires), built.modelIdentifier)
  })

  it("the estimate quotes the 4K hold for a node that carries a mask and no base: the run edits its own current result", async () => {
    const node = generate({ resolution: "2K", maskUrl: "https://media.nodaro.ai/mask.png" })
    expect(estimateId(node, [upload("up", 1024, 768), node], [wire("up")])).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("a small picture on Auto records no larger hold; one nothing reads refuses the run", async () => {
    const node = generate({ resolution: "2K" })
    const nodes = [upload("up", 1024, 768), node]
    mockProbe.mockResolvedValue({ width: 1024, height: 768 })
    expect((await held(node, nodes, [wire("up")], [PHOTO])).payload.autoSizeHoldCreditId).toBeUndefined()
    // A picture nothing reads refuses the run before anything is held.
    mockProbe.mockResolvedValue(undefined)
    await expect(held(node, nodes, [wire("up")], [PHOTO])).rejects.toMatchObject({ errorCode: "input_refused" })
  })

  it("two wired pictures: both read the first one", async () => {
    const node = generate({ resolution: "2K" })
    const nodes = [upload("small", 1024, 768), upload("large", 3000, 4000, SECOND), node]
    const edges = [wire("small"), wire("large")]
    mockProbe.mockImplementation(async (url: string) => (url === PHOTO ? { width: 1024, height: 768 } : { width: 3000, height: 4000 }))
    const built = await held(node, nodes, edges, [PHOTO, SECOND])
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:2K")
    expectNotBelow(estimateId(node, nodes, edges), built.modelIdentifier)
  })

  it("where the graph does not say which picture goes first, the estimate quotes the larger size: never under the hold", () => {
    const node = generate({ resolution: "2K", baseImageUrl: "https://media.nodaro.ai/base.png" })
    const nodes = [upload("up", 1024, 768), node]
    expect(estimateId(node, nodes, [wire("up")])).toBe("ideogram-4-6-dev-i2i:4K")
  })
})

// A Reference Board does not offer the model, but a workflow written as JSON
// can name it. Its run reads no picture, so an edit on Auto there is held at
// the larger size and settled on the picture it made; the estimate quotes the
// same hold, whatever the graph records.
describe("Ideogram 4.6 Dev named on a Reference Board node", () => {
  const board = (data: Record<string, unknown>): SimpleNode => ({ id: "gen", type: "reference-board", data: { provider: "ideogram-4-6-dev", boardTemplate: "character-sheet", ...data } })

  it("auto with a picture holds 4K, records the hold to settle, and the estimate quotes it", async () => {
    const node = board({ aspectRatio: "auto", resolution: "2K" })
    const nodes = [upload("up", 1024, 768), node]
    const edges = [wire("up")]
    const built = await held(node, nodes, edges, [PHOTO])
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:4K")
    expect(built.payload.resolution).toBe("4K")
    expect(built.payload.autoSizeHoldCreditId).toBe("ideogram-4-6-dev-i2i:4K")
    expect(estimateId(node, nodes, edges)).toBe(built.modelIdentifier)
    expect(mockProbe).not.toHaveBeenCalled()
  })

  it("a named ratio, no ratio, or no picture keeps the size asked, and records nothing to settle", async () => {
    for (const [data, urls, id] of [
      [{ aspectRatio: "3:4", resolution: "2K" }, [PHOTO], "ideogram-4-6-dev-i2i:2K"],
      [{ resolution: "1K" }, [PHOTO], "ideogram-4-6-dev-i2i:1K"],
      [{ aspectRatio: "auto", resolution: "1K" }, [], "ideogram-4-6-dev:1K"],
    ] as const) {
      const node = board(data)
      const nodes = [upload("up", 1024, 768), node]
      const edges = urls.length > 0 ? [wire("up")] : []
      const built = await held(node, nodes, edges, [...urls])
      expect(built.modelIdentifier, JSON.stringify(data)).toBe(id)
      expect(built.payload.autoSizeHoldCreditId).toBeUndefined()
      expect(estimateId(node, nodes, edges), JSON.stringify(data)).toBe(id)
    }
  })

  it("every other model on a board is priced as before", async () => {
    const node: SimpleNode = { id: "gen", type: "reference-board", data: { provider: "gpt-image-2", boardTemplate: "character-sheet", aspectRatio: "auto", resolution: "2K" } }
    const built = await held(node, [upload("up", 1024, 768), node], [wire("up")], [PHOTO])
    expect(built.modelIdentifier).toBe("gpt-image-2:2K")
    expect(built.payload.autoSizeHoldCreditId).toBeUndefined()
  })
})
