/**
 * What a list step hands on, counted before the run (`listStepRows`), held to
 * what the executors make of a list of every length it may have (`runSelector`):
 * equal where the length is known, never below it where only the most is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { runSelector, selectListItems, type SelectorConfig, type SelectorFields } from "@nodaro/shared/workflow"

import { listStepRows } from "../../../../../packages/render-rules/src/list-step-rows.js"
import { isCapped, isOpen, picked, pricedCount, rowCount, type Rows } from "../../../../../packages/render-rules/src/video-start-rows.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { seeded } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"

const LONGEST = 200
const itemsOf = (count: number) => Array.from({ length: count }, (_, i) => `item ${i}`)
/** An item the run makes. Of one that is words nothing says whether it is a list of its own. */
const MADE = "https://cdn.example.com/made.png"
const LISTS = itemsOf(LONGEST + 1).map((_, count) => itemsOf(count))
const both = (rows: Rows, config: SelectorConfig) => ["picked", "rest"].map((pip) => listStepRows({ type: "selector", data: { config } }, pip, [rows])) as [Rows, Rows]
const madeOf = (count: number, config: SelectorConfig) => {
  const { picked, rest } = runSelector(LISTS[count]!, config)
  return [picked.length, rest.length] as const
}
/** The most a list of 1 to `most` items leaves on each of the two outputs. */
const mostMadeUpTo = (most: number, config: SelectorConfig) => {
  const made = LISTS.slice(1, most + 1).map((_, i) => madeOf(i + 1, config))
  return [0, 1].map((pip) => Math.max(...made.map((counts) => counts[pip]!)))
}
/** A list of 1 to `most` items, which the run says. */
const upTo = (most: number): Rows => ({ count: 1, item: MADE, open: true, priced: most, capped: true })
const list = (listExpression: string): SelectorConfig => ({ mode: "list", listExpression })

const random = seeded(7)
const oneOf = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
const place = () => 1 + Math.floor(random() ** 2 * (LONGEST + 20))
const token = () => oneOf([() => `${place()}`, () => `${place()}`, () => "last", () => `last-${place()}`])()
const step = () => oneOf([1, 1, 1, -1, 2, -2, 3, 7, -7])
const term = () => (random() < 0.4 ? token() : `${token()}..${token()}${random() < 0.5 ? "" : `:${step()}`}`)
const RANDOM: readonly SelectorConfig[] = [
  ...itemsOf(60).map((): SelectorConfig => ({ mode: "range", rangeFrom: token(), rangeTo: token(), rangeStep: step() })),
  ...itemsOf(140).map(() => list(itemsOf(1 + Math.floor(random() * 5)).map(term).join(","))),
]
const NAMED: readonly SelectorConfig[] = [
  { mode: "range", rangeFrom: "last-99", rangeTo: "50" }, list("last-99..50"), list("last-9..last-7,5..7"), list("last,last-2,3,5"), list("1..51,1..51"), list("not a place"), list(""), list("5..3"),
  { mode: "random", randomCount: 3 }, { mode: "random", randomCount: 2.5 }, { mode: "random", randomCount: -1 }, { mode: "modulo", moduloDivisor: "7" }, { mode: "item", itemIndex: "last-3" },
]
const CONFIGS = [...NAMED, ...RANDOM]

// An expression that is none is read as every item, with a warning.
beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

describe("the items a selector picks of a list, and the rest", () => {
  it("are as many as the run makes, of a list of a known length", () => {
    const apart: string[] = []
    for (const config of CONFIGS) for (let count = 0; count <= LONGEST; count++) {
      const made = madeOf(count, config).join()
      for (const rows of [LISTS[count]!, { count, item: MADE }]) {
        const outputs = both(rows, config)
        if (outputs.some(isOpen) || outputs.map(rowCount).join() !== made) apart.push(`${JSON.stringify(config)} of ${count}: ${outputs.map(rowCount)} counted, ${made} made`)
      }
    }
    expect(apart.slice(0, 20)).toEqual([])
  })

  it("are priced at no fewer than the run makes, of a list of any length up to the most", () => {
    const below: string[] = []
    let atTheMost = 0
    for (const config of CONFIGS) for (const most of [2, 5, 10, 50, 99, 150, LONGEST]) {
      const [priced, made] = [both(upTo(most), config).map(pricedCount), mostMadeUpTo(most, config)]
      if (priced.some((count, pip) => count < made[pip]! || count > most)) below.push(`${JSON.stringify(config)} of up to ${most}: ${priced} priced, ${made} made at the most`)
      atTheMost += priced.filter((count, pip) => count === Math.max(1, made[pip]!)).length
    }
    expect(below.slice(0, 20)).toEqual([])
    // An expression that names a place twice at one length and not at another is priced above it.
    expect(atTheMost).toBeGreaterThan(0.5 * 2 * 7 * CONFIGS.length)
  })

  it.each<[string, SelectorConfig, number, readonly [number, number]]>([
    ["places counted from the end, of which a shorter list has more", { mode: "range", rangeFrom: "last-99", rangeTo: "50" }, 150, [50, 150]],
    ["the end of a list", list("last-1..last"), 100, [2, 98]],
    ["places named twice", list("1..5001,1..5001"), 10_000, [10_000, 4_999]],
  ])("%s: each output at its own most", (_, config, most, priced) => {
    const outputs = both(upTo(most), config)
    expect(outputs.every(isCapped)).toBe(true)
    expect(outputs.map(pricedCount)).toEqual(priced)
  })

  it("count an item that is named twice once", () => {
    expect(both({ count: 10_000, item: MADE }, list("1..5001,1..5001"))).toEqual([{ count: 5_001, item: MADE }, { count: 4_999, item: MADE }])
  })
})

describe("the items a wire picks of a list", () => {
  it("are priced at no fewer than the run makes, of a list of any length up to the most", () => {
    const below: string[] = []
    for (const config of CONFIGS.filter(({ mode }) => mode === "range" || mode === "list")) {
      const data = { ...config, selectorMode: config.mode } as SelectorFields
      for (const most of [2, 10, 99, LONGEST]) {
        const made = Math.max(...LISTS.slice(1, most + 1).map((items) => selectListItems(items, data).length))
        const rows = picked(upTo(most), { source: "a", target: "b", data })
        if (pricedCount(rows) < made) below.push(`${JSON.stringify(config)} of up to ${most}: ${pricedCount(rows)} priced, ${made} made`)
      }
    }
    expect(below.slice(0, 20)).toEqual([])
  })

  it("are as many as an expression names, blank ones left out where they are told apart", () => {
    const wire = (listExpression: string) => ({ source: "a", target: "b", data: { selectorMode: "list", listExpression } })
    const times = (count: number) => Array.from({ length: count }, () => "1..last").join()
    const links = LISTS[LONGEST]!.map((_, i) => `https://cdn.example.com/${i}.png`)
    expect(picked(links, wire(times(1_000)))).toEqual({ count: 200_000, item: links[0] })
    // One of them is words: a run may be given these.
    expect(picked([...links, "words"], wire(times(1_000)))).toMatchObject({ item: "words" })
    expect(picked(["", ...links], wire(times(1_000)))).toMatchObject({ open: true, capped: true, priced: 201_000 })
    expect(picked(["", ...links], wire(times(2)))).toHaveLength(402)
  })
})

describe("an expression of very many places", () => {
  const TERMS = 20_000
  it.each<[string, (i: number) => string]>([
    ["one range over and over", () => "1..9999"],
    ["ranges side by side", (i) => `${1 + (i % 500)}..${9_000 + (i % 500)}`],
    ["ranges of many steps", (i) => `${1 + (i % 100)}..9999:${2 + (i % 300)}`],
  ])("%s: every place is counted once, in time that grows with the list and the expression", (_, one) => {
    const terms = Array.from({ length: TERMS }, (_, i) => one(i))
    const config = list(terms.join())
    // A term named again names nothing new.
    const { picked: named, rest } = runSelector(itemsOf(10_000), list([...new Set(terms)].join()))
    const counts = [named.length, rest.length]
    const started = performance.now()
    expect(both(itemsOf(10_000), config).map(rowCount)).toEqual(counts)
    expect(both({ count: 10_000, item: MADE }, config).map(rowCount)).toEqual(counts)
    expect(both(upTo(10_000), config).map(pricedCount)[0]).toBe(10_000)
    expect(both(upTo(10_000), config).map(pricedCount)[1]).toBeGreaterThanOrEqual(counts[1]!)
    const longer = both({ count: 2 ** 40, item: MADE }, config).map(pricedCount)
    expect(longer[0]).toBeGreaterThanOrEqual(counts[0]!)
    expect(longer[1]).toBeGreaterThanOrEqual(2 ** 40 - counts[0]!)
    expect(performance.now() - started).toBeLessThan(10_000)
  }, scaledTimeout(20_000))
})
