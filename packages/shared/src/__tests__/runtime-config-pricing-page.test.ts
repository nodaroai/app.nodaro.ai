import { describe, expect, it } from "vitest"
import { isContactEmail, parseRuntimeConfig } from "../entries/runtime-config.js"

const surface = (over: Record<string, unknown>) => parseRuntimeConfig({ surface: over }).surface!

describe("the pricing page's deployment settings", () => {
  it("carries an address to write to, and nothing that is not one", () => {
    expect(surface({ brand: { productName: "Acme", contactEmail: "help@acme.example" } }).brand.contactEmail).toBe("help@acme.example")
    for (const contactEmail of ["", "help", "a@b", "a b@acme.example", "help@acme.example?bcc=x@evil.example", "<b>@acme.example", 7, null]) {
      expect(isContactEmail(contactEmail)).toBe(false)
      expect(surface({ brand: { productName: "Acme", contactEmail } }).brand).not.toHaveProperty("contactEmail")
    }
  })

  it("opens the pricing page only on a plain true", () => {
    expect(surface({ billing: { publicPricing: true } }).billing.publicPricing).toBe(true)
    for (const publicPricing of [undefined, false, "true", 1]) {
      expect(surface({ billing: { publicPricing } }).billing).not.toHaveProperty("publicPricing")
    }
  })
})
