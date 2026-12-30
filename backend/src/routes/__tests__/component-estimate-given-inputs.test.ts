// @test-units-by-name prices one video or one voice behind a component's inputs; none is a unit
/**
 * `POST /v1/component/estimate-credits` prices the run its caller starts: a text
 * that is typed in, or wired from another node, counts as given. Each figure is
 * held to what the server engine reserves for that run, its inputs written into
 * the component's graph as the run writes them.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const db = vi.hoisted(() => ({ component: {} as Record<string, unknown> }))
vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "is", "order", "limit"]) chain[m] = () => chain
  chain.single = async () => ({ data: db.component, error: null })
  return { supabase: { from: () => chain } }
})
// The code's own prices, never a database's, and a voice priced by the length of its text.
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  hasCredits: () => false,
  speechLengthPricingEnabled: () => true,
}))
vi.mock("@/services/app-execution.js", () => ({ executeAppRun: vi.fn() }))

import { applyHandleInputOverride, type ComponentHandle } from "@nodaro/shared/apps"
import { reservedForVideo, type DrawnWire } from "../../ee/billing/__tests__/helpers/reserved-for-video.js"
import type { SimpleNode } from "../../services/workflow-engine/types.js"
import { applyInputOverridesToNodes } from "../../workers/apply-input-overrides.js"
import { componentExecuteRoutes } from "../component-execute.js"

const PICTURE = "https://cdn.example/picture.png"

const handle = (id: string, type: ComponentHandle["type"], fieldKey: string): ComponentHandle => ({ id, name: id, type, required: true, fieldKey })
const settingKey = ({ id, fieldKey }: ComponentHandle) => `${id}:${fieldKey}`

/** The two inputs a component can take words on: a Text Prompt it exposes, and a port of its Sub-workflow Input, which may ask for a picture too. */
const PORTS = [{ id: "a", name: "Picture", mediaType: "image" }, { id: "c", name: "Words", mediaType: "text" }]
const subInput: SimpleNode = { id: "in", type: "sub-workflow-input", data: { ports: PORTS } }
const picture = handle("in::a", "image", "a")
const TEXTS = [
  { of: "a Text Prompt", node: { id: "words", type: "text-prompt", data: { text: "" } } as SimpleNode, input: handle("words", "text", "text"), pip: "text" },
  { of: "a text port", node: subInput, input: handle("in::c", "text", "c"), pip: "c" },
]

const video = (data: Record<string, unknown> = {}): SimpleNode => ({ id: "v", type: "generate-video", data: { prompt: "a fox in the snow", provider: "bytedance-pro", ...data } })
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): DrawnWire => ({ source, sourceHandle, target, targetHandle })
/** The prompts of a video, saved with three rows. */
const prompts: SimpleNode = { id: "prompts", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: [["one"], ["two"], ["three"]] } }

interface Component {
  readonly nodes: readonly SimpleNode[]
  readonly wires: readonly DrawnWire[]
  readonly inputs: readonly ComponentHandle[]
}

/** What the engine reserves for a run of the component that brings `values` to its inputs (by handle id). */
function reserved({ nodes, wires, inputs }: Component, values: Record<string, string>): number {
  const overrides: Record<string, Record<string, unknown>> = {}
  for (const input of inputs) if (values[input.id] !== undefined) applyHandleInputOverride(overrides, input, values[input.id])
  const run = nodes.map((n) => ({ ...n, data: { ...n.data } }))
  applyInputOverridesToNodes(run, overrides)
  return reservedForVideo(run, wires, "v").reduce((sum, credits) => sum + credits, 0)
}

let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  app.addHook("preHandler", async (req) => { req.userId = "user-1" })
  await app.register(componentExecuteRoutes)
  await app.ready()
})
afterAll(() => app.close())

/** The answer for a component with `typed` on its inputs (by handle id) and `empty` of them left empty; every other one is wired. */
async function asked({ nodes, wires, inputs }: Component, typed: Record<string, string> = {}, empty?: readonly string[]) {
  db.component = {
    snapshot_nodes: nodes, snapshot_edges: wires, component_metadata: { inputs, outputs: [], exposedSettings: [] },
    creator_id: "maya", monetization_enabled: false, monetization_flat_fee: 0, monetization_percent: 0,
  }
  const exposedSettings = Object.fromEntries(inputs.flatMap((input) => (typed[input.id] === undefined ? [] : [[settingKey(input), typed[input.id]]])))
  const res = await app.inject({ method: "POST", url: "/v1/component/estimate-credits", payload: { appSlug: "prompts", exposedSettings, ...(empty && { emptyInputs: empty }) } })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as { estimatedCredits: number; estimatedCreditsWithoutPictures?: number }
}

describe.each(TEXTS)("a component that asks for words on $of", ({ node, input, pip }) => {
  const intoList: Component = { nodes: [node, prompts, video()], wires: [wire(node.id, pip, "prompts", "p_in"), wire("prompts", "p", "v", "prompt")], inputs: [input] }

  it("which fill a List inside it: a run for each line of the words that are given", async () => {
    for (const words of ["a fox", "a fox\na hen", "a fox\na hen\nan owl\na crow"]) {
      const run = reserved(intoList, { [input.id]: words })
      expect(run).toBe(words.split("\n").length * reserved(intoList, { [input.id]: "a fox" }))
      expect(await asked(intoList, { [input.id]: words }, []), words).toEqual({ estimatedCredits: run })
      // Whatever is said of an input left empty: this one is not.
      expect(await asked(intoList, { [input.id]: words }), words).toEqual({ estimatedCredits: run })
      expect(await asked(intoList, { [input.id]: words }, [input.id]), words).toEqual({ estimatedCredits: run })
    }
  })

  it("which fill a List inside it, from a node whose words nobody knows yet: the run they make at least, and beside it the run without them", async () => {
    const [given, leftOut] = [reserved(intoList, { [input.id]: "a fox" }), reserved(intoList, {})]
    expect(leftOut).toBe(3 * given)
    expect(await asked(intoList, {}, [])).toEqual({ estimatedCredits: given })
    expect(await asked(intoList, {}, [input.id])).toEqual({ estimatedCredits: given, estimatedCreditsWithoutPictures: leftOut })
    expect(await asked(intoList)).toEqual({ estimatedCredits: given, estimatedCreditsWithoutPictures: leftOut })
  })

  it("on the start frame of a video: the run they start, and the run from text without them", async () => {
    const intoStart: Component = { nodes: [node, video()], wires: [wire(node.id, pip, "v", "startFrame")], inputs: [input] }
    const [given, leftOut] = [reserved(intoStart, { [input.id]: PICTURE }), reserved(intoStart, {})]
    expect(leftOut).toBeGreaterThan(given)
    expect(await asked(intoStart, { [input.id]: PICTURE }, [])).toEqual({ estimatedCredits: given })
    expect(await asked(intoStart, {}, [])).toEqual({ estimatedCredits: given })
    expect(await asked(intoStart, {}, [input.id])).toEqual({ estimatedCredits: given, estimatedCreditsWithoutPictures: leftOut })
  })

  it("read by a voice: its price goes by their length, once they are known", async () => {
    const spoken = (text: string): Component => ({
      nodes: [{ id: "literal", type: "text-prompt", data: { text } }, { id: "voice", type: "text-to-speech", data: { provider: "elevenlabs-v3", voiceId: "Rachel" } }],
      wires: [wire("literal", "text", "voice", "prompt")], inputs: [],
    })
    const voiced: Component = { nodes: [node, spoken("").nodes[1]!], wires: [wire(node.id, pip, "voice", "prompt")], inputs: [input] }
    const [short, long] = ["Hello there.", "Hello there. ".repeat(150)]
    for (const words of [short, long]) expect(await asked(voiced, { [input.id]: words }, []), words).toEqual(await asked(spoken(words)))
    const price = async (words: string) => (await asked(spoken(words))).estimatedCredits
    expect(await price(long)).toBeGreaterThan(await price(short))
    // Not known: a voice at its longest, as before.
    expect((await asked(voiced, {}, [])).estimatedCredits).toBeGreaterThan(await price(long))
  })
})

describe("a component whose Sub-workflow Input asks for a picture and for words", () => {
  const words = TEXTS[1]!.input
  const both: Component = {
    nodes: [subInput, prompts, video()],
    wires: [wire("in", "a", "v", "startFrame"), wire("in", "c", "prompts", "p_in"), wire("prompts", "p", "v", "prompt")],
    inputs: [picture, words],
  }

  it("each counts as what it is: a picture to start from, and a run for each line", async () => {
    for (const typed of [undefined, "a fox", "a fox\na hen"]) {
      const run = reserved(both, { [picture.id]: PICTURE, [words.id]: typed ?? "a fox" })
      expect(await asked(both, typed === undefined ? {} : { [words.id]: typed }, []), typed).toEqual({ estimatedCredits: run })
      expect(await asked(both, { [picture.id]: PICTURE, ...(typed !== undefined && { [words.id]: typed }) }, [])).toEqual({ estimatedCredits: run })
    }
  })

  it("words are no picture: a run without the picture starts from text, however its words are given", async () => {
    const alone: Component = { nodes: [video()], wires: [], inputs: [] }
    const fromText = reserved(alone, {})
    const fromPicture = reserved(both, { [picture.id]: PICTURE, [words.id]: "a fox" })
    expect(fromText).toBeGreaterThan(fromPicture)
    for (const typed of [undefined, "a fox"]) {
      expect(await asked(both, typed === undefined ? {} : { [words.id]: typed }, [picture.id]), typed)
        .toEqual({ estimatedCredits: fromPicture, estimatedCreditsWithoutPictures: fromText })
    }
    // Neither is given: the rows its List was saved with, each from text.
    expect(await asked(both, {}, [picture.id, words.id])).toEqual({ estimatedCredits: fromPicture, estimatedCreditsWithoutPictures: 3 * fromText })
  })
})
