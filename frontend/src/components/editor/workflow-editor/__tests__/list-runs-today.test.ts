// @test-watches backend/src/lib/tutorial-seed/templates/*.json frontend/src/components/editor/workflow-editor/__tests__/fixtures/list-runs-today.json
// @test-units-by-name holds the requests of every node type of the registry and of the templates
/**
 * What a node's own Run sends today, held as it is: for every template, for one
 * value on every input of every node type, and for the canvases of the case
 * file it already runs as they are meant to be. The server's half:
 * backend/src/services/workflow-engine/__tests__/list-runs-today.test.ts.
 *
 * A template's or an input's line is a short name of the whole request, so it
 * says that a request changed and not how: print the run to see it.
 *
 * Written anew where the own Run now sends what a workflow run sends:
 * - SwitchX, a picture on Prompt: it is the reference.
 * - Generate Video, a sound on Prompt, Assets or Look.
 * - Generate Video Pro, words on Prompt, Assets or Look.
 * - node_16 of social-media-autopilot, a carousel fed by a Bundle: every file of it.
 * - A List into Filter, Sort, Merge, Deduplicate and Selector: the column the wire
 *   leaves from, not the first one.
 * The lines of a node type that is new since are added, none is changed for it.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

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

import { NODE_DEFINITIONS } from "@/types/nodes"
import { holdingResults, shortNameOf } from "../../../../../../packages/render-rules/fixtures/held-results"
import { LIST_RUN_CASES } from "../../../../../../packages/render-rules/fixtures/list-run-cases"
import { gatheredBy, gatheringCases, inputCases, namedByInput, nameOf, single, valueOf, type GeneratedCanvas, type InputsByType } from "../../../../../../packages/render-rules/fixtures/list-run-generated"
import { madeListOf, runsDiffer } from "../../../../../../packages/render-rules/fixtures/list-run-sent"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"

import { EXECUTABLE_TYPES } from "../types"
import { browserRunsOf, type BrowserRun } from "./list-run-requests"

const FILE = join(__dirname, "fixtures/list-runs-today.json")
const TEMPLATES = join(__dirname, "../../../../../../backend/src/lib/tutorial-seed/templates")
const IS_WRITING = process.env.UPDATE_LIST_RUNS_TODAY === "1"
const LIMIT = scaledTimeout(120_000)

interface Today {
  /** By template: the runs of its nodes, each `id:requests`. */
  readonly templates: Readonly<Record<string, string>>
  /** By node type: one value on each of its inputs, by the kind of value. */
  readonly inputs: Readonly<Record<string, string>>
  /** By source and gathering step: for every way to set the wire, how often it runs and what it makes. */
  readonly gathered: Readonly<Record<string, string>>
  /** The canvases of the case file this engine runs as they are meant to be. */
  readonly asMeant: readonly string[]
}

type Template = { slug: string; nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> }
const templates = readdirSync(TEMPLATES).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(readFileSync(join(TEMPLATES, file), "utf8")) as Template)
const inputs: InputsByType = Object.fromEntries(Object.values(NODE_DEFINITIONS).map((of) => [of.type, (of.inputs ?? []).map((input) => (typeof input === "string" ? input : (input as { id: string }).id))]))

/** A run without what differs from one moment to the next. */
const steady = (runs: readonly BrowserRun[]): unknown => JSON.parse(JSON.stringify(runs, (key, value: unknown) => (/timestamp|At$|^id$|Key$/i.test(key) ? undefined : value)))
const runsIn = (type: string): boolean => EXECUTABLE_TYPES.has(type)

const runsOfTemplate = async ({ nodes, edges }: Template): Promise<string> => {
  const held = holdingResults(nodes)
  const lines: string[] = []
  for (const { id, type } of held) if (runsIn(type)) lines.push(`${id}:${shortNameOf(steady(await browserRunsOf({ nodes: held, edges }, id)))}`)
  return lines.join(" ")
}
const runsOfInputs = async (): Promise<Record<string, string>> => {
  const names = new Map<string, string>()
  for (const of of inputCases(inputs)) if (runsIn(of.type)) names.set(nameOf(of), shortNameOf(steady(await browserRunsOf(single(of, inputs, valueOf(of.kind, "a")), "run"))))
  return namedByInput(inputs, (of) => names.get(nameOf(of)))
}
const gathered = async (): Promise<Record<string, string>> => {
  const made = new Map<string, readonly unknown[]>()
  const keyOf = (canvas: GeneratedCanvas) => JSON.stringify(canvas.edges) + canvas.nodes.map(({ type }) => type).join() + JSON.stringify(canvas.nodes[0]!.data)
  for (const canvas of gatheringCases()) made.set(keyOf(canvas), (await browserRunsOf(canvas, "run")).map(({ makes, refused }) => refused ?? madeListOf(makes)))
  return gatheredBy((canvas) => made.get(keyOf(canvas))!, shortNameOf)
}
const today = (): Today => JSON.parse(readFileSync(FILE, "utf8")) as Today

// A request may carry the time, a drawn number or a name of its own: the same ones on every run of this file.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-15T12:00:00Z") })
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000000")
})
afterAll(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("what a node's own Run sends today stays", () => {
  if (IS_WRITING) {
    it("is written down", async () => {
      const [ofTemplates, asMeant]: [Record<string, string>, string[]] = [{}, []]
      for (const template of templates) ofTemplates[template.slug] = await runsOfTemplate(template)
      for (const of of LIST_RUN_CASES) if (runsDiffer(of, await browserRunsOf(of, of.node)).length === 0) asMeant.push(of.name)
      const written: Today = { templates: ofTemplates, inputs: await runsOfInputs(), gathered: await gathered(), asMeant }
      writeFileSync(FILE, `${JSON.stringify(written, null, 1)}\n`)
    }, 600_000)
    return
  }

  it.each(templates)("the template $slug", async (template) => {
    expect(await runsOfTemplate(template)).toBe(today().templates[template.slug])
  }, LIMIT)

  it("one value on every input of every node type", async () => {
    expect(await runsOfInputs()).toEqual(today().inputs)
  }, LIMIT)

  it("every kind of source into every step that takes a list together", async () => {
    expect(await gathered()).toEqual(today().gathered)
  }, LIMIT)

  it.each(today().asMeant)("%s", async (name) => {
    const of = LIST_RUN_CASES.find((one) => one.name === name)
    expect(of, "a case with this name").toBeDefined()
    expect(runsDiffer(of!, await browserRunsOf(of!, of!.node))).toEqual([])
  }, LIMIT)
})
