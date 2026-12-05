/**
 * The box at the top of Admin → Video route: a link to a plugin's newer panel
 * for the same area (titled as the server lists it), and what this page still
 * holds, in the language chosen for the panels. Shown only where the server
 * lists that panel.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

const h = vi.hoisted(() => ({ panels: { data: undefined as unknown } }))
vi.mock("@/ee/hooks/queries/use-admin-panels", () => ({ useAdminPanels: () => h.panels }))

import { RoutePanelNotice, ROUTE_PANEL_ID } from "../route-panel-notice"
import { setPanelLanguage } from "@/ee/lib/admin-panel-language"

const listed = { id: ROUTE_PANEL_ID, title: { en: "Example panel", he: "לוח לדוגמה" }, route: "/v1/admin/example" }
const show = () => render(<MemoryRouter><RoutePanelNotice /></MemoryRouter>)

beforeEach(() => {
  setPanelLanguage("en")
  h.panels = { data: [listed] }
})

describe("the new panel notice", () => {
  it("links to the panel by its listed title and names everything this page still holds, in English", () => {
    show()
    const box = screen.getByRole("complementary", { name: "The new panel" })
    expect(box).toHaveAttribute("dir", "ltr")
    expect(box).toHaveTextContent("There is a newer panel for this area: Example panel.")
    expect(box).toHaveTextContent(
      "This page still holds the routing alerts (plugins' alerts included), the account check and the daily spend check, the price correction factors, the decisions on charges held for review, and the settings.",
    )
    expect(screen.getByRole("link", { name: "Open the new panel" })).toHaveAttribute("href", `/admin/panels/${ROUTE_PANEL_ID}`)
  })

  it("in Hebrew, right to left, with the panel's Hebrew title, when that is the panels' language", () => {
    setPanelLanguage("he")
    show()
    const box = screen.getByRole("complementary", { name: "הלוח החדש" })
    expect(box).toHaveAttribute("dir", "rtl")
    expect(box).toHaveAttribute("lang", "he")
    expect(box).toHaveTextContent("יש לוח חדש יותר לתחום הזה: לוח לדוגמה.")
    expect(box).toHaveTextContent(
      "הדף הזה עדיין מרכז את התראות הניתוב (כולל התראות של תוספים), את בדיקת החשבון ואת בדיקת ההוצאות היומית, את מקדמי התיקון של המחיר, את ההחלטות על חיובים שנעצרו לבדיקה, ואת ההגדרות.",
    )
    expect(screen.getByRole("link", { name: "מעבר ללוח החדש" })).toHaveAttribute("href", `/admin/panels/${ROUTE_PANEL_ID}`)
  })

  it("shows nothing where the server does not list that panel (never a link to a panel that is not there)", () => {
    h.panels = { data: [{ ...listed, id: "another-panel" }] }
    const { container } = show()
    expect(container).toBeEmptyDOMElement()
    h.panels = { data: undefined }
    expect(show().container).toBeEmptyDOMElement()
  })
})
