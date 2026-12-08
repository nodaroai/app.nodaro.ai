/**
 * A view's `dialog`: part of the screen opened over it in a window of its own
 * (the item of a list being edited). The window opens and closes by what the
 * route answers, never by the browser alone: its close button, Escape and a
 * press on the dimmed page each send its close action. Its fields and buttons
 * are the view's own. The focus goes into it, stays in it, and goes back to
 * what opened it; the page behind it is out of a screen reader's reach.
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

/** The list behind the window: one row the admin opens. */
const LIST = {
  view: "items",
  dir: "rtl",
  title: "פריטים",
  state: { scope: "all" },
  blocks: [
    {
      kind: "table",
      caption: "פריטים",
      columns: ["פריט", "מחיר"],
      rows: [
        { key: "a", cells: ["פריט א", "10"], open: { view: "items", label: "עריכה", state: { item: "a" } } },
        { key: "b", cells: ["פריט ב", "20"], open: { view: "items", label: "עריכה", state: { item: "b" } } },
      ],
    },
  ],
} as unknown as PanelView

/** The same list with the window open on item A. */
function withDialog(price: number | null = 10): PanelView {
  return {
    ...LIST,
    state: { scope: "all", item: "a" },
    dialog: {
      title: "פריט א",
      close: { label: "סגירה", action: "close" },
      blocks: [
        {
          kind: "section",
          id: "price",
          title: "מחיר",
          blocks: [{ kind: "fields", fields: [{ kind: "number", name: "price", label: "מחיר הפריט", value: price, min: 0 }] }],
        },
        { kind: "section", id: "notes", title: "הערות", blocks: [{ kind: "text", text: "שורה ארוכה" }] },
      ],
      footer: [
        { button: { action: "save", label: "שמירה", style: "primary" } },
        { button: { action: "close", label: "ביטול", style: "link" } },
        "שינוי חל על בקשות חדשות בלבד.",
      ],
    },
  } as unknown as PanelView
}

async function shown(first: PanelView) {
  h.get.mockResolvedValue(first)
  const drawn = render(
    <MemoryRouter>
      <PanelPage panel={PANEL} lang="he" onLanguage={vi.fn()} />
    </MemoryRouter>,
  )
  // With a window open the page is hidden from a screen reader: found among hidden elements too.
  await screen.findByRole("heading", { level: 1, name: first.title, hidden: true })
  return drawn
}

/** Opens item A from the list, by keyboard: the window answers. Returns the button that opened it. */
async function openedFromList(user: ReturnType<typeof userEvent.setup>) {
  await shown(LIST)
  h.post.mockResolvedValueOnce(withDialog())
  const opener = within(screen.getByRole("row", { name: /פריט א/ })).getByRole("button", { name: /עריכה/ })
  opener.focus()
  await user.keyboard("{Enter}")
  await screen.findByRole("dialog", { name: "פריט א" })
  return opener
}

beforeEach(() => {
  vi.clearAllMocks()
  h.post.mockResolvedValue(LIST)
})

describe("the window", () => {
  it("is drawn over the page: a modal dialog named by its title, a close button, its blocks, and its footer", async () => {
    await shown(withDialog())
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(within(dialog).getByRole("heading", { level: 2, name: "פריט א" })).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "סגירה" })).toBeInTheDocument()
    // Its sections are a level under its title.
    expect(within(dialog).getByRole("heading", { level: 3, name: "מחיר" })).toBeInTheDocument()
    expect(within(dialog).getByRole("spinbutton", { name: "מחיר הפריט" })).toHaveValue(10)
    const footer = dialog.querySelector("[data-dialog-footer]") as HTMLElement
    expect(within(footer).getByRole("button", { name: "שמירה" })).toBeInTheDocument()
    expect(within(footer).getByRole("button", { name: "ביטול" })).toBeInTheDocument()
    expect(footer.textContent).toContain("שינוי חל על בקשות חדשות בלבד.")
    // Its body scrolls between the title and the footer.
    expect(dialog.querySelector("[data-dialog-body]")).toHaveClass("overflow-y-scroll")
    // The page stays behind it.
    expect(document.querySelector("h1")?.textContent).toBe("פריטים")
  })

  it("is right to left as its view is, and fits a narrow screen (most of it, never past it)", async () => {
    await shown(withDialog())
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    expect(dialog).toHaveAttribute("dir", "rtl")
    expect(dialog).toHaveAttribute("lang", "he")
    expect(dialog.className).toContain("max-w-[1040px]")
    expect(dialog.className).toContain("max-h-[min(100%,780px)]")
    expect(dialog.className).toContain("w-full")
  })

  it("is not drawn for a view without one, nor for one with no title or no close action", async () => {
    await shown(LIST)
    expect(screen.queryByRole("dialog")).toBeNull()
    const broken = { ...withDialog(), dialog: { title: "פריט א", blocks: [] } } as unknown as PanelView
    h.post.mockResolvedValueOnce(broken)
    fireEvent.click(within(screen.getByRole("row", { name: /פריט א/ })).getByRole("button", { name: /עריכה/ }))
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("heading", { level: 1, name: "פריטים" })).toBeInTheDocument()
  })
})

describe("opening and closing", () => {
  it("opens by what the route answers, and sends the close action from its close button, Escape and the dimmed page", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "open", view: "items", state: expect.objectContaining({ item: "a" }) }))

    // The close button: the action is sent, and the window stays until the answer says otherwise.
    h.post.mockResolvedValueOnce(withDialog())
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "סגירה" }))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "close", view: "items", state: expect.objectContaining({ item: "a", price: 10 }) }))
    await waitFor(() => expect(screen.getByRole("dialog", { name: "פריט א" })).toBeInTheDocument())

    // Escape.
    h.post.mockResolvedValueOnce(withDialog())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(3))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "close" }))
    await waitFor(() => expect(screen.getByRole("dialog", { name: "פריט א" })).toBeInTheDocument())

    // A press on the dimmed page around the window.
    h.post.mockResolvedValueOnce(LIST)
    const backdrop = document.querySelector("[data-dialog-backdrop]") as HTMLElement
    fireEvent.pointerDown(backdrop)
    fireEvent.click(backdrop)
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(4))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "close" }))
    // The answer has no window: it is gone.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("sends a footer button's own action (Cancel names the close action itself)", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "שמירה" }))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ action: "save", state: expect.objectContaining({ price: 10 }) }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("waits while a request is in flight: a close pressed then is no press", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    let answer: (view: PanelView) => void = () => undefined
    h.post.mockImplementationOnce(() => new Promise<PanelView>((resolve) => (answer = resolve)))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "שמירה" }))
    expect(h.post).toHaveBeenCalledTimes(2)
    await user.keyboard("{Escape}")
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "סגירה" }))
    expect(h.post).toHaveBeenCalledTimes(2)
    await act(async () => answer(withDialog()))
    expect(screen.getByRole("dialog", { name: "פריט א" })).toBeInTheDocument()
  })
})

describe("the focus", () => {
  it("goes into the window, stays in it, and goes back to the button that opened it", async () => {
    const user = userEvent.setup()
    const opener = await openedFromList(user)
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    // Tab after tab, it never leaves the window.
    for (let i = 0; i < 8; i += 1) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
    for (let i = 0; i < 8; i += 1) {
      await user.tab({ shift: true })
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
    h.post.mockResolvedValueOnce(LIST)
    await user.click(within(dialog).getByRole("button", { name: "סגירה" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("keeps the page behind the window out of a screen reader's reach while it is open", async () => {
    await shown(withDialog())
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, hidden: true }).closest("[aria-hidden=true]")).not.toBeNull())
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull()
  })

  it("goes to the page's heading when the button that opened the window is no longer on the page", async () => {
    const user = userEvent.setup()
    const opener = await openedFromList(user)
    // The answer to the close is the list without the row that opened the window.
    const withoutA = { ...LIST, blocks: [{ ...(LIST.blocks as unknown[])[0] as object, rows: [{ key: "b", cells: ["פריט ב", "20"], open: { view: "items", label: "עריכה", state: { item: "b" } } }] }] } as unknown as PanelView
    h.post.mockResolvedValueOnce(withoutA)
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "סגירה" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(opener.isConnected).toBe(false)
    const heading = screen.getByRole("heading", { level: 1, name: "פריטים" })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(heading).toHaveAttribute("tabindex", "-1")
  })
})

describe("what the window leaves behind", () => {
  it("gives the page back to a screen reader and lets it scroll again, once closed", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    await waitFor(() => expect(document.body).toHaveAttribute("data-scroll-locked"))
    h.post.mockResolvedValueOnce(LIST)
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "סגירה" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.body).not.toHaveAttribute("data-scroll-locked"))
    expect(document.querySelector("[data-aria-hidden]")).toBeNull()
    expect(screen.getByRole("heading", { level: 1, name: "פריטים" })).toBeInTheDocument()
  })

  it("gives the page back once the panel itself leaves the page with the window open", async () => {
    const drawn = await shown(withDialog())
    await screen.findByRole("dialog")
    await waitFor(() => expect(document.body).toHaveAttribute("data-scroll-locked"))
    drawn.unmount()
    expect(document.body).not.toHaveAttribute("data-scroll-locked")
    expect(document.querySelector("[data-aria-hidden]")).toBeNull()
    expect(document.body.style.overflow).not.toBe("hidden")
  })
})

describe("the status of a request", () => {
  it("is announced while the window is open, and the window's body is busy while a request is in flight", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    const status = screen.getByRole("status", { hidden: true })
    // Radix hides the page from a screen reader but for a live region it names as one.
    expect(status).toHaveAttribute("aria-live", "polite")
    const body = screen.getByRole("dialog").querySelector("[data-dialog-body]") as HTMLElement
    expect(body).not.toHaveAttribute("aria-busy", "true")
    let answer: (view: PanelView) => void = () => undefined
    h.post.mockImplementationOnce(() => new Promise<PanelView>((resolve) => (answer = resolve)))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "שמירה" }))
    expect(body).toHaveAttribute("aria-busy", "true")
    expect(status).toHaveTextContent("מעדכן")
    await act(async () => answer(withDialog()))
    expect(body).not.toHaveAttribute("aria-busy", "true")
  })
})

describe("a window that turns into another one", () => {
  it("starts at its top when its title changes, and keeps its place when the same window is updated", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    const body = dialog.querySelector("[data-dialog-body]") as HTMLElement
    body.scrollTop = 120
    h.post.mockResolvedValueOnce(withDialog())
    await user.click(within(dialog).getByRole("button", { name: "שמירה" }))
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(body.scrollTop).toBe(120)
    const other = withDialog()
    const itemB = { ...other, dialog: { ...(other.dialog as object), title: "פריט ב" } } as unknown as PanelView
    h.post.mockResolvedValueOnce(itemB)
    await user.click(within(dialog).getByRole("button", { name: "שמירה" }))
    await screen.findByRole("dialog", { name: "פריט ב" })
    expect(screen.getByRole("dialog").querySelector("[data-dialog-body]")).toBe(body)
    expect(body.scrollTop).toBe(0)
  })
})

describe("save right after typing", () => {
  it("sends the value just typed", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    const price = within(dialog).getByRole("spinbutton", { name: "מחיר הפריט" })
    h.post.mockResolvedValue(LIST)
    await user.clear(price)
    await user.type(price, "15")
    await user.click(within(dialog).getByRole("button", { name: "שמירה" }))
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(ROUTE, expect.objectContaining({ action: "save", state: expect.objectContaining({ price: 15 }) })))
  })
})

describe("a field inside the window", () => {
  it("is sent as any field's change, and its answer keeps the window, its scroll and the focus", async () => {
    const user = userEvent.setup()
    await openedFromList(user)
    const dialog = screen.getByRole("dialog", { name: "פריט א" })
    const body = dialog.querySelector("[data-dialog-body]") as HTMLElement
    body.scrollTop = 120
    const price = within(dialog).getByRole("spinbutton", { name: "מחיר הפריט" })
    h.post.mockResolvedValueOnce(withDialog(12))
    await user.clear(price)
    await user.type(price, "12")
    await waitFor(
      () => expect(h.post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ changed: "price", changedAll: ["price"], view: "items", state: expect.objectContaining({ price: 12, item: "a" }) })),
      { timeout: 3000 },
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.getByRole("dialog", { name: "פריט א" })).toBe(dialog)
    expect(dialog.querySelector("[data-dialog-body]")).toBe(body)
    expect(body.scrollTop).toBe(120)
    expect(within(dialog).getByRole("spinbutton", { name: "מחיר הפריט" })).toBe(price)
    expect(price).toHaveFocus()
    expect(price).toHaveValue(12)
  })
})

describe("accessibility", () => {
  it("has no violations with the window open (WCAG 2.0 A and AA)", async () => {
    await shown(withDialog())
    await screen.findByRole("dialog")
    expect(await axeViolations(document.body)).toEqual([])
  })
})
