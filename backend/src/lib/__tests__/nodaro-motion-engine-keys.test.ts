import { describe, expect, it } from "vitest"
import { z } from "zod"
import { NODARO_MOTION_ENGINES } from "@nodaro/shared/models"
import { byEngineSchema, engineEntryRefusal, parseByEngine } from "../nodaro-motion-engine-keys.js"

/**
 * The per-engine settings rows (pure). What must hold:
 *  - the save schema is strict over EVERY current engine id, derived from the
 *    engine list (a new engine's entry saves without an edit here), and still
 *    refuses an earlier id, a choice id and anything else;
 *  - reading a row stays tolerant: a row holding an entry this build knows
 *    and a key it does not reads every known engine's entry unchanged, the
 *    unknown key dropped with a warning;
 *  - `engineEntryRefusal` answers the first engine, in the engine list's
 *    order, holding an entry its record says it takes none of, with that
 *    engine's own sentence.
 */
const entry = z.strictObject({ n: z.number() })

describe("byEngineSchema", () => {
  it("takes an entry for every engine of the list", () => {
    const value = Object.fromEntries(NODARO_MOTION_ENGINES.map((engine, i) => [engine, { n: i }]))
    expect(byEngineSchema(entry).parse(value)).toEqual(value)
    expect(byEngineSchema(entry).parse({ "nodaro-wave": { n: 7 } })).toEqual({ "nodaro-wave": { n: 7 } })
  })

  it("refuses an earlier id, an internal id, a choice id and an unknown key", () => {
    for (const key of ["motion-prism", "motion-lite", "seedance-2-5", "happywan", "nodaro-wave-prime", "nodaro-prism-flash", "nodaro-other"]) {
      expect(byEngineSchema(entry).safeParse({ [key]: { n: 1 } }).success, key).toBe(false)
    }
  })
})

describe("parseByEngine", () => {
  it("reads Prism's and Pulse's entries unchanged from a row that also holds a Wave entry and a key it does not know", () => {
    const warnings: string[] = []
    const row = { "nodaro-prism": { n: 1 }, "nodaro-pulse": { n: 2 }, "nodaro-wave": { n: 3 }, "nodaro-later": { n: 4 } }
    const parsed = parseByEngine(row, "some_row", entry, (m) => warnings.push(m))
    expect(parsed?.["nodaro-prism"]).toEqual({ n: 1 })
    expect(parsed?.["nodaro-pulse"]).toEqual({ n: 2 })
    expect(parsed?.["nodaro-wave"]).toEqual({ n: 3 })
    expect(parsed).not.toHaveProperty("nodaro-later")
    expect(warnings).toEqual(['[some_row] unknown engine "nodaro-later" dropped'])
  })

  it("keeps Prism's and Pulse's entries when Wave's is invalid", () => {
    const warnings: string[] = []
    const parsed = parseByEngine({ "nodaro-prism": { n: 1 }, "nodaro-pulse": { n: 2 }, "nodaro-wave": { n: "x" } }, "some_row", entry, (m) => warnings.push(m))
    expect(parsed).toEqual({ "nodaro-prism": { n: 1 }, "nodaro-pulse": { n: 2 } })
    expect(warnings).toHaveLength(1)
  })
})

describe("engineEntryRefusal", () => {
  const refusals = { "nodaro-prism": null, "nodaro-pulse": "Pulse takes none.", "nodaro-wave": "Wave takes none." } as const

  it("answers nothing when only engines that take an entry hold one", () => {
    expect(engineEntryRefusal({ "nodaro-prism": 1 }, refusals)).toBeNull()
    expect(engineEntryRefusal({}, refusals)).toBeNull()
  })

  it("answers the first engine in the list's order that holds an entry it takes none of", () => {
    expect(engineEntryRefusal({ "nodaro-wave": 1 }, refusals)).toEqual({ engine: "nodaro-wave", message: "Wave takes none." })
    expect(engineEntryRefusal({ "nodaro-wave": 1, "nodaro-pulse": 1 }, refusals)).toEqual({ engine: "nodaro-pulse", message: "Pulse takes none." })
  })

  it("counts only the entries `holds` says carry something", () => {
    expect(engineEntryRefusal({ "nodaro-wave": 0 }, refusals, (n) => n !== 0)).toBeNull()
    expect(engineEntryRefusal({ "nodaro-wave": 2 }, refusals, (n) => n !== 0)).toEqual({ engine: "nodaro-wave", message: "Wave takes none." })
  })
})
