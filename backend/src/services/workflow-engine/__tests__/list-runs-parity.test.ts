// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/list-run-server-answers.json backend/src/lib/tutorial-seed/templates/*.json
// @test-units-by-name holds the requests of every node type of the registry
/**
 * What each run of a node sends on the server, on every canvas of the case
 * file: a list's run takes its own row, on the input the list is wired to. The
 * editor's half:
 * frontend/src/components/editor/workflow-editor/__tests__/list-runs-parity.test.ts.
 *
 * The answers it keeps (`UPDATE_LIST_RUN_ANSWERS=1` writes them) are what both
 * engines are compared by where no request is written down.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { isFanInEdge } from "@nodaro/shared/nodes"

import { holdingResults, shortNameOf } from "../../../../../packages/render-rules/fixtures/held-results.js"
import { LIST_RUN_CASES } from "../../../../../packages/render-rules/fixtures/list-run-cases.js"
import { gatheringCases, inputCases, nameOf, namedByInput, ofList, readyCases, separate, single, throughTeleports, valueOf, type GeneratedCanvas, type InputCase, type InputsByType } from "../../../../../packages/render-rules/fixtures/list-run-generated.js"
import { runsDiffer, saysOf } from "../../../../../packages/render-rules/fixtures/list-run-sent.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { NODE_HANDLES } from "../../../lib/mcp/generated/node-handles.js"
import { foldedBy, serverRunsOf } from "./list-run-requests.js"

const FILE = join(__dirname, "fixtures/list-run-server-answers.json")
const IS_WRITING = process.env.UPDATE_LIST_RUN_ANSWERS === "1"

interface Answers {
  /** By source and step that folds a whole list into one run: what each way to set the wire hands it. */
  readonly folded: Readonly<Record<string, string>>
  /** By node type: a List of three rows, the second blank, on each of its inputs. */
  readonly lists: Readonly<Record<string, string>>
  /** By input and kind of value: what the run of one value there carries of its canvas. The editor's own Run carries the same. */
  readonly one: Readonly<Record<string, string>>
  /** The same of a List of three rows, the second blank: a short name for what its runs carry. */
  readonly rows: Readonly<Record<string, string>>
  /** By template: a short name for what each of its nodes carries, as `id:name`. */
  readonly templates: Readonly<Record<string, string>>
}

const inputs: InputsByType = Object.fromEntries(Object.entries(NODE_HANDLES).map(([type, handles]) => [type, handles.inputs]))

/** The steps that fold a list, but for those `gatheringCases` has, by the input that does. */
const FOLDS: ReadonlyArray<readonly [type: string, input: string]> = [["reduce", "in"], ["content-ideas", "recipes"], ["telegram-account-send", "in"], ["speaker-frames", "edl"], ["ugc-finish-clips", "clips"]]
const folded = (): Record<string, string> => {
  const lines: Record<string, string> = {}
  for (const canvas of gatheringCases().filter(({ line }) => line.endsWith(" into filter-list"))) {
    for (const [type, input] of FOLDS) {
      const line = canvas.line.replace("filter-list", type)
      const took = foldedBy({ nodes: canvas.nodes.map((node) => (node.id === "run" ? { ...node, type } : node)), edges: canvas.edges.map((edge) => ({ ...edge, targetHandle: input })) }, "run")
      lines[line] = `${lines[line] ? `${lines[line]} ` : ""}${canvas.name}:${took.length}x${shortNameOf(took)}`
    }
  }
  return lines
}
const [a, blank, c] = ["a", "", "c"]
const valuesFor = (of: InputCase): string[] => [a!, blank!, c!].map((name) => (name === "" ? "" : valueOf(of.kind, name)))
const lists = (): Record<string, string> => namedByInput(inputs, (of) => shortNameOf(serverRunsOf(ofList(of, inputs, valuesFor(of)), "run")))
/** What the runs of one node carry of its canvas, a run after the other. */
const carried = (canvas: Parameters<typeof serverRunsOf>[0], asked: string): string => {
  const type = canvas.nodes.find(({ id }) => id === asked)!.type
  return serverRunsOf(canvas, asked, true).map((run) => saysOf(type, run)).join(" | ")
}
const one = (): Record<string, string> => Object.fromEntries(readyCases(inputs).map((of) => [nameOf(of), carried(single(of, inputs, valueOf(of.kind, "a")), "run")]))
const rows = (): Record<string, string> => Object.fromEntries(readyCases(inputs).map((of) => [nameOf(of), shortNameOf(carried(ofList(of, inputs, valuesFor(of)), "run"))]))

const TEMPLATES = join(__dirname, "../../../lib/tutorial-seed/templates")
type Template = { slug: string; nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> }
const templates = (): Record<string, string> => Object.fromEntries(readdirSync(TEMPLATES).filter((file) => file.endsWith(".json")).map((file) => {
  const { slug, nodes, edges } = JSON.parse(readFileSync(join(TEMPLATES, file), "utf8")) as Template
  const held = holdingResults(nodes)
  return [slug, held.filter(({ type }) => type !== "sticky-note" && type !== "group").map(({ id }) => `${id}:${shortNameOf(carried({ nodes: held, edges }, id))}`).join(" ")]
}))
const answers = (): Answers => JSON.parse(readFileSync(FILE, "utf8")) as Answers

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-15T12:00:00Z") })
  vi.spyOn(Math, "random").mockReturnValue(0.5)
})
afterAll(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

if (IS_WRITING) {
  it("the answers are written down", () => {
    writeFileSync(FILE, `${JSON.stringify({ folded: folded(), lists: lists(), one: one(), rows: rows(), templates: templates() } satisfies Answers, null, 1)}\n`)
  }, scaledTimeout(300_000))
}

describe.skipIf(IS_WRITING)("each run of a list sends its own row", () => {
  it.each(LIST_RUN_CASES.map((of) => [of.name, of] as const))("%s", (_name, of) => {
    expect(runsDiffer(of, serverRunsOf(of, of.node))).toEqual([])
  }, scaledTimeout(60_000))
})

/** Without the typed prompt, which the words of a list that makes the runs replace and one wired text joins. */
const untyped = (canvas: GeneratedCanvas): GeneratedCanvas => ({
  ...canvas,
  nodes: canvas.nodes.map((node) => (node.id === "run" ? { ...node, data: { ...node.data, prompt: "" } } : node)),
})
/** The names an engine gives a wire or a node are no part of what is compared. */
const sent = (canvas: GeneratedCanvas): string[] => serverRunsOf(untyped(canvas), "run").map((run) =>
  JSON.stringify(run).replaceAll(/"(?:one(?:-\d+)?|values|receive-\d+)"/g, '"source"'))

describe.skipIf(IS_WRITING)("on every input of every node type", () => {
  const differing = (canvasOf: (of: InputCase) => GeneratedCanvas, expected: (of: InputCase) => GeneratedCanvas[], also: (of: InputCase) => boolean = () => true): string[] =>
    inputCases(inputs).filter(isComparable).filter(also).flatMap((of) => {
      const wanted = expected(of).flatMap((canvas) => sent(canvas))
      const runs = sent(canvasOf(of))
      return JSON.stringify(runs) === JSON.stringify(wanted) ? [] : [`${nameOf(of)}: ${runs.join(" | ").slice(0, 600)} NOT ${wanted.join(" | ").slice(0, 600)}`]
    })
  /** The cases a rule of their own answers, each held by the case file or by the kept answers below. */
  const isComparable = ({ type, input, kind }: InputCase): boolean =>
    // They take the whole list in one run, whatever the wire is set to.
    !isFanInEdge(type, input) && type !== "preview" && type !== "speaker-frames"
    // Words on an input for files: no run of a list sends them as an address.
    && !(kind === "text" && (input === "references" || type === "replace-audio" || type === "image-collage"))
    // A Text here says its words twice, a list's row once.
    && !(kind === "text" && input === "look")
    // The link of a file column is what these two store or read, of an upload it is nothing.
    && !(kind !== "text" && input === "in" && (type === "json-process" || type === "collection-write"))
  const one = (of: InputCase, name: string): GeneratedCanvas => single(of, inputs, valueOf(of.kind, name))

  // A mapped field takes the row and leaves the prompt alone; a run that no list makes gives a Text there to both.
  it("run i of a List is the single run with its value", () => {
    expect(differing((of) => ofList(of, inputs, valuesFor(of)), (of) => [one(of, "a"), one(of, "c")], ({ input }) => !input.startsWith("field-"))).toEqual([])
  }, scaledTimeout(120_000))

  it("Item 2 of a List is the single run with that value", () => {
    expect(differing((of) => ofList(of, inputs, valuesFor(of), { outputMode: "item", itemIndex: "2" }), (of) => [one(of, "c")])).toEqual([])
  }, scaledTimeout(120_000))

  it("a Bundle is every value on a wire of its own where the input takes several, else its first file or its words joined", () => {
    const [first, last] = ["a", "c"]
    expect(differing((of) => ofList(of, inputs, valuesFor(of), { outputMode: "all" }), (of) => {
      const apart = separate(of, inputs, [valueOf(of.kind, first!), valueOf(of.kind, last!)])
      const request = sent(apart).join("")
      // Of several clips on one wire Merge Video & Audio takes the first; a field is one value.
      const isForOne = of.type === "merge-video-audio" || of.input.startsWith("field-")
      if (!isForOne && request.includes('"refused"')) return [apart]
      if (!isForOne && request.includes(valueOf(of.kind, first!)) && request.includes(valueOf(of.kind, last!))) return [apart]
      return [of.kind === "text" ? single(of, inputs, `${valueOf(of.kind, first!)}, ${valueOf(of.kind, last!)}`) : one(of, first!)]
      // Audio Sync names each recording by the node it comes from: one a node.
    }, ({ type }) => type !== "audio-sync")).toEqual([])
  }, scaledTimeout(120_000))

  it.each([true, false])("behind a pair of Teleports it is the same (frozen: %s)", (isFrozen) => {
    expect(differing((of) => throughTeleports(ofList(of, inputs, valuesFor(of), { outputMode: "item", itemIndex: "2" }), isFrozen), (of) => [one(of, "c")])).toEqual([])
  }, scaledTimeout(120_000))
})

/** The types that say nothing here though they run, and why. */
const CARRIES_NOTHING: Readonly<Record<string, string>> = {
  component: "its inputs are those of its own definition; the case file has its canvases",
  composite: "it makes a plan of layers, and no plan is read here",
  "content-ideas": "it needs what a Content Recipe made",
  "extract-field": "it reads JSON; the case file has it behind every kind of list",
  preview: "it shows what is wired and sends nothing",
  "reference-sheet": "it needs a saved character",
  router: "it hands on what its rules choose; the case file has it",
  "social-media-format": "only its text input is among the inputs asked about, and it needs a file beside it",
  "speaker-view": "it needs a measured clip",
  "suno-convert-wav": "it names a song by its ids, not by a file",
  "suno-music-video": "it names a song by its ids, not by a file",
  "ugc-cards": "it makes its own calls and has no single request",
  "ugc-clip": "it needs the clips a UGC Clips made",
  "ugc-creator": "it makes its own calls and has no single request; ugc-resolver.test.ts has a List on its Photo",
  "ugc-script": "it needs a name or a website on a wire of its own; ugc-resolver.test.ts has a List on its Screenshots",
}

describe.skipIf(IS_WRITING)("what is kept", () => {
  it("what every kind of source hands a step that folds a list", () => {
    expect(folded()).toEqual(answers().folded)
  }, scaledTimeout(60_000))

  it("a List on every input of every node type", () => {
    expect(lists()).toEqual(answers().lists)
  }, scaledTimeout(120_000))

  it("one value on every input of a node that is ready to run", () => {
    expect(one()).toEqual(answers().one)
  }, scaledTimeout(120_000))

  it("every node type that runs carries something of its canvas, but for these", () => {
    const [silent, says] = [new Set<string>(), new Set<string>()]
    for (const of of readyCases(inputs)) {
      const [run] = serverRunsOf(single(of, inputs, valueOf(of.kind, "a")), "run", true)
      // Pickers, lists and uploads are read off their data: no run of theirs is sent.
      if (run!.refused?.includes("Unknown node type")) continue
      ;(saysOf(of.type, run!) === "nothing" ? silent : says).add(of.type)
    }
    expect([...silent].filter((type) => !says.has(type)).sort()).toEqual(Object.keys(CARRIES_NOTHING).sort())
  }, scaledTimeout(120_000))

  it("a List on every input of a node that is ready to run", () => {
    expect(rows()).toEqual(answers().rows)
  }, scaledTimeout(120_000))

  it("every node of every template", () => {
    expect(templates()).toEqual(answers().templates)
  }, scaledTimeout(120_000))
})
