// @vitest-environment node
import { describe, expect, it } from "vitest"
import type { PanelView } from "@/ee/lib/admin-panels-types"
import { fieldsOf, postedState, rowNameOf, selectedTabOf, stableKeys, valuesOf, withPending } from "../panel-values"

describe("stableKeys / rowNameOf: what keeps a row or a block its element", () => {
  it("a row's name: its key, else its first input cell's field, else its first cell's text, else none", () => {
    const input = { kind: "input", field: { kind: "select", name: "first:a", label: "First", value: "x", options: [] }, text: "X" }
    expect(rowNameOf({ key: "a", cells: ["Model A", input] })).toBe("key:a")
    expect(rowNameOf({ cells: ["Model A", input] })).toBe("field:first:a")
    expect(rowNameOf({ cells: [{ text: "Model A" }, "1"] })).toBe("text:Model A")
    expect(rowNameOf({ key: "", cells: [""] })).toBeUndefined()
  })

  it("one key per item, unique: a name given twice, or none, falls back to the item's place", () => {
    const named = (s: string) => (s === "-" ? undefined : s)
    expect(stableKeys(["a", "b", "a", "-"], named, (_s, i) => String(i))).toEqual(["n:a", "n:b", "i:2", "i:3"])
    // The same name keeps the same key wherever its item is.
    expect(stableKeys(["b", "a"], named, (_s, i) => String(i))).toEqual(["n:b", "n:a"])
  })
})

const VIEW = {
  dir: "ltr",
  title: "T",
  state: { model: "m-1", mode: "old" },
  tabs: [
    { view: "first", label: "First" },
    { view: "second", label: "Second", selected: true },
  ],
  blocks: [
    { kind: "fields", fields: [{ kind: "select", name: "mode", label: "Mode", value: "a", options: [{ value: "a", label: "A" }] }] },
    {
      kind: "section",
      title: "S",
      blocks: [
        { kind: "box", blocks: [{ kind: "fields", fields: [{ kind: "number", name: "pct", label: "Percent", value: 10 }] }] },
        { kind: "fields", fields: [{ kind: "number", name: "empty", label: "Empty", value: null }] },
      ],
    },
    { kind: "fields", fields: [{ kind: "checkbox", name: "on", label: "On", value: true }, { kind: "text", name: "q", label: "Q", value: "x" }] },
    { kind: "fields", fields: [{ kind: "radio", name: "pick", label: "Pick", value: "b", options: [] }, { kind: "slider", name: "unknown", label: "U", value: 1 }] },
    { kind: "chart", fields: [{ kind: "text", name: "hidden", label: "H", value: "no" }] },
  ],
} as unknown as PanelView

describe("fieldsOf", () => {
  it("finds every known field, inside sections and boxes too, in order; unknown kinds are skipped", () => {
    expect(fieldsOf(VIEW.blocks).map((f) => f.name)).toEqual(["mode", "pct", "empty", "on", "q", "pick"])
  })

  it("survives missing and malformed lists", () => {
    expect(fieldsOf(undefined)).toEqual([])
    expect(fieldsOf([{ kind: "section" }, { kind: "fields", fields: "x" }, null])).toEqual([])
    expect(fieldsOf([{ kind: "table" }, { kind: "table", rows: [null, { cells: "x" }, { cells: [null, { kind: "input" }] }] }])).toEqual([])
  })

  it("finds the fields of a table's input cells, row by row, inside sections too; a cell holding another kind is not one", () => {
    const blocks = [
      {
        kind: "section",
        blocks: [
          {
            kind: "table",
            columns: ["Model", "First", "Price"],
            rows: [
              {
                cells: [
                  "A",
                  { kind: "input", field: { kind: "select", name: "first:a", label: "First", value: "x", options: [] }, text: "X" },
                  { kind: "input", field: { kind: "number", name: "price:a", label: "Price", value: 5 }, text: "5" },
                ],
              },
              {
                cells: [
                  "B",
                  { kind: "input", field: { kind: "checkbox", name: "never", label: "N", value: true }, text: "yes" },
                  { kind: "input", field: { kind: "text", name: "note:b", label: "Note", value: "n" }, text: "n" },
                  { kind: "input", field: { kind: "text", name: "", label: "No name", value: "" }, text: "" },
                  { kind: "input", field: { kind: "text", name: "no-text", label: "No text", value: "" } },
                ],
              },
            ],
          },
        ],
      },
      { kind: "fields", fields: [{ kind: "text", name: "after", label: "After", value: "" }] },
    ]
    expect(fieldsOf(blocks).map((f) => f.name)).toEqual(["first:a", "price:a", "note:b", "after"])
    const view = { dir: "ltr", title: "T", state: { s: 1 }, blocks } as unknown as PanelView
    expect(valuesOf(view)).toEqual({ "first:a": "x", "price:a": "5", "note:b": "n", after: "" })
    expect(postedState(view, { ...valuesOf(view), "price:a": "7" })).toEqual({ s: 1, "first:a": "x", "price:a": 7, "note:b": "n", after: "" })
  })
})

describe("valuesOf / postedState", () => {
  it("shows each value as its input does", () => {
    expect(valuesOf(VIEW)).toEqual({ mode: "a", pct: "10", empty: "", on: true, q: "x", pick: "b" })
  })

  it("merges the view's state with every field's value, each as its own type", () => {
    const values = { ...valuesOf(VIEW), pct: "12.5", empty: "", on: false, mode: "c" }
    expect(postedState(VIEW, values)).toEqual({ model: "m-1", mode: "c", pct: 12.5, empty: null, on: false, q: "x", pick: "b" })
  })

  it("sends null for a number that does not parse", () => {
    expect(postedState(VIEW, { ...valuesOf(VIEW), pct: "abc" })).toMatchObject({ pct: null })
  })
})

describe("withPending", () => {
  it("keeps what was typed after the request went out, for fields the new view still has", () => {
    const next = { a: "server", b: "server" }
    expect(withPending(next, { a: "typed", b: "old", gone: "x" }, new Set(["a", "gone"]))).toEqual({ a: "typed", b: "server" })
    expect(withPending(next, { a: "typed" }, new Set())).toBe(next)
  })
})

describe("selectedTabOf", () => {
  it("is the view of the tab marked selected", () => {
    expect(selectedTabOf(VIEW)).toBe("second")
    expect(selectedTabOf({ ...VIEW, tabs: undefined })).toBeUndefined()
  })
})
