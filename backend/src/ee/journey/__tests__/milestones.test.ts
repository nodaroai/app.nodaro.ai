import { describe, it, expect } from "vitest"
import type { DashboardJobRow } from "../dashboard-reads.js"
import { buildMilestones, cameBackAt, tenInAWeekAt, usedFreeCreditsAt } from "../milestones.js"

const job = (over: Partial<DashboardJobRow> & { id: string; created_at: string }): DashboardJobRow => ({
  job_type: "generate-image",
  status: "completed",
  completed_at: null,
  provider_cost: null,
  parent_job_id: null,
  ...over,
})

const day = (d: number, h = 10): string => new Date(Date.UTC(2026, 10, d, h)).toISOString()

describe("cameBackAt", () => {
  it.each([
    [[], null],
    [[day(1, 9), day(1, 23)], null],
    [[day(3), day(1, 9), day(1, 22)], day(3)],
  ] as const)("%o → %s", (times, expected) => {
    expect(cameBackAt(times)).toBe(expected)
  })

  it("counts only days after the sign-up day, never visits from before signing up", () => {
    // Visits on days 1 and 2 were moved to the account when it signed up on day 3.
    expect(cameBackAt([day(1), day(2), day(3, 11)], day(3, 9))).toBeNull()
    expect(cameBackAt([day(1), day(2), day(3, 11), day(5)], day(3, 9))).toBe(day(5))
    // A sign-in the day after signing up is coming back, even with no visit on the sign-up day.
    expect(cameBackAt([day(4, 8)], day(3, 23))).toBe(day(4, 8))
  })
})

describe("tenInAWeekAt", () => {
  it("needs ten results within seven days", () => {
    const spread = Array.from({ length: 10 }, (_, i) => day(1 + i))
    expect(tenInAWeekAt(spread)).toBeNull()
    const dense = Array.from({ length: 12 }, (_, i) => day(5, i))
    expect(tenInAWeekAt(dense)).toBe(day(5, 9))
  })
})

describe("usedFreeCreditsAt", () => {
  it("counts holds, gives refunds back, and stops at the grant", () => {
    const rows = [
      { id: "1", created_at: day(2), amount: -100, source: "usage", balance_after: 50, job_id: "a" },
      { id: "2", created_at: day(3), amount: 40, source: "refund", balance_after: 90, job_id: "a" },
      { id: "3", created_at: day(4), amount: -60, source: "usage", balance_after: 30, job_id: "b" },
      { id: "4", created_at: day(5), amount: -30, source: "usage", balance_after: 0, job_id: "c" },
    ]
    expect(usedFreeCreditsAt(150, rows)).toBe(day(5))
    expect(usedFreeCreditsAt(500, rows)).toBeNull()
    expect(usedFreeCreditsAt(0, rows)).toBeNull()
  })
})

describe("buildMilestones", () => {
  const jobs = [
    job({ id: "f", created_at: day(1), status: "failed" }),
    job({ id: "i", created_at: day(1, 11), completed_at: day(1, 12) }),
    job({ id: "s", created_at: day(2), job_type: "image-to-video", parent_job_id: "x" }),
    job({ id: "v", created_at: day(3), job_type: "image-to-video", completed_at: day(3, 11) }),
  ]

  it("reads each step from its own facts, none of them singled out", () => {
    const m = buildMilestones({
      successes: jobs.filter((j) => j.status === "completed" && !j.parent_job_id),
      firstVideo: null,
      signupAt: day(1, 8),
      activity: [day(1), day(4)],
      firstShareAt: null,
      firstWorkflowAt: day(2),
      firstTemplateWorkflowAt: null,
      firstInvitationAt: day(6),
      freeCredits: { grantAt: day(1), grant: 100, ledgerAfter: [{ id: "1", created_at: day(3), amount: -100, source: "usage", balance_after: 0, job_id: "v" }] },
    })
    expect(m).toEqual({
      madeSomething: { reached: true, at: day(1, 12) },
      firstVideo: { reached: true, at: day(3, 11) },
      sharedResult: { reached: false, at: null },
      cameBack: { reached: true, at: day(4) },
      usedFreeCredits: { reached: true, at: day(3) },
      savedWorkflow: { reached: true, at: day(2), fromTemplate: false },
      tenResultsInAWeek: { reached: false, at: null },
      invitedTeammate: { reached: true, at: day(6) },
    })
  })

  it("leaves the free-credit step out without credits", () => {
    const m = buildMilestones({ successes: [], firstVideo: null, signupAt: null, activity: [], firstShareAt: null, firstWorkflowAt: null, firstTemplateWorkflowAt: null, firstInvitationAt: null, freeCredits: null })
    expect("usedFreeCredits" in m).toBe(false)
    expect(m.madeSomething).toEqual({ reached: false, at: null })
  })

  it("takes the first video read on its own, past the first results read", () => {
    const video = { job_type: "image-to-video", created_at: day(20), completed_at: day(20, 11) }
    const m = buildMilestones({ successes: [jobs[1]!], firstVideo: video, signupAt: null, activity: [], firstShareAt: null, firstWorkflowAt: null, firstTemplateWorkflowAt: null, firstInvitationAt: null, freeCredits: null })
    expect(m.madeSomething.at).toBe(day(1, 12))
    expect(m.firstVideo).toEqual({ reached: true, at: day(20, 11) })
  })
})
