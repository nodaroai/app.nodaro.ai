import { afterEach, describe, expect, it, vi } from "vitest"
import {
  loadSurfaceAvailability,
  resetSurfaceAvailability,
  seedanceDraftFinish4kWithheld,
  __resetSurfaceAvailabilityForTests,
} from "../surface-availability"
import { HIDDEN_ROUTE_ROW, seedanceDraftFinishRowLock } from "../route-choice-options"

/**
 * A Seedance 2.5 draft's 4K finish is withheld only where the server's answer
 * says so (`models.seedanceDraftFinish4k` false on GET /v1/surface/availability,
 * decided 2026-12-22: this deployment's alternate route makes the drafts and
 * does not finish them at 4K, so the server refuses such a finish before any
 * hold). Before the answer, after a failed read, from a server that predates
 * the field, or with any other value: offered, as before.
 */

afterEach(() => {
  __resetSurfaceAvailabilityForTests(null)
  vi.unstubAllGlobals()
})

function stubFetch(body: unknown): void {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body })))
}

const auth = async () => ({ Authorization: "Bearer t" })

describe("seedanceDraftFinish4kWithheld", () => {
  it("offered before the answer lands", () => {
    expect(seedanceDraftFinish4kWithheld()).toBe(false)
  })

  it("withheld when the answer says false; dropped with the rest of the answer on sign-out", async () => {
    stubFetch({ nodes: { denied: [] }, models: { denied: [], seedanceDraftFinish4k: false } })
    await loadSurfaceAvailability(auth, "viewer-1")
    expect(seedanceDraftFinish4kWithheld()).toBe(true)
    resetSurfaceAvailability()
    expect(seedanceDraftFinish4kWithheld()).toBe(false)
  })

  it("offered for any other answer: absent (an older server), true, or a value it cannot read", async () => {
    for (const seedanceDraftFinish4k of [undefined, true, "false", 0, null]) {
      __resetSurfaceAvailabilityForTests(null)
      stubFetch({ nodes: { denied: [] }, models: { denied: [], seedanceDraftFinish4k } })
      await loadSurfaceAvailability(auth, "viewer-1")
      expect(seedanceDraftFinish4kWithheld(), String(seedanceDraftFinish4k)).toBe(false)
    }
  })
})

describe("seedanceDraftFinishRowLock", () => {
  const withheld = () => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false })

  it("withheld: 4K hidden on a node that does not hold it, greyed with why on one that does (either spelling)", () => {
    withheld()
    expect(seedanceDraftFinishRowLock("4k", undefined, "why")).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", "1080p", "why")).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", "4k", "why")).toBe("why")
    expect(seedanceDraftFinishRowLock("4k", "4K", "why")).toBe("why")
  })

  it("1080p is never locked; 4K is not locked where it is offered", () => {
    withheld()
    expect(seedanceDraftFinishRowLock("1080p", "4k", "why")).toBeNull()
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(seedanceDraftFinishRowLock("4k", "4k", "why")).toBeNull()
    expect(seedanceDraftFinishRowLock("4k", undefined, "why")).toBeNull()
  })
})
