/**
 * A field inside a line, between one answer and the next: it stays the same
 * element when an answer adds or drops the words before it (the focus and what
 * was typed stay), a select with no width keeps a least width, and a number
 * box with a width never pushes the page wider than a narrow screen.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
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

const PANEL: AdminPanelEntry = { id: "library", title: { en: "Library", he: "ספרייה" }, route: "/v1/admin/library" }

function viewWith(before: readonly unknown[], note = ""): PanelView {
  return {
    view: "shelf",
    dir: "rtl",
    title: "מדף",
    blocks: [
      {
        kind: "sentence",
        parts: [...before, { field: { kind: "text", name: "note", label: "הערה", value: note } }, { button: { action: "save", label: "שמירה" } }],
      },
      {
        kind: "sentence",
        parts: [
          { field: { kind: "select", name: "pick", label: "בחירה", value: "a", options: [{ value: "a", label: "א" }] } },
          { field: { kind: "number", name: "amount", label: "סכום", value: 1, width: "lg", suffix: "יחידות" } },
        ],
      },
    ],
  } as unknown as PanelView
}

async function shown(view: PanelView) {
  h.get.mockResolvedValue(view)
  render(
    <MemoryRouter>
      <PanelPage panel={PANEL} lang="he" onLanguage={vi.fn()} />
    </MemoryRouter>,
  )
  await screen.findByRole("heading", { level: 1, name: view.title })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("a field in a line", () => {
  it("stays the same element, with the focus and what was typed, when an answer adds words before it", async () => {
    const user = userEvent.setup()
    await shown(viewWith([]))
    const note = screen.getByRole("textbox", { name: "הערה" })
    // The answer to the change names the field with words before it.
    h.post.mockResolvedValue(viewWith(["הערה למדף"], "ab"))
    await user.click(note)
    await user.type(note, "ab")
    await waitFor(() => expect(h.post).toHaveBeenCalled(), { timeout: 3000 })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.getByText("הערה למדף")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "הערה" })).toBe(note)
    expect(note).toHaveFocus()
    await user.type(note, "c")
    expect(note).toHaveValue("abc")
  })

  it("stays the same element when an answer drops the words before it", async () => {
    const user = userEvent.setup()
    await shown(viewWith(["הערה למדף"]))
    const note = screen.getByRole("textbox", { name: "הערה" })
    h.post.mockResolvedValue(viewWith([], "x"))
    await user.click(note)
    await user.type(note, "x")
    await waitFor(() => expect(h.post).toHaveBeenCalled(), { timeout: 3000 })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByText("הערה למדף")).toBeNull()
    expect(screen.getByRole("textbox", { name: "הערה" })).toBe(note)
    expect(note).toHaveFocus()
  })

  it("keeps a least width on a select with no width", async () => {
    await shown(viewWith([]))
    const pick = screen.getByRole("combobox", { name: "בחירה" })
    expect(pick.className).toContain("min-w-24")
    expect(pick.className).toContain("max-w-full")
  })

  it("never lets a number box with a width and a suffix grow past its line", async () => {
    await shown(viewWith([]))
    const wrap = screen.getByRole("spinbutton", { name: "סכום" }).parentElement as HTMLElement
    expect(wrap.className).toContain("min-w-0")
    expect(wrap.className).toContain("max-w-full")
    expect(screen.getByRole("spinbutton", { name: "סכום" }).className).toContain("min-w-0")
  })
})
