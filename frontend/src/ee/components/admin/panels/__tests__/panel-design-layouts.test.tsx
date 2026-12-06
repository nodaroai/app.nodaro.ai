/**
 * What the screens' approved designs draw, beyond the first layouts: an inner
 * screen (a back link above its title, no language switch), a heading block,
 * lines of words, fields, buttons and chips (framed or spread), chips, words
 * beside a value and a framed cell in a table, a row action's style, a framed
 * detail card with bold values, a radio group whose label only a screen reader
 * reads and whose options carry chips, a boxed checkbox, and a wide text field.
 * Right to left, by keyboard, what each sends, and no accessibility violation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, waitFor, within } from "@testing-library/react"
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
  view: "book",
  dir: "rtl",
  title: "ספר א",
  back: { label: "חזרה לכל הספרים", action: "back" },
  hideLanguage: true,
  state: { book: "a" },
  blocks: [
    { kind: "heading", text: "פרק ב" },
    { kind: "section", title: "פרטי הספר", blocks: [{ kind: "text", text: "נכתב בשנת 2020." }] },
    {
      kind: "sentence",
      frame: "grey",
      parts: [
        "גודל הגופן:",
        { field: { kind: "number", name: "fontSize", label: "גודל גופן", value: 10, min: 0 } },
        "נקודות",
        { button: { action: "save-size", label: "שמירה", style: "secondary" } },
        { text: "שמור", tone: "ok" },
      ],
    },
    {
      kind: "sentence",
      frame: "border",
      parts: [
        "כריכה",
        { field: { kind: "select", name: "binding", label: "כריכה", value: "x", options: [{ value: "x", label: "כריכה רכה" }, { value: "y", label: "כריכה קשה" }] } },
        { text: "מצב:", strong: true },
        { chip: { text: "זמין", tone: "ok" } },
      ],
    },
    { kind: "sentence", spread: true, parts: [{ button: { action: "add", label: "הוספת הערה", style: "dashed" } }, "סך הכול הערות:", { text: "0 הערות", strong: true }] },
    {
      kind: "sentence",
      frame: "border",
      parts: [
        "חודש",
        { field: { kind: "select", name: "month", label: "חודש", value: "12", options: [{ value: "12", label: "דצמבר" }] } },
        { field: { kind: "checkbox", name: "archived", label: "להציג גם ספרים בארכיון", value: false } },
      ],
    },
    {
      kind: "sentence",
      parts: [
        { button: { action: "save", label: "שמירה", style: "primary" } },
        { button: { action: "cancel", label: "ביטול", style: "link" } },
        { text: "השינוי חל על ספרים חדשים בלבד.", tone: "muted" },
      ],
    },
    // Two fields of one name each keep an element; a field with no name for a screen reader is not drawn.
    { kind: "sentence", parts: [{ field: { kind: "text", name: "dup", label: "ראשון", value: "" } }, { field: { kind: "text", name: "dup", label: "שני", value: "" } }, { field: { kind: "number", name: "nameless", label: "", value: 1 } }] },
    {
      kind: "table",
      caption: "מהדורות",
      captionHidden: true,
      columns: ["סוג", "כריכה רכה", "כריכה קשה"],
      rows: [
        {
          key: "2020",
          cells: [
            "2020",
            { text: "312 עמודים", aside: { text: "הקצרה ביותר", tone: "ok" }, selected: true, chipUnder: { text: "מוצגת", tone: "info" } },
            { text: "אזלה", chip: true, tone: "info" },
          ],
          open: { view: "edit", label: "עריכה", style: "link", state: { edition: "2020" } },
          buttons: [{ action: "open-below", label: "פתוח למטה", style: "primary", state: { edition: "2020" } }],
        },
      ],
    },
    {
      kind: "detail-cards",
      cards: [
        { title: "כריכה רכה", status: { text: "מוצגת ראשונה", tone: "info" }, selected: true, items: [{ label: "עותקים במדף", value: "12 עותקים", tone: "ok", strong: true }] },
        { title: "", items: [{ label: "עותקים בהשאלה", value: "3 עותקים" }] },
      ],
    },
    {
      kind: "fields",
      fields: [
        {
          kind: "radio",
          name: "order",
          label: "סדר המיון",
          labelHidden: true,
          value: "title",
          options: [
            { value: "date", label: "לפי תאריך" },
            { value: "title", label: "לפי שם", note: "תמיד לפי סדר האלפבית.", chip: { text: "ברירת המחדל לספרים", tone: "info" } },
          ],
        },
        { kind: "checkbox", name: "covers", label: "להציג את הכריכות", note: "כל ספר מוצג עם הכריכה שלו.", value: true, boxed: true },
        { kind: "text", name: "note", label: "שם ההערה", value: "", placeholder: "שם ההערה", labelHidden: true, wide: true },
      ],
    },
    { kind: "jumps", links: [{ to: "future", label: "בלוק עתידי" }] },
    { kind: "future-kind", id: "future" },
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

const lastPost = () => h.post.mock.calls.at(-1)?.[1] as { action?: string; changed?: string; state: Record<string, unknown> } | undefined

describe("an inner screen", () => {
  it("has a back link above its title that sends its action, by keyboard too, and no language switch, tabs or subtitle", async () => {
    const user = userEvent.setup()
    await shown()
    const back = screen.getByRole("button", { name: "חזרה לכל הספרים" })
    expect(back.compareDocumentPosition(screen.getByRole("heading", { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole("group", { name: "שפה" })).toBeNull()
    expect(screen.queryByRole("tablist")).toBeNull()
    back.focus()
    await user.keyboard("{Enter}")
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "back", view: "book", state: expect.objectContaining({ book: "a" }) }))
  })

  it("keeps its language switch where it would hide it but draws no way back (no label, or no action)", async () => {
    for (const back of [{ label: "", action: "back" }, { label: "חזרה", action: "" }, undefined]) {
      const { unmount } = await shown({ ...VIEW, back } as unknown as PanelView)
      expect(screen.queryByRole("button", { name: "חזרה" })).toBeNull()
      expect(screen.getByRole("group", { name: "שפה" })).toBeInTheDocument()
      unmount()
    }
  })

  it("waits on its back link while a request is in flight, as on every other button", async () => {
    const user = userEvent.setup()
    await shown()
    let answer: (view: PanelView) => void = () => {}
    h.post.mockImplementationOnce(() => new Promise<PanelView>((resolve) => (answer = resolve)))
    await user.click(screen.getByRole("button", { name: "ביטול" }))
    const back = screen.getByRole("button", { name: "חזרה לכל הספרים" })
    await waitFor(() => expect(back).toHaveAttribute("aria-disabled", "true"))
    await user.click(back)
    expect(h.post).toHaveBeenCalledTimes(1)
    await act(async () => answer(VIEW))
    await waitFor(() => expect(back).not.toHaveAttribute("aria-disabled"))
    await user.click(back)
    expect(lastPost()).toMatchObject({ action: "back" })
  })

  it("draws a heading block as a real heading, at the level of the blocks beside it, larger than their headings", async () => {
    await shown()
    const heading = screen.getByRole("heading", { level: 2, name: "פרק ב" })
    const section = screen.getByRole("heading", { level: 2, name: "פרטי הספר" })
    expect(heading.className).toContain("text-[28px]")
    expect(heading.className).not.toContain("text-[19px]")
    expect(section.className).toContain("text-[19px]")
  })
})

describe("a line of parts", () => {
  it("draws words, a field named for a screen reader, a button and a toned status in one line, framed grey", async () => {
    const user = userEvent.setup()
    await shown()
    const fontSize = screen.getByRole("spinbutton", { name: "גודל גופן" })
    const line = fontSize.closest("div.flex-wrap") as HTMLElement
    expect(line.className).toContain("bg-[#F4F5F7]")
    expect(within(line).getByText("שמור")).toHaveAttribute("data-tone", "ok")
    await user.click(within(line).getByRole("button", { name: "שמירה" }))
    expect(lastPost()).toMatchObject({ action: "save-size", state: expect.objectContaining({ fontSize: 10 }) })
  })

  it("draws a chip and bold words in a bordered line, and spreads a line's parts to its two ends", async () => {
    await shown()
    const chip = screen.getByText("זמין")
    expect(chip).toHaveAttribute("data-tone", "ok")
    expect(chip.closest("div.flex-wrap")?.className).toContain("border-[#E3E6EB]")
    expect(screen.getByText("מצב:").className).toContain("font-semibold")
    const total = screen.getByText("0 הערות")
    expect(total.parentElement?.className).toContain("ms-auto")
    expect(screen.getByRole("button", { name: "הוספת הערה" }).parentElement?.className).not.toContain("ms-auto")
  })

  it("draws a checkbox beside its label, which toggles it, and sends the change", async () => {
    const user = userEvent.setup()
    await shown()
    const box = screen.getByRole("checkbox", { name: "להציג גם ספרים בארכיון" })
    await user.click(screen.getByText("להציג גם ספרים בארכיון"))
    expect(box).toBeChecked()
    await waitFor(() => expect(lastPost()).toMatchObject({ changed: "archived", state: expect.objectContaining({ archived: true }) }), { timeout: 3000 })
  })

  it("draws a link-style button that reads as a link and sends its action", async () => {
    const user = userEvent.setup()
    await shown()
    const cancel = screen.getByRole("button", { name: "ביטול" })
    expect(cancel.className).toContain("underline")
    await user.click(cancel)
    expect(lastPost()).toMatchObject({ action: "cancel" })
  })

  it("keeps two fields of one name apart and leaves out a field nothing names", async () => {
    await shown()
    expect(screen.getByRole("textbox", { name: "ראשון" })).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "שני" })).toBeInTheDocument()
    expect(screen.queryByDisplayValue("1")).toBeNull()
  })
})

describe("a table", () => {
  it("reads its caption to a screen reader only, and draws chips, words beside a value and a framed cell", async () => {
    await shown()
    const table = screen.getByRole("table", { name: "מהדורות" })
    expect(table.querySelector("caption")).toHaveClass("sr-only")
    const framed = within(table).getByText("312 עמודים").closest("td") as HTMLElement
    expect(framed).toHaveAttribute("data-selected", "true")
    // The frame is seen; a screen reader hears it said, in that cell alone.
    expect(within(framed).getByText("(נבחר)")).toHaveClass("sr-only")
    expect(within(table).getAllByText("(נבחר)")).toHaveLength(1)
    expect(within(framed).getByText("הקצרה ביותר").parentElement).toBe(within(framed).getByText("312 עמודים").parentElement)
    expect(within(framed).getByText("מוצגת").className).toContain("rounded-full")
    expect(within(table).getByText("אזלה").className).toContain("rounded-full")
  })

  it("draws a row's open as a link and its button filled, each sending as before", async () => {
    const user = userEvent.setup()
    await shown()
    const edit = screen.getByRole("button", { name: "עריכה" })
    expect(edit.className).toContain("underline")
    const below = screen.getByRole("button", { name: "פתוח למטה: 2020" })
    expect(below.className).toContain("bg-[#1F4FB8]")
    await user.click(edit)
    expect(lastPost()).toMatchObject({ action: "open", view: "edit", state: expect.objectContaining({ edition: "2020" }) })
    await act(async () => {
      await user.click(screen.getByRole("button", { name: "פתוח למטה: 2020" }))
    })
    expect(lastPost()).toMatchObject({ action: "open-below", state: expect.objectContaining({ edition: "2020" }) })
  })
})

describe("detail cards", () => {
  it("frames a selected card, draws a bold toned value, and makes no empty heading for a card with no title", async () => {
    await shown()
    const card = screen.getByRole("region", { name: "כריכה רכה" })
    expect(card).toHaveAttribute("data-selected", "true")
    // Not by its frame's colour alone: a screen reader hears it, the card's name unchanged.
    expect(card).toHaveAttribute("aria-current", "true")
    expect(within(card).getByText("(נבחר)")).toHaveClass("sr-only")
    const left = within(card).getByText("12 עותקים")
    expect(left).toHaveAttribute("data-tone", "ok")
    expect(left.className).toContain("font-bold")
    expect(screen.getAllByRole("heading").every((heading) => (heading.textContent ?? "").trim() !== "")).toBe(true)
    expect(screen.getByText("עותקים בהשאלה")).toBeInTheDocument()
  })
})

describe("fields", () => {
  it("reads a radio group's label to a screen reader only, and draws an option's chip", async () => {
    await shown()
    const group = screen.getByRole("radiogroup", { name: "סדר המיון" })
    expect(document.querySelector("legend")).toHaveClass("sr-only")
    expect(within(group).getByText("ברירת המחדל לספרים").className).toContain("rounded-full")
  })

  it("draws a boxed checkbox, its label bold and its note as its description", async () => {
    await shown()
    const box = screen.getByRole("checkbox", { name: "להציג את הכריכות" })
    expect(box).toHaveAccessibleDescription("כל ספר מוצג עם הכריכה שלו.")
    expect(box.closest("div")?.className).toContain("border-[#E3E6EB]")
  })

  it("lets a wide text field take most of its line", async () => {
    await shown()
    const note = screen.getByRole("textbox", { name: "שם ההערה" })
    expect(note.closest("div.min-w-0")?.className).toContain("flex-[1_1_220px]")
  })
})

describe("the page", () => {
  it("shows a jump to a block this host cannot draw as its label alone", async () => {
    await shown()
    expect(screen.queryByRole("link", { name: "בלוק עתידי" })).toBeNull()
    expect(screen.getByText("בלוק עתידי")).toBeInTheDocument()
    expect(document.querySelector("[data-jump-target]")).toBeNull()
  })

  it("is drawn right to left, and has no accessibility violations (WCAG 2.0 A and AA)", async () => {
    const { container } = await shown()
    expect(screen.getByRole("heading", { level: 1, name: "ספר א" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    expect(await axeViolations(container)).toEqual([])
  })
})
