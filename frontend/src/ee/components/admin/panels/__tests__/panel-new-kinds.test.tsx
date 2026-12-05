/**
 * The three later kinds of the panel contract, drawn and sent: a file field
 * (read as text, kept for the next request, sent once; too large or of
 * another type it is not read and says so), a table row's own button (sent as
 * a button, with the row's state merged in), and a link inside a text (an
 * admin page or a full https address only; any other address is its label).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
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

const PANEL: AdminPanelEntry = { id: "example", title: { en: "Example" }, route: "/v1/admin/example" }
const ROUTE = PANEL.route

const VIEW = {
  view: "main",
  dir: "ltr",
  title: "New kinds",
  state: { scope: "all" },
  blocks: [
    { kind: "fields", fields: [{ kind: "file", name: "sheet", label: "A list to load", accept: ".csv,text/csv", maxBytes: 20, note: "One row per line" }] },
    {
      kind: "table",
      caption: "Rows with buttons",
      columns: ["Name", "Amount"],
      rows: [
        { cells: ["Row one", "1"], buttons: [{ action: "approve", label: "Approve", style: "primary", status: { text: "Waiting", tone: "warn" }, state: { row: "r-1" } }] },
        { cells: [{ text: "Row two", sub: "below" }, "2"], buttons: [{ action: "approve", label: "Approve", state: { row: "r-2" } }, { action: "skip", label: "Skip", style: "dashed" }] },
        { cells: ["Row three", "3"] },
      ],
    },
    { kind: "buttons", buttons: [{ action: "save", label: "Save", style: "primary" }] },
    { kind: "text", text: "Read the {link} first.", link: { href: "/admin/models?view=table", label: "models table" } },
    { kind: "text", text: "More at", link: { href: "https://example.com/guide", label: "the guide" } },
    { kind: "text", text: "Never a link:", link: { href: "javascript:alert(1)", label: "a script" } },
  ],
} as unknown as PanelView

async function shown(view: PanelView = VIEW) {
  h.get.mockResolvedValue(view)
  render(
    <MemoryRouter>
      <PanelPage panel={PANEL} lang="en" onLanguage={vi.fn()} />
    </MemoryRouter>,
  )
  await screen.findByRole("heading", { level: 1, name: view.title })
}

const fileInput = () => screen.getByLabelText("A list to load") as HTMLInputElement
const pick = (file: File) => fireEvent.change(fileInput(), { target: { files: [file] } })

beforeEach(() => {
  vi.clearAllMocks()
  h.post.mockResolvedValue(VIEW)
})

describe("a file field", () => {
  it("draws with its label, its types and its note", async () => {
    await shown()
    expect(fileInput()).toHaveAttribute("type", "file")
    expect(fileInput()).toHaveAttribute("accept", ".csv,text/csv")
    expect(fileInput()).toHaveAccessibleDescription("One row per line")
  })

  it("reads the file as text and sends nothing until a button is pressed, which sends it under the field's name", async () => {
    await shown()
    pick(new File(["a,b\n1,2"], "list.csv", { type: "text/csv" }))
    expect(await screen.findByText("Picked: list.csv (7 bytes). It is sent with the next button you press.")).toBeInTheDocument()
    expect(h.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: "a,b\n1,2" }, action: "save" })
  })

  it("is sent once: the view that answers the button shows it empty, and the next press sends null", async () => {
    await shown()
    pick(new File(["x"], "list.csv", { type: "text/csv" }))
    await screen.findByText(/Picked: list\.csv/)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
    })
    expect(screen.queryByText(/Picked:/)).toBeNull()
    expect(fileInput().value).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: null }, action: "save" })
  })

  it("does not read a file larger than its limit, and says so beside the field", async () => {
    await shown()
    pick(new File(["x".repeat(21)], "big.csv", { type: "text/csv" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This file is larger than 20 bytes, so it was not read."))
    expect(fileInput()).toHaveAttribute("aria-invalid", "true")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: null }, action: "save" })
  })

  it("does not read a file that is not UTF-8, and says how to save it", async () => {
    await shown()
    pick(new File([new Uint8Array([0xf9, 0xec, 0xe5, 0xed])], "hebrew.csv", { type: "text/csv" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This file is not in UTF-8, so it was not read."))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: null }, action: "save" })
  })

  it("does not read a file whose text takes more than the limit in the request", async () => {
    await shown()
    // 19 bytes on disk, within the limit; but each newline is two characters in the request, and the
    // quotes come with it: 24 bytes sent.
    pick(new File(["a\nb\nc\nddddddddddddd"], "rows.csv", { type: "text/csv" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This file is larger than 20 bytes, so it was not read."))
  })

  it("keeps the file when the button's request fails, for the next press", async () => {
    await shown()
    pick(new File(["x"], "list.csv", { type: "text/csv" }))
    await screen.findByText(/Picked: list.csv/)
    h.post.mockRejectedValueOnce(new Error("Route down"))
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
    })
    expect(screen.getByText(/Picked: list.csv/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(h.post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: "x" }, action: "save" })
  })

  it("does not read a file of a type the field does not take", async () => {
    await shown()
    pick(new File(["x"], "photo.png", { type: "image/png" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This field takes only .csv,text/csv, so this file was not read."))
    expect(screen.queryByText(/Picked:/)).toBeNull()
  })
})

describe("a button in a table row", () => {
  it("draws in the row's action column, named with its row, with its caption", async () => {
    await shown()
    const table = screen.getByRole("table", { name: "Rows with buttons" })
    const first = within(table).getByRole("rowheader", { name: "Row one" }).closest("tr") as HTMLElement
    expect(within(first).getByRole("button", { name: "Approve: Row one" })).toBeInTheDocument()
    expect(within(first).getByText("Waiting")).toHaveAttribute("data-tone", "warn")
    const second = within(table).getByRole("rowheader", { name: /Row two/ }).closest("tr") as HTMLElement
    expect(within(second).getByRole("button", { name: "Approve: Row two" })).toBeInTheDocument()
    expect(within(second).getByRole("button", { name: "Skip: Row two" })).toBeInTheDocument()
    const third = within(table).getByRole("rowheader", { name: "Row three" }).closest("tr") as HTMLElement
    expect(within(third).queryByRole("button")).toBeNull()
  })

  it("sends its action with the state, its own state merged in, on the view shown", async () => {
    await shown()
    fireEvent.click(screen.getByRole("button", { name: "Approve: Row two" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: null, row: "r-2" }, action: "approve" })
    h.post.mockClear()
    await act(async () => undefined)
    fireEvent.click(screen.getByRole("button", { name: "Skip: Row two" }))
    expect(h.post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", sheet: null }, action: "skip" })
  })
})

describe("a link inside a text", () => {
  it("links an admin page in place, where the text marks it", async () => {
    await shown()
    const link = screen.getByRole("link", { name: "models table" })
    expect(link).toHaveAttribute("href", "/admin/models?view=table")
    expect(link).not.toHaveAttribute("target")
    expect(link.closest("p")).toHaveTextContent("Read the models table first.")
  })

  it("opens a full https address in a new tab, and says so; without a mark the link follows the text", async () => {
    await shown()
    const link = screen.getByRole("link", { name: "the guide (opens in a new tab)" })
    expect(link).toHaveAttribute("href", "https://example.com/guide")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
    expect(link.closest("p")).toHaveTextContent("More at the guide (opens in a new tab)")
  })

  it("shows any other address as its label alone", async () => {
    await shown()
    expect(screen.getByText("a script").closest("a")).toBeNull()
    expect(screen.getAllByRole("link")).toHaveLength(2)
  })
})
