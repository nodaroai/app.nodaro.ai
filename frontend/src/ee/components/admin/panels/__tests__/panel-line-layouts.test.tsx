/**
 * The layouts the screens' drawings still asked for: parts of a line kept
 * together (`group`), a line drawn as running text (`flow: "text"`), a part at
 * the line's end (`end`), width hints (a label's words, a field's `width`), a
 * file field and a link inside a line, a chip never broken, a table's column
 * widths, a grey or card box, an input cell's sub lines, and blocks side by
 * side (`columns`). Right to left, by keyboard, what each sends, and no
 * accessibility violation.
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

const VIEW = {
  view: "shelf",
  dir: "rtl",
  title: "מדף הספרים",
  state: { shelf: "a" },
  blocks: [
    { kind: "jumps", links: [{ to: "plans", label: "תוכניות" }] },
    {
      kind: "sentence",
      parts: [
        "מצבים:",
        { group: [{ chip: { text: "בבדיקה", tone: "info" } }, "עותק אחד נשלח לבדיקה"] },
        { group: [{ chip: { text: "זמין", tone: "ok" } }, "אפשר להשאיל"] },
      ],
    },
    {
      kind: "sentence",
      flow: "text",
      parts: [{ chip: { text: "עוד לא נמדד", tone: "warn" } }, "המספר נלקח מהקטלוג של ההוצאה, ויתעדכן אחרי הספירה הבאה של המדפים בסניף.", { link: { href: "/admin/catalog", label: "בעמוד הקטלוג" } }],
    },
    {
      kind: "sentence",
      parts: [
        { text: "מדף ראשון", width: "label" },
        { field: { kind: "select", name: "first", label: "מדף ראשון", value: "a", width: "md", options: [{ value: "a", label: "מדף עליון" }, { value: "b", label: "מדף תחתון" }] } },
        { button: { action: "remove", label: "הסרה", style: "link" }, end: true },
      ],
    },
    {
      kind: "sentence",
      parts: [
        { text: "אם הוא מלא", width: "label" },
        { field: { kind: "text", name: "fallback", label: "אם הוא מלא", value: "", width: "md" } },
        { link: { href: "javascript:alert(1)", label: "קישור שלא נפתח" } },
      ],
    },
    {
      kind: "sentence",
      parts: ["בחירת קובץ", { field: { kind: "file", name: "list", label: "קובץ רשימה", accept: ".csv", maxBytes: 1000, nameField: "listName" } }, { button: { action: "upload", label: "העלאה", style: "primary" } }],
    },
    {
      kind: "box",
      frame: "grey",
      blocks: [
        { kind: "sentence", parts: ["תוספת", { field: { kind: "number", name: "extra", label: "תוספת באחוזים", value: 5, min: 0 } }] },
        { kind: "text", text: "מקלידים מספר שלם." },
      ],
    },
    { kind: "box", frame: "card", blocks: [{ kind: "text", text: "כרטיס לבן" }] },
    {
      kind: "table",
      caption: "מהדורות",
      columns: ["שם הספר", "שנה", "עמודים"],
      columnWidths: ["lg", null, "sm"],
      rows: [
        {
          key: "one",
          cells: [
            { text: "ספר ארוך מאוד שהשם שלו לא נכנס בשורה אחת", chip: true, tone: "info" },
            "2020",
            { kind: "input", field: { kind: "number", name: "pages", label: "עמודים", value: 312 }, text: "312", sub: "עמודים בספר", subLines: ["מתוכם 12 עמודי תמונות"] },
          ],
        },
      ],
    },
    {
      kind: "columns",
      id: "plans",
      columns: [
        [{ kind: "box", frame: "card", blocks: [{ kind: "heading", text: "תוכנית א" }, { kind: "fields", fields: [{ kind: "number", name: "planA", label: "ספרים בחודש (א)", value: 2 }] }] }],
        [{ kind: "box", frame: "card", blocks: [{ kind: "fields", fields: [{ kind: "number", name: "planB", label: "ספרים בחודש (ב)", value: 4 }] }] }],
        [],
      ],
    },
    { kind: "fields", fields: [{ kind: "select", name: "sort", label: "מיון", value: "a", width: "lg", options: [{ value: "a", label: "לפי שם" }] }] },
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

const lastPost = () => h.post.mock.calls.at(-1)?.[1] as { action?: string; state: Record<string, unknown> } | undefined

describe("a group of parts", () => {
  it("keeps a chip with the words that explain it, as one item of the line", async () => {
    await shown()
    const chip = screen.getByText("בבדיקה")
    const group = chip.closest("[data-group]") as HTMLElement
    expect(group).not.toBeNull()
    expect(within(group).getByText("עותק אחד נשלח לבדיקה")).toBeInTheDocument()
    expect(within(group).queryByText("אפשר להשאיל")).toBeNull()
    // The group is one item of the line, so the line breaks before it, never inside it.
    expect(group.parentElement?.className).toContain("flex-wrap")
  })
})

describe("a line as running text", () => {
  it("lets words go on beside a chip and break as text does, the chip and the link each one piece", async () => {
    await shown()
    const chip = screen.getByText("עוד לא נמדד")
    const line = chip.closest("[data-flow='text']") as HTMLElement
    expect(line.tagName).toBe("P")
    // The words are plain text of the paragraph (they wrap), the chip a piece of its own that never breaks.
    expect(within(line).getByText(/המספר נלקח מהקטלוג/).parentElement).toBe(line)
    expect(chip.parentElement?.className).toContain("inline-flex")
    expect(chip.className).toContain("whitespace-nowrap")
    expect(within(line).getByRole("link", { name: "בעמוד הקטלוג" })).toHaveAttribute("href", "/admin/catalog")
  })
})

describe("a part at the line's end, and width hints", () => {
  it("puts an end part at the line's end, sends its action by keyboard, and lines fields up under fixed-width words", async () => {
    const user = userEvent.setup()
    await shown()
    const remove = screen.getByRole("button", { name: "הסרה" })
    const end = remove.closest("[data-end]") as HTMLElement
    expect(end.className).toContain("ms-auto")
    expect(within(end).queryByText("מדף ראשון")).toBeNull()
    remove.focus()
    await user.keyboard("{Enter}")
    expect(lastPost()).toMatchObject({ action: "remove", state: expect.objectContaining({ first: "a", shelf: "a" }) })
    // The two labels have one width, so the fields after them start at one place.
    expect(screen.getByText("מדף ראשון").className).toContain("w-40")
    expect(screen.getByText("אם הוא מלא").className).toContain("w-40")
    // A select's width is its least width (a longer option widens it); a text field's its width.
    expect(screen.getByRole("combobox", { name: "מדף ראשון" }).className).toContain("min-w-[200px]")
    expect(screen.getByRole("textbox", { name: "אם הוא מלא" }).className).toContain("w-56")
    expect(screen.getByRole("combobox", { name: "מיון" }).className).toContain("min-w-[260px]")
  })
})

describe("a link and a file field inside a line", () => {
  it("draws a link only to an address it can open, the label alone otherwise", async () => {
    await shown()
    expect(screen.queryByRole("link", { name: "קישור שלא נפתח" })).toBeNull()
    expect(screen.getByText("קישור שלא נפתח")).toBeInTheDocument()
  })

  it("draws a file picker in the line, named for a screen reader, and sends the file and its name with the next button", async () => {
    await shown()
    const picker = screen.getByLabelText("קובץ רשימה")
    expect(picker).toHaveAttribute("type", "file")
    const line = picker.closest("div.flex-wrap") as HTMLElement
    expect(within(line).getByText("בחירת קובץ")).toBeInTheDocument()
    expect(within(line).getByRole("button", { name: "העלאה" })).toBeInTheDocument()
    fireEvent.change(picker, { target: { files: [new File(["a,b"], "list-2026.csv", { type: "text/csv" })] } })
    await screen.findByText(/list-2026\.csv/)
    await act(async () => {
      fireEvent.click(within(line).getByRole("button", { name: "העלאה" }))
    })
    await waitFor(() => expect(lastPost()).toMatchObject({ action: "upload", state: expect.objectContaining({ list: "a,b", listName: "list-2026.csv" }) }))
  })
})

describe("boxes, a table and columns", () => {
  it("draws a grey box holding a line and its note, and a white card", async () => {
    await shown()
    const grey = screen.getByText("מקלידים מספר שלם.").closest("[data-frame]") as HTMLElement
    expect(grey).toHaveAttribute("data-frame", "grey")
    expect(grey.className).toContain("bg-[#F4F5F7]")
    expect(within(grey).getByRole("spinbutton", { name: "תוספת באחוזים" })).toBeInTheDocument()
    expect(screen.getByText("כרטיס לבן").closest("[data-frame]")).toHaveAttribute("data-frame", "card")
  })

  it("gives a table's columns their least widths, scrolling sideways, and an input cell its sub lines", async () => {
    await shown()
    const table = screen.getByRole("table", { name: "מהדורות" })
    const heads = within(table).getAllByRole("columnheader")
    expect(heads[0]!.className).toContain("min-w-64")
    expect(heads[1]!.className).not.toMatch(/min-w-/)
    expect(heads[2]!.className).toContain("min-w-32")
    expect(table.parentElement?.className).toContain("overflow-x-auto")
    const pages = within(table).getByRole("spinbutton", { name: "עמודים: ספר ארוך מאוד שהשם שלו לא נכנס בשורה אחת" })
    expect(pages).toHaveAccessibleDescription("עמודים בספר מתוכם 12 עמודי תמונות")
    // A chip in a narrow cell is never broken across two lines.
    expect(within(table).getByText("ספר ארוך מאוד שהשם שלו לא נכנס בשורה אחת").className).toContain("whitespace-nowrap")
  })

  it("draws columns side by side, their fields fields of the view, and a jump to them", async () => {
    await shown()
    const planA = screen.getByRole("spinbutton", { name: "ספרים בחודש (א)" })
    const grid = planA.closest("[data-columns]") as HTMLElement
    expect(grid.className).toContain("grid")
    expect(within(grid).getByRole("spinbutton", { name: "ספרים בחודש (ב)" })).toBeInTheDocument()
    // An empty column takes no place.
    expect(grid.children).toHaveLength(2)
    expect(screen.getByRole("link", { name: "תוכניות" })).toHaveAttribute("href", `#${grid.closest("[data-jump-target]")?.id}`)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "שמירה" }))
    })
    expect(lastPost()).toMatchObject({ action: "save", state: expect.objectContaining({ planA: 2, planB: 4, extra: 5, sort: "a" }) })
  })
})

describe("the page", () => {
  it("is drawn right to left, and has no accessibility violations (WCAG 2.0 A and AA)", async () => {
    const { container } = await shown()
    expect(screen.getByRole("heading", { level: 1, name: "מדף הספרים" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    expect(await axeViolations(container)).toEqual([])
  })
})
