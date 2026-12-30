// @test-watches backend/src/lib/tutorial-seed/templates/*.json backend/src/services/workflow-engine/__tests__/fixtures/list-runs-today.json
// @test-units-by-name holds the requests of every node type of the registry and of the templates
/**
 * What the server sends today, held as it is: for every template, for one value
 * on every input of every node type, and for the canvases of the case file it
 * already runs as they are meant to be. The editor's half:
 * frontend/src/components/editor/workflow-editor/__tests__/list-runs-today.test.ts.
 *
 * A template's or an input's line is a short name of the whole request, so it
 * says that a request changed and not how: print the run to see it.
 *
 * Written anew where a run now reads what its wire carries, as an own Run does:
 * the list steps take every row of a List, every member of a Group and every
 * earlier take; a Split Text outside the run hands on all its parts, so a
 * Selector behind it picks among them; SwitchX sends the picture on its Reference,
 * and Face the picture wired to it. Generate Text looks at a file on its Prompt
 * and at a clip or a sound on its References, and Video Composer builds with the one picture wired to it.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { holdingResults, shortNameOf } from "../../../../../packages/render-rules/fixtures/held-results.js"
import { LIST_RUN_CASES } from "../../../../../packages/render-rules/fixtures/list-run-cases.js"
import { gatheredBy, namedByInput, single, valueOf, type InputsByType } from "../../../../../packages/render-rules/fixtures/list-run-generated.js"
import { madeListOf, runsDiffer } from "../../../../../packages/render-rules/fixtures/list-run-sent.js"
import { NODE_HANDLES } from "../../../lib/mcp/generated/node-handles.js"
import { serverRunsOf } from "./list-run-requests.js"

const FILE = join(__dirname, "fixtures/list-runs-today.json")
const TEMPLATES = join(__dirname, "../../../lib/tutorial-seed/templates")
const IS_WRITING = process.env.UPDATE_LIST_RUNS_TODAY === "1"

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
const inputs: InputsByType = Object.fromEntries(Object.entries(NODE_HANDLES).map(([type, handles]) => [type, handles.inputs]))

const runsOfTemplate = ({ nodes, edges }: Template): string => {
  const held = holdingResults(nodes)
  return held.filter(({ type }) => type !== "sticky-note" && type !== "group").map(({ id }) => `${id}:${shortNameOf(serverRunsOf({ nodes: held, edges }, id))}`).join(" ")
}
const runsOfInputs = (): Record<string, string> =>
  namedByInput(inputs, (of) => shortNameOf(serverRunsOf(single(of, inputs, valueOf(of.kind, "a")), "run")))
const gathered = (): Record<string, string> => gatheredBy(
  (canvas) => serverRunsOf(canvas, "run").map(({ makes, refused }) => refused ?? madeListOf(makes)),
  shortNameOf,
)
const today = (): Today => JSON.parse(readFileSync(FILE, "utf8")) as Today

// A request may carry the time or a drawn number: the same ones on every run of this file.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-15T12:00:00Z") })
  vi.spyOn(Math, "random").mockReturnValue(0.5)
})
afterAll(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("what the server sends today stays", () => {
  if (IS_WRITING) {
    it("is written down", () => {
      const written: Today = {
        templates: Object.fromEntries(templates.map((template) => [template.slug, runsOfTemplate(template)])),
        inputs: runsOfInputs(),
        gathered: gathered(),
        asMeant: LIST_RUN_CASES.filter((of) => runsDiffer(of, serverRunsOf(of, of.node)).length === 0).map(({ name }) => name),
      }
      writeFileSync(FILE, `${JSON.stringify(written, null, 1)}\n`)
    })
    return
  }

  it.each(templates)("the template $slug", (template) => {
    expect(runsOfTemplate(template)).toBe(today().templates[template.slug])
  })

  it("one value on every input of every node type", () => {
    expect(runsOfInputs()).toEqual(today().inputs)
  })

  it("every kind of source into every step that takes a list together", () => {
    expect(gathered()).toEqual(today().gathered)
  })

  it.each(today().asMeant)("%s", (name) => {
    const of = LIST_RUN_CASES.find((one) => one.name === name)
    expect(of, "a case with this name").toBeDefined()
    expect(runsDiffer(of!, serverRunsOf(of!, of!.node))).toEqual([])
  })
})
