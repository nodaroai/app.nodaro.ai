// @vitest-environment node
import { describe, expect, it } from "vitest"
import type { PanelView } from "@/ee/lib/admin-panels-types"
import { fieldsOf, postedState, selectedTabOf, valuesOf, withPending } from "../panel-values"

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
