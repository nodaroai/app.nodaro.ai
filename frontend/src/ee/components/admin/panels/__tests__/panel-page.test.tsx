/**
 * The panel renderer: every block and field kind of the contract draws, an
 * unknown kind is skipped, the view's direction applies, and each interaction
 * sends exactly the contract's request.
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

const PANEL: AdminPanelEntry = { id: "example", title: { en: "Example", he: "דוגמה" }, route: "/v1/admin/example" }

const VIEW = {
  dir: "ltr",
  title: "Everything",
  subtitle: "Every kind a panel can send",
  tabs: [
    { view: "main", label: "Main", selected: true },
    { view: "second", label: "Second" },
  ],
  state: { scope: "all" },
  blocks: [
    {
      kind: "section",
      title: "A section",
      text: "What the section is about",
      blocks: [
        { kind: "text", text: "Loss of 3.00", tone: "loss", strong: true },
        { kind: "box", selected: true, blocks: [{ kind: "text", text: "Inside the chosen box" }] },
        { kind: "box", tone: "ok", blocks: [{ kind: "text", text: "Inside an ok box" }] },
      ],
    },
    {
      kind: "cards",
      cards: [
        { label: "Paid", value: "12.00", note: "this month" },
        { label: "Left", value: "-1.50", note: "a loss", tone: "loss" },
      ],
    },
    {
      kind: "table",
      caption: "Rows to open",
      columns: ["Name", "Amount"],
      rows: [
        { cells: ["Row one", { text: "1.00", sub: "per unit", tone: "ok", strong: true }], open: { view: "row", label: "Edit", state: { row: "r-1" } } },
        { cells: ["Row two", "2.00"], tone: "loss" },
      ],
    },
    {
      kind: "fields",
      fields: [
        { kind: "select", name: "pick", label: "Pick one", value: "b", options: [{ value: "a", label: "Option A" }, { value: "b", label: "Option B" }] },
        { kind: "number", name: "pct", label: "Percent", value: 10, min: 0, step: 1, suffix: "%" },
        { kind: "text", name: "q", label: "Search", value: "", placeholder: "A name" },
        { kind: "checkbox", name: "on", label: "Leave some out", value: false, note: "On by default" },
        {
          kind: "radio",
          name: "mode",
          label: "Mode",
          value: "x",
          options: [
            { value: "x", label: "Mode X", note: "The first way" },
            { value: "y", label: "Mode Y" },
          ],
        },
        { kind: "slider", name: "unknown", label: "A field kind this host does not know", value: 1 },
      ],
    },
    {
      kind: "buttons",
      buttons: [
        { action: "save", label: "Save", style: "primary", status: { text: "Not saved yet", tone: "warn" } },
        { action: "add", label: "Add one", style: "dashed" },
      ],
    },
    { kind: "chart", title: "A block kind this host does not know" },
  ],
} as unknown as PanelView

const STATE = { scope: "all", pick: "b", pct: 10, q: "", on: false, mode: "x" }

const onLanguage = vi.fn()

async function shown(view: PanelView = VIEW, lang: "he" | "en" = "en") {
  h.get.mockResolvedValue(view)
  const utils = render(<PanelPage panel={PANEL} lang={lang} onLanguage={onLanguage} />)
  await screen.findByRole("heading", { level: 1, name: view.title })
  return utils
}

beforeEach(() => {
  vi.clearAllMocks()
  h.post.mockResolvedValue(VIEW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("drawing a view", () => {
  it("draws the title, subtitle and tabs", async () => {
    await shown()
    expect(h.get).toHaveBeenCalledWith("/v1/admin/example", { lang: "en" })
    expect(screen.getByText("Every kind a panel can send")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Main" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "false")
    expect(screen.getByRole("tabpanel")).toBeInTheDocument()
  })

  it("draws a section with its heading and text, a toned text, and boxes", async () => {
    await shown()
    const section = screen.getByRole("region", { name: "A section" })
    expect(within(section).getByRole("heading", { level: 2, name: "A section" })).toBeInTheDocument()
    expect(within(section).getByText("What the section is about")).toBeInTheDocument()
    const loss = within(section).getByText("Loss of 3.00")
    expect(loss).toHaveAttribute("data-tone", "loss")
    expect(loss.className).toContain("font-semibold")
    expect(within(section).getByText("Inside the chosen box").closest("[data-selected]")).not.toBeNull()
    expect(within(section).getByText("Inside an ok box").closest("[data-tone='ok']")).not.toBeNull()
  })

  it("draws cards with their label, value, note and tone", async () => {
    await shown()
    expect(screen.getByText("Paid")).toBeInTheDocument()
    expect(screen.getByText("12.00")).toBeInTheDocument()
    expect(screen.getByText("this month")).toBeInTheDocument()
    expect(screen.getByText("-1.50").closest("[data-tone='loss']")).not.toBeNull()
  })

  it("draws a plain table: caption, column headers, row headers, cell sub-lines and tones, an open button", async () => {
    await shown()
    const table = screen.getByRole("table", { name: "Rows to open" })
    expect(within(table).getByRole("columnheader", { name: "Name" })).toBeInTheDocument()
    expect(within(table).getByRole("columnheader", { name: "Amount" })).toBeInTheDocument()
    expect(within(table).getByRole("rowheader", { name: "Row one" })).toBeInTheDocument()
    expect(within(table).getByText("per unit")).toBeInTheDocument()
    expect(within(table).getByText("1.00").closest("[data-tone='ok']")).not.toBeNull()
    expect(within(table).getByRole("rowheader", { name: "Row two" }).closest("tr")).toHaveAttribute("data-tone", "loss")
    expect(within(table).getAllByRole("button", { name: "Edit" })).toHaveLength(1)
  })

  it("draws every field kind with its label and value", async () => {
    await shown()
    expect(screen.getByRole("combobox", { name: "Pick one" })).toHaveValue("b")
    expect(screen.getByRole("spinbutton", { name: "Percent" })).toHaveValue(10)
    expect(screen.getByText("%")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveAttribute("placeholder", "A name")
    const checkbox = screen.getByRole("checkbox", { name: "Leave some out" })
    expect(checkbox).toHaveAttribute("aria-checked", "false")
    expect(checkbox).toHaveAccessibleDescription("On by default")
    const group = screen.getByRole("radiogroup", { name: "Mode" })
    expect(within(group).getByRole("radio", { name: /Mode X/ })).toHaveAttribute("aria-checked", "true")
    expect(within(group).getByRole("radio", { name: /Mode Y/ })).toHaveAttribute("aria-checked", "false")
    expect(screen.getByText("The first way")).toBeInTheDocument()
  })

  it("draws buttons with their status", async () => {
    await shown()
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add one" })).toBeInTheDocument()
    expect(screen.getByText("Not saved yet")).toHaveAttribute("data-tone", "warn")
  })

  it("skips a block or field kind it does not know, and draws the rest", async () => {
    await shown()
    expect(screen.queryByText("A block kind this host does not know")).toBeNull()
    expect(screen.queryByText("A field kind this host does not know")).toBeNull()
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()
  })

  it("survives a view whose lists are missing", async () => {
    await shown({ dir: "ltr", title: "Sparse", blocks: [{ kind: "section" }, { kind: "table" }, { kind: "cards" }, { kind: "fields" }, { kind: "buttons" }, null] } as unknown as PanelView)
    expect(screen.getByRole("heading", { level: 1, name: "Sparse" })).toBeInTheDocument()
  })
})

describe("direction", () => {
  it("applies the view's rtl to the whole page", async () => {
    await shown({ ...VIEW, dir: "rtl", title: "מימין לשמאל" }, "he")
    expect(screen.getByRole("heading", { level: 1, name: "מימין לשמאל" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toHaveAttribute("dir", "rtl")
  })

  it("and ltr for an ltr view", async () => {
    await shown()
    expect(screen.getByRole("heading", { level: 1, name: "Everything" }).closest("[dir]")).toHaveAttribute("dir", "ltr")
  })
})

describe("what each interaction sends", () => {
  it("a field change: after 400 ms, POST { lang, view, state, changed, changedAll }", async () => {
    await shown()
    vi.useFakeTimers()
    fireEvent.change(screen.getByRole("spinbutton", { name: "Percent" }), { target: { value: "12" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS - 1))
    expect(h.post).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(h.post).toHaveBeenCalledWith("/v1/admin/example", { lang: "en", view: "main", state: { ...STATE, pct: 12 }, changed: "pct", changedAll: ["pct"] })
  })

  it("a checkbox, a radio and a select send their own values", async () => {
    await shown()
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole("checkbox", { name: "Leave some out" }))
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith("/v1/admin/example", { lang: "en", view: "main", state: { ...STATE, on: true }, changed: "on", changedAll: ["on"] })
    fireEvent.click(screen.getByRole("radio", { name: /Mode Y/ }))
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith("/v1/admin/example", { lang: "en", view: "main", state: { ...STATE, mode: "y" }, changed: "mode", changedAll: ["mode"] })
    fireEvent.change(screen.getByRole("combobox", { name: "Pick one" }), { target: { value: "a" } })
    await act(() => vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS))
    expect(h.post).toHaveBeenLastCalledWith("/v1/admin/example", { lang: "en", view: "main", state: { ...STATE, pick: "a" }, changed: "pick", changedAll: ["pick"] })
  })

  it("a button: POST { lang, view, state, action }", async () => {
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenCalledWith("/v1/admin/example", { lang: "en", view: "main", state: STATE, action: "save" })
  })

  it("a row's open: POST { lang, view: open.view, state: { ...state, ...open.state }, action: \"open\" }", async () => {
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    expect(h.post).toHaveBeenCalledWith("/v1/admin/example", { lang: "en", view: "row", state: { ...STATE, row: "r-1" }, action: "open" })
  })

  it("a tab: GET with its view", async () => {
    await shown()
    fireEvent.click(screen.getByRole("tab", { name: "Second" }))
    expect(h.get).toHaveBeenLastCalledWith("/v1/admin/example", { lang: "en", view: "second" })
  })

  it("each answer replaces the view and shows its toast", async () => {
    h.post.mockResolvedValueOnce({ ...VIEW, title: "After saving", toast: { tone: "ok", text: "Saved" } })
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("heading", { level: 1, name: "After saving" })).toBeInTheDocument()
    expect(h.success).toHaveBeenCalledWith("Saved")
  })

  it("an error keeps the last view and toasts", async () => {
    h.post.mockRejectedValueOnce(new Error("Could not save"))
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await vi.waitFor(() => expect(h.error).toHaveBeenCalledWith("Could not save"))
    expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeInTheDocument()
  })
})

describe("the page around the view", () => {
  it("offers the language switch, the chosen language pressed", async () => {
    await shown()
    const group = screen.getByRole("group", { name: "Language" })
    expect(within(group).getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(within(group).getByRole("button", { name: "עברית" }))
    expect(onLanguage).toHaveBeenCalledWith("he")
  })

  it("re-asks the view in the new language when it changes", async () => {
    const { rerender } = await shown()
    rerender(<PanelPage panel={PANEL} lang="he" onLanguage={onLanguage} />)
    expect(h.post).toHaveBeenCalledWith("/v1/admin/example", { lang: "he", view: "main", state: STATE })
  })

  it("a first load that fails says so, with a way to try again", async () => {
    h.get.mockRejectedValueOnce(new Error("Route down")).mockResolvedValueOnce(VIEW)
    render(<PanelPage panel={PANEL} lang="en" onLanguage={onLanguage} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Route down")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { level: 1, name: "Everything" })).toBeInTheDocument()
  })
})
