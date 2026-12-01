import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../../lib/supabase.js", async () => (await import("./harness.js")).supabaseModule())
vi.mock("../../../../lib/config.js", () => ({ config: { STRIPE_SECRET_KEY: "sk_test_x", SUPABASE_SERVICE_ROLE_KEY: "k" } }))

import { ADMIN, BUYER, ENV, NOW, OTHER, TEST_OTHER_RULE, TEST_RULE, asked, attempt, db, hoursAgo, resetDb, rows, storedCheck, storedLock } from "./harness.js"
import type { GuardDecision } from "../rules.js"
import {
  accountFactsOf,
  anyOpenLock,
  checksAround,
  createLock,
  findAttemptCheck,
  freezeLock,
  hoursFrom,
  insertAttemptCheck,
  lastReleaseOf,
  lockEnd,
  lockHasChecks,
  lockedAccountsWithCardholder,
  openLocks,
  openLocksOf,
  paidSince,
  recordDecision,
  releaseLock,
  settleCheck,
} from "../store.js"

const retry: GuardDecision = { steps: [{ question: "test_question", answer: false }], outcome: "retry", rule: null }
const locked: GuardDecision = { steps: [{ question: "test_question", answer: true }], outcome: "locked", rule: TEST_RULE }

const ids = (list: ReadonlyArray<{ id: string }>) => list.map((c) => c.id)

beforeEach(() => {
  resetDb()
  vi.stubEnv("RUNTIME_ENV", ENV)
})

describe("the moments a lock is counted in", () => {
  it("are hours before or after a moment, and a lock's end from its attempt", () => {
    expect(hoursFrom(NOW, -3)).toBe(hoursAgo(3))
    expect(hoursFrom(NOW, 2)).toBe(hoursAgo(-2))
    expect(lockEnd(NOW, 5).toISOString()).toBe(hoursAgo(-5))
  })
})

describe("the locks in force", () => {
  it("are this install's, not released and not lapsed", async () => {
    db.tables.purchase_locks = [
      storedLock({ id: "in-force" }),
      storedLock({ id: "released", user_id: OTHER, released_at: hoursAgo(0.5) }),
      storedLock({ id: "lapsed", user_id: "u3", expires_at: hoursAgo(0.1) }),
      storedLock({ id: "staging", user_id: "u4", runtime_env: "staging" }),
    ]
    expect(ids(await openLocksOf([BUYER, OTHER, "u3", "u4"], NOW))).toEqual(["in-force"])
    expect(await anyOpenLock(NOW)).toBe(true)
  })

  it("are asked for the accounts named, however many", async () => {
    const many = Array.from({ length: 250 }, (_, i) => `user-${i}`)
    db.tables.purchase_locks = [storedLock({ id: "first", user_id: "user-0" }), storedLock({ id: "far", user_id: "user-249" }), storedLock({ id: "unasked", user_id: "someone-else" })]
    expect(ids(await openLocksOf(many, NOW)).sort()).toEqual(["far", "first"])
  })

  it("are read in parts for a long list of accounts", async () => {
    const many = Array.from({ length: 250 }, (_, i) => `user-${i}`)
    await openLocksOf(many, NOW)
    expect(rows("purchase_locks")).toHaveLength(0)
    // 100 ids a read: three reads for 250.
    expect(asked.filter((t) => t === "purchase_locks")).toHaveLength(3)
  })

  it("are none when every lock is released or lapsed", async () => {
    db.tables.purchase_locks = [storedLock({ released_at: hoursAgo(0.5) }), storedLock({ user_id: OTHER, expires_at: hoursAgo(0.1) })]
    expect(await anyOpenLock(NOW)).toBe(false)
    expect(await openLocksOf([BUYER, OTHER], NOW)).toEqual([])
  })

  it("are none while the table is not there yet", async () => {
    db.missingTables = new Set(["purchase_locks"])
    expect(await openLocksOf([BUYER], NOW)).toEqual([])
    expect(await anyOpenLock(NOW)).toBe(false)
  })

  it("fail loudly on any other database error", async () => {
    db.failReads = new Set(["purchase_locks"])
    await expect(openLocksOf([BUYER], NOW)).rejects.toThrow(/reading the open locks/)
    await expect(anyOpenLock(NOW)).rejects.toThrow(/reading the open locks/)
  })
})

describe("the attempts on record around a moment", () => {
  const SPAN = { from: hoursAgo(4), at: NOW.toISOString(), to: hoursAgo(-4) }

  it("of an account: its own attempts, in this install, oldest first, both edges and the moment itself kept once", async () => {
    db.tables.payment_checks = [
      storedCheck({ id: "later", occurred_at: hoursAgo(-1) }),
      storedCheck({ id: "at-start", occurred_at: SPAN.from }),
      storedCheck({ id: "at-moment", occurred_at: SPAN.at }),
      storedCheck({ id: "earlier", occurred_at: hoursAgo(2) }),
      storedCheck({ id: "at-end", occurred_at: SPAN.to }),
      storedCheck({ id: "just-before", occurred_at: new Date(Date.parse(SPAN.from) - 1).toISOString() }),
      storedCheck({ id: "just-after", occurred_at: new Date(Date.parse(SPAN.to) + 1).toISOString() }),
      storedCheck({ id: "staging", runtime_env: "staging" }),
      storedCheck({ id: "theirs", user_id: OTHER }),
      storedCheck({ id: "request", kind: "request", stripe_event_id: null }),
    ]
    expect(await checksAround({ userId: BUYER }, SPAN)).toEqual({
      rows: expect.any(Array),
      truncated: false,
    })
    expect(ids((await checksAround({ userId: BUYER }, SPAN)).rows)).toEqual(["at-start", "earlier", "at-moment", "later", "at-end"])
  })

  it("leaves out the row named, and only that one", async () => {
    db.tables.payment_checks = [storedCheck({ id: "own", occurred_at: hoursAgo(1) }), storedCheck({ id: "kept", occurred_at: hoursAgo(2) })]
    expect(ids((await checksAround({ userId: BUYER }, SPAN, "own")).rows)).toEqual(["kept"])
    expect(ids((await checksAround({ userId: BUYER }, SPAN, null)).rows)).toEqual(["kept", "own"])
  })

  it("of a card: its attempts in every OTHER account, in this install", async () => {
    db.tables.payment_checks = [
      storedCheck({ id: "mine", card_key: "card-x" }),
      storedCheck({ id: "theirs", user_id: OTHER, card_key: "card-x", occurred_at: hoursAgo(2) }),
      storedCheck({ id: "elsewhere", user_id: "u3", card_key: "card-x", occurred_at: hoursAgo(-1) }),
      storedCheck({ id: "another-card", user_id: OTHER, card_key: "card-y" }),
      storedCheck({ id: "no-card", user_id: OTHER, card_key: null }),
      storedCheck({ id: "staging", user_id: OTHER, card_key: "card-x", runtime_env: "staging" }),
      storedCheck({ id: "outside", user_id: OTHER, card_key: "card-x", occurred_at: hoursAgo(5) }),
    ]
    expect(ids((await checksAround({ cardKey: "card-x", notUserId: BUYER }, SPAN)).rows)).toEqual(["theirs", "elsewhere"])
  })

  it("keep the attempts nearest the moment on both sides when a side holds more than the host reads", async () => {
    const minutes = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString()
    db.tables.payment_checks = [
      ...Array.from({ length: 502 }, (_, i) => storedCheck({ id: `b-${String(i).padStart(3, "0")}`, occurred_at: minutes(-(i + 1)) })),
      ...Array.from({ length: 502 }, (_, i) => storedCheck({ id: `a-${String(i).padStart(3, "0")}`, occurred_at: minutes(i) })),
    ]
    const read = await checksAround({ userId: BUYER }, { from: hoursAgo(10), at: NOW.toISOString(), to: hoursAgo(-10) })
    expect(read.truncated).toBe(true)
    expect(read.rows).toHaveLength(1000)
    const got = ids(read.rows)
    // Oldest first: the 500 nearest before the moment, then the 500 nearest from it on.
    expect(got[0]).toBe("b-499")
    expect(got[499]).toBe("b-000")
    expect(got[500]).toBe("a-000")
    expect(got[999]).toBe("a-499")
    expect(got.filter((id) => ["b-500", "b-501", "a-500", "a-501"].includes(id))).toEqual([])
  })

  it("say a list was cut when only one side was, and not when each side fits", async () => {
    const minutes = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString()
    db.tables.payment_checks = Array.from({ length: 501 }, (_, i) => storedCheck({ occurred_at: minutes(i) }))
    const span = { from: hoursAgo(10), at: NOW.toISOString(), to: hoursAgo(-10) }
    expect((await checksAround({ userId: BUYER }, span)).truncated).toBe(true)
    db.tables.payment_checks = [
      ...Array.from({ length: 500 }, (_, i) => storedCheck({ occurred_at: minutes(i) })),
      ...Array.from({ length: 500 }, (_, i) => storedCheck({ occurred_at: minutes(-(i + 1)) })),
    ]
    const read = await checksAround({ userId: BUYER }, span)
    expect(read.truncated).toBe(false)
    expect(read.rows).toHaveLength(1000)
  })

  it("carry what the policy reads and what a lock placed on them needs", async () => {
    db.tables.payment_checks = [
      storedCheck({
        id: "c1",
        user_id: OTHER,
        stripe_customer_id: "cus_other",
        card_key: "card-x",
        cardholder_key: "name-x",
        succeeded: true,
        refused_by: null,
        failure_code: null,
        decline_code: null,
        outcome: "paid",
        rule: null,
        product: "credits",
        amount_minor: 1000,
        currency: "usd",
        card_brand: "visa",
        card_last4: "4242",
        occurred_at: hoursAgo(1),
      }),
    ]
    expect((await checksAround({ cardKey: "card-x", notUserId: BUYER }, SPAN)).rows).toEqual([
      {
        id: "c1",
        userId: OTHER,
        customerId: "cus_other",
        occurredAt: hoursAgo(1),
        succeeded: true,
        refusedBy: null,
        failureCode: null,
        declineCode: null,
        cardKey: "card-x",
        cardholderKey: "name-x",
        outcome: "paid",
        rule: null,
        lockId: null,
        product: "credits",
        amountMinor: 1000,
        currency: "usd",
        cardBrand: "visa",
        cardLast4: "4242",
      },
    ])
  })

  it("are none while the table is not there yet, and fail loudly on any other error", async () => {
    db.missingTables = new Set(["payment_checks"])
    expect(await checksAround({ userId: BUYER }, SPAN)).toEqual({ rows: [], truncated: false })
    db.missingTables = new Set()
    db.failReads = new Set(["payment_checks"])
    await expect(checksAround({ userId: BUYER }, SPAN)).rejects.toThrow(/reading payment attempts/)
  })
})

describe("an account's payments", () => {
  it("since a moment: an attempt of its own that went through, in this install, from that moment on", async () => {
    db.tables.payment_checks = [
      storedCheck({ id: "failed", occurred_at: hoursAgo(1) }),
      storedCheck({ id: "staging", succeeded: true, runtime_env: "staging", occurred_at: hoursAgo(1) }),
      storedCheck({ id: "theirs", user_id: OTHER, succeeded: true, occurred_at: hoursAgo(1) }),
      storedCheck({ id: "request", kind: "request", stripe_event_id: null, succeeded: true, occurred_at: hoursAgo(1) }),
      storedCheck({ id: "before", succeeded: true, occurred_at: hoursAgo(3) }),
    ]
    expect(await paidSince(BUYER, hoursAgo(2))).toBe(false)
    expect(await paidSince(BUYER, hoursAgo(3))).toBe(true)
    db.tables.payment_checks = [...rows("payment_checks"), storedCheck({ succeeded: true, occurred_at: hoursAgo(1) })]
    expect(await paidSince(BUYER, hoursAgo(2))).toBe(true)
  })

  it("since a moment: none while the table is not there yet", async () => {
    db.missingTables = new Set(["payment_checks"])
    expect(await paidSince(BUYER, hoursAgo(2))).toBe(false)
  })

  it("on record: when the account was made, and its payments that went through in this install", async () => {
    db.tables.profiles = [{ id: BUYER, created_at: "2026-11-01T08:00:00+00:00" }]
    db.tables.payment_checks = [
      storedCheck({ succeeded: true, occurred_at: hoursAgo(30) }),
      storedCheck({ succeeded: true, occurred_at: hoursAgo(3) }),
      storedCheck({ succeeded: true, occurred_at: hoursAgo(10) }),
      storedCheck({ succeeded: false, occurred_at: hoursAgo(40) }),
      storedCheck({ succeeded: true, runtime_env: "staging", occurred_at: hoursAgo(50) }),
      storedCheck({ succeeded: true, user_id: OTHER, occurred_at: hoursAgo(60) }),
      storedCheck({ succeeded: true, kind: "request", stripe_event_id: null, occurred_at: hoursAgo(70) }),
    ]
    expect(await accountFactsOf(BUYER)).toEqual({ createdAt: "2026-11-01T08:00:00.000Z", payments: 3, firstPaidAt: hoursAgo(30), lastPaidAt: hoursAgo(3) })
  })

  it("on record: nothing for an account with no profile and no payment", async () => {
    expect(await accountFactsOf(BUYER)).toEqual({ createdAt: null, payments: 0, firstPaidAt: null, lastPaidAt: null })
    db.tables.profiles = [{ id: BUYER, created_at: hoursAgo(5) }]
    db.missingTables = new Set(["payment_checks"])
    expect(await accountFactsOf(BUYER)).toEqual({ createdAt: hoursAgo(5), payments: 0, firstPaidAt: null, lastPaidAt: null })
  })

  it("on record: fails loudly when the account cannot be read", async () => {
    db.failReads = new Set(["profiles"])
    await expect(accountFactsOf(BUYER)).rejects.toThrow(/reading the account/)
  })
})

describe("when an admin last released a lock of an account", () => {
  it("is never, when no admin did", async () => {
    expect(await lastReleaseOf(BUYER)).toBeNull()
    db.tables.purchase_locks = [storedLock({ released_at: hoursAgo(2), released_by: null })]
    expect(await lastReleaseOf(BUYER)).toBeNull()
  })

  it("is the newest admin release of this account in this install", async () => {
    db.tables.purchase_locks = [
      storedLock({ released_at: hoursAgo(5), released_by: ADMIN }),
      storedLock({ released_at: hoursAgo(2), released_by: ADMIN }),
      storedLock({ released_at: hoursAgo(1), released_by: null }),
      storedLock({ runtime_env: "staging", released_at: hoursAgo(0.5), released_by: ADMIN }),
      storedLock({ user_id: OTHER, released_at: hoursAgo(0.5), released_by: ADMIN }),
    ]
    expect(await lastReleaseOf(BUYER)).toBe(hoursAgo(2))
  })

  it("is never while the table is not there yet", async () => {
    db.missingTables = new Set(["purchase_locks"])
    expect(await lastReleaseOf(BUYER)).toBeNull()
  })
})

describe("a cardholder name on other locked accounts", () => {
  it("counts each other account once, in this install, however long ago", async () => {
    db.tables.payment_checks = [
      storedCheck({ user_id: OTHER, outcome: "locked" }),
      storedCheck({ user_id: OTHER, outcome: "locked" }),
      storedCheck({ user_id: "u3", outcome: "locked" }),
      storedCheck({ user_id: "u4", outcome: "retry" }),
      storedCheck({ user_id: "u5", outcome: "locked", occurred_at: hoursAgo(5000) }),
      storedCheck({ user_id: "u6", outcome: "locked", cardholder_key: "name-b" }),
      storedCheck({ user_id: "u7", outcome: "locked", runtime_env: "staging" }),
      storedCheck({ user_id: BUYER, outcome: "locked" }),
    ]
    expect(await lockedAccountsWithCardholder("name-a", BUYER)).toBe(3)
  })

  it("counts none while the table is not there yet", async () => {
    db.missingTables = new Set(["payment_checks"])
    expect(await lockedAccountsWithCardholder("name-a", BUYER)).toBe(0)
  })
})

describe("every lock in force in this install", () => {
  it("is read newest first, without released, lapsed or other installs' locks", async () => {
    db.tables.purchase_locks = [
      storedLock({ id: "older", user_id: OTHER, locked_at: hoursAgo(3) }),
      storedLock({ id: "newer", locked_at: hoursAgo(1) }),
      storedLock({ id: "released", user_id: "u3", released_at: hoursAgo(0.5) }),
      storedLock({ id: "lapsed", user_id: "u4", expires_at: hoursAgo(0.1) }),
      storedLock({ id: "staging", user_id: "u5", runtime_env: "staging" }),
    ]
    expect(ids(await openLocks(NOW))).toEqual(["newer", "older"])
  })

  it("is none while the table is not there yet, and fails loudly on any other error", async () => {
    db.missingTables = new Set(["purchase_locks"])
    expect(await openLocks(NOW)).toEqual([])
    db.missingTables = new Set()
    db.failReads = new Set(["purchase_locks"])
    await expect(openLocks(NOW)).rejects.toThrow(/reading the open locks/)
  })
})

describe("an attempt's decision, written before its lock", () => {
  it("is written on a row not settled yet, which stays unsettled and under no lock", async () => {
    db.tables.payment_checks = [storedCheck({ id: "open-row", settled_at: null })]
    await recordDecision("open-row", locked)
    expect(rows("payment_checks")[0]).toMatchObject({ outcome: "locked", rule: TEST_RULE, steps: locked.steps, settled_at: null, lock_id: null })
  })

  it("never overwrites a settled row, nor another install's", async () => {
    db.tables.payment_checks = [storedCheck({ id: "settled", settled_at: hoursAgo(1) }), storedCheck({ id: "staging", runtime_env: "staging", settled_at: null })]
    await recordDecision("settled", locked)
    await recordDecision("staging", locked)
    expect(rows("payment_checks").map((r) => r.outcome)).toEqual(["retry", "retry"])
  })
})

describe("settling an attempt", () => {
  it("of this event never overwrites what another delivery already settled", async () => {
    db.tables.payment_checks = [storedCheck({ id: "own", outcome: "paid", lock_id: null, settled_at: hoursAgo(1) })]
    await settleCheck("own", locked, "lock-1", NOW)
    expect(rows("payment_checks")[0]).toMatchObject({ outcome: "paid", lock_id: null, settled_at: hoursAgo(1) })
  })

  it("of another account never overwrites a lock that already holds it, but settles one that holds none", async () => {
    db.tables.payment_checks = [
      storedCheck({ id: "held", user_id: OTHER, outcome: "locked", rule: TEST_RULE, lock_id: "lock-earlier", settled_at: hoursAgo(2) }),
      storedCheck({ id: "free", user_id: OTHER, outcome: "paid", lock_id: null, settled_at: hoursAgo(2) }),
    ]
    await settleCheck("held", { ...locked, rule: TEST_OTHER_RULE }, "lock-new", NOW, "unlocked")
    await settleCheck("free", { ...locked, rule: TEST_OTHER_RULE }, "lock-new", NOW, "unlocked")
    expect(rows("payment_checks").find((r) => r.id === "held")).toMatchObject({ rule: TEST_RULE, lock_id: "lock-earlier", settled_at: hoursAgo(2) })
    expect(rows("payment_checks").find((r) => r.id === "free")).toMatchObject({ outcome: "locked", rule: TEST_OTHER_RULE, lock_id: "lock-new", settled_at: NOW.toISOString() })
  })

  it("never touches another install's row, whichever way it is settled", async () => {
    db.tables.payment_checks = [storedCheck({ id: "staging", runtime_env: "staging", settled_at: null, lock_id: null })]
    await settleCheck("staging", locked, "lock-1", NOW)
    await settleCheck("staging", locked, "lock-1", NOW, "unlocked")
    expect(rows("payment_checks")[0]).toMatchObject({ outcome: "retry", lock_id: null, settled_at: null })
  })

  it("fails loudly on a database error, and is skipped while the table is not there yet", async () => {
    db.tables.payment_checks = [storedCheck({ id: "own", settled_at: null })]
    db.guards = { ...db.guards, payment_checks: () => ({ code: "08006", message: "connection failure" }) }
    await expect(settleCheck("own", locked, null, NOW)).rejects.toThrow(/settling an attempt/)
    db.missingTables = new Set(["payment_checks"])
    await expect(settleCheck("own", locked, null, NOW)).resolves.toBeUndefined()
  })
})

describe("writing an attempt", () => {
  it("keeps the path it took, and nothing of the card but its key, brand and last four", async () => {
    const stored = await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), retry)
    expect(stored).toMatchObject({ outcome: "retry", lockId: null, settled: false, inserted: true })
    expect(rows("payment_checks")[0]).toMatchObject({
      user_id: BUYER,
      runtime_env: ENV,
      kind: "attempt",
      stripe_event_id: "evt_a",
      stripe_customer_id: "cus_buyer",
      purchase_ref: "pi_1",
      card_key: "card-a",
      cardholder_key: "name-a",
      card_brand: "visa",
      card_last4: "4242",
      failure_code: "card_declined",
      decline_code: "generic_decline",
      outcome: "retry",
      rule: null,
      steps: retry.steps,
      settled_at: null,
    })
  })

  it("writes a redelivered event once, and answers what was written first", async () => {
    await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), retry)
    const again = await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), locked)
    expect(again).toMatchObject({ outcome: "retry", inserted: false })
    expect(rows("payment_checks")).toHaveLength(1)
  })

  it("is skipped while the table is not there yet", async () => {
    db.missingTables = new Set(["payment_checks"])
    expect(await insertAttemptCheck(BUYER, attempt(), retry)).toBeNull()
  })

  it("is found again by its event, in this install only: one row per event AND install", async () => {
    await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), retry)
    expect(await findAttemptCheck("evt_a")).toMatchObject({ outcome: "retry", rule: null, lockId: null, settled: false, inserted: false })
    expect(await findAttemptCheck("evt_unknown")).toBeNull()
    vi.stubEnv("RUNTIME_ENV", "staging")
    expect(await findAttemptCheck("evt_a")).toBeNull()
    // Another install that hears the same event keeps its own row.
    expect(await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), retry)).toMatchObject({ inserted: true, settled: false })
    expect(rows("payment_checks").map((r) => r.runtime_env).sort()).toEqual([ENV, "staging"])
  })

  it("is settled by its last write: the final decision and the lock it led to", async () => {
    const stored = await insertAttemptCheck(BUYER, attempt({ eventId: "evt_a" }), retry)
    await settleCheck(stored!.id, locked, "lock-1", NOW)
    expect(rows("payment_checks")[0]).toMatchObject({ outcome: "locked", rule: TEST_RULE, steps: locked.steps, lock_id: "lock-1", settled_at: NOW.toISOString() })
    expect(await findAttemptCheck("evt_a")).toMatchObject({ settled: true, outcome: "locked", rule: TEST_RULE, lockId: "lock-1" })
  })
})

describe("locking an account", () => {
  it("holds for the hours given, from the moment given", async () => {
    const made = await createLock(BUYER, TEST_RULE, 5, true, NOW)
    expect(made?.created).toBe(true)
    expect(made?.lock).toMatchObject({ userId: BUYER, reason: TEST_RULE, freezeSpending: true, lockedAt: NOW.toISOString(), expiresAt: hoursAgo(-5) })
    expect(rows("purchase_locks")[0]).toMatchObject({ runtime_env: ENV, released_at: null })
  })

  it("runs from the attempt that locked the account, not from when it was learned of", async () => {
    const at = new Date(NOW.getTime() - 2 * 3_600_000)
    const made = await createLock(BUYER, TEST_RULE, 5, false, at, NOW)
    expect(made?.lock).toMatchObject({ lockedAt: at.toISOString(), expiresAt: hoursAgo(-3) })
  })

  it("answers the lock already in force instead of a second one", async () => {
    const first = await createLock(BUYER, TEST_RULE, 5, false, NOW)
    const second = await createLock(BUYER, TEST_OTHER_RULE, 7, true, NOW)
    expect(second).toEqual({ lock: first!.lock, created: false })
    expect(rows("purchase_locks")).toHaveLength(1)
  })

  it("answers the lock another delivery wrote a moment ago", async () => {
    db.beforeWrite = { purchase_locks: () => void (db.tables.purchase_locks = [storedLock({ id: "theirs" })]) }
    const made = await createLock(BUYER, TEST_RULE, 5, false, NOW)
    expect(made).toMatchObject({ created: false, lock: { id: "theirs" } })
    expect(rows("purchase_locks")).toHaveLength(1)
  })

  it("closes a lapsed lock at its own end, then locks again", async () => {
    db.tables.purchase_locks = [storedLock({ id: "lapsed", locked_at: hoursAgo(9), expires_at: hoursAgo(4) })]
    const made = await createLock(BUYER, TEST_OTHER_RULE, 5, false, NOW)
    expect(made?.created).toBe(true)
    expect(rows("purchase_locks").find((r) => r.id === "lapsed")).toMatchObject({ released_at: hoursAgo(4), released_by: null })
    expect((await openLocksOf([BUYER], NOW)).map((l) => l.reason)).toEqual([TEST_OTHER_RULE])
  })

  it("leaves another install's lock on the account alone", async () => {
    db.tables.purchase_locks = [storedLock({ id: "staging", runtime_env: "staging" })]
    expect((await createLock(BUYER, TEST_RULE, 5, false, NOW))?.created).toBe(true)
    expect(rows("purchase_locks")).toHaveLength(2)
  })

  it("is skipped while the table is not there yet", async () => {
    db.missingTables = new Set(["purchase_locks"])
    expect(await createLock(BUYER, TEST_RULE, 5, false, NOW)).toBeNull()
  })
})

describe("releasing a lock", () => {
  it("records who released it and when, once", async () => {
    db.tables.purchase_locks = [storedLock({ id: "lock-1" })]
    expect((await releaseLock("lock-1", ADMIN, NOW))?.id).toBe("lock-1")
    expect(rows("purchase_locks")[0]).toMatchObject({ released_at: NOW.toISOString(), released_by: ADMIN })
    expect(await releaseLock("lock-1", ADMIN, NOW)).toBeNull()
    expect(await openLocksOf([BUYER], NOW)).toEqual([])
    expect(await lastReleaseOf(BUYER)).toBe(NOW.toISOString())
  })

  it("does not reach another install's lock", async () => {
    db.tables.purchase_locks = [storedLock({ id: "staging", runtime_env: "staging" })]
    expect(await releaseLock("staging", ADMIN, NOW)).toBeNull()
    expect(rows("purchase_locks")[0]?.released_at).toBeNull()
  })
})

describe("a lock and the attempts under it", () => {
  it("has none until an attempt is settled under it: a refused request does not count", async () => {
    expect(await lockHasChecks("lock-1")).toBe(false)
    db.tables.payment_checks = [storedCheck({ kind: "request", stripe_event_id: null, lock_id: "lock-1" })]
    expect(await lockHasChecks("lock-1")).toBe(false)
    db.tables.payment_checks = [storedCheck({ lock_id: "lock-1" })]
    expect(await lockHasChecks("lock-1")).toBe(true)
  })

  it("can be made to freeze spending while it is open", async () => {
    db.tables.purchase_locks = [storedLock({ id: "open" }), storedLock({ id: "released", user_id: OTHER, released_at: hoursAgo(1) })]
    await freezeLock("open")
    await freezeLock("released")
    expect(rows("purchase_locks").map((r) => r.freeze_spending)).toEqual([true, false])
  })
})
