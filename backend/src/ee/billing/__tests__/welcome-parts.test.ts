import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyBaseLogger } from "fastify"

const h = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: h.from, rpc: h.rpc } }))

import { addConsentedParts, hasOpenPart, readConsentedParts, readWelcomeParts, recordedPartsCredits, singleFigure, WELCOME_PART_CREDITS } from "../welcome-parts.js"
import { welcomePopupDue } from "../welcome-popup-rule.js"
import { TIER_CREDITS } from "../stripe-config.js"

const USER = "00000000-0000-4000-8000-000000000001"
const log = { info: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger

let rows: unknown[] = []
let kinds: unknown[] = []
let fails = false

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  kinds = []
  fails = false
  h.from.mockImplementation((table: string) => {
    const answer = () => Promise.resolve(fails ? { data: null, error: { message: "boom" } } : { data: table === "welcome_grant_parts" ? rows : kinds, error: null })
    return table === "welcome_grant_parts" ? { select: () => ({ eq: answer }) } : { select: () => ({ eq: () => ({ eq: () => ({ in: answer }) }) }) }
  })
})

describe("the two parts", () => {
  it("are equal and make up the free grant", () => {
    expect(WELCOME_PART_CREDITS * 2).toBe(TIER_CREDITS.free)
  })

  it("are both open on an unclaimed account, and one is left after the other", async () => {
    const fresh = await readWelcomeParts(USER, "unclaimed")
    expect(fresh).toEqual({ email: { credits: WELCOME_PART_CREDITS, granted: false }, measurement: { credits: WELCOME_PART_CREDITS, granted: false } })
    rows = [{ part: "measurement", credits: 150 }, { part: "nonsense", credits: 9 }]
    const one = await readWelcomeParts(USER, "granted")
    expect(one?.measurement).toEqual({ credits: 150, granted: true })
    expect(one?.email.granted).toBe(false)
    expect(hasOpenPart(one)).toBe(true)
    expect(singleFigure(one!)).toBe(WELCOME_PART_CREDITS)
  })

  it("are not offered to an account whose grant was made whole, withheld or taken back", async () => {
    expect(await readWelcomeParts(USER, "granted")).toBeNull()
    rows = [{ part: "email", credits: 150 }]
    expect(await readWelcomeParts(USER, "withheld")).toBeNull()
    expect(await readWelcomeParts(USER, "revoked")).toBeNull()
  })

  it("a failed read throws for the state and the activation, and consents nothing", async () => {
    fails = true
    await expect(readWelcomeParts(USER, "granted")).rejects.toBeTruthy()
    await expect(recordedPartsCredits(USER)).rejects.toBeTruthy()
    expect(await readConsentedParts(USER)).toEqual([])
  })

  it("an activation pays the recorded parts, and a whole grant has none", async () => {
    expect(await recordedPartsCredits(USER)).toBeNull()
    rows = [{ part: "email", credits: 150 }]
    expect(await recordedPartsCredits(USER)).toBe(150)
  })
})

describe("addConsentedParts", () => {
  it("never decides an unclaimed account, and asks nothing without a consent", async () => {
    kinds = [{ kind: "marketing_email" }]
    expect(await addConsentedParts(USER, "unclaimed", vi.fn(), log)).toBe(0)
    expect(await addConsentedParts(USER, "revoked", vi.fn(), log)).toBe(0)
    kinds = []
    expect(await addConsentedParts(USER, "granted", vi.fn(), log)).toBe(0)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("adds the consented part, and writes the ledger only for what moved", async () => {
    kinds = [{ kind: "marketing_email" }, { kind: "measurement_cookies" }, { kind: "terms" }]
    h.rpc.mockResolvedValueOnce({ data: [{ did_claim: true, old_credits: 40, new_credits: 190, state: "granted", added: ["measurement"] }], error: null })
    const ledger = vi.fn().mockResolvedValue(undefined)
    expect(await addConsentedParts(USER, "granted", ledger, log)).toBe(150)
    expect(ledger).toHaveBeenCalledWith(40, 190)
    expect(h.rpc).toHaveBeenCalledWith("claim_welcome_parts", {
      p_user_id: USER,
      p_parts: ["email", "measurement"],
      p_part_credits: WELCOME_PART_CREDITS,
      p_withhold: false,
    })
    h.rpc.mockResolvedValueOnce({ data: [{ did_claim: false, old_credits: 190, new_credits: 190, state: "granted", added: [] }], error: null })
    expect(await addConsentedParts(USER, "granted", ledger, log)).toBe(0)
    expect(ledger).toHaveBeenCalledTimes(1)
  })
})

describe("the pop-up, with a part open", () => {
  const record = { seenAt: "2026-11-20T00:00:00Z", showings: { declinedAt: null, shownCount: 1, lastShownAt: "2026-11-20T00:00:00Z" } }
  const now = Date.parse("2026-11-29T00:00:00Z")

  it("is due again on a granted account, by the same rule", () => {
    const due = (over: object) => welcomePopupDue({ offerOn: true, grantState: "granted", openPart: true, record, ...over }, now)
    expect(due({})).toBe(true)
    expect(due({ openPart: false })).toBe(false)
    expect(due({ grantState: "withheld" })).toBe(false)
    expect(due({ record: { ...record, showings: { ...record.showings, declinedAt: "2026-11-21T00:00:00Z" } } })).toBe(false)
    expect(due({ record: { ...record, showings: { ...record.showings, shownCount: 3 } } })).toBe(false)
  })
})
