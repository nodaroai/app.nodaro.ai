// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * The picture an estimate names is the picture the run measures.
 *
 * An edit on "auto" of a model that renders its source at the source's own
 * size is priced by one picture, and the run chooses that picture in its own
 * build, from everything the node and its wires bring. The estimate's rule
 * (`firstSentImageSize`, @nodaro/shared) names a picture only for the graphs
 * in which a single plain wire can bring one. This file holds the two to each
 * other over a generated set of graphs: the run's side is the real input
 * resolver and the real payload build with only the file read stubbed, and
 * the estimate's side is the shared rule with a lookup that knows every
 * file's true size. For every graph: where the estimate names a size it is
 * the size of the file the run read, and the estimated credit id is never
 * below the held one. A graph outside the rule's set must answer nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const { mockProbe } = vi.hoisted(() => ({ mockProbe: vi.fn() }))
vi.mock("@/lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/image-source-size.js")>()),
  probeImageDisplaySize: mockProbe,
}))
vi.mock("@/lib/auto-source-input.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/auto-source-input.js")>()
  return {
    ...actual,
    storeAutoSourceWaiting: vi.fn(async (url: string, opts: { jobId?: string }) => {
      const size = await mockProbe(url, opts)
      if (!size) throw new actual.AutoSourceUnreadableSizeError()
      return { url, size, copied: false }
    }),
  }
})

import { buildPayloadWithSourceSize } from "../source-size-build.js"
import { resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../output-extractor.js"
import { seededFromSavedData } from "../saved-data.js"
import type { SimpleEdge, SimpleNode } from "../types.js"
import { serverRunsOf } from "../video-run-start.js"
import { getNodeModelIdentifier, imageNodeGraphFacts } from "../../../ee/billing/credits.js"
import { SETTINGS_THAT_BRING_NO_PICTURE, firstSentImageSize, type StoredImageLookup } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"

const SMALL = "https://media.nodaro.ai/small.png"
const BIG = "https://media.nodaro.ai/big.png"
const FILES: Record<string, { width: number; height: number }> = {
  [SMALL]: { width: 1024, height: 768 },
  [BIG]: { width: 3840, height: 2160 },
}
const truth: StoredImageLookup = (url) => FILES[url]

const upload = (id: string, url: string): SimpleNode => ({
  id,
  type: "upload-image",
  data: { url, r2Url: url, externalUrl: "", metadata: {}, generatedResults: [{ url, jobId: `upload-${id}` }], activeResultIndex: 0 },
})
/** A text node nothing is wired from, named by a field mapping: its text carries a mention. */
const mentionText: SimpleNode = { id: "t", type: "text-prompt", data: { label: "Notes", text: "@poster:1 in snow" } }
const plainText: SimpleNode = { id: "p", type: "text-prompt", data: { label: "Words", text: "in snow" } }

const TYPES: ReadonlyArray<readonly [type: string, provider: string]> = [
  ["generate-image", "ideogram-4-6-dev"],
  ["modify-image", "ideogram-4-6-dev-i2i"],
  ["modify-image", "ideogram-4-6-dev"],
]
const HANDLES = ["image", "references", undefined, "extra"] as const
type Handle = (typeof HANDLES)[number]
const edge = (source: string, targetHandle: Handle, n: number): SimpleEdge => ({ id: `e${n}`, source, target: "n", ...(targetHandle ? { targetHandle } : {}) } as SimpleEdge)

/** One wire on each input, and every ordered pair of inputs with the small and the large picture in each order. */
const WIRINGS: Array<[name: string, edges: SimpleEdge[]]> = [
  ...HANDLES.flatMap((h) => (["a", "b"] as const).map((s): [string, SimpleEdge[]] => [`${s} on ${h ?? "no input"}`, [edge(s, h, 1)]])),
  ...HANDLES.flatMap((h1) =>
    HANDLES.flatMap((h2) =>
      ([["a", "b"], ["b", "a"]] as const).map(([s1, s2]): [string, SimpleEdge[]] => [`${s1} on ${h1 ?? "no input"}, then ${s2} on ${h2 ?? "no input"}`, [edge(s1, h1, 1), edge(s2, h2, 2)]]),
    ),
  ),
]
/**
 * Every setting the estimate's rule lets a node carry, each holding something:
 * the rule's own list, so a setting added to it is run here against the
 * server's build before it can be trusted (a test below holds the two lists
 * to each other).
 */
const EVERY_ALLOWED_SETTING = (provider: string): Record<string, unknown> => ({
  label: "Edit", prompt: "the same poster in snow", promptPrefix: "a photo of", promptSuffix: "at dusk", negativePrompt: "blur",
  provider, model: "A display name", aspectRatio: "auto", resolution: "2K", quality: "high", seed: 7, outputFormat: "png", background: "auto",
  guidanceScale: 5, renderingSpeed: "TURBO", strength: 0.5, styleType: "AUTO", svgLevel: 2,
  activeResultIndex: 1, generatedImageUrl: BIG, generatedResults: [{ url: SMALL, jobId: "j0" }, { url: BIG, jobId: "j1" }], currentJobId: "j1", currentJobProgress: 50,
  errorDetail: "x", errorHint: { code: "x" }, errorMessage: "x", executionStatus: "completed", jobAwaitingReview: true, jobConnectionLost: true, queueInfo: { position: 1 },
  isStreaming: true, __runSkipReason: "x", skipped: true, presentationInput: true, presentationOutput: true, presentationVisible: true,
  __expandedFrom: "x", __expandedClone: true, __promptFinalView: true, __activePresetId: "p", zoom: 2, displayMode: "list",
})

type Setting = Record<string, unknown> | ((provider: string) => Record<string, unknown>)
/** What else the node may carry. */
const SETTINGS: ReadonlyArray<readonly [name: string, data: Setting, extra?: SimpleEdge[]]> = [
  ["plain", {}],
  ["every setting the rule allows", EVERY_ALLOWED_SETTING],
  ["its model kept as a one-entry list", (provider) => ({ providers: [provider] })],
  ["a one-entry list that names another model", { providers: ["gpt-image-2"] }],
  ["a list of two models", (provider) => ({ providers: [provider, "gpt-image-2"] })],
  ["auto named", { aspectRatio: "auto" }],
  ["a ratio named", { aspectRatio: "16:9" }],
  ["4K asked", { resolution: "4K" }],
  ["its own image url, large", { imageUrl: BIG }],
  ["its own image url, small", { imageUrl: SMALL }],
  ["a base image", { baseImageUrl: BIG }],
  ["its own reference", { referenceImageUrls: [{ id: "m", url: BIG }] }],
  ["its legacy reference", { referenceImageUrl: BIG }],
  ["an order of its own", { connectedMediaOrder: ["b", "a"], referenceImageOrder: ["b", "a"], referenceOrder: ["b", "a"] }],
  ["a mention in its prompt", { prompt: "put @poster:1 in snow" }],
  ["a reference to another node's text", { prompt: "the poster {Notes}" }],
  ["a prompt mapped from an unwired text with a mention", { fieldMappings: { prompt: { sourceNodeId: "t" } } }],
  ["text wired into prompt", {}, [{ id: "ep", source: "p", target: "n", targetHandle: "prompt" } as SimpleEdge]],
  ["text with a mention wired into prompt", {}, [{ id: "et", source: "t", target: "n", targetHandle: "prompt" } as SimpleEdge]],
  ["text with a mention wired into a field input", {}, [{ id: "ef", source: "t", target: "n", targetHandle: "field-prompt" } as SimpleEdge]],
]

const rank = (id: string | undefined) => (id?.endsWith(":4K") ? 2 : 1)

interface Outcome {
  readonly heldId: string | undefined
  readonly measured: string | undefined
  readonly named: { width: number; height: number } | undefined
  readonly estimateId: string
  readonly serverEstimateId: string
}

async function outcome(type: string, provider: string, wires: SimpleEdge[], setting: Setting, extra: SimpleEdge[] = [], more: SimpleNode[] = []): Promise<Outcome> {
  const settings = typeof setting === "function" ? setting(provider) : setting
  const node: SimpleNode = { id: "n", type, data: { label: "Edit", prompt: "the same poster in snow", provider, resolution: "2K", ...settings } }
  // The small picture is `a`, the large one `b`.
  const nodes = [upload("a", SMALL), upload("b", BIG), mentionText, plainText, ...more, node]
  const edges = [...wires, ...extra]
  mockProbe.mockReset()
  mockProbe.mockImplementation(async (url: string) => FILES[url])
  const states = Object.fromEntries(nodes.filter((n) => n.id !== "n").map((n) => [n.id, seededFromSavedData(extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n))]))
  let heldId: string | undefined
  try {
    const built = await buildPayloadWithSourceSize(node, "job-1", resolveNodeInputs(node, edges, states, nodes), "usage-1", { nodes, edges, nodeStates: states, runUserId: "u1" } as never)
    heldId = (built.payload.autoSizeHoldCreditId as string | undefined) ?? built.modelIdentifier
  } catch {
    // The run refuses this graph before anything is held: no estimate can be below it.
    heldId = undefined
  }
  const named = firstSentImageSize("n", node.data, nodes as never, edges as never, undefined, truth)
  const facts = imageNodeGraphFacts(node as never, nodes as never, edges as never, serverRunsOf(nodes, edges, new Set([node.id])).itemsOnWire)
  return {
    heldId,
    measured: mockProbe.mock.calls[0]?.[0] as string | undefined,
    named,
    estimateId: getNodeModelIdentifier(node as never, { ...facts, firstSentImage: named } as never),
    serverEstimateId: getNodeModelIdentifier(node as never, facts as never),
  }
}

beforeEach(() => vi.clearAllMocks())

describe.each(TYPES)("%s on %s: the picture the estimate names is the one the run measures", (type, provider) => {
  it("over every wiring and setting: a named size is the measured file's, and no estimate is below the hold", async () => {
    let named = 0
    let heldRuns = 0
    for (const [wiring, wires] of WIRINGS) {
      for (const [setting, data, extra] of SETTINGS) {
        const at = `${wiring}; ${setting}`
        const o = await outcome(type, provider, wires, data, extra)
        if (o.heldId === undefined) continue
        heldRuns += 1
        if (o.named) {
          named += 1
          // Where the run read a file (it reads none when a ratio is named), it is the one the estimate sized.
          if (o.measured !== undefined) expect(o.named, at).toEqual(FILES[o.measured])
          else expect(String((typeof data === "function" ? data(provider) : data).aspectRatio ?? "auto"), at).not.toBe("auto")
        }
        if (o.heldId.startsWith("ideogram-4-6-dev-i2i")) {
          expect(rank(o.estimateId), `${at}: editor ${o.estimateId} held ${o.heldId}`).toBeGreaterThanOrEqual(rank(o.heldId))
          expect(rank(o.serverEstimateId), `${at}: server ${o.serverEstimateId} held ${o.heldId}`).toBeGreaterThanOrEqual(rank(o.heldId))
          if (o.named) expect(o.estimateId, at).toBe(o.heldId)
        }
      }
    }
    expect(heldRuns).toBeGreaterThan(100)
    // The rule is not empty for a type it lists.
    expect(named).toBeGreaterThan(0)
  })
})

describe("the graphs in which the estimate names the picture", () => {
  const namedIn = async (type: string, provider: string) => {
    const out: string[] = []
    for (const [wiring, wires] of WIRINGS) {
      for (const [setting, data, extra] of SETTINGS) {
        if ((await outcome(type, provider, wires, data, extra)).named) out.push(`${wiring}; ${setting}`)
      }
    }
    return out
  }
  const BENIGN = ["plain", "every setting the rule allows", "its model kept as a one-entry list", "auto named", "a ratio named", "4K asked", "text wired into prompt"]
  const all = (wirings: string[]) => wirings.flatMap((w) => BENIGN.map((s) => `${w}; ${s}`)).sort()

  it("Generate Image: one-picture wires on `references` and nothing else", async () => {
    expect((await namedIn("generate-image", "ideogram-4-6-dev")).sort()).toEqual(
      all(["a on references", "b on references", "a on references, then b on references", "b on references, then a on references"]),
    )
  })

  it.each([["modify-image", "ideogram-4-6-dev-i2i"], ["modify-image", "ideogram-4-6-dev"]])("%s on %s: exactly one wire, on `image`", async (type, provider) => {
    expect((await namedIn(type, provider)).sort()).toEqual(all(["a on image", "b on image"]))
  })

  it("no other node type", () => {
    for (const type of ["image-to-image", "edit-image", "upscale-image", "remove-background", "reference-board", "generate-video", "upload-image"]) {
      const node = { id: "n", type, data: { provider: "ideogram-4-6-dev" } }
      expect(firstSentImageSize("n", node.data, [upload("a", SMALL), node] as never, [edge("a", "image", 1), edge("a", "references", 2)] as never, undefined, truth), type).toBeUndefined()
    }
    // A node that is not in the graph it is priced with.
    expect(firstSentImageSize("n", {}, [upload("a", SMALL)] as never, [edge("a", "references", 1)] as never, undefined, truth)).toBeUndefined()
  })
})

// What keeps the rule's two open lists proven: a setting cannot join the allowed ones, and a node type
// cannot become one that is read without running, without being run here against the server's build.
describe("the rule's lists are the ones this file runs", () => {
  const holds = (value: unknown) => !(value === undefined || value === null || value === "" || value === false || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && Object.keys(value as object).length === 0))

  it("every setting the rule allows is in the settings run above, holding something", () => {
    const run = EVERY_ALLOWED_SETTING("ideogram-4-6-dev")
    expect(Object.keys(run).sort()).toEqual([...SETTINGS_THAT_BRING_NO_PICTURE].sort())
    for (const [key, value] of Object.entries(run)) expect(holds(value), key).toBe(true)
  })

  it.each([["generate-image", "ideogram-4-6-dev", "references"], ["modify-image", "ideogram-4-6-dev-i2i", "image"]] as const)("%s with every allowed setting: the run holds, and the estimate is the hold", async (type, provider, handle) => {
    for (const [source, id] of [["a", "ideogram-4-6-dev-i2i:2K"], ["b", "ideogram-4-6-dev-i2i:4K"]] as const) {
      const o = await outcome(type, provider, [edge(source, handle, 1)], EVERY_ALLOWED_SETTING)
      expect(o.measured).toBe(source === "a" ? SMALL : BIG)
      expect(o.heldId).toBe(id)
      expect(o.named).toEqual(FILES[o.measured!])
      expect(o.estimateId).toBe(id)
    }
  })

  it.each([["generate-image", "ideogram-4-6-dev", "references"], ["modify-image", "ideogram-4-6-dev-i2i", "image"]] as const)("%s: every node type that is read without running, wired into prompt or negative", async (type, provider, handle) => {
    expect(PARAMETER_NODE_TYPES.size).toBeGreaterThan(10)
    for (const parameterType of PARAMETER_NODE_TYPES) {
      for (const textHandle of ["prompt", "negative"] as const) {
        const at = `${parameterType} on ${textHandle}`
        const p: SimpleNode = { id: "param", type: parameterType, data: { label: "Param", text: "in snow", value: "snow", prompt: "in snow" } }
        const o = await outcome(type, provider, [edge("a", handle, 1)], {}, [{ id: "ex", source: "param", target: "n", targetHandle: textHandle } as SimpleEdge], [p])
        expect(o.named, at).toEqual(FILES[SMALL])
        // The run measures the wired picture and holds what the estimate names.
        expect(o.measured, at).toBe(SMALL)
        expect(o.heldId, at).toBe("ideogram-4-6-dev-i2i:2K")
        expect(o.estimateId, at).toBe(o.heldId)
      }
    }
  })
})

// The three graphs a review found the estimate below the hold in.
describe("graphs once estimated below the hold", () => {
  it.each([
    ["Modify Image: a small picture on a first `image` wire, a large one on a second", "modify-image", "ideogram-4-6-dev-i2i", [edge("a", "image", 1), edge("b", "image", 2)], {}, SMALL],
    ["Modify Image: its own large image url beside a small `references` picture", "modify-image", "ideogram-4-6-dev-i2i", [edge("a", "references", 1)], { imageUrl: BIG }, BIG],
    ["Generate Image: a small picture on an `image` wire ahead of a large `references` one", "generate-image", "ideogram-4-6-dev", [edge("a", "image", 1), edge("b", "references", 2)], {}, BIG],
  ] as const)("%s", async (_name, type, provider, wires, data, measured) => {
    const o = await outcome(type, provider, [...wires], data)
    // Which of the pictures the run measures is the run's own rule (pinned here so a change of it is seen);
    // the estimate names none of them, so it is the larger price whichever it is.
    expect(o.measured).toBe(measured)
    expect(o.heldId).toBe(measured === BIG ? "ideogram-4-6-dev-i2i:4K" : "ideogram-4-6-dev-i2i:2K")
    expect(o.named).toBeUndefined()
    expect(o.estimateId).toBe("ideogram-4-6-dev-i2i:4K")
  })
})
