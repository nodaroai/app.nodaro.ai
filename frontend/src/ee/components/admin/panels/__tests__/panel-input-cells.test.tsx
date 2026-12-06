/**
 * Inputs inside table rows (an input cell) and a long table's pinned header:
 * an input cell draws its field in the row, named by its column's header and
 * the row, its value travels in the state as a fields block's field does and a
 * change POSTs `changed`; a cell this host cannot draw as an input shows its
 * `text`, as an older host shows every input cell, so no column shifts; rows
 * are kept by their names and blocks by their ids, so a focused control stays
 * in its own row when an answer sorts the rows; a `sticky` table scrolls in its
 * own frame with its header pinned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import type { AdminPanelEntry, PanelView } from "@/ee/lib/admin-panels-types"

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), success: vi.fn(), error: vi.fn() }))

vi.mock("sonner", () => ({ toast: { success: h.success, error: h.error } }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))
vi.mock(import("@/ee/lib/admin-panels-api"), async (importOriginal) => ({
  ...(await importOriginal()),
  getPanelView: h.get,
  postPanelView: h.post,
}))

import { PanelPage } from "../panel-page"
import { FIELD_DEBOUNCE_MS } from "../panel-session"

const PANEL: AdminPanelEntry = { id: "example", title: { en: "Example" }, route: "/v1/admin/example" }
const ROUTE = PANEL.route

// The field's own label differs from its column's header: the header is what the admin sees, so it names the field.
const WHO = { kind: "select", label: "First", options: [{ value: "default", label: "Provider A" }, { value: "route", label: "Supplier B" }] }

const row = (model: string, first: string) => ({
  key: model,
  cells: [`Model ${model.toUpperCase()}`, { kind: "input", field: { ...WHO, name: `first:${model}`, value: first }, text: first }],
})

const VIEW = {
  view: "models",
  dir: "ltr",
  title: "Models",
  state: { tab: "models" },
  blocks: [
    { kind: "fields", fields: [{ kind: "text", name: "search", label: "Search", value: "" }] },
    {
      kind: "table",
      caption: "Models and who runs them",
      sticky: true,
      columns: ["Model", "Runs first", "Price", "Note", "Kind"],
      rows: [
        {
          cells: [
            "Model A",
            { kind: "input", field: { ...WHO, name: "first:a", value: "default" }, text: "Provider A" },
            { kind: "input", field: { kind: "number", name: "price:a", label: "Price", value: 80, min: 0, step: 1, suffix: "credits" }, text: "80 credits", sub: "Loss of 4 credits", tone: "loss" },
            { kind: "input", field: { kind: "text", name: "note:a", label: "Note", value: "checked", placeholder: "Why" }, text: "checked" },
            "video",
          ],
          tone: "loss",
          buttons: [{ action: "edit", label: "Edit", state: { model: "a" } }],
        },
        {
          cells: [
            "Model B",
            { kind: "input", field: { ...WHO, name: "first:b", value: "route" }, text: "Supplier B" },
            // A field a cell may not hold, and a cell kind this host does not know: each shows its text, in its own column.
            { kind: "input", field: { kind: "checkbox", name: "never", label: "Never", value: true }, text: "120 credits" },
            { kind: "slider", text: "a note", sub: "below" },
            "image",
          ],
        },
      ],
    },
    { kind: "table", caption: "A short table", columns: ["Name"], rows: [{ cells: ["Only row"] }] },
  ],
} as unknown as PanelView

const STATE = { tab: "models", search: "", "first:a": "default", "price:a": 80, "note:a": "checked", "first:b": "route" }

async function shown(view: PanelView = VIEW) {
  h.get.mockResolvedValue(view)
  render(<PanelPage panel={PANEL} lang="en" onLanguage={vi.fn()} />)
  await screen.findByRole("heading", { level: 1, name: view.title })
}

const rowOf = (name: string, table = "Models and who runs them") =>
  within(screen.getByRole("table", { name: table })).getByRole("rowheader", { name }).closest("tr") as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  h.post.mockResolvedValue(VIEW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("an input cell", () => {
  it("draws its field in its row, named by its column's header and the row, showing the field's value", async () => {
    await shown()
    const a = rowOf("Model A")
    expect(within(a).getByRole("combobox", { name: "Runs first: Model A" })).toHaveValue("default")
    expect(within(a).getByRole("spinbutton", { name: "Price: Model A" })).toHaveValue(80)
    expect(within(a).getByRole("textbox", { name: "Note: Model A" })).toHaveValue("checked")
    expect(within(rowOf("Model B")).getByRole("combobox", { name: "Runs first: Model B" })).toHaveValue("route")
    // No label of its own is drawn in the row: the column's header is its visible label.
    expect(within(a).queryByText("First")).toBeNull()
    expect(within(a).getByText("credits")).toBeInTheDocument()
  })

  it("the field's label stands in for a column with no header", async () => {
    await shown({
      ...VIEW,
      blocks: [{ kind: "table", caption: "Plans", columns: ["Plan"], rows: [{ cells: ["Pro", { kind: "input", field: { kind: "number", name: "usd:pro", label: "Monthly price", value: 30 }, text: "30" }] }] }],
    } as unknown as PanelView)
    expect(screen.getByRole("spinbutton", { name: "Monthly price: Pro" })).toHaveValue(30)
  })

  it("shows its sub under the field, in its tone, describing the field", async () => {
    await shown()
    const price = within(rowOf("Model A")).getByRole("spinbutton", { name: "Price: Model A" })
    expect(price).toHaveAccessibleDescription("Loss of 4 credits")
    expect(within(rowOf("Model A")).getByText("Loss of 4 credits").closest("[data-tone]")).toHaveAttribute("data-tone", "loss")
  })

  it("travels in the state of every request, as a fields block's field does", async () => {
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Edit: Model A" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "models", state: { ...STATE, model: "a" }, action: "edit" })
  })

  it("a change: after 400 ms, POST { lang, view, state, changed, changedAll } with the field's name, each as its own type", async () => {
    await shown()
    vi.useFakeTimers()
    fireEvent.change(screen.getByRole("combobox", { name: "Runs first: Model A" }), { target: { value: "route" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS - 1))
    expect(h.post).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "models", state: { ...STATE, "first:a": "route" }, changed: "first:a", changedAll: ["first:a"] })

    fireEvent.change(screen.getByRole("spinbutton", { name: "Price: Model A" }), { target: { value: "95" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "models", state: { ...STATE, "price:a": 95 }, changed: "price:a", changedAll: ["price:a"] })

    fireEvent.change(screen.getByRole("textbox", { name: "Note: Model A" }), { target: { value: "wrong price" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "models", state: { ...STATE, "note:a": "wrong price" }, changed: "note:a", changedAll: ["note:a"] })
  })

  it("a number box with no number in it sends null", async () => {
    await shown()
    vi.useFakeTimers()
    fireEvent.change(screen.getByRole("spinbutton", { name: "Price: Model A" }), { target: { value: "" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ state: { ...STATE, "price:a": null }, changed: "price:a" }))
  })

  it("a cell this host cannot draw as an input shows its text, in its own column", async () => {
    await shown()
    // Cells after the row header: the select, the two shown as text, the kind, and the (empty) action cell.
    const cells = within(rowOf("Model B")).getAllByRole("cell")
    expect(cells.slice(1, 4).map((c) => c.textContent)).toEqual(["120 credits", "a notebelow", "image"])
    expect(within(rowOf("Model B")).queryByRole("checkbox")).toBeNull()
    expect(within(cells[0]!).getByRole("combobox", { name: "Runs first: Model B" })).toBeInTheDocument()
  })

  it("names the row with its text when it is the row's first cell", async () => {
    await shown({
      ...VIEW,
      blocks: [{ kind: "table", columns: ["Plan", "Price"], rows: [{ cells: [{ kind: "input", field: { kind: "text", name: "plan", label: "Plan name", value: "Pro" }, text: "Pro" }, "30"], buttons: [{ action: "drop", label: "Drop" }] }] }],
    } as unknown as PanelView)
    expect(screen.getByRole("textbox", { name: "Plan: Pro" })).toHaveValue("Pro")
    expect(screen.getByRole("button", { name: "Drop: Pro" })).toBeInTheDocument()
  })
})

describe("rows and blocks keep their own elements", () => {
  const sorted = (order: ReadonlyArray<[string, string]>, before: readonly unknown[] = []) =>
    ({
      view: "models",
      dir: "ltr",
      title: "Models",
      blocks: [...before, { kind: "table", id: "models", caption: "Who runs first", columns: ["Model", "Runs first"], rows: order.map(([m, f]) => row(m, f)) }],
    }) as unknown as PanelView

  it("a row an answer moves keeps the control the admin is in: never another row's model", async () => {
    await shown(sorted([["a", "default"], ["b", "default"]]))
    vi.useFakeTimers()
    const b = within(rowOf("Model B", "Who runs first")).getByRole("combobox", { name: "Runs first: Model B" })
    b.focus()
    // Saving B's choice answers the list sorted the other way.
    h.post.mockResolvedValueOnce(sorted([["b", "route"], ["a", "default"]]))
    fireEvent.change(b, { target: { value: "route" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(within(screen.getByRole("table", { name: "Who runs first" })).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["Model B", "Model A"])
    expect(document.activeElement).toBe(b)
    expect(document.activeElement).toHaveAccessibleName("Runs first: Model B")
    expect(document.activeElement).toHaveValue("route")
    // The next key the admin presses changes B, and only B.
    fireEvent.change(document.activeElement as HTMLElement, { target: { value: "default" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ changed: "first:b", state: expect.objectContaining({ "first:a": "default", "first:b": "default" }) }))
  })

  it("a block with an id keeps its element when an answer adds a block before it", async () => {
    await shown(sorted([["a", "default"]]))
    vi.useFakeTimers()
    const a = screen.getByRole("combobox", { name: "Runs first: Model A" })
    a.focus()
    h.post.mockResolvedValueOnce(sorted([["a", "route"]], [{ kind: "text", text: "Saved: Model A runs on Supplier B first." }]))
    fireEvent.change(a, { target: { value: "route" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(screen.getByText("Saved: Model A runs on Supplier B first.")).toBeInTheDocument()
    expect(document.activeElement).toBe(a)
  })
})

describe("a sticky table", () => {
  it("scrolls in its own frame, its header cells pinned, a control it scrolls to kept below the header", async () => {
    await shown()
    const frame = screen.getByRole("region", { name: "Models and who runs them" })
    expect(frame).toHaveAttribute("data-sticky", "true")
    expect(frame.className).toMatch(/max-h-\[75vh\]/)
    expect(frame.className).toMatch(/overflow-auto/)
    expect(frame.className).toMatch(/\bscroll-pt-12\b/)
    for (const header of within(frame).getAllByRole("columnheader")) expect(header.className).toMatch(/\bsticky\b/)
  })

  it("leaves any other table growing with its rows, its header unpinned", async () => {
    await shown()
    const frame = screen.getByRole("region", { name: "A short table" })
    expect(frame).not.toHaveAttribute("data-sticky")
    expect(frame.className).not.toMatch(/max-h-/)
    for (const header of within(frame).getAllByRole("columnheader")) expect(header.className).not.toMatch(/\bsticky\b/)
  })
})
