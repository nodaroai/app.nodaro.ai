// @vitest-environment node
import { describe, expect, it } from "vitest"
import { sourceNameIn, sourceWords } from "../source-names"

describe("a source's name", () => {
  it("is the journey screens' own in English, and its own in Hebrew", () => {
    expect(sourceWords("organic-search:google")).toEqual({ en: "Google search", he: "חיפוש בגוגל" })
    expect(sourceWords("paid-social:facebook").he).toBe("פרסום בפייסבוק")
    // A name in other letters is kept apart from the Hebrew before it.
    expect(sourceWords("organic-search:example.com").he).toBe("חיפוש ב\u05BEexample.com")
    expect(sourceWords("paid-other:partner").he).toBe("פרסום ב\u05BEpartner")
    expect(sourceNameIn("direct", "he")).toBe("כניסה ישירה")
    expect(sourceNameIn("unknown", "he")).toBe("לא ידוע (לפני המעקב)")
  })

  it("is the tag itself where a tag is called what every object has", () => {
    for (const tag of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      for (const channel of ["paid-social", "organic-search", "referral"]) {
        const words = sourceWords(`${channel}:${tag}`)
        expect(`${words.en} ${words.he}`, tag).not.toMatch(/function|native code|\[object/)
        expect(words.he, tag).toContain(tag)
      }
      expect(sourceWords(tag).he).toBe(tag)
    }
  })

  it("says that a tag is hidden, and which of them", () => {
    expect(sourceWords("paid-social:other-3f2a1c")).toEqual({ en: "Paid social, hidden tag 3f2a1c", he: "פרסום ברשתות חברתיות, תג מוסתר 3f2a1c" })
    expect(sourceWords("email:other").en).toBe("Email, hidden tag")
    // A tag somebody really named so is said as it is.
    expect(sourceWords("email:others").en).not.toContain("hidden")
  })
})
