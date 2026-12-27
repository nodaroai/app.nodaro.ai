import { describe, expect, it } from "vitest"
import { spliceMentionPhrases, spliceText, type Splice } from "../splice-text.js"

/** One splice at a time, from the last to the first, each with a copy of the text. */
const oneByOne = (text: string, splices: readonly Splice[], put: (text: string, splice: Splice) => string) =>
  [...splices].sort((a, b) => b.offset - a.offset).reduce(put, text)

const plain = (text: string, { offset, length, words }: Splice) => text.slice(0, offset) + words + text.slice(offset + length)
const tidied = (text: string, { offset, length, words }: Splice) =>
  text.slice(0, offset).replace(/(?<=\S)[^\S\r\n]{2,}$/, " ") + words + text.slice(offset + length).replace(/^[^\S\r\n]{2,}/, " ")

const PIECES = ["@kira:1", "@noa:2", "@kira:1", " ", "  ", "   ", "\t", "\t ", "\u00a0", "\n", "\r\n", "\n\n", "a", "word", ".", ",", "é", "😀", "{image:1}"]
const MENTION = /@[a-z]+:\d/g

function texts(count: number): string[] {
  let seed = 7
  const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below
  return Array.from({ length: count }, () => Array.from({ length: next(14) }, () => PIECES[next(PIECES.length)]).join(""))
}

describe("all splices of a text at once", () => {
  it("give what one at a time gives, in any order", () => {
    for (const text of texts(20_000)) {
      const splices = [...text.matchAll(MENTION)].map((m, i): Splice => ({ offset: m.index, length: m[0].length, words: i % 3 === 2 ? "Kira" : `the person from reference image ${i}` }))
      expect(spliceText(text, splices), JSON.stringify(text)).toBe(oneByOne(text, splices, plain))
      expect(spliceMentionPhrases(text, splices), JSON.stringify(text)).toBe(oneByOne(text, splices, tidied))
      expect(spliceMentionPhrases(text, [...splices].reverse())).toBe(spliceMentionPhrases(text, splices))
    }
  })

  it("take a prompt of a hundred thousand mentions", () => {
    const text = "@kira:1  ".repeat(100_000)
    const splices = [...text.matchAll(MENTION)].map((m): Splice => ({ offset: m.index, length: m[0].length, words: "Kira" }))
    expect(spliceText(text, splices)).toBe("Kira  ".repeat(100_000))
    expect(spliceMentionPhrases(text, splices)).toBe("Kira ".repeat(100_000))
  })
})
