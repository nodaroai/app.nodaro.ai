// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/list-run-server-answers.json backend/src/lib/tutorial-seed/templates/*.json
// @test-units-by-name holds the requests of every node type of the registry
/**
 * What each run of a node sends when its own Run is pressed, on every canvas of
 * the case file: a list's run takes its own row, on the input the list is wired to.
 * The server's half: backend/src/services/workflow-engine/__tests__/list-runs-parity.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  // The run ends with its request.
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), ""),
}))
// No file here has a length to measure, and the page would wait for it.
vi.mock("@/lib/audio-duration", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/audio-duration")>()), probeAudioDuration: async () => undefined }))

import { isFanInEdge } from "@nodaro/shared/nodes"

import { NODE_DEFINITIONS, type WorkflowEdge, type WorkflowNode } from "@/types/nodes"
import { holdingResults, shortNameOf } from "../../../../../../packages/render-rules/fixtures/held-results"
import { LIST_RUN_CASES } from "../../../../../../packages/render-rules/fixtures/list-run-cases"
import { gatheringCases, inputCases, nameOf, ofList, readyCases, single, throughTeleports, valueOf, type GeneratedCanvas, type InputCase, type InputsByType } from "../../../../../../packages/render-rules/fixtures/list-run-generated"
import { runsDiffer, saysOf } from "../../../../../../packages/render-rules/fixtures/list-run-sent"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"

import { resolveNodeInputs } from "../node-input-resolver"
import { EXECUTABLE_TYPES } from "../types"
import { browserRunsOf } from "./list-run-requests"

/** Where the editor sends less than the case file asks, and why. */
const SENDS_LESS: Readonly<Record<string, readonly string[]>> = {
  // This model animates a portrait. The editor says so before it sends a run without one.
  "three sounds of a List on Lip Sync, beside a clip": ["run 1, sends nothing", "run 2, sends nothing", "run 3, sends nothing"],
  // The request for a video from words alone has no place for a sound of this kind.
  "words, and links of a picture, a clip and a sound, in one column on the Prompt of Generate Video": ['run 4, sound: [], not ["https://cdn.example.com/a.mp3"]'],
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-15T12:00:00Z") })
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000000")
})
afterAll(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("each run of a list sends its own row", () => {
  it.each(LIST_RUN_CASES.map((of) => [of.name, of] as const))("%s", async (name, of) => {
    expect(runsDiffer(of, await browserRunsOf(of, of.node))).toEqual(SENDS_LESS[name] ?? [])
  }, scaledTimeout(120_000))
})

const inputs: InputsByType = Object.fromEntries(Object.values(NODE_DEFINITIONS).map((of) => [of.type, (of.inputs ?? []).map((input) => (typeof input === "string" ? input : (input as { id: string }).id))]))
/** Without the typed prompt, which the words of a list that makes the runs replace and one wired text joins. */
const untyped = (canvas: GeneratedCanvas): GeneratedCanvas => ({
  ...canvas,
  nodes: canvas.nodes.map((node) => (node.id === "run" ? { ...node, data: { ...node.data, prompt: "" } } : node)),
})
/** What a run writes on its node when it ends without a result. */
const IS_NO_RESULT = /^(?:generatedResults|activeResultIndex|lastRunOutcome|activeRoutes|__listResults|__alignedListResults)$/
/** What differs from one moment to the next, or follows the node's saved results: who may see a result. */
const IS_OF_THE_MOMENT = /timestamp|At$|^id$|Key$|^forcePrivate$/i
/** A run without the names of its wires and nodes, and without what differs from one moment to the next. */
const sent = async (canvas: GeneratedCanvas, { kind }: InputCase): Promise<string[]> => (await browserRunsOf(kind === "text" ? untyped(canvas) : canvas, "run")).map((run) => {
  const results = (run.makes?.__listResults ?? []) as readonly string[]
  if (!run.body && results.every((result) => !result) && Object.entries(run.makes ?? {}).every(([key, value]) => value === undefined || IS_OF_THE_MOMENT.test(key) || IS_NO_RESULT.test(key) || (key === "routeOutputs" && Object.keys(value as object).length === 0))) return "sends nothing"
  // A run of a list lands its result in the batch, a single one on the node.
  if (!run.body && results.some(Boolean)) return JSON.stringify(results)
  if (typeof run.makes?.generatedVideoUrl === "string") return JSON.stringify([run.makes.generatedVideoUrl])
  if (typeof run.makes?.result === "string") return JSON.stringify([run.makes.result])
  return JSON.stringify(run, (key, value: unknown) => (IS_OF_THE_MOMENT.test(key) ? undefined : value)).replaceAll(/"(?:one(?:-\d+)?|values|receive-\d+)"/g, '"source"')
})

describe("on every input of every node type", () => {
  /** The cases a rule of their own answers; each is in the case file. */
  const isComparable = ({ type, input, kind }: InputCase): boolean =>
    EXECUTABLE_TYPES.has(type)
    // They take the whole list in one run, whatever the wire is set to.
    && !isFanInEdge(type, input) && type !== "preview" && type !== "speaker-frames"
    // A picker's voice of a character, never a file.
    && !(input === "voice" && type.startsWith("suno-"))
    // Words on an input for files: no run of a list sends them as an address.
    && !(kind === "text" && (input === "references" || type === "replace-audio" || type === "image-collage"))
    // A Text here says its words twice, a list's row once.
    && !(kind === "text" && input === "look")
    // The link of a file column is what these two store or read, of an upload it is nothing.
    && !(kind !== "text" && input === "in" && (type === "json-process" || type === "collection-write"))
  const values = (of: InputCase): string[] => ["a", "", "c"].map((name) => (name === "" ? "" : valueOf(of.kind, name)))
  const one = (of: InputCase, name: string): GeneratedCanvas => single(of, inputs, valueOf(of.kind, name))
  const differing = async (canvasOf: (of: InputCase) => GeneratedCanvas, expected: (of: InputCase) => GeneratedCanvas[], also: (of: InputCase) => boolean = () => true): Promise<string[]> => {
    const lines: string[] = []
    for (const of of inputCases(inputs).filter(isComparable).filter(also)) {
      const wanted: string[] = []
      for (const canvas of expected(of)) wanted.push(...(await sent(canvas, of)))
      const runs = await sent(canvasOf(of), of)
      if (JSON.stringify(runs) !== JSON.stringify(wanted)) lines.push(`${nameOf(of)}: ${runs.join(" | ").slice(0, 600)} NOT ${wanted.join(" | ").slice(0, 600)}`)
    }
    return lines
  }

  // A mapped field takes the row and leaves the prompt alone; a run that no list makes gives a Text there to both.
  it("run i of a List is the single run with its value", async () => {
    expect(await differing((of) => ofList(of, inputs, values(of)), (of) => [one(of, "a"), one(of, "c")], ({ input }) => !input.startsWith("field-"))).toEqual([])
  }, scaledTimeout(120_000))

  it("Item 2 of a List is the single run with that value", async () => {
    expect(await differing((of) => ofList(of, inputs, values(of), { outputMode: "item", itemIndex: "2" }), (of) => [one(of, "c")])).toEqual([])
  }, scaledTimeout(120_000))

  it.each([true, false])("behind a pair of Teleports it is the same (frozen: %s)", async (isFrozen) => {
    expect(await differing((of) => throughTeleports(ofList(of, inputs, values(of), { outputMode: "item", itemIndex: "2" }), isFrozen), (of) => [one(of, "c")])).toEqual([])
  }, scaledTimeout(120_000))
})

/** The steps that fold a list, but for those `gatheringCases` has, by the input that does. */
const FOLDS: ReadonlyArray<readonly [type: string, input: string]> = [["reduce", "in"], ["content-ideas", "recipes"], ["telegram-account-send", "in"], ["speaker-frames", "edl"], ["ugc-finish-clips", "clips"]]

it("what every kind of source hands a step that folds a list is what a workflow run hands it", () => {
  const { folded } = JSON.parse(readFileSync(join(__dirname, "../../../../../../backend/src/services/workflow-engine/__tests__/fixtures/list-run-server-answers.json"), "utf8")) as { folded: Record<string, string> }
  const lines: Record<string, string> = {}
  for (const canvas of gatheringCases().filter(({ line }) => line.endsWith(" into filter-list"))) {
    for (const [type, input] of FOLDS) {
      const line = canvas.line.replace("filter-list", type)
      const nodes = canvas.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node, ...(node.id === "run" && { type }) })) as unknown as WorkflowNode[]
      const edges = canvas.edges.map((edge) => ({ ...edge, targetHandle: input })) as unknown as WorkflowEdge[]
      const took = resolveNodeInputs(nodes.find(({ id }) => id === "run")!, nodes, edges).inputs ?? []
      lines[line] = `${lines[line] ? `${lines[line]} ` : ""}${canvas.name}:${took.length}x${shortNameOf(took)}`
    }
  }
  // One picture is one value here, whichever rows its wire names; a workflow run hands it once for each of them.
  const expected = Object.fromEntries(Object.entries(folded).map(([line, took]) => [line, line.startsWith("one image into ") ? took.replace(/(?<=rows-1,3:).*/, took.slice("unset:".length, took.indexOf(" "))) : took]))
  expect(lines).toEqual(expected)
}, scaledTimeout(60_000))

/** What the runs of one node carry of its canvas, a run after the other. */
const carried = async (canvas: Parameters<typeof browserRunsOf>[0], asked: string): Promise<string> => {
  const type = canvas.nodes.find(({ id }) => id === asked)!.type!
  return (await browserRunsOf(canvas, asked)).map((run) => saysOf(type, run)).join(" | ")
}
/** Prints what a run on GitHub made, to be read off its log. */
const print = (label: string, value: unknown): void => {
  const packed = gzipSync(JSON.stringify(value)).toString("base64").match(/.{1,4000}/g) ?? []
  console.log(packed.map((part, k) => `@@${label}#${k}/${packed.length}#${part}@@`).join("\n"))
}
const TEMPLATES = join(__dirname, "../../../../../../backend/src/lib/tutorial-seed/templates")

it("prints what an own Run sends", async () => {
  const [one, rows, templates, settings]: Array<Record<string, unknown>> = [{}, {}, {}, {}]
  for (const of of readyCases(inputs).filter(({ type }) => EXECUTABLE_TYPES.has(type))) {
    one![nameOf(of)] = await carried(single(of, inputs, valueOf(of.kind, "a")), "run")
    rows![nameOf(of)] = await carried(ofList(of, inputs, ["a", "", "c"].map((name) => (name === "" ? "" : valueOf(of.kind, name)))), "run")
  }
  print("editor-one", one)
  print("editor-rows", rows)
  for (const file of readdirSync(TEMPLATES).filter((name) => name.endsWith(".json"))) {
    const { slug, nodes, edges } = JSON.parse(readFileSync(join(TEMPLATES, file), "utf8")) as { slug: string; nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> }
    const held = holdingResults(nodes)
    const lines: string[] = []
    for (const { id, type } of held) if (EXECUTABLE_TYPES.has(type)) lines.push(`${id}:${await carried({ nodes: held, edges }, id)}`)
    templates![slug] = lines.join("\n")
  }
  print("editor-templates", templates)
  for (const type of Object.keys(inputs)) if (EXECUTABLE_TYPES.has(type)) settings![type] = await browserRunsOf({ nodes: [{ id: "run", type, data: { prompt: "a typed fox" } }], edges: [] }, "run")
  print("editor-settings", settings)
}, scaledTimeout(600_000))
