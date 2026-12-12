// @vitest-environment node
// @test-watches backend/src/lib/private-plugins/types.ts frontend/src/ee/lib/admin-panels-types.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PANEL_BLOCK_KINDS, PANEL_CELL_FIELD_KINDS, PANEL_CELL_KINDS, PANEL_FIELD_KINDS, PANEL_LINE_FIELD_KINDS } from "../admin-panels-types"
import { contractLines } from "./contract-shape"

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

  it("renders exactly the field kinds the backend contract lets a sentence line hold", () => {
    expect([...PANEL_LINE_FIELD_KINDS].sort()).toEqual(kindsOf("PanelLineField").sort())
    for (const kind of PANEL_LINE_FIELD_KINDS) expect(PANEL_FIELD_KINDS).toContain(kind)
  })

  it("names every member the backend contract names, and no other (a card's, a jump's, a sentence part's, labelHidden, nameField, wide, boxed…)", () => {
    // The panel part of the backend contract, and the whole of the admin site's mirror.
    const start = TYPES.indexOf("export interface PluginAdminPanel")
    const end = TYPES.indexOf("export interface NodaroPrivatePlugin")
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const membersOf = (text: string) => new Set([...text.matchAll(/readonly (\w+)\??:/g)].map((m) => m[1]!))
    const backend = membersOf(TYPES.slice(start, end))
    const mirror = membersOf(readFileSync(join(__dirname, "..", "admin-panels-types.ts"), "utf8"))
    // The body the admin site POSTs is its own: the backend contract describes it in words.
    const POST_BODY_ONLY = ["changed", "changedAll", "lang"]
    // What the host reads of a declared panel and never sends to the admin site
    // (`GET /v1/admin/panels` answers id, title, route and isNew only).
    const HOST_ONLY = ["providerDetails"]
    expect([...backend].filter((m) => !mirror.has(m)).sort()).toEqual(HOST_ONLY)
    expect([...mirror].filter((m) => !backend.has(m)).sort()).toEqual(POST_BODY_ONLY)
    for (const member of ["labelHidden", "nameField", "wide", "boxed", "chip", "chipUnder", "aside", "selected", "captionHidden", "frame", "spread", "back", "hideLanguage", "to", "items", "status", "button", "field", "group", "flow", "end", "width", "columnWidths", "subLines", "link", "columns", "dialog", "close", "footer"]) {
      expect(backend, member).toContain(member)
    }
  })

  // Member by member in its place, not by name alone: a member added where a
  // member of its name exists elsewhere (a `style`, a `tone`, a `text`), a word
  // added to a union (a button's "link", a line's "grey" frame), or a member
  // made optional on one side, is a line one side has and the other lacks.
  const MIRROR = readFileSync(join(__dirname, "..", "admin-panels-types.ts"), "utf8").replace(/\r\n/g, "\n")

  it("shapes a view exactly as the backend contract does: every member in its place, optional where it is, every word each union takes", () => {
    const backend = contractLines(TYPES, "PanelView")
    expect(backend.length).toBeGreaterThan(100)
    expect(contractLines(MIRROR, "PanelView")).toEqual(backend)
  })

  it("compares the words each union takes, the newest ones too (a box's stripe, a table's none, a muted tone)", () => {
    const words = contractLines(TYPES, "PanelView").join("\n")
    for (const word of ['"stripe"', '"none"', '"muted"', '"grey"', '"card"', '"link"']) expect(words, word).toContain(word)
    // A word dropped from one side of a union is a difference the shape test sees.
    const withoutStripe = MIRROR.replace('"grey" | "card" | "stripe"', '"grey" | "card"')
    expect(withoutStripe).not.toBe(MIRROR)
    expect(contractLines(withoutStripe, "PanelView")).not.toEqual(contractLines(TYPES, "PanelView"))
  })

  it("marks every member of a view readonly, and every list a readonly one, on both sides", () => {
    for (const [side, text] of [["backend", TYPES], ["mirror", MIRROR]] as const) {
      expect(contractLines(text, "PanelView").filter((line) => line.includes("(not readonly)") || line.includes("(mutable)")), side).toEqual([])
    }
  })
})
