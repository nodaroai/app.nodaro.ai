// @vitest-environment node
import { describe, expect, it } from "vitest"
import type { PanelView } from "@/ee/lib/admin-panels-types"
import { dialogOf, fieldsOf, jumpTargetsOf, viewBlocksOf, postedState, rowNameOf, selectedTabOf, sentencePartOf, stableKeys, valuesOf, withPending } from "../panel-values"
import { BUTTON_STYLE, buttonStyleOf, openStyleOf } from "../panel-style"

describe("a style a panel names: only one the host knows, never a name every object has", () => {
  it("draws a button's style by its own key, and an unknown or inherited name as secondary", () => {
    expect(buttonStyleOf("link")).toBe("link")
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty", "nope", 3, undefined]) expect(buttonStyleOf(name), String(name)).toBe("secondary")
  })

  it("draws a row's open by its own style key, and an unknown or inherited name as blue words (null)", () => {
    // A link-style open is the link button, drawn plain at the cell's edge.
    expect(openStyleOf("link")).toContain("underline")
    expect(openStyleOf("link")).toContain("px-0")
    expect(openStyleOf("link")).not.toBe(BUTTON_STYLE.secondary)
    expect(openStyleOf("primary")).toContain("px-4")
    for (const name of ["toString", "constructor", "__proto__", "valueOf", "dashed", 3, undefined]) expect(openStyleOf(name), String(name)).toBeNull()
  })
})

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

describe("the layout kinds' values", () => {
  const SENTENCE = {
    kind: "sentence",
    parts: [
      "Lend up to",
      { field: { kind: "number", name: "books", label: "Books", value: 5 } },
      "books for",
      { field: { kind: "select", name: "days", label: "Days", value: "30", options: [{ value: "30", label: "30 days" }] } },
      { field: { kind: "checkbox", name: "on", label: "Include archived books", value: true } },
      // Not a field a line holds, and a field with no label for a screen reader: nothing.
      { field: { kind: "radio", name: "mode", label: "Mode", value: "a", options: [] } },
      { field: { kind: "number", name: "unnamed", label: "", value: 1 } },
      { nope: true },
    ],
  }

  it("a sentence's fields are fields of the view, in order, sent as any field's are", () => {
    const view = { dir: "ltr", title: "T", blocks: [{ kind: "section", blocks: [SENTENCE] }] } as unknown as PanelView
    expect(fieldsOf(view.blocks).map((f) => f.name)).toEqual(["books", "days", "on"])
    expect(postedState(view, { ...valuesOf(view), books: "7" })).toEqual({ books: 7, days: "30", on: true })
  })

  it("reads a line's parts: words, bold or toned words, fields, buttons and chips; any other part is nothing", () => {
    const parts = ["Hi", { text: "Saved", tone: "ok" }, { text: "Bold", strong: true }, { button: { action: "save", label: "Save", style: "link" } }, { chip: { text: "Works", tone: "nope" } }, { button: { label: "No action" } }, ""]
    expect(parts.map(sentencePartOf)).toEqual([
      { kind: "words", text: "Hi", strong: false, tone: undefined },
      { kind: "words", text: "Saved", strong: false, tone: "ok" },
      { kind: "words", text: "Bold", strong: true, tone: undefined },
      { kind: "button", button: { action: "save", label: "Save", style: "link" } },
      { kind: "chip", chip: { text: "Works", tone: undefined } },
      null,
      null,
    ])
  })

  it("a file's name never overwrites another field's value; a key of the view's state of its name is its own and is replaced", () => {
    const file = (nameField: string) => ({ kind: "file", name: "catalog", label: "Catalog", maxBytes: 100, nameField })
    const blocks = [{ kind: "fields", fields: [file("note"), { kind: "text", name: "note", label: "Note", value: "kept" }] }]
    const picked = { catalog: { fileName: "c.csv", bytes: 3, text: "a,b" } }
    expect(postedState({ dir: "ltr", title: "T", blocks } as unknown as PanelView, picked)).toEqual({ catalog: "a,b", note: "kept" })
    // The name the plugin last recorded, handed back in the state: the picked file's name replaces it, and none picked sends null.
    const inState = { dir: "ltr", title: "T", state: { sheet: "before.csv", other: "x" }, blocks: [{ kind: "fields", fields: [file("sheet")] }] } as unknown as PanelView
    expect(postedState(inState, picked)).toEqual({ sheet: "c.csv", other: "x", catalog: "a,b" })
    expect(postedState(inState, valuesOf(inState))).toEqual({ sheet: null, other: "x", catalog: null })
  })

  it("a choice field sends its chosen value", () => {
    const view = { dir: "ltr", title: "T", blocks: [{ kind: "fields", fields: [{ kind: "choice", name: "type", label: "Type", value: "all", options: [] }] }] } as unknown as PanelView
    expect(postedState(view, valuesOf(view))).toEqual({ type: "all" })
    expect(postedState(view, { type: "video" })).toEqual({ type: "video" })
  })

  it("a file field sends its file's name under its nameField, null while none is picked; one naming itself sends no name", () => {
    const file = { kind: "file", name: "catalog", label: "Catalog", maxBytes: 100, nameField: "catalogName" }
    const self = { kind: "file", name: "other", label: "Other", maxBytes: 100, nameField: "other" }
    const view = { dir: "ltr", title: "T", blocks: [{ kind: "fields", fields: [file, self] }] } as unknown as PanelView
    expect(postedState(view, valuesOf(view))).toEqual({ catalog: null, catalogName: null, other: null })
    expect(postedState(view, { catalog: { fileName: "c.csv", bytes: 3, text: "a,b" }, other: "" })).toEqual({ catalog: "a,b", catalogName: "c.csv", other: null })
  })

  it("a jump goes to the first block with the id it names, sections and boxes opened; an id no block has names nothing", () => {
    const first = { kind: "text", id: "a", text: "First" }
    const blocks = [
      { kind: "jumps", links: [{ to: "a", label: "A" }, { to: "b", label: "B" }, { to: "missing", label: "M" }] },
      { kind: "box", blocks: [first, { kind: "section", id: "b", blocks: [] }] },
      { kind: "text", id: "a", text: "Second" },
      { kind: "text", id: "unjumped", text: "Nobody links here" },
    ]
    const targets = jumpTargetsOf(blocks)
    expect([...targets.keys()]).toEqual(["a", "b"])
    expect(targets.get("a")).toBe(first)
  })
})

describe("a line's groups, links, ends and widths, and columns", () => {
  it("reads a group of parts, dropping a group inside it and a part it does not know; an empty group is nothing", () => {
    const part = sentencePartOf({ group: [{ chip: { text: "New", tone: "info" } }, "words", { group: ["inner"] }, { nope: true }], end: true })
    expect(part).toEqual({
      kind: "group",
      end: true,
      parts: [
        { kind: "chip", chip: { text: "New", tone: "info" } },
        { kind: "words", text: "words", strong: false, tone: undefined },
      ],
    })
    expect(sentencePartOf({ group: [{ nope: true }] })).toBeNull()
  })

  it("reads a link (its address checked where it is drawn), an end mark and a label's width; nothing else carries them", () => {
    expect(sentencePartOf({ link: { href: "/admin/x", label: "Go" }, end: true })).toEqual({ kind: "link", link: { href: "/admin/x", label: "Go" }, end: true })
    expect(sentencePartOf({ link: { href: "/admin/x", label: "" } })).toBeNull()
    expect(sentencePartOf({ text: "First", width: "label" })).toEqual({ kind: "words", text: "First", strong: false, tone: undefined, label: true })
    expect(sentencePartOf({ text: "First", width: "wide", end: "yes" })).toEqual({ kind: "words", text: "First", strong: false, tone: undefined })
  })

  it("counts a field inside a group, a file field in a line, and every column's fields as fields of the view; jumps go into columns", () => {
    const file = { kind: "file", name: "list", label: "List", maxBytes: 10 }
    const inGroup = { kind: "number", name: "count", label: "Count", value: 1 }
    const blocks = [
      { kind: "sentence", parts: [{ group: ["Up to", { field: inGroup }] }, { field: file }, { field: { ...file, name: "nameless", label: "" } }] },
      { kind: "columns", columns: [[{ kind: "fields", fields: [{ kind: "text", name: "a", label: "A", value: "" }] }], [{ kind: "text", id: "inside", text: "x" }, { kind: "fields", fields: [{ kind: "text", name: "b", label: "B", value: "" }] }]] },
      { kind: "jumps", links: [{ to: "inside", label: "In" }] },
    ]
    expect(fieldsOf(blocks).map((f) => f.name)).toEqual(["count", "list", "a", "b"])
    expect([...jumpTargetsOf(blocks).keys()]).toEqual(["inside"])
  })
})

describe("dialogOf / viewBlocksOf: a view's dialog and its fields", () => {
  const dialog = {
    title: "Item A",
    close: { label: "Close", action: "close" },
    blocks: [{ kind: "fields", fields: [{ kind: "number", name: "price", label: "Price", value: 4 }] }],
    footer: [{ field: { kind: "checkbox", name: "confirm", label: "Sure", value: true } }, { button: { action: "save", label: "Save" } }, "A note"],
  }
  const view = { dir: "ltr", title: "Items", state: { item: "a" }, blocks: [{ kind: "fields", fields: [{ kind: "text", name: "q", label: "Search", value: "x" }] }], dialog } as unknown as PanelView

  it("takes a dialog with a title, a close label and action, and blocks; none otherwise", () => {
    expect(dialogOf(view)?.title).toBe("Item A")
    expect(dialogOf(view)?.footer).toHaveLength(3)
    for (const bad of [undefined, null, "x", [], { ...dialog, title: "" }, { ...dialog, close: undefined }, { ...dialog, close: { label: "", action: "close" } }, { ...dialog, close: { label: "Close", action: "" } }, { ...dialog, title: "   " }, { ...dialog, close: { label: " \n ", action: "close" } }]) {
      expect(dialogOf({ ...view, dialog: bad } as unknown as PanelView), JSON.stringify(bad)).toBeNull()
    }
    // Blocks or a footer that are not lists are none.
    expect(dialogOf({ ...view, dialog: { ...dialog, blocks: "x", footer: 3 } } as unknown as PanelView)).toMatchObject({ blocks: [], footer: [] })
  })

  it("counts the dialog's fields (its footer's too) as fields of the view: shown and sent", () => {
    expect(valuesOf(view)).toEqual({ q: "x", price: "4", confirm: true })
    expect(postedState(view, { q: "y", price: "5", confirm: false })).toEqual({ item: "a", q: "y", price: 5, confirm: false })
    expect(viewBlocksOf({ ...view, dialog: undefined } as unknown as PanelView)).toEqual(view.blocks)
  })
})
