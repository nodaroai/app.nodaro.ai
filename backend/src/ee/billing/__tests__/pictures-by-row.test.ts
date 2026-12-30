// @test-units-by-name it names no node unit
/**
 * What the rows of an image node's lists mention is read within fixed limits, set
 * before the reading: a text that many rows share is scanned once, and a run past
 * a limit counts as the one with the most pictures, never as fewer.
 */
import { picturesByRow, wiredImageCount } from "@nodaro/render-rules"
import { afterEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const kira = {
  id: "kira", type: "character",
  data: { characterName: "Kira", sourceImageUrl: "https://cdn.example/kira.png", expressions: Array.from({ length: 300 }, (_, i) => ({ name: `look${i}`, url: `https://cdn.example/${i}.png` })) },
}
const list = { id: "l", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: [["a fox"], ["a hare"]] } }
const image = { id: "v", type: "generate-image", data: { provider: "flux-2-pro" } }
const edges = [
  { source: "kira", target: "v", sourceHandle: "characterRef", targetHandle: "assets" },
  { source: "l", target: "v", sourceHandle: "p", targetHandle: "prompt" },
]
/** The rows, read as the counter reads them: `promptOn` gives the prompt of each. */
const reading = (promptOn: (row: number) => string) =>
  picturesByRow(image, { nodes: [kira, list, image], edges, itemsOnWire: () => 1 }, (wire, row) => (wire.source === "l" ? promptOn(row) : undefined))!

const ROWS = 5_000
/** How many characters are searched for mentions while `read` runs, and how long it takes. */
function costOf(read: () => void): { readonly scanned: number; readonly ms: number } {
  let scanned = 0
  const { matchAll } = String.prototype
  vi.spyOn(String.prototype, "matchAll").mockImplementation(function (this: string, pattern) {
    scanned += this.length
    return matchAll.call(this, pattern as RegExp)
  })
  const start = performance.now()
  read()
  return { scanned, ms: performance.now() - start }
}
const LIMIT_MS = scaledTimeout(1_000)

describe("the rows of an image node are read within limits", () => {
  afterEach(() => { vi.restoreAllMocks() })

  it("a long text that every row shares is scanned once", () => {
    const shared = `@kira:1:look1 ${"a quiet street, ".repeat(31_250)}`
    const { alike, rowOf } = reading(() => shared)
    const { scanned, ms } = costOf(() => { for (let row = 0; row < ROWS; row++) alike(row) })
    expect(scanned).toBeGreaterThanOrEqual(shared.length)
    expect(scanned).toBeLessThan(4 * shared.length)
    expect(ms).toBeLessThan(LIMIT_MS)
    expect(rowOf(ROWS - 1)).toBe(ROWS - 1)
  })

  it("so are its mentions, however many it has", () => {
    const shared = Array.from({ length: 40_000 }, (_, i) => `@kira:1:look${i}`).join(" ")
    const both = [shared, `${shared}.`]
    const { alike } = reading((row) => both[row % 2]!)
    expect(costOf(() => { for (let row = 0; row < ROWS; row++) alike(row) }).ms).toBeLessThan(LIMIT_MS)
  })

  it("texts that are all different are scanned up to a limit, and a run past it counts as the one with the most", () => {
    const long = "a quiet street, ".repeat(6_250)
    const { alike, rowOf } = reading((row) => `${long} ${row}`)
    const { scanned } = costOf(() => { for (let row = 0; row < ROWS; row++) alike(row) })
    expect(scanned).toBeLessThan(6_000_000)
    expect(rowOf(0)).toBe(0)
    expect(alike(ROWS - 1)).toBe("")
    expect(rowOf(ROWS - 1)).toBeUndefined()
  })

  it("no text is scanned once as many prompts as may be are counted", () => {
    const { alike, rowOf } = reading((row) => (row < 250 ? Array.from({ length: row + 1 }, (_, i) => `@kira:1:look${i}`).join(" ") : `${"a quiet street, ".repeat(100)} ${row}`))
    for (let row = 0; row < 250; row++) alike(row)
    expect(costOf(() => { for (let row = 250; row < ROWS; row++) alike(row) }).scanned).toBe(0)
    expect(rowOf(199)).toBe(199)
    expect(rowOf(249)).toBeUndefined()
  })
})

it("a picture is found behind any chain of steps, one of thousands or a ring", () => {
  const LONG = 20_000
  const steps = Array.from({ length: LONG }, (_, i) => ({ id: `s${i}`, type: i % 2 ? "router" : "merge-lists", data: {} }))
  const chain = steps.slice(1).map(({ id }, i) => ({ source: `s${i}`, target: id, sourceHandle: null, targetHandle: "in" }))
  const intoPrompt = { source: `s${LONG - 1}`, target: "v", sourceHandle: null, targetHandle: "prompt" }
  const countOf = (nodes: Parameters<typeof wiredImageCount>[1]["nodes"], edges: Parameters<typeof wiredImageCount>[1]["edges"]) => wiredImageCount(image, { nodes: [...nodes, ...steps, image], edges: [...edges, ...chain, intoPrompt], itemsOnWire: () => 1 })
  const picture = { id: "u", type: "upload-image", data: { url: "https://cdn.example/u.png" } }
  expect(countOf([picture], [{ source: "u", target: "s0", sourceHandle: "image", targetHandle: "in" }])).toBe(1)
  expect(countOf([], [{ source: `s${LONG - 1}`, target: "s0", sourceHandle: null, targetHandle: "in" }])).toBe(0)
})

it("many wires behind one long chain of Teleports, or behind a ring, walk it once", () => {
  const LONG = 2_000
  const pairs = Array.from({ length: LONG }, (_, i) => ({ id: `t${i}`, type: i % 2 ? "teleport-receive" : "teleport-send", data: { skipped: true } }))
  const chain = pairs.slice(1).map(({ id }, i) => ({ source: `t${i}`, target: id, sourceHandle: "out", targetHandle: "in" }))
  const wires = Array.from({ length: LONG }, () => ({ source: `t${LONG - 1}`, target: "v", sourceHandle: "out", targetHandle: "prompt" }))
  const picture = { id: "u", type: "upload-image", data: { url: "https://cdn.example/u.png" } }
  const start = performance.now()
  const countOf = (into: { source: string; sourceHandle: string }) => wiredImageCount(image, { nodes: [picture, ...pairs, image], edges: [{ ...into, target: "t0", targetHandle: "in" }, ...chain, ...wires], itemsOnWire: () => 1 })
  expect(countOf({ source: "u", sourceHandle: "image" })).toBe(LONG)
  expect(countOf({ source: `t${LONG - 1}`, sourceHandle: "out" })).toBe(0)
  expect(performance.now() - start).toBeLessThan(LIMIT_MS)
})

it("each step of a long chain wired to the image as well: the chain is walked once for all of them, from either end", () => {
  const LONG = 5_000
  const steps = Array.from({ length: LONG }, (_, i) => ({ id: `s${i}`, type: "router", data: {} }))
  const chain = steps.slice(1).map(({ id }, i) => ({ source: `s${i}`, target: id, sourceHandle: "out", targetHandle: "in" }))
  const wires = steps.map(({ id }) => ({ source: id, target: "v", sourceHandle: "out", targetHandle: "prompt" }))
  const picture = { id: "u", type: "upload-image", data: { url: "https://cdn.example/u.png" } }
  const start = performance.now()
  for (const drawn of [wires, [...wires].reverse()]) for (const source of ["u", "none"]) {
    const nodes = [picture, ...steps, image]
    expect(wiredImageCount(image, { nodes, edges: [{ source, target: "s0", sourceHandle: "image", targetHandle: "in" }, ...chain, ...drawn], itemsOnWire: () => 1 })).toBe(source === "u" ? LONG : 0)
  }
  expect(performance.now() - start).toBeLessThan(LIMIT_MS)
})
