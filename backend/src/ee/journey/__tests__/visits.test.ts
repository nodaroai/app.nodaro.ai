import { describe, it, expect } from "vitest"
import { mediaKindFor } from "../../../lib/job-media-kind.js"
import { assignJobsToVisits, buildVisitsView, inVisitWindow, periodStart, visitEndMs, VISIT_TAIL_MS, type VisitSessionRow } from "../visits.js"

const visit = (over: Partial<VisitSessionRow> & { id: string; started_at: string }): VisitSessionRow => ({
  last_seen_at: null,
  channel: "direct",
  source: null,
  site: "app.nodaro.ai",
  landing_path: "/",
  pageview_count: 2,
  ...over,
})

describe("mediaKindFor", () => {
  it.each([
    ["generate-image", "image"],
    ["image-to-video", "video"],
    ["text-to-speech", "audio"],
    ["llm-chat", "other"],
    [null, "other"],
  ] as const)("%s is %s", (type, kind) => {
    expect(mediaKindFor(type)).toBe(kind)
  })
})

describe("visit windows", () => {
  const v = visit({ id: "a", started_at: "2026-11-20T10:00:00.000Z", last_seen_at: "2026-11-20T10:30:00.000Z" })

  it("ends at the last heartbeat, never before the start", () => {
    expect(visitEndMs(v)).toBe(Date.parse("2026-11-20T10:30:00.000Z"))
    expect(visitEndMs({ started_at: v.started_at, last_seen_at: null })).toBe(Date.parse(v.started_at))
    expect(visitEndMs({ started_at: v.started_at, last_seen_at: "2026-11-20T09:00:00.000Z" })).toBe(Date.parse(v.started_at))
  })

  it.each([
    ["2026-11-20T09:59:59.000Z", false],
    ["2026-11-20T10:00:00.000Z", true],
    ["2026-11-20T10:34:59.000Z", true],
    [new Date(Date.parse("2026-11-20T10:30:00.000Z") + VISIT_TAIL_MS).toISOString(), true],
    ["2026-11-20T10:35:01.000Z", false],
  ])("a job at %s is in the window: %s", (at, inside) => {
    expect(inVisitWindow(v, Date.parse(at))).toBe(inside)
  })

  it("gives a job in two overlapping visits to the one that started last", () => {
    const early = visit({ id: "early", started_at: "2026-11-20T10:00:00.000Z", last_seen_at: "2026-11-20T11:00:00.000Z" })
    const late = visit({ id: "late", started_at: "2026-11-20T10:20:00.000Z", last_seen_at: "2026-11-20T10:40:00.000Z" })
    const map = assignJobsToVisits([early, late], [
      { id: "j1", created_at: "2026-11-20T10:10:00.000Z" },
      { id: "j2", created_at: "2026-11-20T10:30:00.000Z" },
      { id: "j3", created_at: "2026-11-20T12:00:00.000Z" },
    ])
    expect(map.get("j1")).toBe("early")
    expect(map.get("j2")).toBe("late")
    expect(map.get("j3")).toBeNull()
  })
})

describe("buildVisitsView", () => {
  it("lists visits newest first with what was made and spent, and totals the period", () => {
    const view = buildVisitsView({
      from: "2026-11-01T00:00:00.000Z",
      sessions: [
        visit({ id: "a", started_at: "2026-11-20T10:00:00.000Z", last_seen_at: "2026-11-20T10:10:00.000Z" }),
        visit({ id: "b", started_at: "2026-11-21T10:00:00.000Z", last_seen_at: "2026-11-21T10:05:00.000Z", pageview_count: null }),
      ],
      jobs: [
        { id: "i1", job_type: "generate-image", created_at: "2026-11-20T10:02:00.000Z" },
        { id: "v1", job_type: "image-to-video", created_at: "2026-11-20T10:12:00.000Z" },
        { id: "step", job_type: "generate-image", created_at: "2026-11-20T10:12:30.000Z", parent_job_id: "v1" },
        { id: "s1", job_type: "text-to-speech", created_at: "2026-11-21T10:01:00.000Z" },
        { id: "api", job_type: "generate-image", created_at: "2026-11-22T03:00:00.000Z" },
      ],
      chargeByJob: new Map([["i1", 4], ["v1", 30], ["step", 2], ["s1", 1], ["api", 4]]),
      truncated: false,
    })
    expect(view.visits.map((v) => v.id)).toEqual(["b", "a"])
    const a = view.visits[1]!
    expect(a.durationSeconds).toBe(600)
    expect(a.endedAt).toBe("2026-11-20T10:10:00.000Z")
    expect(a.made).toEqual({ image: 1, video: 1, audio: 0, other: 0 })
    expect(a.creditsSpent).toBe(36)
    expect(view.visits[0]!.pageCount).toBe(0)
    expect(view.summary).toEqual({
      visits: 2,
      totalSeconds: 900,
      averageSeconds: 450,
      made: { image: 2, video: 1, audio: 1, other: 0 },
      madeOutsideVisits: 1,
      creditsSpent: 41,
    })
  })

  it("answers an empty period with zeros", () => {
    const view = buildVisitsView({ from: null, sessions: [], jobs: [], chargeByJob: new Map(), truncated: false })
    expect(view.visits).toEqual([])
    expect(view.summary.averageSeconds).toBe(0)
  })
})

describe("periodStart", () => {
  const now = Date.parse("2026-11-28T12:00:00.000Z")
  it("counts back whole days, or none for all time", () => {
    expect(periodStart("7", now)).toBe("2026-11-21T12:00:00.000Z")
    expect(periodStart("all", now)).toBeNull()
  })
})
