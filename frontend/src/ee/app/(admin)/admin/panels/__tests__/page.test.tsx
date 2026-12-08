/**
 * The /admin/panels/:id page finds its panel in the server's list and shows
 * it; an id the server does not list is a plain "no such panel".
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"

const h = vi.hoisted(() => ({
  panels: { data: undefined as unknown, isPending: true, isError: false },
  get: vi.fn(),
}))

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))
vi.mock("@/ee/hooks/queries/use-admin-panels", () => ({ useAdminPanels: () => h.panels }))
vi.mock(import("@/ee/lib/admin-panels-api"), async (importOriginal) => ({
  ...(await importOriginal()),
  getPanelView: h.get,
  postPanelView: vi.fn(),
}))

import AdminPanelRoutePage from "../page"
import { setPanelLanguage } from "@/ee/lib/admin-panel-language"

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/panels/:id" element={<AdminPanelRoutePage />} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  setPanelLanguage("en")
  h.panels = { data: [{ id: "example", title: { en: "Example", he: "דוגמה" }, route: "/v1/admin/example" }], isPending: false, isError: false }
  h.get.mockResolvedValue({ dir: "ltr", title: "The example view", blocks: [] })
})

describe("the panel page", () => {
  it("shows the listed panel's view from its own route", async () => {
    at("/admin/panels/example")
    expect(await screen.findByRole("heading", { level: 1, name: "The example view" })).toBeInTheDocument()
    expect(h.get).toHaveBeenCalledWith("/v1/admin/example", { lang: "en" })
  })

  it("opens on the view its address names, so another admin page can link to one tab of a panel", async () => {
    at("/admin/panels/example?view=prices")
    expect(await screen.findByRole("heading", { level: 1, name: "The example view" })).toBeInTheDocument()
    expect(h.get).toHaveBeenCalledTimes(1)
    expect(h.get).toHaveBeenCalledWith("/v1/admin/example", { lang: "en", view: "prices" })
  })

  it("an address that names no view, or an empty one, asks for the panel's own first view", async () => {
    at("/admin/panels/example?view=%20")
    expect(await screen.findByRole("heading", { level: 1, name: "The example view" })).toBeInTheDocument()
    expect(h.get).toHaveBeenCalledWith("/v1/admin/example", { lang: "en" })
  })

  it("says there is no such panel for an id the server does not list", () => {
    at("/admin/panels/missing")
    expect(screen.getByRole("alert")).toHaveTextContent("There is no such panel")
    expect(h.get).not.toHaveBeenCalled()
  })

  it("waits for the list before deciding", () => {
    h.panels = { data: undefined, isPending: true, isError: false }
    at("/admin/panels/example")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByText("Loading…")).toBeInTheDocument()
  })

  it("says the list could not be loaded when it failed, rather than that there is no such panel", () => {
    h.panels = { data: undefined, isPending: false, isError: true }
    at("/admin/panels/example")
    expect(screen.getByRole("alert")).toHaveTextContent("This panel could not be loaded.")
  })

  it("speaks the chosen language around the panel", () => {
    setPanelLanguage("he")
    at("/admin/panels/missing")
    expect(screen.getByRole("alert")).toHaveTextContent("אין לוח כזה")
    expect(screen.getByRole("alert").closest("[dir]")).toHaveAttribute("dir", "rtl")
  })
})
