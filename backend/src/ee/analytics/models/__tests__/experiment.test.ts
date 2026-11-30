import { describe, expect, it } from "vitest"
import { armOf, cameBack, draw, enters, experimentResult, EXPECTED, finalAnswer, FIRST_EXPERIMENT, isOpen, newMembers, stillIn, type Candidate, type ExperimentResult, type Member } from "../experiment.js"
import type { Health } from "../health.js"
import type { ActionKind } from "../next-action.js"
import { before, day } from "./fixtures.js"

const TODAY = "2026-11-28"
const RUNNING = { ...FIRST_EXPERIMENT, startedOn: "2026-11-01" }

const health = (risk: Health["risk"], kind: ActionKind, stage: Health["stage"] = "active") => ({ stage, risk, nextAction: { kind, label: { en: "", he: "" } } })
const candidate = (userId: string, over: Partial<Candidate> = {}): Candidate => ({ userId, health: health("high", "win-back"), reachable: true, ranToday: false, ...over })
const member = (userId: string, arm: Member["arm"], over: Partial<Member> = {}): Member => ({ userId, arm, enteredOn: "2026-11-01", action: "win-back", reachable: true, ...over })

describe("the draw", () => {
  it("is always the same for a person, and another one for another experiment", () => {
    expect(draw("a", "u1")).toBe(draw("a", "u1"))
    expect(draw("a", "u1")).not.toBe(draw("b", "u1"))
  })

  it("puts half in each half, and a tenth aside after", () => {
    const ids = Array.from({ length: 5_000 }, (_, i) => `user-${i}`)
    const share = (controlShare: number) => ids.filter((id) => armOf({ key: "next-action-1", controlShare }, id) === "control").length / ids.length
    expect(share(0.5)).toBeGreaterThan(0.48)
    expect(share(0.5)).toBeLessThan(0.52)
    expect(share(0.1)).toBeGreaterThan(0.085)
    expect(share(0.1)).toBeLessThan(0.115)
  })
})

describe("who enters", () => {
  it("is somebody at risk whose next step is a tip or an offer, and never what is owed to them", () => {
    expect(enters(health("high", "win-back"))).toBe(true)
    expect(enters(health("medium", "show-aha", "new"))).toBe(true)
    expect(enters(health("low", "offer-upgrade"))).toBe(false)
    expect(enters(health(null, "win-back", "left"))).toBe(false)
    for (const kind of ["fix-payment", "save-cancel", "review-failures", "none"] as const) expect(enters(health("high", kind))).toBe(false)
  })

  it("is nobody before it starts or after it ends", () => {
    expect(isOpen(FIRST_EXPERIMENT, TODAY)).toBe(false)
    expect(isOpen(RUNNING, "2026-10-31")).toBe(false)
    expect(isOpen(RUNNING, TODAY)).toBe(true)
    expect(isOpen({ ...RUNNING, endedOn: TODAY }, TODAY)).toBe(false)
    expect(newMembers(FIRST_EXPERIMENT, [candidate("u1")], new Set(), TODAY)).toEqual([])
  })

  it("enters once, in its half, with whether it may be written to", () => {
    const members = newMembers(RUNNING, [candidate("u1"), candidate("u2", { reachable: false }), candidate("u3")], new Set(["u3"]), TODAY)
    expect(members).toEqual([
      { userId: "u1", arm: armOf(RUNNING, "u1"), enteredOn: TODAY, action: "win-back", reachable: true },
      { userId: "u2", arm: armOf(RUNNING, "u2"), enteredOn: TODAY, action: "win-back", reachable: false },
    ])
  })

  it("waits for somebody who already ran something that day: no message brought them", () => {
    expect(newMembers(RUNNING, [candidate("u1", { ranToday: true })], new Set(), TODAY)).toEqual([])
  })
})

describe("after it is stopped", () => {
  const stopped = { ...RUNNING, endedOn: "2026-11-20" }

  it("keeps each in their half until their own fourteen days are over, and no longer", () => {
    // Everyone while it is open, however long ago they entered.
    expect(stillIn(RUNNING, "2026-11-01", TODAY)).toBe(true)
    expect(stillIn(stopped, "2026-11-19", "2026-12-02")).toBe(true)
    expect(stillIn(stopped, "2026-11-19", "2026-12-03")).toBe(false)
    expect(stillIn(stopped, "2026-11-01", "2026-11-20")).toBe(false)
    expect(stillIn(FIRST_EXPERIMENT, "2026-11-01", TODAY)).toBe(false)
  })

  it("has a final answer once the night that counted the last of them said so", () => {
    // The last who entered did the day before it was stopped.
    const members = [member("u", "message", { enteredOn: "2026-11-19" })]
    const on = (today: string): ExperimentResult => experimentResult(stopped, members, new Map(), today)
    expect(on("2026-12-02").verdict).toBe("ending")
    expect(finalAnswer(stopped, on("2026-12-02"))).toBeNull()
    expect(finalAnswer(stopped, on("2026-12-03"))).toEqual({
      key: "next-action-1", startedOn: "2026-11-01", endedOn: "2026-11-20", members: 1, counted: 1, among: expect.objectContaining({ a: expect.objectContaining({ of: 1 }) }), verdict: "stopped",
    })
    // Of the night before it was stopped, of another experiment, and of one that still runs: none.
    expect(finalAnswer(stopped, { ...on("2026-12-03"), endedOn: null })).toBeNull()
    expect(finalAnswer({ ...stopped, key: "next-action-2" }, on("2026-12-03"))).toBeNull()
    expect(finalAnswer(RUNNING, { ...on("2026-12-03"), endedOn: null, verdict: "helps" })).toBeNull()
    expect(finalAnswer(stopped, null)).toBeNull()
    // Also where the people it was planned for already said it: the rest are still in their half, and another experiment would draw them again.
    expect(finalAnswer(stopped, { ...on("2026-12-02"), verdict: "helps" })).toBeNull()
    expect(finalAnswer(stopped, { ...on("2026-12-03"), verdict: "helps" })?.verdict).toBe("helps")
  })
})

describe("what is asked of them", () => {
  it("is whether they ran something in the 14 days from the one the message went out on, and nothing else", () => {
    const m = member("u1", "message")
    expect(cameBack(m, [day("2026-10-31", { runs: 1 })])).toBe(false)
    expect(cameBack(m, [day("2026-11-01", { runs: 1 })])).toBe(true)
    expect(cameBack(m, [day("2026-11-14", { runs: 1 })])).toBe(true)
    expect(cameBack(m, [day("2026-11-15", { runs: 1 })])).toBe(false)
    expect(cameBack(m, [day("2026-11-05", { visits: 3 })])).toBe(false)
  })
})

describe("what it says", () => {
  const many = (arm: Member["arm"], people: number, back: number) => ({
    members: Array.from({ length: people }, (_, i) => member(`${arm}${i}`, arm)),
    days: Array.from({ length: back }, (_, i) => [`${arm}${i}`, [day("2026-11-05", { userId: `${arm}${i}`, runs: 1 })]] as const),
  })
  const result = (message: [number, number], control: [number, number]) => {
    const a = many("message", ...message)
    const b = many("control", ...control)
    return experimentResult(RUNNING, [...a.members, ...b.members], new Map([...a.days, ...b.days]), TODAY)
  }

  it("has not started until it is started", () => {
    expect(experimentResult(FIRST_EXPERIMENT, [], new Map(), TODAY)).toMatchObject({ verdict: "not-started", members: 0 })
  })

  it("does not answer before the people it was planned for, however it looks", () => {
    expect(result([100, 40], [100, 5]).verdict).toBe("running")
  })

  it("helps, makes no difference, or hurts", () => {
    expect(result([424, 21], [424, 4]).verdict).toBe("helps")
    expect(result([424, 6], [424, 5]).verdict).toBe("no-difference")
    expect(result([424, 4], [424, 21]).verdict).toBe("hurts")
  })

  it("answers once, by the first people of each half, however many come after them", () => {
    // The first 424 of each half do not differ; everyone after them in the message half came back.
    const first = result([424, 5], [424, 5])
    const late = Array.from({ length: 200 }, (_, i) => member(`late${i}`, i % 2 === 0 ? "message" : "control", { enteredOn: "2026-11-10" }))
    const a = many("message", 424, 5)
    const b = many("control", 424, 5)
    const lateDays = late.filter((m) => m.arm === "message").map((m) => [m.userId, [day("2026-11-12", { userId: m.userId, runs: 1 })]] as const)
    const after = experimentResult(RUNNING, [...late, ...a.members, ...b.members], new Map([...a.days, ...b.days, ...lateDays]), TODAY)
    expect(after).toMatchObject({ verdict: first.verdict, counted: 1_048, among: first.among })
    expect(after.verdict).toBe("no-difference")
  })

  it("compares only people who may be written to, on both sides, and only once their 14 days are over", () => {
    const members = [member("a", "message"), member("b", "control"), member("c", "control", { reachable: false }), member("d", "message", { enteredOn: before(TODAY, 13) })]
    const r = experimentResult(RUNNING, members, new Map(), TODAY)
    expect(r).toMatchObject({ members: 4, counted: 3 })
    expect([r.among.a.of, r.among.b.of]).toEqual([1, 1])
  })

  it("says that it stopped before it could say, once everybody's 14 days are over", () => {
    const stopped = { ...RUNNING, endedOn: before(TODAY, 1) }
    const over = [member("a", "message"), member("b", "control")]
    const late = member("c", "message", { enteredOn: before(TODAY, 5) })
    expect(experimentResult(RUNNING, over, new Map(), TODAY).verdict).toBe("running")
    expect(experimentResult(stopped, [...over, late], new Map(), TODAY).verdict).toBe("ending")
    expect(experimentResult(stopped, over, new Map(), TODAY).verdict).toBe("stopped")
    // It answers all the same when there were enough of them.
    const a = many("message", 424, 21)
    const b = many("control", 424, 4)
    expect(experimentResult(stopped, [...a.members, ...b.members], new Map([...a.days, ...b.days]), TODAY).verdict).toBe("helps")
  })

  it("was planned for about 850 people", () => {
    const needed = result([1, 0], [1, 0]).neededPerArm!
    expect(needed * 2).toBeGreaterThan(800)
    expect(needed * 2).toBeLessThan(900)
    expect(EXPECTED.message).toBeGreaterThan(EXPECTED.control)
  })
})
