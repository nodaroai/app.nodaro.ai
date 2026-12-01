import { describe, expect, it } from "vitest"
import { ROUTED_WAIT_BUDGET_MS, ROUTED_WAIT_MS, routedWaitEnded, waitsOnRoute } from "../routed-wait.js"

describe("the routed wait (lib/routed-wait.ts)", () => {
  it("is 24 hours from the task's start; the clocks waiting from outside get an hour more", () => {
    expect(ROUTED_WAIT_MS).toBe(24 * 3_600_000)
    expect(ROUTED_WAIT_BUDGET_MS).toBe(25 * 3_600_000)
  })

  it("applies to a routed image-to-video or text-to-video run held by its route, and nothing else", () => {
    const row = { provider_kind: "alternate-route", job_type: "image-to-video", routed_wait: true }
    expect(waitsOnRoute(row)).toBe(true)
    expect(waitsOnRoute({ ...row, job_type: "text-to-video" })).toBe(true)
    expect(waitsOnRoute({ ...row, job_type: "lip-sync" })).toBe(false)
    expect(waitsOnRoute({ ...row, routed_wait: null })).toBe(false)
    expect(waitsOnRoute({ ...row, routed_wait: "true" })).toBe(false)
    expect(waitsOnRoute({ ...row, provider_kind: "kie-standard" })).toBe(false)
    expect(waitsOnRoute(null)).toBe(false)
  })

  it("ends at the window, and at once for a missing or unreadable stamp", () => {
    const now = Date.parse("2026-12-01T12:00:00Z")
    expect(routedWaitEnded(new Date(now - ROUTED_WAIT_MS + 1).toISOString(), now)).toBe(false)
    expect(routedWaitEnded(new Date(now - ROUTED_WAIT_MS).toISOString(), now)).toBe(true)
    expect(routedWaitEnded(null, now)).toBe(true)
    expect(routedWaitEnded("not a date", now)).toBe(true)
  })
})
