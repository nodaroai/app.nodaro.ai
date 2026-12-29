// @test-units-by-name prices only the Generate Image and Reference Board nodes it builds by name
import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Ideogram 4.6 Dev on a server-run workflow: the estimate of a Generate Image
 * node is the id the run holds (decided 2026-12-27).
 *
 * An edit on Auto is priced by the first picture it sends. The estimate reads
 * that picture's size off the graph (`imageNodeGraphFacts`, the estimate's own
 * derivation); the run reads the file (`buildPayloadWithSourceSize`, the real
 * builder, with only the file read stubbed). For the same graph the two must
 * name the same id: a run that never measured its picture held the larger
 * size whatever the estimate had quoted.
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
import { getNodeModelIdentifier, imageNodeGraphFacts } from "../../../ee/billing/credits.js"

const PHOTO = "https://media.nodaro.ai/photo.png"
const SECOND = "https://media.nodaro.ai/second.png"

const upload = (id: string, width: number, height: number): SimpleNode => ({ id, type: "upload-image", data: { imageUrl: PHOTO, width, height } })
const generate = (data: Record<string, unknown>): SimpleNode => ({ id: "gen", type: "generate-image", data: { prompt: "the same poster in snow", provider: "ideogram-4-6-dev", ...data } })
const wire = (source: string): SimpleEdge => ({ id: `e-${source}`, source, target: "gen", targetHandle: "references" } as SimpleEdge)

const estimateId = (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[]) =>
  getNodeModelIdentifier(node as never, imageNodeGraphFacts(node as never, nodes as never, edges as never) as never)
const held = async (node: SimpleNode, nodes: SimpleNode[], edges: SimpleEdge[], urls: string[]) =>
  buildPayloadWithSourceSize(node, "job-1", { referenceImageUrls: urls }, "usage-1", { nodes, edges, runUserId: "u1" } as never)

beforeEach(() => {
  vi.clearAllMocks()
  mockCopies.clear()
})

describe("Ideogram 4.6 Dev on a server workflow: the estimate is the hold", () => {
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
    expect(estimateId(node, nodes, edges)).toBe(built.modelIdentifier)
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

  it("the estimate quotes the 4K hold for a wired node that makes its picture again in the same run", async () => {
    const node = generate({ resolution: "2K" })
    const source: SimpleNode = { id: "up", type: "generate-image", data: { generatedResults: [{ url: PHOTO, width: 1024, height: 768 }], activeResultIndex: 0 } }
    const facts = (reruns: string[]) => imageNodeGraphFacts(node as never, [source, node] as never, [wire("up")] as never, new Set(reruns))
    expect(getNodeModelIdentifier(node as never, facts(["gen"]) as never)).toBe("ideogram-4-6-dev-i2i:2K")
    expect(getNodeModelIdentifier(node as never, facts(["up", "gen"]) as never)).toBe("ideogram-4-6-dev-i2i:4K")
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
    const nodes = [upload("small", 1024, 768), { ...upload("large", 3000, 4000), data: { imageUrl: SECOND, width: 3000, height: 4000 } }, node]
    const edges = [wire("small"), wire("large")]
    mockProbe.mockImplementation(async (url: string) => (url === PHOTO ? { width: 1024, height: 768 } : { width: 3000, height: 4000 }))
    const built = await held(node, nodes, edges, [PHOTO, SECOND])
    expect(built.modelIdentifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(estimateId(node, nodes, edges)).toBe(built.modelIdentifier)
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
