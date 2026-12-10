/**
 * The script rule for names. Allowed, as a whole name and within one word:
 *  - one script (plus the characters every script shares: digits, punctuation, marks);
 *  - Japanese as it is written: Han, Hiragana and Katakana, with Latin letters ("AIアシスタント");
 *  - Korean as it is written: Hangul and Han, with Latin letters ("B롤");
 *  - Han with Bopomofo, with Latin letters.
 * These are Unicode UTS #39's "Highly Restrictive" combinations: their scripts are written
 * together in ordinary names, and the reserved names of those languages are compared whole.
 * Allowed only BETWEEN words: Latin beside ONE other script that cannot spell Latin words
 * (Hebrew, Arabic, Thai, Devanagari…), with no one-letter word of that script.
 */
import { describe, expect, it } from "vitest"
import { outsideNameProblem } from "../builtin-agent-names.js"
import { KNOWN_SCRIPTS, LOOKALIKE_SCRIPTS, OTHER_SCRIPT, mixesScriptSet, mixesScripts, scriptsOf, splicesScripts } from "../name-scripts.js"
import { REAL_NAMES } from "./real-names.js"

describe("the scripts a name is written in", () => {
  it("every letter and digit of Unicode, as this runtime knows it, is in a listed script or shared by all (Common, Inherited)", () => {
    const listed = new RegExp(`[${KNOWN_SCRIPTS.map(([name]) => `\\p{Script=${name}}`).join("")}\\p{Script=Common}\\p{Script=Inherited}]`, "u")
    const missing: string[] = []
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue
      const char = String.fromCodePoint(cp)
      if (/[\p{L}\p{N}]/u.test(char) && !listed.test(char)) missing.push(cp.toString(16))
    }
    expect(missing).toEqual([])
    expect(KNOWN_SCRIPTS.length).toBeGreaterThan(150)
  })

  it("reads letters on the folded form: full-width and mathematical letters are Latin", () => {
    expect([...scriptsOf("Ｎｏｄａ \u{1D40D}")]).toEqual(["Latin"])
    expect(scriptsOf("123 _-!")).toEqual(new Set())
  })

  it("a letter of a script the list does not name counts as a script of its own, so it never passes beside Latin", () => {
    // As a runtime with a newer Unicode than the list reads a letter of a script added since.
    expect(mixesScriptSet(new Set(["Latin", OTHER_SCRIPT]))).toBe(true)
    expect(mixesScriptSet(new Set(["Han", "Katakana", OTHER_SCRIPT]))).toBe(true)
    expect(mixesScriptSet(new Set([OTHER_SCRIPT]))).toBe(false)
    expect(mixesScriptSet(new Set(["Latin", "Han", "Hiragana", "Katakana"]))).toBe(false)
  })
})

describe("a name in one script", () => {
  it("passes, and so do Japanese and Korean as they are written, with Han and Latin letters", () => {
    for (const name of ["Researcher", "Иван", "Νίκος", "דנה", "さくら", "ガイド", "田中", "AIアシスタント", "山田 花子", "B ロール", "민준", "B롤", "AI 도우미", "漢字 한글", "ㄅㄆ 漢 B"]) {
      expect(mixesScripts(name), name).toBe(false)
    }
  })

  it("a name mixing scripts beyond those is refused, whatever it spells", () => {
    for (const name of ["Rеsearcher", "Bot Иван", "μTrim", "Νοdaro Helper", "Ꭺlex", "ꓠina", "Ⲛora", "Hօpe", "Иван 田中", "さくら 민준", "עוזר AI مساعد", "עוזר Иван"]) {
      expect(mixesScripts(name), name).toBe(true)
    }
    expect(outsideNameProblem("Rеsearcher")).toBe("mixed_scripts")
  })

  it("Latin may stand beside one other script that cannot spell Latin words, between words", () => {
    for (const name of ["עוזר AI", "דנה Cohen", "מיכל Video Pro", "مساعد AI", "ผู้ช่วย AI", "सहायक AI"]) expect(mixesScripts(name), name).toBe(false)
  })

  it("never inside a word: a run between spaces, punctuation-joined runs included, is one word of one script", () => {
    for (const name of ["N\u05D5daro", "N-\u05D5-daro", "N_\u05D5_daro", "N\u00B7\u05D5\u00B7daro", "N'\u05D5'daro", "Nodar\u05E1", "D\u05D5rector", "Co\u05D5or", "Co\u0627or", "N\u0966daro", "Nodar\u0665", "Help\u05E1r AI", "עוזרAI", "עוזר-AI"]) {
      expect(mixesScripts(name), name).toBe(true)
      expect(splicesScripts(name), name).toBe(true)
    }
  })

  it("never a one-letter word of the other script beside Latin words", () => {
    for (const name of ["N \u05D5 daro", "Director \u05E1", "\u05D0 Helper", "Sound \u0665"]) {
      expect(mixesScripts(name), name).toBe(true)
      expect(splicesScripts(name), name).toBe(true)
    }
  })

  it("the scripts refused beside Latin are read off the look-alike table: those with look-alikes for enough Latin letters to spell words", () => {
    expect([...LOOKALIKE_SCRIPTS].sort()).toEqual(["Armenian", "Cherokee", "Coptic", "Cyrillic", "Greek", "Lisu"])
  })

  it("real names in the editor's languages pass every name rule", () => {
    for (const name of REAL_NAMES) expect(outsideNameProblem(name), name).toBeNull()
  })
})
