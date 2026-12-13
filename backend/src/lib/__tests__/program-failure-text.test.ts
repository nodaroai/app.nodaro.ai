/**
 * The JavaScript engine's own error texts ("Cannot read properties of
 * undefined (reading 'x')") never reach a person: `readableFailureText`, the
 * backstop of `userFacingMessage` and of the jobs failure writer, answers one
 * plain sentence for them. Each case below makes the engine throw for real,
 * so a change in the Node version's words fails here first. Sentences written
 * for people, and the failure texts of our own that share a word, are kept.
 */
import { describe, expect, it } from "vitest"
import {
  NETWORK_FAILURE_MESSAGE,
  PROGRAM_FAILURE_MESSAGE,
  isProgramFailureText,
  readableFailureText,
} from "../network-errors.js"
import { isPlatformCapacityOutage, isRetryableFailure } from "../mcp/tools/_job-error.js"
import { failureClassOf } from "../mcp/tools/_failure-class.js"

/** The message the engine throws when `run` runs. */
function thrown(run: () => unknown): string {
  try {
    run()
  } catch (err) {
    return (err as Error).message
  }
  throw new Error("expected the engine to throw")
}

// Values typed loosely on purpose: each line below is the mistake a handler makes.
const nothing: any = undefined
const empty: any = null
const plain: any = {}

const ENGINE_TEXTS: ReadonlyArray<readonly [string, string]> = [
  ["reading a property of undefined", thrown(() => nothing.x)],
  ["reading a property of null", thrown(() => empty.x)],
  ["setting a property of undefined", thrown(() => { nothing.x = 1 })],
  ["setting a property of null", thrown(() => { empty.x = 1 })],
  ["destructuring undefined", thrown(() => (({ a }: { a: unknown }) => a)(nothing))],
  ["destructuring null", thrown(() => (({ a }: { a: unknown }) => a)(empty))],
  ["calling what is not a function", thrown(() => plain.render())],
  ["calling a chained result that is not a function", thrown(() => (() => plain)().render())],
  ["iterating what is not iterable", thrown(() => { for (const item of plain) void item })],
  ["destructuring undefined as a list", thrown(() => { const [first] = nothing; return first })],
  ["iterating undefined", thrown(() => Object.fromEntries(nothing))],
  ["iterating a number", thrown(() => new Set(5 as never))],
  ["constructing what is not a constructor", thrown(() => new plain())],
  ["a name that is not defined", thrown(() => new Function("return notDefinedAnywhere")())],
  ["using a name before its initialization", thrown(() => new Function("x; let x = 1")())],
  ["JSON.parse of the word undefined", thrown(() => JSON.parse("undefined"))],
  ["JSON.parse of nothing", thrown(() => JSON.parse(""))],
  ["JSON.parse of a cut object", thrown(() => JSON.parse("{"))],
  ["JSON.parse of an HTML page", thrown(() => JSON.parse("<html><body>Bad Gateway: upstream</body></html>"))],
  ["JSON.parse with text after the value", thrown(() => JSON.parse('{"a":1}x'))],
  ["JSON.parse of a long text (the source cut, after it)", thrown(() => JSON.parse("x".repeat(500)))],
  ["JSON.parse of a long list (the source cut, before it)", thrown(() => JSON.parse(`[1,${"2,".repeat(100)}]`))],
  ["JSON.parse missing a colon (the engine's words carry one)", thrown(() => JSON.parse('{"a" 1}'))],
  ["an invalid date", thrown(() => new Date(Number.NaN).toISOString())],
  ["a call stack that overflowed", thrown(() => { const deeper = (): number => deeper() + 1; deeper() })],
  ["an invalid array length", thrown(() => new Array(-1))],
]

describe("the engine's own error texts read as one plain sentence", () => {
  it.each(ENGINE_TEXTS)("%s", (_case, text) => {
    expect(isProgramFailureText(text)).toBe(true)
    expect(readableFailureText(text)).toBe(PROGRAM_FAILURE_MESSAGE)
  })

  it.each(ENGINE_TEXTS)("%s, behind a wrapper's prefix, is replaced whole", (_case, text) => {
    for (const wrapped of [`Node execution failed: n1: ${text}`, `TypeError: ${text}`, `Render failed: ${text}`]) {
      expect(isProgramFailureText(wrapped)).toBe(true)
      expect(readableFailureText(wrapped)).toBe(PROGRAM_FAILURE_MESSAGE)
    }
  })

  it("a network failure keeps its own sentence (the network rules come first)", () => {
    expect(readableFailureText("fetch failed")).toBe(NETWORK_FAILURE_MESSAGE)
  })

  it("answers at once on a long message full of colons, dots, quotes and commas (no runaway matching)", () => {
    const long = `${"step: ".repeat(2_000)}${".".repeat(5_000)}${'"a", '.repeat(2_000)} is not a functio`
    const started = performance.now()
    expect(isProgramFailureText(long)).toBe(false)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe("sentences written for people are kept as they are", () => {
  it.each([
    // RangeError / TypeError texts our own code throws, written as sentences (matched by the text, never the class).
    "A pack needs the recording's length (got NaN)",
    "Not a video size: 0×720",
    "no frames to select",
    "frame 2.5 is not a frame number",
    "frame rate 30/0 is not a positive integer fraction",
    "tk.media.withMemorySlot: fn must be a function",
    "mp3 encode: 1:xx is not a time ffmpeg reads",
    "canonicalJson: the value contains itself",
    // Ordinary failure sentences of ours, some sharing the engine's words.
    "No speech detected in the input — nothing to recast.",
    "ffmpeg failed: [in#0 @ 0x7f8] Error opening input: Invalid data found when processing input",
    "ffmpeg failed: Invalid argument",
    "HEADER_VERSIONS_PRODUCTS is not valid JSON.",
    "Suno response is not valid JSON: Bad Gateway",
    "The voice chosen for this node is not defined in your library",
    "The provider's answer could not be read. Please try again.",
    PROGRAM_FAILURE_MESSAGE,
  ])("%s", (text) => {
    expect(isProgramFailureText(text)).toBe(false)
    expect(readableFailureText(text)).toBe(text)
  })
})

describe("PROGRAM_FAILURE_MESSAGE", () => {
  it("is an ordinary failure worth running again for the job tools, and never a credits, quota or capacity problem", () => {
    expect(isRetryableFailure(PROGRAM_FAILURE_MESSAGE)).toBe(true)
    expect(failureClassOf(PROGRAM_FAILURE_MESSAGE)).toBe("provider_error")
    expect(isPlatformCapacityOutage(PROGRAM_FAILURE_MESSAGE)).toBe(false)
  })
})
