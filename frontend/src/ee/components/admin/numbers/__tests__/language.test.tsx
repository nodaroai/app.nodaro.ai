/**
 * The numbers screens' language: one choice of their own, until a screen takes
 * its language from another (Admin → Pricing page reads the plugin panels'):
 * then its page, its switch and its words follow that one.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { __forgetLanguage, NumbersLanguageFrom, useNumbersLanguage, type Lang } from "../language"
import { NumbersPage } from "../parts"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))

function Said() {
  const { say, lang, dir } = useNumbersLanguage()
  return <p data-lang={lang} data-dir={dir}>{say({ en: "Hello", he: "שלום" })}</p>
}

afterEach(() => __forgetLanguage(null))

describe("a numbers screen's language", () => {
  it("is the numbers' own choice by default", () => {
    __forgetLanguage("he")
    render(<Said />)
    expect(screen.getByText("שלום")).toHaveAttribute("data-dir", "rtl")
  })

  it("under a source, is the source's, whatever the numbers' own choice", () => {
    __forgetLanguage("he")
    render(
      <NumbersLanguageFrom source={{ lang: "en", choose: () => {} }}>
        <Said />
      </NumbersLanguageFrom>,
    )
    expect(screen.getByText("Hello")).toHaveAttribute("data-lang", "en")
  })

  it("under a source, its page reads in the source's direction and its switch changes the source", () => {
    __forgetLanguage("en")
    const choose = vi.fn<(lang: Lang) => void>()
    render(
      <NumbersLanguageFrom source={{ lang: "he", choose }}>
        <NumbersPage title="כותרת">
          <Said />
        </NumbersPage>
      </NumbersLanguageFrom>,
    )
    expect(screen.getByRole("heading", { level: 1, name: "כותרת" }).closest("[dir]")).toHaveAttribute("dir", "rtl")
    fireEvent.click(screen.getByRole("button", { name: "English" }))
    expect(choose).toHaveBeenCalledWith("en")
    expect(screen.getByText("שלום")).toBeInTheDocument()
  })
})
