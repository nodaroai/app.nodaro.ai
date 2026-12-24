import { afterEach, describe, expect, it, vi } from "vitest"
import {
  loadSurfaceAvailability,
  resetSurfaceAvailability,
  seedanceDraftFinish4kMaxSec,
  seedanceDraftFinish4kWithheld,
  __resetSurfaceAvailabilityForTests,
} from "../surface-availability"
import { HIDDEN_ROUTE_ROW, seedanceDraftFinish4kLeftOutForLength, seedanceDraftFinishRowLock } from "../route-choice-options"

/** The two texts a withheld row may say: the generic one, and the longest draft it is offered for. */
const texts = { unavailable: "why", tooLong: (maxSec: number) => `up to ${maxSec}` }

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
    expect(seedanceDraftFinishRowLock("4k", undefined, texts)).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", "1080p", texts)).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", "4k", texts)).toBe("why")
    expect(seedanceDraftFinishRowLock("4k", "4K", texts)).toBe("why")
    // Withheld outright, the generic sentence stands whatever the draft's length.
    expect(seedanceDraftFinishRowLock("4k", "4k", texts, { sec: 30 })).toBe("why")
  })

  it("withheld: a take the default provider made is still offered 4K (the server finishes it on that provider); a route's draft keeps it withheld", () => {
    withheld()
    expect(seedanceDraftFinishRowLock("4k", undefined, texts, { defaultTake: true })).toBeNull()
    expect(seedanceDraftFinishRowLock("4k", "4k", texts, { defaultTake: true })).toBeNull()
    expect(seedanceDraftFinishRowLock("4k", undefined, texts, { sec: 8 })).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", undefined, texts, {})).toBe(HIDDEN_ROUTE_ROW)
  })

  it("1080p is never locked; 4K is not locked where it is offered", () => {
    withheld()
    expect(seedanceDraftFinishRowLock("1080p", "4k", texts)).toBeNull()
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(seedanceDraftFinishRowLock("4k", "4k", texts)).toBeNull()
    expect(seedanceDraftFinishRowLock("4k", undefined, texts)).toBeNull()
  })
})

/**
 * The longest draft finished at 4K, where the route here finishes only shorter
 * ones (`models.seedanceDraftFinish4kMaxSec`, decided 2026-12-23): read only as
 * a positive whole number of seconds; anything else (absent from an older
 * server, a fraction, text) is no limit, as before.
 */
describe("seedanceDraftFinish4kMaxSec", () => {
  it("no limit before the answer lands", () => {
    expect(seedanceDraftFinish4kMaxSec()).toBeUndefined()
  })

  it("the answer's length; dropped with the rest of the answer on sign-out", async () => {
    stubFetch({ nodes: { denied: [] }, models: { denied: [], seedanceDraftFinish4kMaxSec: 10 } })
    await loadSurfaceAvailability(auth, "viewer-1")
    expect(seedanceDraftFinish4kMaxSec()).toBe(10)
    expect(seedanceDraftFinish4kWithheld()).toBe(false)
    resetSurfaceAvailability()
    expect(seedanceDraftFinish4kMaxSec()).toBeUndefined()
  })

  it("no limit for any other answer: absent (an older server), zero, a fraction, text, null", async () => {
    for (const seedanceDraftFinish4kMaxSec_ of [undefined, 0, -10, 10.5, "10", null]) {
      __resetSurfaceAvailabilityForTests(null)
      stubFetch({ nodes: { denied: [] }, models: { denied: [], seedanceDraftFinish4kMaxSec: seedanceDraftFinish4kMaxSec_ } })
      await loadSurfaceAvailability(auth, "viewer-1")
      expect(seedanceDraftFinish4kMaxSec(), String(seedanceDraftFinish4kMaxSec_)).toBeUndefined()
    }
  })

  it("the row lock: 4K hidden over a longer draft, greyed with the longest draft it is offered for on a node that holds it, offered up to the limit or for a length not known", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4kMaxSec: 10 })
    expect(seedanceDraftFinishRowLock("4k", undefined, texts, { sec: 11 })).toBe(HIDDEN_ROUTE_ROW)
    expect(seedanceDraftFinishRowLock("4k", "4k", texts, { sec: 11 })).toBe("up to 10")
    expect(seedanceDraftFinishRowLock("4k", undefined, texts, { sec: 10 })).toBeNull()
    expect(seedanceDraftFinishRowLock("4k", undefined, texts)).toBeNull()
    expect(seedanceDraftFinishRowLock("1080p", "1080p", texts, { sec: 30 })).toBeNull()
  })

  it("the note under the menu: the limit where 4K is left out for length; nothing where 4K is held, offered or withheld outright", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4kMaxSec: 10 })
    expect(seedanceDraftFinish4kLeftOutForLength(undefined, { sec: 11 })).toBe(10)
    expect(seedanceDraftFinish4kLeftOutForLength("1080p", { sec: 30 })).toBe(10)
    expect(seedanceDraftFinish4kLeftOutForLength(undefined, { defaultTake: true })).toBeUndefined()
    expect(seedanceDraftFinish4kLeftOutForLength("4k", { sec: 11 })).toBeUndefined()
    expect(seedanceDraftFinish4kLeftOutForLength(undefined, { sec: 10 })).toBeUndefined()
    expect(seedanceDraftFinish4kLeftOutForLength(undefined, {})).toBeUndefined()
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false })
    expect(seedanceDraftFinish4kLeftOutForLength(undefined, { sec: 11 })).toBeUndefined()
  })
})
