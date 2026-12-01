import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * The funnel's "got the free credits" step (`credits_claimed`) is recorded
 * where the free credits land, whichever path gave them: the claim, the
 * balance read's fallback claim, the welcome offer, an activation by a
 * purchase, the keyed retry or an admin's restore. Recorded only when the
 * balance moved, so a withheld claim, or a claim waiting for consent, records
 * nothing.
 */

const { mockFrom, mockRpc, mockLogTransaction, mockTrack, tableResponses } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockLogTransaction: vi.fn().mockResolvedValue(true),
  mockTrack: vi.fn(),
  tableResponses: new Map<string, unknown>(),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { logTransaction: mockLogTransaction } }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/journey/track.js", () => ({ trackJourneyStep: mockTrack }))
vi.mock("@/ee/billing/signup-grant-policy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../signup-grant-policy.js")>()),
  evaluateSignupGrant: vi.fn(async () => ({ decision: tableResponses.get("decision") ?? "granted", reasons: [] })),
}))
vi.mock("@/ee/billing/signup-gate-seam.js", () => ({ compareWithPluginGate: vi.fn(async () => undefined) }))
vi.mock("@/ee/lib/consent-record.js", () => ({ hasGrantedConsent: vi.fn(async () => tableResponses.get("consent") ?? true) }))

import { activateSignupGrant, runSignupGrantClaim } from "../signup-grant.js"
import { TIER_CREDITS } from "../stripe-config.js"

const USER = "00000000-0000-4000-8000-000000000001"
const LOG = { warn: vi.fn(), info: vi.fn() } as never
const CLAIM = { userId: USER, browserKey: "a".repeat(64), deviceKey: null, ipHash: "h" }

function chain() {
  const c: Record<string, unknown> = {}
  const self = () => c
  for (const m of ["select", "eq", "neq", "gte", "is", "or", "update", "upsert", "insert", "single", "maybeSingle"]) c[m] = vi.fn(self)
  c.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null })
  return c
}

beforeEach(() => {
  vi.clearAllMocks()
  tableResponses.clear()
  mockFrom.mockImplementation(() => chain())
  mockLogTransaction.mockResolvedValue(true)
})

describe("the free-credits step of the funnel", () => {
  it("a claim that gives the credits records the step once", async () => {
    mockRpc.mockResolvedValue({ data: [{ did_claim: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }], error: null })

    await runSignupGrantClaim(CLAIM, LOG)

    expect(mockTrack).toHaveBeenCalledTimes(1)
    expect(mockTrack).toHaveBeenCalledWith(USER, "credits_claimed", {}, { log: expect.objectContaining({ warn: expect.any(Function) }) })
  })

  it("a withheld claim moves no credit and records nothing", async () => {
    tableResponses.set("decision", "withheld")
    mockRpc.mockResolvedValue({ data: [{ did_claim: true, old_credits: 0, new_credits: 0, state: "withheld" }], error: null })

    await runSignupGrantClaim(CLAIM, LOG)

    expect(mockTrack).not.toHaveBeenCalled()
  })

  it("a claim waiting for consent records nothing", async () => {
    tableResponses.set("consent", false)

    await runSignupGrantClaim(CLAIM, LOG, { requireConsent: true })

    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockTrack).not.toHaveBeenCalled()
  })

  it("an activation that gives the credits records the step", async () => {
    mockRpc.mockResolvedValue({ data: [{ did_activate: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }], error: null })

    await activateSignupGrant(USER, "Free signup grant (activated by first purchase)")

    expect(mockTrack).toHaveBeenCalledWith(USER, "credits_claimed", {}, expect.anything())
  })

  it("an activation that moves nothing records nothing", async () => {
    mockRpc.mockResolvedValue({ data: [{ did_activate: false, old_credits: 50, new_credits: 50, state: "granted" }], error: null })

    await activateSignupGrant(USER, "Free signup grant (restored by admin)")

    expect(mockTrack).not.toHaveBeenCalled()
  })
})
