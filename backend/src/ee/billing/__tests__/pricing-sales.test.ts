import { describe, expect, it } from "vitest"
import { reconcilePricing } from "../pricing-sales.js"
import { verifiedPeriod, type Sale } from "../../journey/payment-period.js"

const day = 86400000
const from = Date.parse("2027-01-01T00:00:00Z")
const iso = (delta: number) => new Date(from + delta).toISOString()
const profile = (id: string, age = 0) => ({
  id,
  created_at: iso(-age),
  email: "",
  role: "user",
})
const shown = (id: string, delta = 0) => ({
  user_id: id,
  participant: id,
  subscriber_at_view: false,
  at: iso(delta),
  step: "shown",
  revision: 1,
  variant: "A" as const,
})
const sale = (userId: string, kind: Sale["kind"], cents: number, delta = 10) => ({ userId, kind, cents, at: from + delta })

describe("first subscriptions and payment reconciliation", () => {
  it("keeps a cross-split sale and untracked top-up visible, separate from one returning buyer's four payments", () => {
    const observations = [
      { ...shown("cross", -100), revision: 0 },
      { ...shown("cross"), step: "checkout" },
      { ...shown("cross"), step: "mounted" },
      { ...shown("paid"), subscriber_at_view: true },
      { ...shown("paid", 5), step: "upgrade" },
      shown("new"),
    ]
    const r = reconcilePricing(
      from,
      from + day,
      observations,
      ["cross", "paid", "new", "load"].map((id) => profile(id)),
      [
        sale("cross", "first", 1200),
        sale("paid", "change", 1035),
        sale("paid", "topup", 2500),
        sale("paid", "topup", 7500),
        sale("paid", "topup", 2500),
        sale("load", "topup", 2500),
      ],
      0,
      new Map([["paid", from - day]])
    )
    expect(r.sales).toMatchObject({
      checkout: 1,
      mounted: 1,
      total: { buyers: 3, payments: 6, cents: 17235 },
      first: { buyers: 1, cents: 1200 },
      earlier: { firstSubscribers: 1, cents: 1200 },
      untracked: { cents: 2500 },
      topup: { buyers: 2, payments: 4, cents: 15000 },
    })
    expect(r.report.A).toMatchObject({
      eligible: 1,
      newSubscribers: 0,
      firstCents: 0,
      upgrades: 1,
      amounts: { topup: { buyers: 1, payments: 3, cents: 12500 } },
    })
    expect(r.report.A.steps.checkout).toBeUndefined()
  })
  it("freezes cohorts, excludes staff and former subscribers, and keeps top-up-only accounts eligible", () => {
    const obs = [
      { ...shown("guest"), participant: "anonymous" },
      shown("guest", 3),
      shown("older"),
      shown("new"),
      shown("former"),
      shown("staff"),
      { ...shown("other"), variant: "B" as const },
    ]
    const people = [
      profile("guest"),
      profile("new", day),
      profile("older", 2 * day),
      profile("former"),
      { ...profile("staff"), role: "super_admin" },
      profile("other"),
    ]
    const r = reconcilePricing(
      from,
      from + 9 * day,
      obs,
      people,
      [
        sale("guest", "first", 700),
        sale("older", "topup", 3000),
        sale("new", "first", 900),
        sale("other", "first", 200, 7 * day),
        sale("guest", "refund", -700),
        sale("older", "first", 600, 9 * day),
      ],
      0,
      new Map([["former", from - 10]])
    )
    expect(r.report.A).toMatchObject({
      eligible: 3,
      visitors: 4,
      viewers: { newAccounts: 1, guests: 1, existingAccounts: 1, former: 1 },
      converted: { newAccounts: 1, guests: 1, existingAccounts: 0 },
      newSubscribers: 2,
      firstCents: 1600,
    })
    expect(r.report.B.newSubscribers).toBe(0)
    expect(r.sales.expired.firstSubscribers).toBe(1)
    expect(r.sales.total.cents).toBe(4100)
  })
  it("does not turn a verified credit load into subscription history even if the ledger type disagrees", () => {
    const data = verifiedPeriod(
      { from: iso(0), to: iso(day) },
      {
        profiles: [profile("user")],
        invoices: [],
        charges: [],
        payments: ["pi_credit", "in_plan"].map((id, i) => ({
          user_id: "user",
          type: "subscription",
          created_at: iso(i),
          amount_usd: 10,
          status: "completed",
          stripe_transaction_id: id,
        })),
        events: ["pi_credit", "in_plan"].map((id, i) => ({
          user_id: "user",
          once_key: "paid:" + id,
          at: iso(i),
          props: { category: i ? "subscription" : "credit_load" },
        })),
      }
    )
    expect(data.sales.map((p) => p.kind)).toEqual(["topup", "first"])
    expect(data.firstPaidAt.get("user")).toBe(from + 1)
  })
})

it("attributes once across revisions, using the first version seen within the dates", () => {
  const history = [{ ...shown("u", -day), revision: 0 }, { ...shown("u"), variant: "B" as const }, shown("u", 1)]
  const read = (start: number) =>
    reconcilePricing(start, from + day, history, [profile("u", 2 * day)], [sale("u", "first", 1200)], 0, new Map())
  expect(read(0).report.A.newSubscribers).toBe(1)
  expect(read(0).report.B.visitors).toBe(0)
  expect(read(from).report.B.newSubscribers).toBe(1)
  expect(read(from).report.A.visitors).toBe(0)
  expect(read(from + 2).sales.earlier.firstSubscribers).toBe(1)
})
