// No one string can make the allowlist slow: a string longer than it reads is withheld unread, and every pattern it
// runs reads in time linear in its input, also far past that length (a quadratic one takes seconds at these sizes).
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { AGENT_LEAF_MAX_CHARS, mayStay, passesPatterns } from "../address-allowlist.js"

const N = 100_000
/** Inputs that make a backtracking pattern go quadratic or worse. */
const PATHOLOGICAL: Record<string, string> = {
  spaces: " ".repeat(N),
  "open brackets": "[".repeat(N),
  "bracket, space, dot": "[ .".repeat(N / 3),
  "bracket-dot runs": "[ ( { . dot ".repeat(N / 12),
  hex: "a1".repeat(N / 2),
  base64: "Ab3_".repeat(N / 4),
  "base64 with dots": "Ab3_Cd5-.".repeat(N / 9),
  letters: "a".repeat(N),
  "letter, colon": "a:".repeat(N / 2),
  "hex, colon": "f:".repeat(N / 2),
  "at signs": "a@".repeat(N / 2),
  ampersands: "&a".repeat(N / 2),
  percents: "%4".repeat(N / 2),
  "spaces then a dot": `a${" ".repeat(N)}.`,
  "dotted digits": "1.".repeat(N / 2),
  "non-ASCII dots": "א.".repeat(N / 2),
  "spaced full stops": "a . ".repeat(N / 4),
  "spoken dots": "a dot ".repeat(N / 6),
  "angle and bar brackets": "<|.".repeat(N / 3),
  "word slashes": "ab/".repeat(N / 3),
  "letters before localhost": `${"a".repeat(N)}localhost`,
  "a long run of marks on a letter": `a${"\u05C5".repeat(N)}`,
  "letters and marks": "a\u05C5".repeat(N / 2),
  "a bullet, then marks": `a•${"\u0301".repeat(N)}`,
  "bullets": "a•".repeat(N / 2),
}
/** Generous for a linear read of 100,000 characters (a few ms), and still far below a quadratic one (seconds). */
const BUDGET_MS = scaledTimeout(400)

const timed = (read: () => unknown): number => {
  const started = performance.now()
  read()
  return performance.now() - started
}

describe("what the allowlist costs on any one string", () => {
  it.each(Object.entries(PATHOLOGICAL))("%s: withheld unread past the length it reads, and its patterns read it in linear time", (_, text) => {
    expect(text.length).toBeGreaterThan(AGENT_LEAF_MAX_CHARS)
    expect(timed(() => expect(mayStay(text)).toBe(false))).toBeLessThan(scaledTimeout(5))
    expect(timed(() => passesPatterns(text))).toBeLessThan(BUDGET_MS)
    // At the longest length it does read, the whole check (the editor's own web-address reader included) is quick too.
    const longest = text.slice(0, AGENT_LEAF_MAX_CHARS)
    expect(timed(() => mayStay(longest))).toBeLessThan(scaledTimeout(100))
  })
})
