// @test-watches backend/src/ee/lib/editor-agent/shown-text.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { BLANK_LETTER_CLASS, IGNORABLE_CLASS, MARKS_PER_CHARACTER_MAX, NOT_PRINTABLE_CLASS, shownText } from "../shown-text"

/**
 * The panel cleans every text an agent or its app has it show again, with the
 * server's own character classes: nothing invisible, nothing that turns the
 * text around, no letter drawn as nothing, no pile of marks, cut by whole
 * characters.
 */
const SERVER = readFileSync(join(import.meta.dirname, "../../../../../../../backend/src/ee/lib/editor-agent/shown-text.ts"), "utf8")

describe("the panel's cleaning of shown text", () => {
  it("uses the server's character classes", () => {
    expect(SERVER).toContain(`const IGNORABLE = /${IGNORABLE_CLASS}/gu`)
    expect(SERVER).toContain(`const NOT_PRINTABLE = /${NOT_PRINTABLE_CLASS}+/gu`)
    expect(SERVER).toContain(`const BLANK_LETTER = /${BLANK_LETTER_CLASS}/u`)
    expect(SERVER).toContain(`export const MARKS_PER_CHARACTER_MAX = ${MARKS_PER_CHARACTER_MAX}`)
  })

  it("drops what is never drawn and what turns the text around", () => {
    expect(shownText("Tri​m‮ the ⁦start⁩️", 80)).toBe("Trim the start")
  })

  it("drops the letters drawn as nothing", () => {
    expect(shownText("Reㅤsearch⠀er ᅟᅠﾠ", 80)).toBe("Researcher")
  })

  it("turns controls and line separators into one space", () => {
    expect(shownText("Cut\u0007the\nsilence now please!", 80)).toBe("Cut the silence now please !")
  })

  it("keeps at most four combining marks on one character", () => {
    const pile = `a${"́".repeat(12)}b`
    expect(shownText(pile, 80)).toBe(`a${"́".repeat(4)}b`)
    // Pointed Hebrew keeps its marks.
    expect(shownText("שָׁלוֹם", 80)).toBe("שָׁלוֹם")
  })

  it("cuts by whole characters, and leaves nothing as none", () => {
    expect(Array.from(shownText("😀".repeat(30), 24)!)).toHaveLength(24)
    expect(shownText("​⠀ ‮", 80)).toBeNull()
    expect(shownText(42, 80)).toBeNull()
  })

  it("leaves ordinary text in every language as it is", () => {
    for (const text of ["Researcher", "עוזר AI", "AIアシスタント", "B롤", "Cut 2 s of silence at the start", "Trimmed intro.mov"]) expect(shownText(text, 120)).toBe(text)
  })
})
