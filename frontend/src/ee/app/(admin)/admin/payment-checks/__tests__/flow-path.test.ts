// @vitest-environment node
/**
 * The path an attempt takes on the policy's flowchart: the walk follows the
 * chart's own turns, every way it can end, and the two answers the host itself
 * writes. The chart is an invented one (fixtures.ts).
 */
import { describe, expect, it } from "vitest"
import type { GuardStep, PolicyChart } from "@/ee/lib/payment-checks-types"
import { pathKeys, pathKeySet } from "../flow-path"
import { yesEndsAt } from "../vocabulary"
import { CHART } from "./fixtures"

const no = (question: string): GuardStep => ({ question, answer: false })
const yes = (question: string): GuardStep => ({ question, answer: true })

/** Down to each question. */
const TO_ONE = ["start", "e_start", "qa", "e_ab", "qb"]
const TO_SETTLED = [...TO_ONE, "e_bc", "qc"]
const TO_TWO = [...TO_SETTLED, "e_cd", "qd"]

describe("the two paths that stop at their question", () => {
  it("a yes that would lock, on an account that is never locked, stops before its turn and lights no lock", () => {
    const one: GuardStep[] = [no("account_locked"), { question: "rule_one", answer: true, detail: "never_locked" }]
    expect(pathKeys(one, CHART)).toEqual(TO_ONE)
    expect(pathKeySet(one, CHART).has("lock")).toBe(false)
    const two: GuardStep[] = [no("account_locked"), no("rule_one"), no("settled"), { question: "rule_two", answer: true, detail: "never_locked" }]
    expect(pathKeys(two, CHART)).toEqual(TO_TWO)
  })

  it("an attempt made on a page that was open before the lock lights the chart's held path, not the refusal", () => {
    expect(pathKeys([{ question: "account_locked", answer: true, detail: "page_was_open" }], CHART)).toEqual(["start", "e_start", "qa"])
    const elsewhere: PolicyChart = { ...CHART, heldPath: ["start"] }
    expect(pathKeys([{ question: "account_locked", answer: true, detail: "page_was_open" }], elsewhere)).toEqual(["start"])
  })

  it("an attempt the policy could not judge lights nothing", () => {
    const unjudged: GuardStep[] = [{ question: "account_locked", answer: false, detail: "not_judged" }]
    expect(pathKeys(unjudged, CHART)).toEqual([])
    expect(pathKeySet(unjudged, CHART).size).toBe(0)
  })
})

describe("pathKeys", () => {
  it("follows the chart's turn for each answer, and stops where a turn stops", () => {
    expect(pathKeys([yes("account_locked")], CHART)).toEqual(["start", "e_start", "qa", "e_stop", "stopped"])
    expect(pathKeys([no("account_locked")], CHART)).toEqual(TO_ONE)
    expect(pathKeys([no("account_locked"), yes("rule_one")], CHART)).toEqual([...TO_ONE, "e_one", "lock"])
    expect(pathKeys([no("account_locked"), no("rule_one"), yes("settled")], CHART)).toEqual([...TO_SETTLED, "e_fin", "finished"])
    expect(pathKeys([no("account_locked"), no("rule_one"), no("settled"), yes("rule_two")], CHART)).toEqual([...TO_TWO, "e_two", "lock"])
  })

  it("an attempt that locks nothing runs to the end of its last turn", () => {
    const steps = [no("account_locked"), no("rule_one"), no("settled"), no("rule_two")]
    expect(pathKeys(steps, CHART)).toEqual([...TO_TWO, "e_more", "again", "e_loop"])
  })

  it("walks the same path whatever the detail of an answer says", () => {
    const steps: GuardStep[] = [no("account_locked"), no("rule_one"), no("settled"), { question: "rule_two", answer: false, detail: "soft_no" }]
    expect(pathKeys(steps, CHART)).toEqual([...TO_TWO, "e_more", "again", "e_loop"])
  })

  it("stops at the first end: steps after it are not walked", () => {
    expect(pathKeys([yes("account_locked"), no("rule_one"), yes("settled")], CHART)).toEqual(["start", "e_start", "qa", "e_stop", "stopped"])
    expect(pathKeys([no("account_locked"), yes("rule_one"), yes("settled")], CHART)).toEqual([...TO_ONE, "e_one", "lock"])
  })

  it("has no path for no steps, and skips a question the chart does not draw, even one named like an object's own property", () => {
    expect(pathKeys([], CHART)).toEqual([])
    expect(pathKeys([no("account_locked"), yes("from_a_newer_server"), yes("constructor"), yes("rule_one")], CHART)).toEqual([...TO_ONE, "e_one", "lock"])
  })

  it("leaves the steps it was given as they were", () => {
    const steps = Object.freeze([Object.freeze(no("account_locked")), Object.freeze(yes("rule_one"))])
    expect(() => pathKeys(steps, CHART)).not.toThrow()
    expect(steps).toHaveLength(2)
  })

  it("answers the same path as a set", () => {
    const path = pathKeySet([no("account_locked"), no("rule_one"), yes("settled")], CHART)
    expect([...path].sort()).toEqual([...TO_SETTLED, "e_fin", "finished"].sort())
    expect(path.has("lock")).toBe(false)
  })
})

describe("where a yes ends", () => {
  it("is the kind of the end its turn reaches on the chart, or nothing", () => {
    expect(yesEndsAt("account_locked", CHART)).toBe("refused")
    expect(yesEndsAt("rule_one", CHART)).toBe("lock")
    expect(yesEndsAt("settled", CHART)).toBe("done")
    expect(yesEndsAt("from_a_newer_server", CHART)).toBeNull()
    expect(yesEndsAt("toString", CHART)).toBeNull()
    const goesOn: PolicyChart = { ...CHART, turns: { ...CHART.turns, settled: { ...CHART.turns.settled!, yes: { keys: ["e_cd", "qd"], stop: false } } } }
    expect(yesEndsAt("settled", goesOn)).toBeNull()
  })
})
