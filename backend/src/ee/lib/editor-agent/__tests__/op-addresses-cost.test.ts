// No batch can make the check for addresses in operations slow: every pattern it runs on a string reads in time linear
// in its input, also far past the longest string it reads (a quadratic one takes seconds at these sizes), and a whole
// batch at the walk's limits is refused or passed in well under a second.
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { OPS_WALK_LIMITS, onVideoProblem, opsAddressProblems, stringProblem } from "../op-addresses.js"

const N = 100_000
/** Inputs that make a backtracking pattern go quadratic or worse. */
const PATHOLOGICAL: Record<string, string> = {
  spaces: " ".repeat(N),
  letters: "a".repeat(N),
  "letter, colon": "a:".repeat(N / 2),
  "hex, colon": "f:".repeat(N / 2),
  "double colons": "::".repeat(N / 2),
  "at signs": "a@".repeat(N / 2),
  ampersands: "&a".repeat(N / 2),
  "character references": "&#4".repeat(N / 3),
  percents: "%4".repeat(N / 2),
  "dotted digits": "1.".repeat(N / 2),
  "hex numbers": "0x1 ".repeat(N / 4),
  "dotted words": "a.b ".repeat(N / 4),
  "word slashes": "ab/".repeat(N / 3),
  "spaced slashes": "a / ".repeat(N / 4),
  "number slashes": "1/".repeat(N / 2),
  "u r l": "url ".repeat(N / 4),
  "open brackets": "(".repeat(N),
  "non-ASCII dots": "א.".repeat(N / 2),
  "letters before localhost": `${"a".repeat(N)}localhost`,
  "quotes and closers": "'s'.".repeat(N / 4),
  "function names": "image-set".repeat(N / 9),
  "open functions": "image(".repeat(N / 6),
  "plurals in brackets": "url(s)".repeat(N / 6),
  "scheme names": "https:".repeat(N / 6),
  "spaced scheme names": "http: ".repeat(N / 6),
}
/** Generous for a linear read of 100,000 characters (a few ms), and still far below a quadratic one (seconds). */
const BUDGET_MS = scaledTimeout(400)

const timed = (read: () => unknown): number => {
  const started = performance.now()
  read()
  return performance.now() - started
}

describe("the check for addresses in operations reads in linear time", () => {
  it.each(Object.entries(PATHOLOGICAL))("a string of %s", (_, text) => {
    expect(timed(() => stringProblem(text))).toBeLessThan(BUDGET_MS)
    expect(timed(() => onVideoProblem(text))).toBeLessThan(BUDGET_MS)
  })

  /** A whole batch as large as its limits let it be, of texts that are each read in full. */
  const BATCHES: Record<string, unknown[]> = {
    "different dotted texts": [{ op: "addMarkers", markers: Array.from({ length: OPS_WALK_LIMITS.values - 10 }, (_, i) => `a.${i.toString(36)}1`) }],
    "different Unicode texts": [{ op: "addMarkers", markers: Array.from({ length: OPS_WALK_LIMITS.values - 10 }, (_, i) => `שלום${i.toString(36)}`) }],
    "long dotted texts": [{ op: "addMarkers", markers: Array.from({ length: 64 }, () => "a.b ".repeat(OPS_WALK_LIMITS.stringChars / 4)) }],
    "long media names": [{ op: "addMarkers", markers: Array.from({ length: 64 }, () => "x.mp4 ".repeat(Math.floor(OPS_WALK_LIMITS.stringChars / 6))) }],
    "different dotted keys": [{ op: "addItem", item: Object.fromEntries(Array.from({ length: 120_000 }, (_, i) => [`é.${i}`, 1])) }],
    "different ids": [{ op: "removeItems", ids: Array.from({ length: OPS_WALK_LIMITS.values - 10 }, (_, i) => `id-${i.toString(36)}`) }],
    "every value a problem": [{ op: "addMarkers", markers: Array.from({ length: OPS_WALK_LIMITS.values - 10 }, (_, i) => `a b ${i}`).map((label) => ({ id: label })) }],
    "one value per level": [{ op: "addItem", item: Array.from({ length: OPS_WALK_LIMITS.depth - 2 }).reduce<unknown>((inner) => [inner, "a.b"], "x") }],
  }

  it.each(Object.entries(BATCHES))("a batch of %s, at the limits, in well under a second", (_, ops) => {
    expect(timed(() => opsAddressProblems(ops))).toBeLessThan(scaledTimeout(1_000))
  })
})
