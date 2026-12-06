/**
 * The panel layouts of the approved designs, drawn and sent: cards side by
 * side with a list (`detail-cards`), a line of text with fields inside it
 * (`sentence`), links to a block of the view (`jumps`), a group of buttons one
 * of them chosen (a `choice` field), a field whose label only a screen reader
 * reads (`labelHidden`), and a picked file's name sent beside its text (a file
 * field's `nameField`). Right to left, by keyboard, and with no accessibility
 * violation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import type { AdminPanelEntry, PanelView } from "@/ee/lib/admin-panels-types"
import { axeViolations } from "@/test/axe"

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), success: vi.fn(), error: vi.fn() }))

vi.mock("sonner", () => ({ toast: { success: h.success, error: h.error } }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))
vi.mock(import("@/ee/lib/admin-panels-api"), async (importOriginal) => ({
  ...(await importOriginal()),
  getPanelView: h.get,
  postPanelView: h.post,
}))

import { PanelPage } from "../panel-page"

const PANEL: AdminPanelEntry = { id: "example", title: { en: "Example", he: "דוגמה" }, route: "/v1/admin/example" }
const ROUTE = PANEL.route

const VIEW = {
  view: "main",
  dir: "rtl",
  title: "סניפים",
  state: { scope: "all" },
  blocks: [
    { kind: "jumps", label: "קפיצה לקבוצה:", links: [{ to: "lending", label: "כללי השאלה" }, { to: "nowhere", label: "אין כזה" }] },
    {
      kind: "detail-cards",
      cards: [
        {
          title: "סניף א",
          status: { text: "פתוח", tone: "ok" },
          items: [
            { label: "ספרים במדפים", value: "1,200" },
            { label: "הוחזרו באיחור השבוע", value: "3", tone: "warn" },
          ],
        },
        { title: "סניף ב", status: { text: "בשיפוץ", tone: "info" }, items: [{ label: "ימי פתיחה", value: "כל השבוע" }] },
      ],
    },
    {
      kind: "section",
      id: "lending",
      title: "השאלת ספרים",
      blocks: [
        {
          kind: "sentence",
          parts: [
            "אפשר להשאיל עד",
            { field: { kind: "number", name: "books", label: "מספר ספרים", value: 5, min: 1 } },
            "ספרים למשך",
            { field: { kind: "number", name: "days", label: "ימים", value: 30, min: 1 } },
            "ימים.",
          ],
        },
      ],
    },
    {
      kind: "fields",
      fields: [
        { kind: "choice", name: "type", label: "סוג", value: "all", options: [{ value: "all", label: "הכול" }, { value: "video", label: "וידאו" }, { value: "image", label: "תמונה" }] },
        { kind: "text", name: "note", label: "שם ההערה", value: "", placeholder: "שם ההערה", labelHidden: true },
        { kind: "number", name: "copies", label: "מספר עותקים", value: null, suffix: "עותקים", labelHidden: true },
        { kind: "file", name: "catalog", label: "קובץ קטלוג", accept: ".csv", maxBytes: 1000, nameField: "catalogFileName" },
      ],
    },
    { kind: "buttons", buttons: [{ action: "save", label: "שמירה", style: "primary" }] },
  ],
} as unknown as PanelView

async function shown(view: PanelView = VIEW) {
  h.get.mockResolvedValue(view)
  const drawn = render(
    <MemoryRouter>
      <PanelPage panel={PANEL} lang="he" onLanguage={vi.fn()} />
    </MemoryRouter>,
  )
  await screen.findByRole("heading", { level: 1, name: view.title })
  return drawn
}

beforeEach(() => {
  vi.clearAllMocks()
  h.post.mockResolvedValue(VIEW)
})

describe("cards side by side with a list", () => {
  it("draws each card as a titled region: a real heading, its status, and a list of terms and values", async () => {
    await shown()
    const card = screen.getByRole("region", { name: "סניף א" })
    expect(within(card).getByRole("heading", { level: 2, name: "סניף א" })).toBeInTheDocument()
    expect(within(card).getByText("פתוח")).toHaveAttribute("data-tone", "ok")
    expect(within(card).getAllByRole("term").map((t) => t.textContent)).toEqual(["ספרים במדפים", "הוחזרו באיחור השבוע"])
    expect(within(card).getAllByRole("definition").map((d) => d.textContent)).toEqual(["1,200", "3"])
    expect(within(screen.getByRole("region", { name: "סניף ב" })).getByText("בשיפוץ")).toHaveAttribute("data-tone", "info")
  })
})

describe("a sentence with fields inside it", () => {
  it("draws its words and fields in order, each field named for a screen reader", async () => {
    await shown()
    const books = screen.getByRole("spinbutton", { name: "מספר ספרים" })
    expect(books).toHaveValue(5)
    expect(screen.getByRole("spinbutton", { name: "ימים" })).toHaveValue(30)
    const line = books.closest("div")?.parentElement as HTMLElement
    expect(line.textContent).toBe("אפשר להשאיל עדספרים למשךימים.")
  })

  it("sends a change as any field's change: after the pause, with the field named", async () => {
    await shown()
    fireEvent.change(screen.getByRole("spinbutton", { name: "מספר ספרים" }), { target: { value: "7" } })
    expect(h.post).not.toHaveBeenCalled()
    await waitFor(
      () => expect(h.post).toHaveBeenCalledWith(ROUTE, expect.objectContaining({ lang: "he", view: "main", changed: "books", changedAll: ["books"], state: expect.objectContaining({ books: 7, days: 30 }) })),
      { timeout: 3000 },
    )
  })
})

describe("links to a part of the screen", () => {
  it("moves the focus to the block a link names, by keyboard too; a link to no block is its label alone", async () => {
    const user = userEvent.setup()
    await shown()
    const nav = screen.getByRole("navigation", { name: "קפיצה לקבוצה:" })
    const link = within(nav).getByRole("link", { name: "כללי השאלה" })
    const target = screen.getByRole("heading", { name: "השאלת ספרים" }).closest("[data-jump-target]") as HTMLElement
    expect(link).toHaveAttribute("href", `#${target.id}`)
    await user.click(link)
    expect(target).toHaveFocus()
    // From the keyboard: the focus back on the link, Enter jumps again.
    link.focus()
    await user.keyboard("{Enter}")
    expect(target).toHaveFocus()
    expect(within(nav).queryByRole("link", { name: "אין כזה" })).toBeNull()
    expect(within(nav).getByText("אין כזה")).toBeInTheDocument()
  })
})

describe("a choice of buttons", () => {
  it("presses the chosen one, drawn bold, and sends a change when another is chosen, by keyboard too", async () => {
    const user = userEvent.setup()
    await shown()
    const group = screen.getByRole("group", { name: "סוג" })
    const all = within(group).getByRole("button", { name: "הכול" })
    const video = within(group).getByRole("button", { name: "וידאו" })
    expect(all).toHaveAttribute("aria-pressed", "true")
    expect(all.className).toContain("font-semibold")
    expect(video).toHaveAttribute("aria-pressed", "false")
    expect(video.className).not.toContain("font-semibold")
    // The chosen one again: nothing changes.
    await user.click(all)
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
    expect(h.post).not.toHaveBeenCalled()
    video.focus()
    await user.keyboard(" ")
    expect(video).toHaveAttribute("aria-pressed", "true")
    expect(all).toHaveAttribute("aria-pressed", "false")
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(ROUTE, expect.objectContaining({ changed: "type", state: expect.objectContaining({ type: "video" }) })), { timeout: 3000 })
  })
})

describe("a field whose label only a screen reader reads", () => {
  it("is named by its label, which is not shown", async () => {
    await shown()
    const note = screen.getByRole("textbox", { name: "שם ההערה" })
    expect(note).toHaveAttribute("placeholder", "שם ההערה")
    const label = document.querySelector(`label[for="${note.id}"]`)
    expect(label).toHaveClass("sr-only")
    const copies = screen.getByRole("spinbutton", { name: "מספר עותקים" })
    expect(document.querySelector(`label[for="${copies.id}"]`)).toHaveClass("sr-only")
    // Its suffix is still shown.
    expect(screen.getByText("עותקים")).toBeVisible()
  })
})

describe("a picked file's name", () => {
  it("is sent under the field's nameField beside its text, and null while no file is picked", async () => {
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "save", state: expect.objectContaining({ catalog: null, catalogFileName: null }) }))
    fireEvent.change(screen.getByLabelText("קובץ קטלוג"), { target: { files: [new File(["a,b"], "catalog-2026-12-05.csv", { type: "text/csv" })] } })
    await screen.findByText(/catalog-2026-12-05\.csv/)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "שמירה" }))
    })
    await waitFor(() =>
      expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "save", state: expect.objectContaining({ catalog: "a,b", catalogFileName: "catalog-2026-12-05.csv" }) })),
    )
  })
})

describe("the page", () => {
  it("is drawn right to left, and has no accessibility violations (WCAG 2.0 A and AA)", async () => {
    const { container } = await shown()
    expect(screen.getByRole("heading", { level: 1, name: "סניפים" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    expect(await axeViolations(container)).toEqual([])
  })
})
