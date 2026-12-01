import { describe, expect, it } from "vitest"
import { isStagingPageOnProduction, siteOf, siteOriginOf } from "../site.js"

describe("siteOf", () => {
  it("names our sites from the Origin, staging and www folded in", () => {
    expect(siteOf("https://tools.nodaro.ai")).toBe("tools.nodaro.ai")
    expect(siteOf("https://next.tools.nodaro.ai")).toBe("tools.nodaro.ai")
    expect(siteOf("https://www.nodaro.ai")).toBe("nodaro.ai")
    expect(siteOf("https://next.www.nodaro.ai")).toBe("nodaro.ai")
    expect(siteOf("https://nodaro.ai")).toBe("nodaro.ai")
    expect(siteOf("https://next.nodaro.ai")).toBe("nodaro.ai")
    expect(siteOf("https://STUDIO.nodaro.ai")).toBe("studio.nodaro.ai")
    expect(siteOf("https://app.nodaro.ai")).toBe("app.nodaro.ai")
  })

  it("is null for anything else", () => {
    for (const origin of [undefined, "", "null", "https://example.com", "https://evil.nodaro.ai", "https://tools.nodaro.ai.evil.com", "not a url"]) {
      expect(siteOf(origin), String(origin)).toBeNull()
    }
  })
})

describe("siteOriginOf and isStagingPageOnProduction", () => {
  it("says whether the page was a staging copy", () => {
    expect(siteOriginOf("https://next.tools.nodaro.ai")).toEqual({ site: "tools.nodaro.ai", staging: true })
    expect(siteOriginOf("https://next.www.nodaro.ai")).toEqual({ site: "nodaro.ai", staging: true })
    expect(siteOriginOf("https://tools.nodaro.ai")).toEqual({ site: "tools.nodaro.ai", staging: false })
    expect(siteOriginOf("https://example.com")).toBeNull()
  })

  it("a staging page is never counted on production, and still counts on staging", () => {
    expect(isStagingPageOnProduction("production", siteOriginOf("https://next.tools.nodaro.ai"))).toBe(true)
    expect(isStagingPageOnProduction("staging", siteOriginOf("https://next.tools.nodaro.ai"))).toBe(false)
    expect(isStagingPageOnProduction("production", siteOriginOf("https://tools.nodaro.ai"))).toBe(false)
    expect(isStagingPageOnProduction("production", null)).toBe(false)
  })
})
