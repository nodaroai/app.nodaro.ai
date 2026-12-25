import { afterEach, describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { LegalLinks } from "@/components/legal/legal-links"
import { SalesTaxNote } from "@/components/sales-tax-note"

const setBrand = (brand?: Record<string, unknown>) => {
  ;(window as unknown as { __NODARO_RUNTIME__?: unknown }).__NODARO_RUNTIME__ = brand ? { surface: { brand } } : undefined
}
afterEach(() => setBrand())

const hrefs = () => screen.queryAllByRole("link").map((a) => a.getAttribute("href"))

describe("LegalLinks", () => {
  it("links the platform's pages by default", () => {
    render(<LegalLinks />)
    expect(hrefs()).toEqual(["https://nodaro.ai/terms", "https://nodaro.ai/privacy", "https://nodaro.ai/refund"])
  })

  it("links none where the deployment named pages and none could be used", () => {
    setBrand({ productName: "Acme", legalLinks: {} })
    render(<LegalLinks />)
    expect(hrefs()).toEqual([])
  })

  it("links only the deployment's own pages where it names any", () => {
    setBrand({ productName: "Acme", legalLinks: { terms: "https://acme.example/terms", refund: "/refund" } })
    render(<LegalLinks />)
    expect(hrefs()).toEqual(["https://acme.example/terms", "/refund"])
  })
})

describe("SalesTaxNote", () => {
  const tax = { label: "VAT", percent: 18 }

  it("says what a price comes to with the tax", () => {
    render(<SalesTaxNote tax={tax} currency="USD" price={59} />)
    expect(screen.getByText("$69.62 including 18% VAT")).toBeTruthy()
  })

  it("without a price, says the tax is added at checkout", () => {
    render(<SalesTaxNote tax={tax} currency="USD" />)
    expect(screen.getByText("Prices do not include 18% VAT, added at checkout.")).toBeTruthy()
  })

  it("shows nothing where no tax is added", () => {
    const { container } = render(<SalesTaxNote tax={undefined} currency="USD" price={59} />)
    expect(container.textContent).toBe("")
  })
})
