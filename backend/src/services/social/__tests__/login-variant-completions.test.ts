import { describe, it, expect } from "vitest"
import { PROVIDERS } from "../providers/registry.js"
import { loginVariantCompletion } from "../login-variant-completions.js"

/**
 * A provider's login variant is only half declared in the provider: what the
 * callback does with its tokens is registered in login-variant-completions.ts.
 * A variant without one would send people through Meta's dialog to an
 * "Unknown login." page.
 */
describe("login variant completions", () => {
  it("every login variant a provider declares has a completion", () => {
    const declared = Object.values(PROVIDERS).flatMap((p) => Object.keys(p.loginVariants ?? {}).map((v) => [p.id, v] as const))
    expect(declared.length).toBeGreaterThan(0)
    const missing = declared.filter(([p, v]) => loginVariantCompletion(p, v) === undefined).map(([p, v]) => `${p}:${v}`)
    expect(missing).toEqual([])
  })

  it("answers nothing for an undeclared variant or an inherited key", () => {
    expect(loginVariantCompletion("instagram-standalone", "groups")).toBeUndefined()
    expect(loginVariantCompletion("constructor", "")).toBeUndefined()
  })
})
