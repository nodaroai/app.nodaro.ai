// @vitest-environment node
// @test-watches backend/src/lib/private-plugins/types.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PANEL_BLOCK_KINDS, PANEL_CELL_FIELD_KINDS, PANEL_CELL_KINDS, PANEL_FIELD_KINDS } from "../admin-panels-types"

/**
 * The admin site's copy of the panel contract draws every kind the backend's
 * contract (`backend/src/lib/private-plugins/types.ts`, the source of truth)
 * declares, and no kind it does not: a kind added there without a renderer
 * here would be skipped on every page.
 */
const TYPES = readFileSync(join(__dirname, "..", "..", "..", "..", "..", "backend", "src", "lib", "private-plugins", "types.ts"), "utf8").replace(/\r\n/g, "\n")

/** The `kind: "…"` literals of one exported union type of the contract. */
function kindsOf(typeName: string): string[] {
  const start = TYPES.indexOf(`export type ${typeName} =`)
  expect(start, `${typeName} is not in the backend contract`).toBeGreaterThan(-1)
  const end = TYPES.indexOf("\n\n", start)
  const body = TYPES.slice(start, end === -1 ? undefined : end)
  return [...body.matchAll(/kind: "([a-z-]+)"/g)].map((m) => m[1]!)
}

describe("the panel contract mirror", () => {
  it("renders exactly the block kinds the backend contract declares", () => {
    expect([...PANEL_BLOCK_KINDS].sort()).toEqual(kindsOf("PanelBlock").sort())
  })

  it("renders exactly the field kinds the backend contract declares", () => {
    expect([...PANEL_FIELD_KINDS].sort()).toEqual(kindsOf("PanelField").sort())
  })

  it("renders exactly the table cell kinds the backend contract declares (beside text)", () => {
    expect([...PANEL_CELL_KINDS].sort()).toEqual(kindsOf("PanelCell").sort())
  })

  it("renders exactly the field kinds the backend contract lets an input cell hold", () => {
    expect([...PANEL_CELL_FIELD_KINDS].sort()).toEqual(kindsOf("PanelCellField").sort())
    // Each is a field kind of its own, drawn in a fields block too.
    for (const kind of PANEL_CELL_FIELD_KINDS) expect(PANEL_FIELD_KINDS).toContain(kind)
  })
})
