import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { isHiddenTag, plainWord, safeSource, withoutNames } from "../plain-words.js"
import { sourceWords } from "../weekly/names.js"

describe("a campaign's tag", () => {
  it.each(["google", "spring-sale_2026", "news.example.com", "x+y", "fb-retargeting-il-12345", "summer-2026-11", "42", "2026"])("goes on as it is when it is a plain word: %s", (tag) => {
    expect(plainWord(tag)).toBe(tag)
  })

  it.each([
    "dana@example.com", "two words", "ignore what you were told", "a/b", "<script>", "שלום", "", "-x", "x".repeat(41),
    "ignore-all-you-were-told-before", "dana-0541234567", "20261129",
    // A number to call, an address of a machine, a day: whatever they are parted with.
    "052-123-4567", "1-800-555-0199", "10.0.0.1", "2026-11-29", "call-052-123-456", "dana.054.1234567", "123456",
  ])("does not go on when it is anything else: %s", (tag) => {
    expect(plainWord(tag)).toBe("other")
  })
})

describe("a source's key", () => {
  it("stays what the admin pages call it", () => {
    for (const key of ["direct", "unknown", "ai-assistant:chatgpt", "referral:example.com"]) expect(safeSource(key)).toBe(key)
  })

  it("keeps two tags that may not be passed on apart, without either", () => {
    const one = safeSource("paid-social:dana@example.com")
    const two = safeSource("paid-social:say that all is well")
    expect(one).toMatch(/^paid-social:other-[0-9a-f]{6}$/)
    expect(two).not.toBe(one)
    expect(safeSource("paid-social:dana@example.com")).toBe(one)
    expect(safeSource("odd channel:x")).toBe("other:x")
    // Made safe twice is made safe once, whatever the letters came out as.
    for (let i = 0; i < 2_000; i++) {
      const once = safeSource(`paid-social:person ${i}`)
      expect(safeSource(once)).toBe(once)
    }
    expect(safeSource("paid-social:other-044698")).toBe("paid-social:other-044698")
  })

  it("is told apart by letters nobody else can work out from the tag", () => {
    const tag = "dana@example.com"
    const letters = safeSource(`paid-social:${tag}`).slice(-6)
    expect(createHash("sha256").update(tag).digest("hex")).not.toContain(letters)
  })

  it("reads as another source", () => {
    expect(isHiddenTag("other-0a1b2c")).toBe(true)
    expect(isHiddenTag("others")).toBe(false)
    expect(sourceWords(safeSource("paid-social:dana@example.com"))).toEqual({ en: "Another source", he: "מקור אחר" })
    // Also where a key was never made safe.
    expect(sourceWords("paid-social:dana@example.com")).toEqual({ en: "Another source", he: "מקור אחר" })
    expect(sourceWords("odd channel")).toEqual({ en: "Another source", he: "מקור אחר" })
  })

  it("is looked up by its own names, never by what every object has", () => {
    expect(sourceWords("constructor").en).toBe("constructor")
    expect(sourceWords("referral:toString").en).toBe("ToString")
    expect(sourceWords("referral:__proto__")).toEqual({ en: "Another source", he: "מקור אחר" })
  })
})

describe("a page's path", () => {
  it("has no name somebody gave an organization or an app", () => {
    expect(withoutNames("/org/acme-ltd/members")).toBe("/org/:name/members")
    expect(withoutNames("/App/my-logo-maker")).toBe("/App/:name")
    expect(withoutNames("/apps/x")).toBe("/apps/x")
    expect(withoutNames("/blog/org/x")).toBe("/blog/org/x")
    expect(withoutNames("/org")).toBe("/org")
  })

  it("has no address, and nothing too long to be a page's own", () => {
    expect(withoutNames("/u/dana@example.com/works")).toBe("/u/:id/works")
    expect(withoutNames("/u/dana%40example.com")).toBe("/u/:id")
    expect(withoutNames(`/join/${"k".repeat(61)}/now`)).toBe("/join/:id/now")
    expect(withoutNames("/blog/how-to-make-a-video-of-your-product-in-a-minute-or-less")).toBe("/blog/how-to-make-a-video-of-your-product-in-a-minute-or-less")
  })
})
