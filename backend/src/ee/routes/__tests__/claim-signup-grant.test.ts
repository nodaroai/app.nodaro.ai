import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createHash } from "node:crypto"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route/lib import
// ---------------------------------------------------------------------------

const { mockFrom, mockRpc, mockLogTransaction, mockInvalidateBalanceCache, mockGetUserById } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockLogTransaction: vi.fn().mockResolvedValue(true),
  mockInvalidateBalanceCache: vi.fn(),
  mockGetUserById: vi.fn(),
}))

/** A stand-in answer for the identity-provider retry; null runs the real one. */
const identityRetry = vi.hoisted(() => ({ answer: null as null | { retried: boolean; state: string; activated: boolean }, calls: [] as string[] }))
vi.mock("@/ee/billing/signup-grant-identity-retry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ee/billing/signup-grant-identity-retry.js")>()
  return {
    retryIdentityWithhold: async (userId: string, log: never) => {
      identityRetry.calls.push(userId)
      return identityRetry.answer ?? actual.retryIdentityWithhold(userId, log)
    },
  }
})

vi.mock("@/ee/billing/free-grant-scope.js", async (original) => {
  const scope = await original<typeof import("@/ee/billing/free-grant-scope.js")>()
  return { ...scope, signupGrantsEnabled: vi.fn(async () => scope.signupGrantsApply()) }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: { admin: { getUserById: (...args: unknown[]) => mockGetUserById(...args) } },
  },
}))

vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: { logTransaction: mockLogTransaction },
}))

// The real module drags in the OpenAPI registry, the billing context and the
// credit-guard implementation; the route only needs the cache invalidator.
vi.mock("@/ee/routes/credits.js", () => ({
  invalidateBalanceCache: mockInvalidateBalanceCache,
}))
// The leaf the consumers read from forwards to the mock above.
vi.mock("@/ee/billing/balance-cache.js", async () => ({ invalidateBalanceCache: (await import("@/ee/routes/credits.js")).invalidateBalanceCache }))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { claimSignupGrantRoutes } from "../claim-signup-grant.js"
import { TIER_CREDITS } from "../../billing/stripe-config.js"
import { __resetDeploymentPayerForTests, __setDeploymentPayerForTests } from "../../../lib/deployment-payer.js"

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const PAYER_ID = "00000000-0000-4000-8000-0000000000c3"
const CALLER_IP = "203.0.113.5"
/** What callerKeyHash MUST derive: the caller's hashed network — for an IPv4
 *  caller behind Caddy, sha256 of Caddy's single X-Forwarded-For entry (no
 *  NETWORK_HASH_SECRET in tests; lib/client-address.ts). */
const EXPECTED_IP_HASH = createHash("sha256").update(CALLER_IP).digest("hex")
/** The caller's neighbourhood (`neighbourhoodKey`: the /24), hashed the same way (migration 507). */
const EXPECTED_NET_HASH = createHash("sha256").update("203.0.113.0/24").digest("hex")
const HEX64 = "a".repeat(64)
const OTHER_HEX64 = "b".repeat(64)

// ---------------------------------------------------------------------------
// Supabase chain doubles
// ---------------------------------------------------------------------------

type Result = { data: unknown; error: unknown }

interface Doubles {
  profiles: { select: ReturnType<typeof vi.fn>; eq: ReturnType<typeof vi.fn>; single: ReturnType<typeof vi.fn> }
  signals: { upsert: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; select: ReturnType<typeof vi.fn> }
  /** Every (column, value) pair passed to `.neq()` across all head counts. */
  neqCalls: Array<[string, unknown]>
  /** Every filter applied to a `signup_signals` UPDATE, as [kind, column, value]. */
  updateFilters: Array<[string, string, unknown]>
}

/** Per-rule head counts the policy reads back; every rule defaults to "nobody else". */
interface Counts {
  browser?: number
  deviceSameIp?: number
  device?: number
  ip?: number
}

function wireSupabase(opts: {
  profile?: Result
  signal?: Result
  rpc?: Result
  providers?: string[] | null
  counts?: Counts
  /** The account's own claim row, as the keyed retry reads it (`.maybeSingle()`). */
  claimRow?: Result
}): Doubles {
  mockGetUserById.mockResolvedValue(
    opts.providers === null
      ? { data: null, error: { message: "gotrue unreachable" } }
      : { data: { user: { app_metadata: { providers: opts.providers ?? ["google"] } } }, error: null },
  )
  const profiles = {
    select: vi.fn(() => profiles),
    eq: vi.fn(() => profiles),
    single: vi.fn().mockResolvedValue(opts.profile ?? { data: { free_grant_state: "unclaimed" }, error: null }),
  } as unknown as Doubles["profiles"]

  // A thenable filter chain: the policy awaits `.eq(...).neq(...)` directly.
  // Which rule is being counted is recoverable from the filters applied.
  const neqCalls: Array<[string, unknown]> = []
  function headChain() {
    const filters: Record<string, unknown> = {}
    const chain = {
      eq: (col: string, v: unknown) => { filters[col] = v; return chain },
      neq: (col: string, v: unknown) => { neqCalls.push([col, v]); return chain },
      gte: () => chain,
      maybeSingle: () => Promise.resolve(opts.claimRow ?? { data: null, error: null }),
      then: (resolve: (r: { count: number; error: null }) => void) => {
        const c = opts.counts ?? {}
        let count = 0
        if ("browser_key" in filters) count = c.browser ?? 0
        else if ("device_key" in filters && "ip_hash" in filters) count = c.deviceSameIp ?? 0
        else if ("device_key" in filters) count = c.device ?? 0
        else if ("ip_hash" in filters) count = c.ip ?? 0
        resolve({ count, error: null })
      },
    }
    return chain
  }
  // `.update()` is used by two writers: the decision write (eq/eq) and the
  // late keyed-claim backfill (eq/eq + is/is). Every filter is recorded so a
  // test can pin WHICH rows a write was allowed to touch.
  const updateFilters: Array<[string, string, unknown]> = []
  const updateChain = {
    eq: vi.fn((col: string, v: unknown) => { updateFilters.push(["eq", col, v]); return updateChain }),
    is: vi.fn((col: string, v: unknown) => { updateFilters.push(["is", col, v]); return updateChain }),
    then: (r: (x: Result) => void) => r({ data: null, error: null }),
  }
  const signals = {
    upsert: vi.fn().mockResolvedValue(opts.signal ?? { data: null, error: null }),
    select: vi.fn(() => headChain()),
    update: vi.fn(() => updateChain),
  }

  mockFrom.mockImplementation((table: string) => {
    if (table === "profiles") return profiles
    if (table === "signup_signals") return signals
    // Best-effort telemetry (app_reports) may land here after a 500.
    return { insert: vi.fn().mockResolvedValue({ data: null, error: null }) }
  })

  mockRpc.mockResolvedValue(
    opts.rpc ?? { data: [{ did_claim: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }], error: null },
  )

  return { profiles, signals, neqCalls, updateFilters }
}

// ---------------------------------------------------------------------------
// Test app
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  mockLogTransaction.mockResolvedValue(true)

  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-test-user-id"]
    if (typeof header === "string" && header) req.userId = header
  })
  await app.register(async (instance) => {
    await claimSignupGrantRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

function claim(body?: unknown, userId: string | null = TEST_USER_ID) {
  const headers: Record<string, string> = { "x-forwarded-for": `${CALLER_IP}, 10.0.0.1` }
  if (userId) headers["x-test-user-id"] = userId
  return app.inject({
    method: "POST",
    url: "/v1/credits/claim-signup-grant",
    headers,
    ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
  })
}

/** The single object handed to `.upsert()`. */
function upsertedRow(doubles: Doubles): Record<string, unknown> {
  expect(doubles.signals.upsert).toHaveBeenCalledTimes(1)
  return doubles.signals.upsert.mock.calls[0]![0] as Record<string, unknown>
}

// ---------------------------------------------------------------------------

describe("POST /v1/credits/claim-signup-grant — auth", () => {
  it("401s without a session", async () => {
    wireSupabase({})
    const res = await claim({}, null)
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe("unauthorized")
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe("POST /v1/credits/claim-signup-grant — already decided", () => {
  it("is an idempotent no-op once granted: no signal row, no RPC", async () => {
    const doubles = wireSupabase({ profile: { data: { free_grant_state: "granted" }, error: null } })
    const res = await claim({ browserKey: HEX64 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: false })
    expect(doubles.signals.upsert).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockLogTransaction).not.toHaveBeenCalled()
  })

  it("a withheld account the deployment's identity provider vouches for is answered by that retry, with no new claim", async () => {
    wireSupabase({ profile: { data: { free_grant_state: "withheld" }, error: null } })
    identityRetry.answer = { retried: true, state: "granted", activated: true }
    try {
      const res = await claim({})
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ state: "granted", granted: true })
      expect(identityRetry.calls).toContain(TEST_USER_ID)
      expect(mockRpc).not.toHaveBeenCalled()
    } finally {
      identityRetry.answer = null
    }
  })

  it("passes 'withheld' through untouched (PR 2 sets it; PR 1 only reports it)", async () => {
    const doubles = wireSupabase({ profile: { data: { free_grant_state: "withheld" }, error: null } })
    const res = await claim({})
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(doubles.signals.upsert).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe("POST /v1/credits/claim-signup-grant — a keyed claim that lost the race", () => {
  /** An account decided `ageMs` ago, i.e. one the fallback may have claimed. */
  const decidedAge = (ageMs: number) =>
    wireSupabase({
      profile: {
        data: { free_grant_state: "granted", created_at: new Date(Date.now() - ageMs).toISOString() },
        error: null,
      },
    })

  it("still records its fingerprints when the keyless fallback decided first", async () => {
    // The premise behind the thin-client fast path (`isKnownThinClientOrigin`)
    // is that studio/person/recast/voice ship no keyed claim. The day one of
    // them does, its balance read lands first and this POST no-ops — and the
    // fingerprints would be lost for good. This account's own decision stays
    // keyless, but browser_match / device_cluster score every FUTURE signup
    // against these rows, so the observation must survive.
    const doubles = decidedAge(10_000)
    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })

    expect(res.json()).toEqual({ state: "granted", granted: false })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(doubles.signals.upsert).not.toHaveBeenCalled()
    expect(doubles.signals.update).toHaveBeenCalledWith({ browser_key: HEX64, device_key: OTHER_HEX64 })
    // Scoped to this account's claim row, and ONLY while it carries no keys —
    // a claim may fill a blank, never rewrite an observation already made.
    expect(doubles.updateFilters).toEqual([
      ["eq", "user_id", TEST_USER_ID],
      ["eq", "source", "claim"],
      ["is", "browser_key", null],
      ["is", "device_key", null],
    ])
  })

  it("writes nothing for a returning user — an old account is not a lost race", async () => {
    const doubles = decidedAge(3 * 60 * 1000)
    const res = await claim({ browserKey: HEX64 })
    expect(res.json()).toEqual({ state: "granted", granted: false })
    expect(doubles.signals.update).not.toHaveBeenCalled()
  })

  it("writes nothing when the claim carries no keys, or the age is unknown", async () => {
    const keyless = decidedAge(10_000)
    expect((await claim({})).statusCode).toBe(200)
    expect(keyless.signals.update).not.toHaveBeenCalled()

    const ageless = wireSupabase({ profile: { data: { free_grant_state: "granted" }, error: null } })
    expect((await claim({ browserKey: HEX64 })).statusCode).toBe(200)
    expect(ageless.signals.update).not.toHaveBeenCalled()
  })
})

describe("POST /v1/credits/claim-signup-grant — the claim", () => {
  it("records the signals, claims via the RPC, and reports the new state", async () => {
    const doubles = wireSupabase({})
    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })

    expect(upsertedRow(doubles)).toEqual({
      user_id: TEST_USER_ID,
      browser_key: HEX64,
      device_key: OTHER_HEX64,
      ip_hash: EXPECTED_IP_HASH,
      // A real client address was read, so this network may be offered for blocking.
      ip_scheme: "client",
      // Its neighbourhood (the /24), hashed like the address; TEST-NET is nobody's server.
      net_key_hash: EXPECTED_NET_HASH,
      hosting: false,
      // The browser had no signed cookie, so the claim gave it one; its keyed hash is recorded.
      cookie_key: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: "claim",
    })
    // A KEYED claim may overwrite a keyless row the balance-read fallback
    // left first — the fingerprints are the observation worth keeping.
    expect(doubles.signals.upsert.mock.calls[0]![1]).toEqual({
      onConflict: "user_id,source",
      ignoreDuplicates: false,
    })

    expect(mockRpc).toHaveBeenCalledWith("claim_signup_grant", {
      p_user_id: TEST_USER_ID,
      p_grant_amount: TIER_CREDITS.free,
      p_withhold: false,
    })
  })

  it("derives ip_hash on the SERVER — the body cannot supply or override it", async () => {
    const doubles = wireSupabase({})
    const forged = createHash("sha256").update("198.51.100.9").digest("hex")
    const res = await claim({
      browserKey: HEX64,
      ip_hash: forged,
      ipHash: forged,
      ip: "198.51.100.9",
      "x-forwarded-for": "198.51.100.9",
    })

    expect(res.statusCode).toBe(200)
    const row = upsertedRow(doubles)
    expect(row.ip_hash).toBe(EXPECTED_IP_HASH)
    expect(row.ip_hash).not.toBe(forged)
    // No body key reaches the insert other than the two fingerprints.
    expect(Object.keys(row).sort()).toEqual(["browser_key", "cookie_key", "device_key", "hosting", "ip_hash", "ip_scheme", "net_key_hash", "source", "user_id"])
  })

  it("logs the top-up and invalidates the balance cache when credits actually rose", async () => {
    wireSupabase({})
    await claim({})
    expect(mockLogTransaction).toHaveBeenCalledWith({
      userId: TEST_USER_ID,
      amount: TIER_CREDITS.free,
      creditType: "subscription",
      source: "signup_grant",
      description: "Free signup grant",
      balanceAfter: TIER_CREDITS.free,
    })
    expect(mockInvalidateBalanceCache).toHaveBeenCalledWith(TEST_USER_ID)
  })

  it("writes no ledger row when the balance did not move (the PR-1 no-op case)", async () => {
    // While the column DEFAULT still stands, a fresh profile already holds
    // 1,500 — GREATEST() changes nothing, so there is nothing to log.
    wireSupabase({
      rpc: {
        data: [{ did_claim: true, old_credits: TIER_CREDITS.free, new_credits: TIER_CREDITS.free, state: "granted" }],
        error: null,
      },
    })
    const res = await claim({})
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(mockLogTransaction).not.toHaveBeenCalled()
    expect(mockInvalidateBalanceCache).not.toHaveBeenCalled()
  })

  it("reports granted:false when a concurrent claim won the race", async () => {
    wireSupabase({
      rpc: {
        data: [{ did_claim: false, old_credits: TIER_CREDITS.free, new_credits: TIER_CREDITS.free, state: "granted" }],
        error: null,
      },
    })
    const res = await claim({})
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: false })
    expect(mockLogTransaction).not.toHaveBeenCalled()
  })

  it("accepts a bare object row from the RPC as well as a one-row array", async () => {
    wireSupabase({
      rpc: { data: { did_claim: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }, error: null },
    })
    const res = await claim({})
    expect(res.json()).toEqual({ state: "granted", granted: true })
  })
})

describe("POST /v1/credits/claim-signup-grant — fingerprints are signals, never gates", () => {
  it.each([
    ["too short", "abc123"],
    ["not hex", "z".repeat(64)],
    ["uppercase hex", "A".repeat(64)],
    ["65 chars", "a".repeat(65)],
    ["a number", 12345],
    ["null", null],
    ["an object", { nested: true }],
  ])("stores null for %s and still claims", async (_label, value) => {
    const doubles = wireSupabase({})
    const res = await claim({ browserKey: value, deviceKey: value })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })
    const row = upsertedRow(doubles)
    expect(row.browser_key).toBeNull()
    expect(row.device_key).toBeNull()
  })

  it("judges each key on its own — one garbage key does not discard the other", async () => {
    const doubles = wireSupabase({})
    const res = await claim({ browserKey: 42, deviceKey: OTHER_HEX64 })
    expect(res.statusCode).toBe(200)
    const row = upsertedRow(doubles)
    expect(row.browser_key).toBeNull()
    expect(row.device_key).toBe(OTHER_HEX64)
  })

  it("a KEYLESS claim never overwrites an existing signal row", async () => {
    const doubles = wireSupabase({})
    await claim({})
    expect(doubles.signals.upsert.mock.calls[0]![1]).toEqual({
      onConflict: "user_id,source",
      ignoreDuplicates: true,
    })
  })

  it("claims with no fingerprints at all", async () => {
    const doubles = wireSupabase({})
    const res = await claim({})
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })
    const row = upsertedRow(doubles)
    expect(row.browser_key).toBeNull()
    expect(row.device_key).toBeNull()
  })

  it("claims when the JSON body is not an object at all", async () => {
    const doubles = wireSupabase({})
    const res = await app.inject({
      method: "POST",
      url: "/v1/credits/claim-signup-grant",
      headers: {
        "x-test-user-id": TEST_USER_ID,
        "x-forwarded-for": CALLER_IP,
        "content-type": "application/json",
      },
      payload: '"nonsense"',
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(upsertedRow(doubles).browser_key).toBeNull()
  })

  it("claims when there is no body at all", async () => {
    const doubles = wireSupabase({})
    const res = await claim()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(upsertedRow(doubles).ip_hash).toBe(EXPECTED_IP_HASH)
  })
})

describe("POST /v1/credits/claim-signup-grant — failure modes", () => {
  it("fails OPEN on a signal-insert error: the grant still lands", async () => {
    wireSupabase({ signal: { data: null, error: { message: "signals table missing" } } })
    const res = await claim({ browserKey: HEX64 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  it("sanitizes a 500 when the RPC fails", async () => {
    wireSupabase({ rpc: { data: null, error: { message: 'function public.claim_signup_grant does not exist' } } })
    const res = await claim({})
    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body.error.code).toBe("internal_error")
    expect(JSON.stringify(body)).not.toContain("claim_signup_grant")
  })

  it("sanitizes a 500 when the profile read fails", async () => {
    const doubles = wireSupabase({
      profile: { data: null, error: { message: 'column profiles.free_grant_state does not exist' } },
    })
    const res = await claim({})
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
    expect(JSON.stringify(res.json())).not.toContain("free_grant_state")
    expect(doubles.signals.upsert).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// PR 2 — the decision reaches the RPC, and the response never explains itself
// ---------------------------------------------------------------------------

const WITHHELD_ROW = { data: [{ did_claim: false, old_credits: 0, new_credits: 0, state: "withheld" }], error: null }

describe("POST /v1/credits/claim-signup-grant — withholding", () => {
  it("withholds an email-only account: RPC told to withhold, no ledger row, state reported", async () => {
    const doubles = wireSupabase({ providers: ["email"], rpc: WITHHELD_ROW })
    const res = await claim({ browserKey: HEX64 })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc).toHaveBeenCalledWith("claim_signup_grant", {
      p_user_id: TEST_USER_ID,
      p_grant_amount: TIER_CREDITS.free,
      p_withhold: true,
    })
    expect(mockLogTransaction).not.toHaveBeenCalled()
    // The reasons land on the signal row for admin review …
    expect(doubles.signals.update).toHaveBeenCalledWith(
      expect.objectContaining({ decision: "withheld", reasons: ["email_only_provider"] }),
    )
    // … and NEVER in the response body.
    expect(JSON.stringify(res.json())).not.toContain("email_only_provider")
  })

  it("withholds a Google account whose browser already claimed for someone else", async () => {
    wireSupabase({ providers: ["google"], counts: { browser: 1 }, rpc: WITHHELD_ROW })
    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })
    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_withhold: true })
  })

  it("grants a Google account with clean signals", async () => {
    wireSupabase({ providers: ["google"] })
    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_withhold: false })
  })

  it("FAILS OPEN when GoTrue cannot be asked about the providers", async () => {
    wireSupabase({ providers: null })
    const res = await claim({ browserKey: HEX64 })
    expect(res.json()).toEqual({ state: "granted", granted: true })
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_withhold: false })
  })

  it("withholds a claim that shows no browser and no device, on that alone (2026-10-12)", async () => {
    // Clean counts, a Google account, GoTrue answering — the one thing against
    // it is that it showed nothing. The reason stands alone on the row, so the
    // next keyed claim can overturn it (the retry below).
    const doubles = wireSupabase({ providers: ["google"], rpc: WITHHELD_ROW })
    const res = await claim({})
    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_withhold: true })
    expect(doubles.signals.update).toHaveBeenCalledWith(expect.objectContaining({ decision: "withheld", reasons: ["keyless"] }))
    expect(JSON.stringify(res.json())).not.toContain("keyless")
  })

  it("counts only OTHER accounts — the claimant's own fresh row is excluded", async () => {
    // A count that included the row just upserted would withhold every first
    // claim from every device. The chain double resolves counts from the
    // filters, so this pins that the policy applies neq(user_id) at all.
    const doubles = wireSupabase({ providers: ["google"] })
    await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })
    expect(doubles.signals.select).toHaveBeenCalledWith("user_id", { count: "exact", head: true })
    // browser, device+ip, device, ip velocity, ip reuse, neighbourhood velocity, signed cookie — seven counts, seven exclusions.
    expect(doubles.neqCalls).toHaveLength(7)
    for (const call of doubles.neqCalls) expect(call).toEqual(["user_id", TEST_USER_ID])
  })
})

describe("POST /v1/credits/claim-signup-grant — a keyed retry of a keyless withhold (2026-10-12)", () => {
  /** Withheld, and the claim row shows no browser and no device. */
  const keylessWithhold = (reasons: string[], extra: Parameters<typeof wireSupabase>[0] = {}) =>
    wireSupabase({
      profile: { data: { free_grant_state: "withheld", created_at: new Date(Date.now() - 10_000).toISOString() }, error: null },
      claimRow: { data: { browser_key: null, device_key: null, decision: "withheld", reasons }, error: null },
      ...extra,
    })
  const ACTIVATED = { data: [{ did_activate: true, old_credits: 0, new_credits: TIER_CREDITS.free, state: "granted" }], error: null }

  it("records the keys, judges the account again with every rule, and activates the grant", async () => {
    const doubles = keylessWithhold(["keyless"], { rpc: ACTIVATED })
    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })

    expect(res.json()).toEqual({ state: "granted", granted: true })
    // The keys land on the row first — only onto a row that carries none.
    expect(doubles.signals.update).toHaveBeenCalledWith({ browser_key: HEX64, device_key: OTHER_HEX64 })
    expect(doubles.updateFilters.slice(0, 4)).toEqual([
      ["eq", "user_id", TEST_USER_ID],
      ["eq", "source", "claim"],
      ["is", "browser_key", null],
      ["is", "device_key", null],
    ])
    // The fresh decision replaces the keyless one …
    expect(doubles.signals.update).toHaveBeenCalledWith(expect.objectContaining({ decision: "granted", reasons: [] }))
    // … and the grant is activated through the purchase path's RPC, never a second claim.
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith("activate_signup_grant", { p_user_id: TEST_USER_ID, p_grant_amount: TIER_CREDITS.free })
    expect(doubles.signals.upsert).not.toHaveBeenCalled()
    expect(mockLogTransaction).toHaveBeenCalledTimes(1)
  })

  it("reports granted:false when a sibling activated first — the state is 'granted', this call moved nothing", async () => {
    keylessWithhold(["keyless"], {
      rpc: { data: [{ did_activate: false, old_credits: TIER_CREDITS.free, new_credits: TIER_CREDITS.free, state: "granted" }], error: null },
    })
    const res = await claim({ browserKey: HEX64 })
    expect(res.json()).toEqual({ state: "granted", granted: false })
    expect(mockLogTransaction).not.toHaveBeenCalled()
  })

  it("stays withheld when the keys bring a device rule with them — and says so on the row, never in the body", async () => {
    const doubles = keylessWithhold(["keyless", "keyless_ip_reuse"], { counts: { browser: 1 } })
    const res = await claim({ browserKey: HEX64 })

    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(doubles.signals.update).toHaveBeenCalledWith(expect.objectContaining({ decision: "withheld", reasons: ["browser_match"] }))
    expect(JSON.stringify(res.json())).not.toContain("browser_match")
  })

  it("leaves a withhold alone when the row already carries keys", async () => {
    const doubles = wireSupabase({
      profile: { data: { free_grant_state: "withheld", created_at: new Date(Date.now() - 10_000).toISOString() }, error: null },
      claimRow: { data: { browser_key: HEX64, device_key: null, decision: "withheld", reasons: ["keyless"] }, error: null },
    })
    const res = await claim({ browserKey: OTHER_HEX64 })
    expect(res.json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(doubles.signals.update).not.toHaveBeenCalledWith(expect.objectContaining({ decision: expect.anything() }))
  })

  it("leaves a withhold alone when any other rule had its say", async () => {
    for (const reasons of [["email_only_provider"], ["keyless", "hosting_network"], ["domain_reuse"]]) {
      vi.clearAllMocks()
      keylessWithhold(reasons)
      const res = await claim({ browserKey: HEX64 })
      expect(res.json()).toEqual({ state: "withheld", granted: false })
      expect(mockRpc).not.toHaveBeenCalled()
    }
  })

  it("does nothing for a keyless claim, or when the row cannot be read", async () => {
    keylessWithhold(["keyless"])
    expect((await claim({})).json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc).not.toHaveBeenCalled()

    vi.clearAllMocks()
    wireSupabase({
      profile: { data: { free_grant_state: "withheld" }, error: null },
      claimRow: { data: null, error: { message: "boom" } },
    })
    expect((await claim({ browserKey: HEX64 })).json()).toEqual({ state: "withheld", granted: false })
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe("POST /v1/credits/claim-signup-grant — a deployment with a single payer", () => {
  // Every run there is billed to the deployment's billing account, so a
  // personal grant is a balance nothing spends. The claim refuses before it
  // reads, records, decides or sets anything — the same answer the admin
  // take-back already gives there.
  afterEach(() => __resetDeploymentPayerForTests())

  it("409 not_applicable: no profile read, no signal row, no RPC, no ledger line, no cookie", async () => {
    __setDeploymentPayerForTests(PAYER_ID)
    wireSupabase({})

    const res = await claim({ browserKey: HEX64, deviceKey: OTHER_HEX64 })

    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({
      error: { code: "not_applicable", message: "Free signup credits do not apply on this deployment." },
    })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockLogTransaction).not.toHaveBeenCalled()
    expect(mockInvalidateBalanceCache).not.toHaveBeenCalled()
    expect(res.headers["set-cookie"]).toBeUndefined()
  })

  it("refuses a withheld account too — the keyed retry never re-judges it", async () => {
    __setDeploymentPayerForTests(PAYER_ID)
    wireSupabase({ profile: { data: { free_grant_state: "withheld" }, error: null } })

    const res = await claim({ browserKey: HEX64 })

    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("not_applicable")
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it("still answers 401 first without a session", async () => {
    __setDeploymentPayerForTests(PAYER_ID)
    wireSupabase({})

    const res = await claim({}, null)

    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe("unauthorized")
  })
})
