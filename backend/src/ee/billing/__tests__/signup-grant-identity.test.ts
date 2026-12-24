import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Free credits for accounts the deployment's own identity provider vouches for.
 *
 * The case this file exists for: a deployment whose only sign-in is its
 * identity provider stops paying for everyone and starts selling to its users.
 * Its existing accounts were created by the server with an address, so the
 * sign-in service files them under the same provider as a password account, and
 * they all ask for the free credits at once, from one office network and one
 * company domain. Each gets them, once.
 *
 * The real decision and the real claim run here; only the database, the
 * sign-in service's admin read, the ledger and the deployment's settings are
 * stand-ins.
 */

const h = vi.hoisted(() => ({
  /** What the deployment configures. */
  providers: [] as string[],
  ssoOnly: false,
  /** Each account as the sign-in service's admin read returns it. */
  users: new Map<string, { email: string; app_metadata: Record<string, unknown>; user_metadata?: Record<string, unknown> }>(),
  /** What every count of other accounts answers (network, device, domain, …). */
  others: 0,
  /** Rows the take-back's read of earlier accounts answers. */
  siblings: [] as Array<{ user_id: string }>,
  /** The claim row, as the retry reads it. */
  claimRow: null as null | { browser_key: string | null; device_key: string | null; decision: string | null; reasons: string[] },
  rpc: vi.fn(),
  ledger: vi.fn().mockResolvedValue(true),
  updates: [] as Array<{ table: string; values: Record<string, unknown> }>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: (...args: unknown[]) => h.rpc(...args),
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const user = h.users.get(id)
          return user ? { data: { user: { id, ...user } }, error: null } : { data: null, error: { message: "not found" } }
        },
      },
    },
    from: (table: string) => {
      let head = false
      let single = false
      const c: Record<string, unknown> = {}
      const self = () => c
      for (const m of ["eq", "neq", "gte", "is", "or", "ilike", "limit", "upsert", "insert", "in"]) c[m] = self
      c.select = (_cols: string, options?: { head?: boolean }) => {
        head = options?.head === true
        return c
      }
      c.update = (values: Record<string, unknown>) => {
        h.updates.push({ table, values })
        return c
      }
      c.maybeSingle = () => {
        single = true
        return c
      }
      c.single = c.maybeSingle
      c.then = (resolve: (v: unknown) => void) => {
        if (head) return resolve({ count: table === "transactions" ? 0 : h.others, error: null })
        if (table === "signup_signals" && single) return resolve({ data: h.claimRow, error: null })
        if (table === "signup_signals") return resolve({ data: h.siblings, error: null })
        return resolve({ data: single ? null : [], error: null })
      }
      return c
    },
  },
}))
vi.mock("@/lib/sso-providers.js", () => ({
  getSsoProviders: () => h.providers.map((id) => ({ id })),
  getSsoProvider: (id: string) => (h.providers.includes(id) ? { id } : undefined),
  ssoLinkExistingEnabled: () => false,
}))
vi.mock("@/lib/surface-profile.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  surfaceSsoOnly: () => h.ssoOnly,
}))
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { logTransaction: h.ledger } }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/journey/track.js", () => ({ trackJourneyStep: vi.fn() }))
vi.mock("@/ee/billing/signup-gate-seam.js", () => ({ compareWithPluginGate: vi.fn() }))
vi.mock("@/ee/lib/signup-grant-config.js", () => ({
  getSignupGrantConfig: async () => ({ publicEmailDomains: new Set<string>(), domainOthersMax: undefined, cookieRule: false }),
}))

import { decideSignupGrant, evaluateSignupGrant, withheldForProviderOnly } from "../signup-grant-policy.js"
import { grantIdentityOf, readGrantIdentity } from "../signup-grant-identity.js"
import { retryIdentityWithhold } from "../signup-grant-identity-retry.js"
import { runSignupGrantClaim, takeBackFromSiblings } from "../signup-grant.js"
import { TIER_CREDITS } from "../stripe-config.js"

const USER = "00000000-0000-4000-8000-000000000001"
const COLLEAGUE = "00000000-0000-4000-8000-000000000002"
const HEX64 = "a".repeat(64)
const LOG = { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never
const CLAIM = { userId: USER, browserKey: HEX64, deviceKey: HEX64, ipHash: "office", ipScheme: "client" as const, address: "203.0.113.7" }

/** An account the SSO path created: an address, so "email" to the sign-in service, and the mark only the server can write. */
function ssoAccount(id: string, email: string, provider = "corp") {
  h.users.set(id, { email, app_metadata: { provider: "email", providers: ["email"], sso: provider, sso_subject: `sub-${id}` } })
}

function claimAnswers(row: Record<string, unknown>) {
  h.rpc.mockImplementation(async (name: string) => (name === "claim_signup_grant" || name === "activate_signup_grant" ? { data: [row], error: null } : { data: [], error: null }))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.providers = ["corp"]
  h.ssoOnly = true
  h.users.clear()
  h.others = 0
  h.siblings = []
  h.claimRow = null
  h.updates = []
  h.ledger.mockResolvedValue(true)
})

describe("grantIdentityOf: which accounts the deployment's identity provider vouches for", () => {
  it("the mark names a configured provider: vouched, and it decides where that provider is the only way in", () => {
    expect(grantIdentityOf({ sso: "corp" })).toEqual({ vouched: true, decides: true })
    h.ssoOnly = false
    expect(grantIdentityOf({ sso: "corp" })).toEqual({ vouched: true, decides: false })
  })

  it("no mark, an empty one, or one naming a provider this deployment does not configure: not vouched", () => {
    for (const meta of [undefined, null, {}, { sso: "" }, { sso: 7 }, { sso: "someone-else" }]) {
      expect(grantIdentityOf(meta)).toEqual({ vouched: false, decides: false })
    }
  })

  it("reads only app_metadata: a mark a client wrote into user_metadata vouches for nothing", async () => {
    h.users.set(USER, { email: "a@corp.example", app_metadata: { providers: ["email"] }, user_metadata: { sso: "corp" } })
    expect(await readGrantIdentity(USER, LOG)).toEqual({ vouched: false, decides: false })
  })

  it("a deployment with no identity provider vouches for nobody, without a read", async () => {
    h.providers = []
    ssoAccount(USER, "a@corp.example")
    expect(await readGrantIdentity(USER, LOG)).toEqual({ vouched: false, decides: false })
  })
})

describe("decideSignupGrant: an account the identity provider vouches for", () => {
  const crowd = { browserKeyOthers: 3, deviceKeySameIpOthers: 3, deviceKeyOthers: 9, ipClaimsInWindow: 40, netClaimsInWindow: 40, ipEverOthers: 40, domainOthers: 40, similarEmailOthers: 2 }

  it("where the provider is the only way in, no signal decides: granted", () => {
    expect(decideSignupGrant({ providers: ["email"], counts: crowd, keyless: true, identity: { vouched: true, decides: true } })).toEqual({ decision: "granted", reasons: [] })
  })

  it("where people can sign in another way too, only the provider gate is lifted", () => {
    expect(decideSignupGrant({ providers: ["email"], counts: null, identity: { vouched: true, decides: false } })).toEqual({ decision: "granted", reasons: [] })
    const out = decideSignupGrant({ providers: ["email"], counts: crowd, identity: { vouched: true, decides: false } })
    expect(out.decision).toBe("withheld")
    expect(out.reasons).not.toContain("email_only_provider")
    expect(out.reasons).toContain("ip_velocity")
  })

  it("an account with a password only is withheld as before, also on an SSO-only deployment", () => {
    expect(decideSignupGrant({ providers: ["email"], counts: null, identity: { vouched: false, decides: false } })).toEqual({ decision: "withheld", reasons: ["email_only_provider"] })
    expect(decideSignupGrant({ providers: ["email"], counts: null })).toEqual({ decision: "withheld", reasons: ["email_only_provider"] })
  })

  it("withheldForProviderOnly: that reason alone", () => {
    expect(withheldForProviderOnly(["email_only_provider"])).toBe(true)
    for (const reasons of [[], null, undefined, ["email_only_provider", "ip_velocity"], ["ip_velocity"]]) expect(withheldForProviderOnly(reasons)).toBe(false)
  })
})

describe("the switch from one payer to users who pay for themselves, SSO the only sign-in", () => {
  it("an existing SSO account gets the free plan's credits on its next visit, whatever its colleagues' claims look like", async () => {
    ssoAccount(USER, "dana@corp.example")
    h.others = 40 // every colleague: the same office network, the same domain, the same hour
    claimAnswers({ did_claim: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" })

    expect(await evaluateSignupGrant(CLAIM, LOG)).toEqual({ decision: "granted", reasons: [] })
    const out = await runSignupGrantClaim(CLAIM, LOG)

    expect(out).toMatchObject({ state: "granted", granted: true })
    expect(h.rpc).toHaveBeenCalledWith("claim_signup_grant", { p_user_id: USER, p_grant_amount: 300, p_withhold: false })
    expect(h.ledger).toHaveBeenCalledTimes(1)
    expect(h.ledger).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, amount: 300, source: "signup_grant" }))
    // Nobody's gift is taken back on its account.
    expect(h.rpc.mock.calls.filter(([name]) => name !== "claim_signup_grant")).toEqual([])
  })

  it("once only: a second claim that finds the account granted moves no credit", async () => {
    ssoAccount(USER, "dana@corp.example")
    claimAnswers({ did_claim: false, old_credits: 300, new_credits: 300, state: "granted" })

    const out = await runSignupGrantClaim(CLAIM, LOG)

    expect(out).toMatchObject({ state: "granted", granted: false })
    expect(h.ledger).not.toHaveBeenCalled()
  })

  it("an operator's password account on the same deployment is still withheld until it buys", async () => {
    h.users.set(USER, { email: "ops@corp.example", app_metadata: { provider: "email", providers: ["email"] } })
    expect(await evaluateSignupGrant(CLAIM, LOG)).toEqual({ decision: "withheld", reasons: ["email_only_provider"] })
  })

  it("a withheld account's claim takes nothing back from a colleague the provider vouches for", async () => {
    ssoAccount(COLLEAGUE, "noa@corp.example")
    h.siblings = [{ user_id: COLLEAGUE }]

    const taken = await takeBackFromSiblings({ userId: USER, browserKey: HEX64, deviceKey: HEX64, ipHash: "office", reasons: ["email_only_provider", "ip_velocity"] }, LOG)

    expect(taken).toEqual([])
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe("retryIdentityWithhold: an account withheld before the provider's word was read", () => {
  beforeEach(() => claimAnswers({ did_activate: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }))

  it("SSO the only sign-in: granted on the next visit, whatever it was withheld for", async () => {
    ssoAccount(USER, "dana@corp.example")
    h.claimRow = { browser_key: HEX64, device_key: HEX64, decision: "withheld", reasons: ["email_only_provider", "ip_velocity", "domain_reuse"] }

    expect(await retryIdentityWithhold(USER, LOG)).toEqual({ retried: true, state: "granted", activated: true })
    expect(h.rpc).toHaveBeenCalledWith("activate_signup_grant", { p_user_id: USER, p_grant_amount: 300 })
    expect(h.ledger).toHaveBeenCalledTimes(1)
    expect(h.updates).toContainEqual({ table: "signup_signals", values: expect.objectContaining({ decision: "granted", reasons: [] }) })
  })

  it("another sign-in exists too: granted only when the provider gate was the one reason", async () => {
    h.ssoOnly = false
    ssoAccount(USER, "dana@corp.example")
    h.claimRow = { browser_key: HEX64, device_key: HEX64, decision: "withheld", reasons: ["email_only_provider", "ip_velocity"] }
    expect(await retryIdentityWithhold(USER, LOG)).toEqual({ retried: false, state: "withheld", activated: false })
    expect(h.rpc).not.toHaveBeenCalled()

    h.claimRow = { browser_key: HEX64, device_key: HEX64, decision: "withheld", reasons: ["email_only_provider"] }
    expect(await retryIdentityWithhold(USER, LOG)).toEqual({ retried: true, state: "granted", activated: true })
  })

  it("an account the provider does not vouch for is left alone", async () => {
    h.users.set(USER, { email: "ops@corp.example", app_metadata: { providers: ["email"] } })
    h.claimRow = { browser_key: null, device_key: null, decision: "withheld", reasons: ["email_only_provider"] }

    expect(await retryIdentityWithhold(USER, LOG)).toEqual({ retried: false, state: "withheld", activated: false })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("the activation that finds the account already moved reports it and writes no second ledger line", async () => {
    ssoAccount(USER, "dana@corp.example")
    claimAnswers({ did_activate: false, old_credits: 300, new_credits: 300, state: "granted" })

    expect(await retryIdentityWithhold(USER, LOG)).toEqual({ retried: true, state: "granted", activated: false })
    expect(h.ledger).not.toHaveBeenCalled()
  })
})
