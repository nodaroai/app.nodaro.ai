// @test-watches frontend/src/nodes/** backend/src/nodes/**
import { describe, expect, it } from "vitest"
import { isExecutionDataKey, stripExportContent } from "@nodaro/shared/workflow"
import { UNIT_NODE_DEFINITIONS } from "@/lib/unit-definitions"
import { UNIT_MODEL_RESULT_FIELD, unitModelWorkers } from "@/lib/unit-compose"
import { UNIT_DEFINITIONS } from "@/nodes/_generated/definitions"

/**
 * Every field a node unit writes a result into is execution data
 * (`@nodaro/shared` node-runtime-keys): a workflow export, a template, a
 * published app's graph, a preset and an undo step leave it behind. A unit's
 * manifest names those fields (each output's `from`); a result kind that keeps
 * more than its output's file names the rest here (a 3D model's own fields).
 * A new unit, or a new kind of result, fails here until its fields are registered.
 */
const modelTypes = new Set(unitModelWorkers(UNIT_DEFINITIONS).map((u) => u.type))

function resultFieldsOf(type: string, outputs: ReadonlyArray<{ from?: string }>): string[] {
  const fields = outputs.flatMap((o) => (typeof o.from === "string" && o.from ? [o.from] : []))
  return modelTypes.has(type) ? [...fields, UNIT_MODEL_RESULT_FIELD] : fields
}

describe("a node unit's result fields are execution data", () => {
  it("covers every unit, and the 3D model unit among them", () => {
    expect(UNIT_NODE_DEFINITIONS.length).toBeGreaterThan(0)
    expect([...modelTypes]).toContain("image-to-3d")
  })

  it("every output's `from` field, and a model result's own field, is registered", () => {
    const missing = UNIT_NODE_DEFINITIONS.flatMap((u) =>
      resultFieldsOf(u.type, u.handles.outputs).filter((field) => !isExecutionDataKey(field, u.type)).map((field) => `${u.type}: ${field}`))
    expect(missing).toEqual([])
  })

  it("an export of a unit that holds a result carries none of those fields", () => {
    for (const u of UNIT_NODE_DEFINITIONS) {
      const fields = resultFieldsOf(u.type, u.handles.outputs)
      if (fields.length === 0) continue
      const data: Record<string, unknown> = { label: "kept" }
      for (const field of fields) data[field] = "https://media.example.test/a-persons-result"
      const [out] = stripExportContent([{ id: "n1", type: u.type, data }])
      expect(out.data, u.type).toEqual({ label: "kept" })
    }
  })
})
