// @test-watches frontend/src/types/** frontend/src/nodes/** packages/shared/src/** backend/scripts/gen-skills.ts backend/scripts/lib/gen-skills/**
import { afterAll, describe, expect, it } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { readNodeDataByType, UnresolvedNodeDataError } from "../../../scripts/lib/gen-skills/node-data-shapes.js"
import { parseNodeDefinitions } from "../../../scripts/lib/gen-skills/parse-node-definitions.js"

/**
 * gen:skills takes each node type's data type from the editor's NodeDataByType map (decided
 * 2026-11-30): its legacy rows and the units' generated rows, never a name guessed from the type id.
 * A row it cannot resolve fails the run, naming the node type.
 */

const REPO = resolve(__dirname, "../../../..")
const NODES_TS = join(REPO, "frontend/src/types/nodes.ts")
const GEN_SKILLS = join(REPO, "backend/scripts/gen-skills.ts")

const tree = mkdtempSync(join(tmpdir(), "gen-skills-node-data-"))
afterAll(() => rmSync(tree, { recursive: true, force: true }))

/** A tree with a nodes.ts holding `legacyRows` and a units half with one unit row. */
function fixture(name: string, legacyRows: string, declarations = ""): string {
  const root = join(tree, name)
  mkdirSync(join(root, "frontend/src/types"), { recursive: true })
  mkdirSync(join(root, "frontend/src/nodes/_generated"), { recursive: true })
  mkdirSync(join(root, "frontend/src/nodes/echo"), { recursive: true })
  writeFileSync(join(root, "frontend/src/nodes/echo/types.ts"), "export type EchoData = {\n  [key: string]: unknown\n  label: string\n  videoUrl?: string\n}\n")
  writeFileSync(
    join(root, "frontend/src/nodes/_generated/definitions.ts"),
    'import type { EchoData as unit_echo_data } from "../echo/types"\nexport type UnitNodeDataByType = {\n  "echo": unit_echo_data\n}\n',
  )
  const nodes = join(root, "frontend/src/types/nodes.ts")
  writeFileSync(
    nodes,
    `import type { UnitNodeDataByType } from "@/nodes/_generated/definitions"
export type TextData = { label: string; text: string }
interface Base { label: string; status?: "idle" | "done" }
export interface PickData extends Base { value: string }
export type OldList = { label: string; items?: string; rows?: string[][]; fieldMappings: Record<string, string> }
export type NewList = { label: string; rows: string[][]; fieldMappings: Record<string, string> }
${declarations}
export interface LegacyNodeDataByType {
${legacyRows}
}
export interface NodeDataByType extends LegacyNodeDataByType, UnitNodeDataByType {}
`,
  )
  return nodes
}

describe("readNodeDataByType", () => {
  it("resolves every row of both halves: legacy rows, a unit row through its import alias, interfaces with their bases", () => {
    const shapes = readNodeDataByType(fixture("ok", '  "text-prompt": TextData\n  "pick": PickData'))
    expect([...shapes.keys()]).toEqual(["text-prompt", "pick", "echo"])
    expect(shapes.get("text-prompt")!.fields.map((f) => f.name)).toEqual(["label", "text"])
    // Own members first, then the inherited ones: the order the skill docs print.
    expect(shapes.get("pick")!.fields.map((f) => f.name)).toEqual(["value", "label", "status"])
    expect(shapes.get("echo")!.fields).toEqual([
      { name: "label", type: "string", optional: false },
      { name: "videoUrl", type: "string", optional: true },
    ])
  })

  it("a union row is every member's fields, required only where every member requires it", () => {
    const shapes = readNodeDataByType(fixture("union", '  "list": OldList | NewList'))
    expect(shapes.get("list")!.fields).toEqual([
      { name: "label", type: "string", optional: false },
      { name: "items", type: "string", optional: true },
      { name: "rows", type: "string[][]", optional: true },
      { name: "fieldMappings", type: "Record<string, string>", optional: false },
    ])
  })

  it("fails loudly, naming the node type, when a row's type is declared nowhere", () => {
    const nodes = fixture("missing", '  "text-prompt": TextData\n  "mystery-node": MysteryData')
    expect(() => readNodeDataByType(nodes)).toThrow(UnresolvedNodeDataError)
    expect(() => readNodeDataByType(nodes)).toThrow(/"mystery-node".*MysteryData/)
  })

  it("fails loudly when a part of a row cannot be read (an Omit whose keys are not string literals)", () => {
    const nodes = fixture("bad-omit", '  "odd": OddData', "type Keys = \"text\"\nexport type OddData = Omit<TextData, Keys>")
    expect(() => readNodeDataByType(nodes)).toThrow(/"odd".*not a string literal/)
  })

  it("fails loudly when a row names a module gen:skills cannot read", () => {
    const nodes = fixture("foreign", '  "far": FarData', 'import type { FarData } from "some-third-party-package"')
    expect(() => readNodeDataByType(nodes)).toThrow(/"far".*some-third-party-package/)
  })

  it("fails loudly when a type has a row in both halves", () => {
    const nodes = fixture("twice", '  "echo": TextData')
    expect(() => readNodeDataByType(nodes)).toThrow(/"echo".*twice/)
  })

  it("the real tree: every row resolves, and every node definition has a row with fields", { timeout: 120_000 }, () => {
    const shapes = readNodeDataByType(NODES_TS)
    const defs = parseNodeDefinitions(NODES_TS)
    expect(defs.filter((d) => !shapes.has(d.type)).map((d) => d.type)).toEqual([])
    expect(defs.filter((d) => shapes.get(d.type)!.fields.length === 0).map((d) => d.type)).toEqual([])
    // The types the name heuristic and its override tables missed, so their docs listed no fields.
    for (const type of ["rss-feed", "youtube-video", "pro-3d-render", "x-post", "scene"]) {
      expect(shapes.get(type)!.fields.length, type).toBeGreaterThan(0)
    }
    // A long inferred shape (the scene's shots, a z.infer) is printed as its top-level keys, not kilobytes of type.
    const shots = shapes.get("scene")!.fields.find((f) => f.name === "shots")!
    expect(shots.type).toMatch(/^\{ shot_id: …; camera: …; .* \}\[\]$/)
    // A field read through a generic the declarations do not spell out (Partial<Record<…>>).
    expect(shapes.get("suno-separate")!.fields.find((f) => f.name === "vocalUrl")).toEqual({ name: "vocalUrl", type: "string", optional: true })
  })
})

describe("gen-skills.ts has no name heuristic and no override tables", () => {
  const source = readFileSync(GEN_SKILLS, "utf-8")

  it("reads NodeDataByType and nothing else for a node's data type", () => {
    expect(source).toContain("readNodeDataByType(FRONTEND_NODES)")
    for (const gone of ["INTERFACE_NAME_OVERRIDES", "FIELD_TABLE_INTERFACE_OVERRIDES", "nodeTypeToInterfaceName", "parseDataInterface"]) {
      expect(source, gone).not.toContain(gone)
    }
  })
})
