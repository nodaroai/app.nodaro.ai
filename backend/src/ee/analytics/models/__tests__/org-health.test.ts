import { describe, expect, it } from "vitest"
import { orgHealth, type OrgFacts, type OrgMemberFacts } from "../org-health.js"
import { before } from "./fixtures.js"

const TODAY = "2026-11-28"

const member = (quiet: number | null, over: Partial<OrgMemberFacts> = {}): OrgMemberFacts => ({
  status: "active", role: "member", lastActiveOn: quiet === null ? null : before(TODAY, quiet), risk: "low", ...over,
})

const facts = (over: Partial<OrgFacts> = {}): OrgFacts => ({
  today: TODAY, visitsSince: before(TODAY, 90), status: "active", members: [member(1, { role: "owner" }), member(3), member(40)], spent30: 900, spentBefore30: 600, creditsLeft: 9_000, ...over,
})

const points = (f: OrgFacts, rule: string) => orgHealth(f).reasons.find((r) => r.rule === rule)?.points

describe("how an organization is doing", () => {
  it("counts a seat as in use when its member was here in the last 30 days", () => {
    expect(orgHealth(facts({ members: [member(0), member(29), member(30), member(null), member(1, { status: "suspended" })] }))).toMatchObject({ seats: 4, seatsInUse: 2 })
  })

  it("is well with most seats in use, more spent than before and the owner here", () => {
    expect(orgHealth(facts({ members: [member(1, { role: "owner" }), member(3), member(5), member(40)] }))).toMatchObject({ score: 90, membersAtRisk: 0 })
  })

  it("is not well with seats empty, less than half the spend and the owner gone", () => {
    const health = orgHealth(facts({ members: [member(60, { role: "owner" }), member(50), member(2)], spent30: 100, spentBefore30: 900 }))
    expect(health.score).toBe(5)
    expect(health.reasons[0]!.rule).toBe("seats")
  })

  it("does not say who was not here while visits were not kept all through", () => {
    const quiet = [member(60, { role: "owner" }), member(50), member(2)]
    const text = (f: OrgFacts, rule: string) => orgHealth(f).reasons.find((r) => r.rule === rule)?.text.en
    expect([text(facts({ members: quiet }), "seats"), points(facts({ members: quiet }), "seats")]).toEqual(["1 of 3 seats in use.", -20])
    expect([text(facts({ members: quiet, visitsSince: before(TODAY, 29) }), "seats"), points(facts({ members: quiet, visitsSince: before(TODAY, 29) }), "seats")]).toEqual(["At least 1 of 3 seats in use.", 0])
    expect([orgHealth(facts({ members: quiet })).seatsKnown, orgHealth(facts({ members: quiet, visitsSince: before(TODAY, 29) })).seatsKnown]).toEqual([true, false])
    expect(points(facts({ members: quiet, visitsSince: before(TODAY, 14) }), "owner")).toBe(-10)
    expect(points(facts({ members: quiet, visitsSince: before(TODAY, 13) }), "owner")).toBeUndefined()
    expect(points(facts({ members: quiet, visitsSince: null }), "owner")).toBeUndefined()
    // What is known is said.
    expect(points(facts({ visitsSince: null }), "owner")).toBe(10)
    expect(points(facts({ members: [member(1, { role: "owner" }), member(2)], visitsSince: null }), "seats")).toBe(20)
  })

  it("says when credits are about to run out, at the pace they are used", () => {
    expect(points(facts({ creditsLeft: 600 }), "credits")).toBeUndefined()
    expect(points(facts({ creditsLeft: 300 }), "credits")).toBe(-5)
    expect(points(facts({ creditsLeft: 60 }), "credits")).toBe(-15)
    expect(points(facts({ creditsLeft: null }), "credits")).toBeUndefined()
    expect(orgHealth(facts({ creditsLeft: 0 })).reasons.find((r) => r.rule === "credits")!.text.en).toContain("about to run out")
  })

  it("says when nothing was spent, and when half its people may leave", () => {
    expect(points(facts({ spent30: 0, spentBefore30: 0 }), "spend")).toBe(-10)
    expect(points(facts({ members: [member(1, { role: "owner", risk: "high" }), member(3)] }), "at-risk")).toBe(-10)
    expect(orgHealth(facts({ members: [member(1, { risk: "high" }), member(2, { risk: "medium" })] })).membersAtRisk).toBe(2)
  })

  it("says when it is suspended or waits for approval, and when nobody is in it", () => {
    expect(points(facts({ status: "suspended" }), "state")).toBe(-30)
    expect(points(facts({ status: "pending" }), "state")).toBe(0)
    expect(points(facts({ members: [] }), "seats")).toBe(-30)
  })

  it("says why in both languages", () => {
    for (const r of orgHealth(facts({ status: "suspended", creditsLeft: 10, members: [member(60, { role: "owner", risk: "high" })] })).reasons) {
      expect(r.text.he).toMatch(/[\u0590-\u05FF]/)
      expect(r.text.en.length).toBeGreaterThan(5)
    }
  })
})
