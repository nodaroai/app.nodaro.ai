import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ neverLocked: new Set<string>() }))

vi.mock("../../../../lib/supabase.js", async () => (await import("./harness.js")).supabaseModule())
vi.mock("../../../../lib/config.js", () => ({ config: { STRIPE_SECRET_KEY: "sk_test_x", SUPABASE_SERVICE_ROLE_KEY: "k" } }))
vi.mock("../../../lib/account-blocking.js", () => ({
  blockRefusal: async (_admin: string, userId: string) => (mocks.neverLocked.has(userId) ? "target_is_admin" : null),
}))

import { BUYER, ENV, NOW, OTHER, TEST_LINK, asked, db, dropFakePolicy, fake, hoursAgo, resetDb, signal, storedCheck, storedLock, useFakePolicy } from "./harness.js"
import { findPurchaseLock, purchaseLockOf } from "../linked-lock.js"

const U3 = "00000000-0000-4000-8000-00000000b003"

beforeEach(() => {
  resetDb()
  useFakePolicy()
  vi.stubEnv("RUNTIME_ENV", ENV)
  mocks.neverLocked = new Set()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.mocked(console.warn).mockClear()
})

afterEach(() => {
  dropFakePolicy()
})

/** OTHER is locked an hour ago; BUYER is the account asking. */
function lockOther() {
  db.tables.purchase_locks = [storedLock({ id: "lock-other", user_id: OTHER })]
}

/** OTHER is locked, and the fake policy links BUYER to it. */
function linked() {
  lockOther()
  db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" }), signal(OTHER, { browser_key: "b1" })]
}

describe("an account's own lock", () => {
  it("holds it, and is answered before any link is looked at", async () => {
    linked()
    db.tables.purchase_locks = [...db.tables.purchase_locks!, storedLock({ id: "mine" })]
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: "own", lock: { id: "mine" } })
    expect(fake.linked).toEqual([])
    expect(asked).not.toContain("signup_signals")
  })

  it("is the only one that counts while no policy is registered", async () => {
    linked()
    dropFakePolicy()
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(asked).not.toContain("signup_signals")
    db.tables.purchase_locks = [...db.tables.purchase_locks!, storedLock({ id: "mine" })]
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: "own", lock: { id: "mine" } })
  })
})

describe("nothing locked anywhere", () => {
  it("frees the account after one read, and asks the policy nothing", async () => {
    db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" }), signal(OTHER, { browser_key: "b1" })]
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(asked).toEqual(["purchase_locks"])
    expect(fake.linked).toEqual([])
  })

  it("counts released, lapsed and other installs' locks as nothing", async () => {
    db.tables.purchase_locks = [
      storedLock({ user_id: OTHER, released_at: hoursAgo(0.5) }),
      storedLock({ user_id: OTHER, expires_at: hoursAgo(0.1) }),
      storedLock({ user_id: OTHER, runtime_env: "staging" }),
    ]
    db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" }), signal(OTHER, { browser_key: "b1" })]
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(fake.linked).toEqual([])
  })
})

describe("what the policy is handed", () => {
  it("every lock in force in this install as a candidate, with all of its account's sign-ups, whatever they share", async () => {
    db.tables.purchase_locks = [
      storedLock({ id: "lock-other", user_id: OTHER, locked_at: hoursAgo(2) }),
      storedLock({ id: "lock-u3", user_id: U3 }),
      storedLock({ id: "lock-released", user_id: "released", released_at: hoursAgo(0.5) }),
      storedLock({ id: "lock-staging", user_id: "staging", runtime_env: "staging" }),
    ]
    db.tables.signup_signals = [
      signal(BUYER, { browser_key: "b1", created_at: hoursAgo(3) }),
      signal(OTHER, { device_key: "o1", browser_key: "o2", ip_hash: "o3", cookie_key: "o4", domain_key: "o5", net_key_hash: "o6", created_at: hoursAgo(5) }),
      signal(OTHER, { browser_key: "o7", created_at: hoursAgo(6) }),
      signal(OTHER, { browser_key: "o8", source: "signup" }),
      signal(U3, { cookie_key: "u1", created_at: hoursAgo(8) }),
    ]
    await findPurchaseLock(BUYER, NOW)

    expect(fake.linked).toHaveLength(1)
    const ctx = fake.linked[0]!
    expect(ctx.now).toBe(NOW.toISOString())
    const candidates = [...ctx.candidates].sort((a, b) => a.lock.id.localeCompare(b.lock.id))
    expect(candidates).toEqual([
      {
        lock: { id: "lock-other", userId: OTHER, lockedAt: hoursAgo(2) },
        signals: [
          { deviceKey: "o1", browserKey: "o2", ipHash: "o3", cookieKey: "o4", domainKey: "o5", netKeyHash: "o6", createdAt: hoursAgo(5) },
          { deviceKey: null, browserKey: "o7", ipHash: null, cookieKey: null, domainKey: null, netKeyHash: null, createdAt: hoursAgo(6) },
        ],
      },
      {
        lock: { id: "lock-u3", userId: U3, lockedAt: hoursAgo(1) },
        signals: [{ deviceKey: null, browserKey: null, ipHash: null, cookieKey: "u1", domainKey: null, netKeyHash: null, createdAt: hoursAgo(8) }],
      },
    ])
  })

  it("a locked account with no sign-up on record, with none", async () => {
    lockOther()
    db.tables.signup_signals = [signal(BUYER, { browser_key: "b1" })]
    await findPurchaseLock(BUYER, NOW)
    expect(fake.linked[0]!.candidates).toEqual([{ lock: { id: "lock-other", userId: OTHER, lockedAt: hoursAgo(1) }, signals: [] }])
  })

  it("the asking account's own sign-ups, newest first, a handful at most, every signal included", async () => {
    lockOther()
    db.tables.signup_signals = [
      ...Array.from({ length: 6 }, (_, i) => signal(BUYER, { browser_key: `b${i}`, created_at: hoursAgo(i + 1) })),
      signal(BUYER, { browser_key: "elsewhere", source: "signup", created_at: hoursAgo(0.5) }),
    ]
    await findPurchaseLock(BUYER, NOW)
    const mine = fake.linked[0]!.asker.signals
    expect(mine.map((s) => s.browserKey)).toEqual(["b0", "b1", "b2", "b3", "b4"])
    expect(Object.keys(mine[0]!).sort()).toEqual(["browserKey", "cookieKey", "createdAt", "deviceKey", "domainKey", "ipHash", "netKeyHash"])
  })

  it("what is on record of the asking account in this install", async () => {
    linked()
    db.tables.profiles = [{ id: BUYER, created_at: hoursAgo(100) }]
    db.tables.payment_checks = [
      storedCheck({ succeeded: true, occurred_at: hoursAgo(20) }),
      storedCheck({ succeeded: true, occurred_at: hoursAgo(10) }),
      storedCheck({ succeeded: false, occurred_at: hoursAgo(30) }),
      storedCheck({ succeeded: true, runtime_env: "staging", occurred_at: hoursAgo(40) }),
      storedCheck({ succeeded: true, user_id: OTHER, occurred_at: hoursAgo(50) }),
    ]
    await findPurchaseLock(BUYER, NOW)
    expect(fake.linked[0]!.asker.facts).toEqual({ createdAt: hoursAgo(100), payments: 2, firstPaidAt: hoursAgo(20), lastPaidAt: hoursAgo(10) })
  })

  it("nothing at all when the asking account has no sign-up on record", async () => {
    lockOther()
    db.tables.signup_signals = [signal(OTHER, { browser_key: "b1" }), signal(BUYER, { browser_key: "b1", source: "signup" })]
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(fake.linked).toEqual([])
  })

  it("every locked account however many: their sign-ups are read in parts", async () => {
    const ring = Array.from({ length: 250 }, (_, i) => `ring-${i}`)
    db.tables.purchase_locks = ring.map((user_id, i) => storedLock({ id: `lock-${i}`, user_id }))
    db.tables.signup_signals = [...ring.map((id) => signal(id, { browser_key: `other-${id}` })), signal("ring-249", { browser_key: "b1" }), signal(BUYER, { browser_key: "b1" })]
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: TEST_LINK, lock: { id: "lock-249" } })
    expect(fake.linked[0]!.candidates).toHaveLength(250)
    // The asker's own sign-ups, then the locked accounts' in three parts.
    expect(asked.filter((t) => t === "signup_signals")).toHaveLength(4)
  })
})

describe("the policy's answer", () => {
  it("names the lock that holds the account, and how they are linked", async () => {
    linked()
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: TEST_LINK, lock: { id: "lock-other", userId: OTHER } })
    fake.linkAnswer = (ctx) => ({ lockId: ctx.candidates[0]!.lock.id, via: "test_other_link" })
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: "test_other_link", lock: { id: "lock-other" } })
  })

  it("frees the account when it names no lock, a lock that is not a candidate, or is not an answer", async () => {
    linked()
    for (const answer of [null, undefined, { lockId: "not-a-candidate", via: TEST_LINK }, { lockId: 7, via: TEST_LINK }, { lockId: "lock-other", via: 7 }, { lockId: "lock-other" }]) {
      fake.linkAnswer = () => answer
      expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    }
  })

  it("never holds an account that may not be blocked; its own lock still does", async () => {
    linked()
    mocks.neverLocked = new Set([BUYER])
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    db.tables.purchase_locks = [...db.tables.purchase_locks!, storedLock({ id: "mine" })]
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: "own" })
  })
})

describe("failing open", () => {
  it("when the sign-ups cannot be read: only the account's own lock counts", async () => {
    linked()
    db.failReads = new Set(["signup_signals"])
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(console.warn).toHaveBeenCalled()

    db.tables.purchase_locks = [...db.tables.purchase_locks!, storedLock({ id: "mine" })]
    expect(await findPurchaseLock(BUYER, NOW)).toMatchObject({ via: "own" })
  })

  it("when the asking account cannot be read", async () => {
    linked()
    db.failReads = new Set(["profiles"])
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })

  it("when the policy throws", async () => {
    linked()
    fake.linkAnswer = () => {
      throw new Error("policy broke")
    }
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })

  it("when the policy answers a promise, even one that would name the lock", async () => {
    linked()
    fake.linkAnswer = async (ctx) => ({ lockId: ctx.candidates[0]!.lock.id, via: TEST_LINK })
    expect(await findPurchaseLock(BUYER, NOW)).toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })
})

describe("asked from a purchase route", () => {
  it("answers nothing, and throws nothing, when the lock cannot be read", async () => {
    db.failReads = new Set(["purchase_locks"])
    await expect(findPurchaseLock(BUYER, NOW)).rejects.toThrow()
    await expect(purchaseLockOf(BUYER)).resolves.toBeNull()
  })

  it("answers the lock in force now", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    try {
      linked()
      await expect(purchaseLockOf(BUYER)).resolves.toMatchObject({ via: TEST_LINK, lock: { id: "lock-other" } })
      vi.setSystemTime(new Date(Date.parse(hoursAgo(-5))))
      await expect(purchaseLockOf(BUYER)).resolves.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
