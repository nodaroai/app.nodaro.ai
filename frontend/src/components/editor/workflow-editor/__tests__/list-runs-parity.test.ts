// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/list-run-server-answers.json backend/src/lib/tutorial-seed/templates/*.json
// @test-units-by-name holds the requests of every node type of the registry
/**
 * What each run of a node sends when its own Run is pressed, on every canvas of
 * the case file: a list's run takes its own row, on the input the list is wired to.
 * The server's half: backend/src/services/workflow-engine/__tests__/list-runs-parity.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs"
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
  expect(lines).toEqual(ANSWERS.folded)
}, scaledTimeout(60_000))

/** What the runs of one node carry of its canvas, a run after the other. */
const carried = async (canvas: Parameters<typeof browserRunsOf>[0], asked: string): Promise<string> => {
  const type = canvas.nodes.find(({ id }) => id === asked)!.type!
  return (await browserRunsOf(canvas, asked)).map((run) => saysOf(type, run)).join(" | ")
}
const ANSWERS = JSON.parse(readFileSync(join(__dirname, "../../../../../../backend/src/services/workflow-engine/__tests__/fixtures/list-run-server-answers.json"), "utf8")) as Readonly<Record<"folded" | "one" | "rows" | "templates", Readonly<Record<string, string>>>>

/** What a run says, a piece for each part: `clip=a.mp4`, `prompt=a typed fox`. */
const partsOf = (said: string): string[] => (said === "nothing" ? [] : said.split(/ (?=[\w.-]+=)/))
/** Whether what one own Run says is the workflow run's `server` but for the difference that is named; `value` is what its wire brings it. */
type Rest = (own: string, server: string, value: string) => boolean
const restOf = (said: string, left: string) => partsOf(said).filter((part) => !part.startsWith(`${left}=`)).join()
const without = (left: string): Rest => (own, server) => partsOf(own).join() === restOf(server, left)
/** Both send that part, each in words of its own, and the rest is the same. */
const besides = (part: string): Rest => (own, server) => [own, server].every((said) => said.includes(`${part}=`)) && restOf(own, part) === restOf(server, part)
/** The same values, whatever they are called and however often they are named. */
const sameValues: Rest = (own, server) => {
  const [mine, theirs] = [own, server].map((said) => [...new Set(partsOf(said).flatMap((part) => part.slice(part.indexOf("=") + 1).split("+")))].sort().join())
  return mine === theirs
}
const saysNothing: Rest = (own) => own === "nothing"
/** It ends without a request, and hands on what its wire brings, or only the file that is always there. */
const handsOn: Rest = (own, _server, value) => own === "nothing" || own === `makes ${value}`
const handsOnTheOther: Rest = (own) => own === "nothing" || /^makes own-in\.\w+$/.test(own)

/**
 * Where an own Run says something else than a workflow run on a ready node: the
 * cases by name, why, and what has to be the same all the same. A line whose cases
 * no longer differ has to go.
 */
const DIFFERS_ON: ReadonlyArray<readonly [cases: RegExp, why: string, rest: Rest]> = [
  [/^suno-generate, text on field-midiUrl, /, "the own Run refuses words where the address of a file belongs", saysNothing],
  [/^(?:generate-3d-scene|edit-3d-scene|pro-3d-render), text on references, /, "words on an input for files", (own) => own === "nothing" || partsOf(own).includes("prompt=a typed fox")],
  [/^describe-to-picker, image on image, /, "the own Run asks for a picker behind the node, which the canvas does not have", saysNothing],
  [/^ugc-finish-clips, video on clips, /, "the own Run asks for the clips of a UGC Clip, which the canvas does not have", saysNothing],
  [/^combine-videos, (?:image|audio|text) on in, /, "no second clip: the own Run hands the only one on before it sends a request", handsOnTheOther],
  [/^mix-audio, (?:image|text) on in, /, "no second sound: the own Run asks for one before it sends a request", saysNothing],
  [/^image-collage, text on in, /, "words where a picture belongs", (own) => own === "nothing" || own.startsWith("images=own-in.png")],
  [/^slideshow, audio on audio, /, "one picture: the own Run asks for a second before it sends a request", saysNothing],
  [/^voice-changer, (?:audio on audio|video on video), /, "beside a clip the request of a workflow run names the sound too, which the step does not read", without("sound")],
  [/^adjust-volume, video on in, /, "the request of a workflow run names the file as a sound too", sameValues],
  [/^video-composer, (?:image|video|audio) on in, /, "the request of a workflow run names the file under two names", sameValues],
  [/^video-composer, text on in, /, "the own Run asks for a file", saysNothing],
  [/^face, image on in, /, "the own Run words its prompt from the name of the face, the workflow run hands the typed one on", besides("prompt")],
  [/^(?:character, \w+ on (?:in|assets)|(?:object|creature|location), \w+ on in|face, (?!image)\w+ on in|scene, image on prev_last_frame), /, "the own Run asks by name and description, the workflow run hands the typed prompt on as well", without("prompt")],
  [/^json-process, \w+ on in, /, "what the own Run makes of a link or a word is on its node, a workflow run says it or makes nothing of a link", handsOn],
  [/^apply-edl, video on sources, /, "the own Run names the clips beside the cut, where the route puts them into it", (own, server) => partsOf(own).flatMap((part) => (part.startsWith("sources.") ? [part.replace(/^sources\.(\d+)=/, "edl.sources.$1.url=")] : [])).join() === server],
  [/^speaker-view, video on video, /, "a workflow run is refused without a clip that it has measured", (own, _server, value) => own === `clip=${value}`],
  [/^ai-avatar, text on script, /, "the request of a workflow run names the sound too, which a run that speaks a script does not read", without("sound")],
  [/^telegram-account-send, \w+ on in, /, "it runs on the server alone", saysNothing],
  [/^teleport-(?:send|receive), \w+ on in, /, "a workflow run has no step for it: its wires are joined before", handsOn],
]
/** The same of the templates, by template and node. */
const TEMPLATES_DIFFER: ReadonlyArray<readonly [nodes: RegExp, why: string]> = [
  [/^one-character-any-scene node_(?:9|11|14|15|16)$/, "the own Run writes what each named picture is for before the prompt"],
  [/^podcast-\S+-one-node /, "the own Run asks for the length of the recording before it builds its steps"],
  [/^podcast-trailer-formats trailer-combine$/, "the own Run asks for two clips"],
  [/^ugc-\S+ (?:finish|join)$/, "the own Run asks for clips that no node of the canvas holds yet"],
  [/^steal-the-format script$/, "Content Ideas without its ideas: the own Run reads the text it shows"],
]
/** The names in `differing` that no line covers, and the lines that cover none. */
const unexplained = (differing: readonly string[], lines: ReadonlyArray<readonly [RegExp, string, ...unknown[]]>): readonly string[] => [
  ...differing.filter((name) => !lines.some(([names]) => names.test(name))),
  ...lines.filter(([names]) => !differing.some((name) => names.test(name))).map(([names]) => `no longer differs: ${names.source}`),
]

/** What a workflow run says for the third value of the list, read off what it says for the first. */
const forThird = (said: string): string => said.replaceAll(/\ba\.(png|mp4|mp3)/g, "c.$1").replaceAll(/\bowl a\b/g, "owl c")

it("every input of a node that is ready to run is told what a workflow run tells it", async () => {
  const differing = new Set<string>()
  const says = { something: 0, elseBeyondTheReason: [] as string[] }
  const compared = readyCases(inputs).filter((of) => EXECUTABLE_TYPES.has(of.type) && ANSWERS.one[nameOf(of)] !== undefined)
  for (const of of compared) {
    const name = nameOf(of)
    const rest = DIFFERS_ON.find(([cases]) => cases.test(name))?.[2]
    const [a, c] = ["a", "c"].map((value) => valueOf(of.kind, value).replace("https://cdn.example.com/", "")) as [string, string]
    const onServer = ANSWERS.one[name]!
    if (onServer !== "nothing") says.something += 1
    const check = (where: string, own: string, isSame: boolean, server: readonly string[], values: readonly string[]) => {
      if (isSame) return
      differing.add(name)
      // One that never starts says so once, whatever its list holds.
      const runs = own === "nothing" ? values.map(() => own) : own.split(" | ")
      if (rest && !(runs.length === values.length && runs.every((said, k) => rest(said, server[k]!, values[k]!)))) says.elseBeyondTheReason.push(`${name}, ${where}: ${own} NOT ${server.join(" | ")}`)
    }
    const one = await carried(single(of, inputs, valueOf(of.kind, "a")), "run")
    check("one", one, one === onServer, [onServer], [a])
    const row = await carried(ofList(of, inputs, ["a", "", "c"].map((value) => (value === "" ? "" : valueOf(of.kind, value)))), "run")
    check("rows", row, shortNameOf(row) === ANSWERS.rows[name], [onServer, forThird(onServer)], [a, c])
  }
  // Many a node starts nothing with one value alone; the rest has to be many still.
  expect(says.something).toBeGreaterThan(500)
  expect(says.elseBeyondTheReason).toEqual([])
  expect(unexplained([...differing], DIFFERS_ON)).toEqual([])
}, scaledTimeout(300_000))

const TEMPLATES = join(__dirname, "../../../../../../backend/src/lib/tutorial-seed/templates")
it("every node of every template carries what it carries in a workflow run", async () => {
  const differing: string[] = []
  for (const file of readdirSync(TEMPLATES).filter((name) => name.endsWith(".json"))) {
    const { slug, nodes, edges } = JSON.parse(readFileSync(join(TEMPLATES, file), "utf8")) as { slug: string; nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> }
    const held = holdingResults(nodes)
    const onServer = new Map((ANSWERS.templates[slug] ?? "").split(" ").map((one) => [one.slice(0, one.lastIndexOf(":")), one.slice(one.lastIndexOf(":") + 1)]))
    for (const { id, type } of held) {
      if (EXECUTABLE_TYPES.has(type) && shortNameOf(await carried({ nodes: held, edges }, id)) !== onServer.get(id)) differing.push(`${slug} ${id}`)
    }
  }
  expect(unexplained(differing, TEMPLATES_DIFFER)).toEqual([])
}, scaledTimeout(300_000))
