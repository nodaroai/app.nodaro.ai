// The look-alike skeleton a reserved name or id is compared on: every listed look-alike of a reserved name is caught, and real names are not taken for reserved ones.
import { describe, expect, it } from "vitest"
import { BUILTIN_AGENT_IDS, BUILTIN_AGENT_NAMES, PLATFORM_NAMES, isReservedAgentId, isReservedName } from "../builtin-agent-names.js"
import { LATIN_LOOKALIKES, skeleton } from "../confusables.js"
import { REAL_NAMES } from "./real-names.js"

/** The reserved names written in Latin letters: the ones a look-alike of another script can imitate. */
const LATIN_RESERVED = [...new Set([...Object.values(BUILTIN_AGENT_NAMES).flatMap((names) => Object.values(names)), ...PLATFORM_NAMES])].filter((name) =>
  /^[A-Za-z][A-Za-z -]*$/.test(name),
)

/** The look-alikes the table reads as each Latin letter. */
const LOOKALIKES_OF = new Map<string, string[]>()
for (const [char, letter] of LATIN_LOOKALIKES) LOOKALIKES_OF.set(letter, [...(LOOKALIKES_OF.get(letter) ?? []), char])

describe("the look-alike table", () => {
  it("reads each character as one lower-case Latin letter, and lists no plain Latin letter", () => {
    for (const [char, letter] of LATIN_LOOKALIKES) {
      expect(letter, char).toMatch(/^[a-z]$/)
      expect(char, letter).not.toMatch(/^[A-Za-z]$/)
    }
    expect(LATIN_LOOKALIKES.size).toBeGreaterThan(200)
  })

  it("keeps a capital and its small letter apart when they look like two letters", () => {
    expect(skeleton("Η")).toBe("h")
    expect(skeleton("η")).toBe("n")
    expect(skeleton("Ν")).toBe("n")
    expect(skeleton("ν")).toBe("v")
    expect(skeleton("Μ")).toBe("m")
    expect(skeleton("μ")).toBe("u")
  })

  it("reads digits that stand for letters, the bar, and i and l as one", () => {
    expect(skeleton("N0DAR0")).toBe("nodaro")
    expect(skeleton("D1rector")).toBe(skeleton("Director"))
    expect(skeleton("Dlrector")).toBe(skeleton("Director"))
    expect(skeleton("B-ro|l")).toBe(skeleton("B-roll"))
    expect(skeleton("B-rolI")).toBe(skeleton("B-roll"))
    expect(skeleton("Cutt3r")).toBe(skeleton("Cutter"))
    expect(skeleton("A55istant")).toBe(skeleton("Assistant"))
  })

  it("reads the Hebrew letters that look like Latin ones, and the Arabic-Indic and Devanagari digits as their digits", () => {
    expect(skeleton("\u05D5")).toBe("l")
    expect(skeleton("\u05DF")).toBe("l")
    expect(skeleton("\u05E1")).toBe("o")
    expect(skeleton("\u05D0")).toBe("x")
    expect(skeleton("\u05D9")).toBe("l")
    expect(skeleton("Nodar\u05E1")).toBe("nodaro")
    for (const [zero, one, three, five] of [
      ["\u0660", "\u0661", "\u0663", "\u0665"],
      ["\u06F0", "\u06F1", "\u06F3", "\u06F5"],
      ["\u0966", "\u0967", "\u0969", "\u096B"],
    ]) {
      expect(skeleton(`N${zero}DAR${zero}`)).toBe("nodaro")
      expect(skeleton(`D${one}rector`)).toBe(skeleton("Director"))
      expect(skeleton(`Cutt${three}r`)).toBe(skeleton("Cutter"))
      expect(skeleton(`A${five}${five}istant`)).toBe(skeleton("Assistant"))
    }
  })
})

describe("look-alikes of the reserved names", () => {
  it("every reserved name in Latin letters, with any one letter swapped for any of its look-alikes, is reserved", () => {
    let tried = 0
    for (const name of LATIN_RESERVED) {
      for (const [i, char] of Array.from(name).entries()) {
        for (const lookalike of LOOKALIKES_OF.get(char.toLowerCase()) ?? []) {
          const chars = Array.from(name)
          const swapped = [...chars.slice(0, i), lookalike, ...chars.slice(i + 1)].join("")
          expect(isReservedName(swapped), `${name} as ${swapped}`).toBe(true)
          tried++
        }
      }
    }
    expect(tried).toBeGreaterThan(1000)
  })

  it("every reserved name written wholly in look-alikes of one alphabet is reserved", () => {
    for (const name of LATIN_RESERVED) {
      for (const pick of [0, 1, 2]) {
        const swapped = Array.from(name, (char) => {
          const options = LOOKALIKES_OF.get(char.toLowerCase())
          return options && options.length > 0 ? options[pick % options.length] : char
        }).join("")
        expect(isReservedName(swapped), `${name} as ${swapped}`).toBe(true)
      }
    }
  })

  it("every built-in id, with a letter swapped for a digit that stands for it, is reserved as an id", () => {
    for (const id of BUILTIN_AGENT_IDS) {
      for (const [from, to] of [
        ["o", "0"],
        ["l", "1"],
        ["i", "1"],
        ["e", "3"],
        ["s", "5"],
      ] as const) {
        if (id.includes(from)) expect(isReservedAgentId(id.replace(from, to)), `${id} with ${to}`).toBe(true)
      }
    }
  })
})

describe("real names", () => {
  it("are not taken for reserved ones by their skeleton", () => {
    for (const name of REAL_NAMES) expect(isReservedName(name), name).toBe(false)
  })
})
