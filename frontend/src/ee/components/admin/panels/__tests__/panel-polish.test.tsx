/**
 * The looks the approved designs draw that the earlier options could not say,
 * and the defaults they set: an outlined button in a tone, a number field's
 * width, an alert with a stripe along its start side, a table with no frame of
 * its own, small detail cards, words kept with the field they name, a plain
 * link to open a row, an external link's mark, a dashed file picker, and the
 * blue of a chosen checkbox. Right to left, by keyboard, an older look where an
 * option is missing, and no accessibility violation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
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

const PANEL: AdminPanelEntry = { id: "library", title: { en: "Library", he: "ספרייה" }, route: "/v1/admin/library" }

const VIEW = {
  view: "review",
  dir: "rtl",
  title: "בדיקת המדפים",
  blocks: [
    {
      kind: "sentence",
      parts: [
        { link: { href: "https://example.com/catalog", label: "הקטלוג של ההוצאה" } },
        { button: { action: "right:1", label: "נכון", tone: "ok" }, end: true },
        { button: { action: "wrong:1", label: "לא נכון", style: "secondary", tone: "loss" } },
        { button: { action: "remove:1", label: "הסרה", style: "secondary", tone: "muted" } },
        { button: { action: "save", label: "שמירה", style: "primary", tone: "loss" } },
        { button: { action: "odd", label: "כפתור רגיל", style: "secondary", tone: "purple" } },
      ],
    },
    {
      kind: "sentence",
      parts: [
        { text: "כלל 1", strong: true },
        "כאשר",
        { field: { kind: "select", name: "kind", label: "כאשר", value: "a", options: [{ value: "a", label: "ספר קשה" }] } },
        "אם הוא לא זמין",
        { field: { kind: "select", name: "second", label: "אם הוא לא זמין", value: "b", width: "lg", options: [{ value: "b", label: "המתנה עד שהעותק חוזר" }] } },
      ],
    },
    {
      kind: "sentence",
      parts: [
        { field: { kind: "text", name: "title", label: "שם הספר", value: "", wide: true } },
        { field: { kind: "number", name: "pages", label: "עמודים", value: 12, width: "sm" } },
        "עמודים",
        { field: { kind: "number", name: "copies", label: "עותקים", value: 2 } },
        { field: { kind: "file", name: "list", label: "קובץ רשימה", maxBytes: 1000, accept: ".csv" } },
      ],
    },
    { kind: "box", tone: "loss", frame: "stripe", blocks: [{ kind: "text", text: "שלושה ספרים חסרים במדף.", strong: true }] },
    { kind: "box", frame: "stripe", blocks: [{ kind: "text", text: "קופסה בלי גוון." }] },
    { kind: "box", tone: "warn", blocks: [{ kind: "text", text: "התראה בלי פס." }] },
    {
      kind: "detail-cards",
      compact: true,
      cards: [
        { title: "מדף עליון", items: [{ label: "ספרים", value: "40" }] },
        { title: "מדף תחתון", status: { text: "נבדק קודם", tone: "info" }, selected: true, items: [{ label: "ספרים", value: "12" }] },
      ],
    },
    { kind: "detail-cards", cards: [{ title: "סניף מרכזי", status: { text: "פתוח", tone: "ok" }, items: [] }] },
    {
      kind: "section",
      title: "לפי מדף",
      blocks: [
        { kind: "table", caption: "בלי מסגרת", frame: "none", columns: ["מדף", "ספרים"], rows: [{ cells: ["עליון", "40"], open: { view: "shelf", label: "עריכה", style: "link" } }] },
        { kind: "table", caption: "עם מסגרת", columns: ["מדף", "ספרים"], rows: [{ cells: ["תחתון", "12"] }] },
      ],
    },
    { kind: "fields", fields: [{ kind: "checkbox", name: "onlyOpen", label: "רק מה שלא נבדק", value: true }] },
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

const lastPost = () => h.post.mock.calls.at(-1)?.[1] as { action?: string } | undefined

describe("an outlined button in a tone", () => {
  it("draws an outlined button's border and words in its tone, and sends its action by keyboard", async () => {
    const user = userEvent.setup()
    await shown()
    const right = screen.getByRole("button", { name: "נכון" })
    expect(right).toHaveAttribute("data-tone", "ok")
    expect(right.className).toContain("text-[#1C5E2F]")
    expect(screen.getByRole("button", { name: "לא נכון" }).className).toContain("text-[#B42318]")
    expect(screen.getByRole("button", { name: "הסרה" }).className).toContain("text-[#16181D]")
    right.focus()
    await user.keyboard("{Enter}")
    expect(lastPost()).toMatchObject({ action: "right:1" })
  })

  it("leaves a button of another style, or of a tone it does not know, as it was", async () => {
    await shown()
    const save = screen.getByRole("button", { name: "שמירה" })
    expect(save).not.toHaveAttribute("data-tone")
    expect(save.className).toContain("bg-[#1F4FB8]")
    const odd = screen.getByRole("button", { name: "כפתור רגיל" })
    expect(odd).not.toHaveAttribute("data-tone")
    expect(odd.className).toContain("border-[#1F4FB8]")
  })
})

describe("a line", () => {
  it("keeps words with the field after them, so the line never breaks between a label and its field", async () => {
    await shown()
    const second = screen.getByRole("combobox", { name: "אם הוא לא זמין" })
    const bound = second.closest("[data-bound]") as HTMLElement
    expect(bound).not.toBeNull()
    expect(within(bound).getByText("אם הוא לא זמין")).toBeInTheDocument()
    expect(within(bound).queryByText("כאשר")).toBeNull()
    // One item of the line, so the line breaks before the pair, never between the two.
    expect(bound.parentElement?.className).toContain("flex-wrap")
    expect(bound.parentElement?.children).toContain(bound)
    // A select's width is its least width: a longer option widens it.
    expect(second.className).toContain("min-w-[260px]")
  })

  it("never binds a wide text field (it takes the rest of its line), and sizes number boxes by their width", async () => {
    await shown()
    expect(screen.getByRole("textbox", { name: "שם הספר" }).closest("[data-bound]")).toBeNull()
    const pages = screen.getByRole("spinbutton", { name: "עמודים" })
    expect(pages.className).toContain("w-36")
    expect(screen.getByRole("spinbutton", { name: "עותקים" }).className).toContain("w-24")
    // As tall as the designs draw a box in a line.
    expect(pages.className).toContain("min-h-[58px]")
  })

  it("draws a file picker with a dashed border", async () => {
    await shown()
    expect(screen.getByLabelText("קובץ רשימה").className).toContain("border-dashed")
  })

  it("marks an external link as one, for the eye (an icon) and a screen reader (its words)", async () => {
    await shown()
    const link = screen.getByRole("link", { name: /הקטלוג של ההוצאה/ })
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
    expect(link).toHaveTextContent("(נפתח בלשונית חדשה)")
  })
})

describe("boxes", () => {
  it("draws a toned box with a stripe along its start side, and a stripe box with no tone as a plain box", async () => {
    await shown()
    const alert = screen.getByText("שלושה ספרים חסרים במדף.").closest("[data-tone]") as HTMLElement
    expect(alert).toHaveAttribute("data-frame", "stripe")
    expect(alert.className).toContain("border-s-4")
    expect(alert.className).not.toContain("border-2")
    const plain = screen.getByText("קופסה בלי גוון.").parentElement as HTMLElement
    expect(plain.className).not.toContain("border-s-4")
    expect((screen.getByText("התראה בלי פס.").closest("[data-tone]") as HTMLElement).className).not.toContain("border-s-4")
  })
})

describe("detail cards", () => {
  it("draws compact cards small, a status as toned words, and the usual cards with a chip", async () => {
    await shown()
    const status = screen.getByText("נבדק קודם")
    expect(status.className).not.toContain("rounded-full")
    expect(status).toHaveAttribute("data-tone", "info")
    const card = status.closest("[data-selected]") as HTMLElement
    expect(card.className).toContain("px-3.5")
    expect(screen.getByRole("heading", { name: "מדף עליון" }).className).toContain("text-base")
    expect(screen.getByText("פתוח").className).toContain("rounded-full")
  })
})

describe("tables", () => {
  it("draws a table with no frame of its own on its card, and frames one that asks for none of it", async () => {
    await shown()
    const bare = screen.getByRole("region", { name: "בלי מסגרת" })
    expect(bare).toHaveAttribute("data-frame", "none")
    expect(bare.className).not.toContain("rounded-xl")
    expect(screen.getByRole("region", { name: "עם מסגרת" }).className).toContain("rounded-xl")
  })

  it("draws a row's link-style open as a plain link at the cell's edge, on one line", async () => {
    const user = userEvent.setup()
    await shown()
    const open = screen.getByRole("button", { name: "עריכה" })
    expect(open.className).toContain("font-normal")
    expect(open.className).toContain("px-0")
    expect(open.className).toContain("min-h-11")
    expect(open.className).toContain("whitespace-nowrap")
    open.focus()
    await user.keyboard("{Enter}")
    expect(lastPost()).toMatchObject({ action: "open" })
  })
})

describe("the page", () => {
  it("draws a chosen checkbox in the panels' blue, right to left, with no accessibility violations", async () => {
    const { container } = await shown()
    expect(screen.getByRole("checkbox", { name: "רק מה שלא נבדק" }).className).toContain("data-[state=checked]:bg-[#1F4FB8]")
    expect(screen.getByRole("heading", { level: 1, name: "בדיקת המדפים" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    expect(await axeViolations(container)).toEqual([])
  })
})
