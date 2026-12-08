/**
 * A person's Stripe customer: one per person, its row always written. Two
 * Checkouts asked for at once by a person with no customer yet used to make
 * two customers and map only the first, and the second Checkout was opened on
 * the unmapped one: a payment made there named nobody the purchase checks
 * could find. `ensureUserStripeCustomer` settles both requests on one
 * customer, deletes only a customer the row does not name, and never answers
 * a customer whose row was not written.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const PERSON = "00000000-0000-4000-8000-0000000000c1"

type Row = { user_id: string; stripe_customer_id: string }
type InsertAnswer = { error: { code?: string; message: string } | null }

const h = vi.hoisted(() => ({
  /** `stripe_customers`, with its one row per person as the database holds it. */
  rows: [] as Array<{ user_id: string; stripe_customer_id: string }>,
  profiles: {} as Record<string, { email: string | null }>,
  readError: null as { message: string } | null,
  /** Answers an insert in place of the table, when set. */
  onInsert: null as null | ((row: { user_id: string; stripe_customer_id: string }) => { error: { code?: string; message: string } | null }),
  made: 0,
  customersCreate: vi.fn(),
  customersDel: vi.fn(),
}))

const UNIQUE_VIOLATION = { code: "23505", message: 'duplicate key value violates unique constraint "paddle_customers_user_id_key"' }

/** A read or insert of one table, over the rows above. */
function table(name: string) {
  let key = ""
  const chain = {
    select: () => chain,
    eq: (_column: string, value: string) => {
      key = value
      return chain
    },
    maybeSingle: async () => {
      if (name === "profiles") return { data: h.profiles[key] ?? null, error: null }
      if (h.readError) return { data: null, error: h.readError }
      const row = h.rows.find((r) => r.user_id === key)
      return { data: row ? { stripe_customer_id: row.stripe_customer_id } : null, error: null }
    },
    insert: async (row: Row): Promise<InsertAnswer> => {
      if (h.onInsert) return h.onInsert(row)
      if (h.rows.some((r) => r.user_id === row.user_id)) return { error: UNIQUE_VIOLATION }
      h.rows.push(row)
      return { error: null }
    },
  }
  return chain
}

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: (name: string) => table(name) } }))
vi.mock("../stripe-client.js", () => ({
  getStripe: () => ({ customers: { create: h.customersCreate, del: h.customersDel } }),
}))

const { ensureUserStripeCustomer } = await import("../stripe-customer.js")

const madeIds = async () => (await Promise.all(h.customersCreate.mock.results.map((r) => r.value as Promise<{ id: string }>))).map((c) => c.id)
const deletedIds = () => h.customersDel.mock.calls.map((c) => c[0] as string)

beforeEach(() => {
  h.rows = []
  h.profiles = { [PERSON]: { email: "person@example.test" } }
  h.readError = null
  h.onInsert = null
  h.made = 0
  h.customersCreate.mockReset().mockImplementation(async () => ({ id: `cus_${++h.made}` }))
  h.customersDel.mockReset().mockResolvedValue({ id: "deleted", deleted: true })
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("ensureUserStripeCustomer", () => {
  it("answers the person's customer and makes none", async () => {
    h.rows = [{ user_id: PERSON, stripe_customer_id: "cus_known" }]
    await expect(ensureUserStripeCustomer(PERSON)).resolves.toBe("cus_known")
    expect(h.customersCreate).not.toHaveBeenCalled()
  })

  it("makes the first one, in English, with the person's email and id, and writes its row", async () => {
    await expect(ensureUserStripeCustomer(PERSON)).resolves.toBe("cus_1")
    expect(h.customersCreate).toHaveBeenCalledWith({ email: "person@example.test", metadata: { userId: PERSON }, preferred_locales: ["en"] })
    expect(h.rows).toEqual([{ user_id: PERSON, stripe_customer_id: "cus_1" }])
    expect(h.customersDel).not.toHaveBeenCalled()
  })

  it("two requests at once settle on ONE customer: the row's, and the extra one is deleted", async () => {
    const answers = await Promise.all([ensureUserStripeCustomer(PERSON), ensureUserStripeCustomer(PERSON)])
    expect(h.customersCreate).toHaveBeenCalledTimes(2)
    expect(h.rows).toHaveLength(1)
    const mapped = h.rows[0]!.stripe_customer_id
    expect(answers).toEqual([mapped, mapped])
    expect(deletedIds()).toEqual((await madeIds()).filter((id) => id !== mapped))
  })

  it("a delete of the extra customer that fails is logged, and the request still gets the row's customer", async () => {
    h.customersDel.mockRejectedValue(new Error("stripe is down"))
    const answers = await Promise.all([ensureUserStripeCustomer(PERSON), ensureUserStripeCustomer(PERSON)])
    expect(answers).toEqual([h.rows[0]!.stripe_customer_id, h.rows[0]!.stripe_customer_id])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("could not delete the unused Stripe customer"), "stripe is down")
  })

  it("an answer lost on its way back, when the row WAS written: that customer is the answer, and nothing is deleted", async () => {
    h.onInsert = (row) => {
      h.rows.push(row)
      return { error: { message: "fetch failed: socket hang up" } }
    }
    await expect(ensureUserStripeCustomer(PERSON)).resolves.toBe("cus_1")
    expect(h.customersDel).not.toHaveBeenCalled()
  })

  it("a row that was not written opens no Checkout: it throws, and keeps the customer it made (inert, and maybe named later)", async () => {
    h.onInsert = () => ({ error: { code: "08006", message: "connection lost" } })
    await expect(ensureUserStripeCustomer(PERSON)).rejects.toThrow(/stripe_customers insert failed: connection lost/)
    expect(h.customersDel).not.toHaveBeenCalled()
  })

  it("a race whose second read fails throws, and deletes nothing: the row might name either customer", async () => {
    h.onInsert = (row) => {
      h.rows.push({ user_id: row.user_id, stripe_customer_id: "cus_winner" })
      h.readError = { message: "timeout" }
      return { error: UNIQUE_VIOLATION }
    }
    await expect(ensureUserStripeCustomer(PERSON)).rejects.toThrow(/stripe_customers lookup failed: timeout/)
    expect(h.customersDel).not.toHaveBeenCalled()
  })

  it("a read that fails makes nothing: an unknown answer is not a missing customer", async () => {
    h.readError = { message: "timeout" }
    await expect(ensureUserStripeCustomer(PERSON)).rejects.toThrow(/stripe_customers lookup failed: timeout/)
    expect(h.customersCreate).not.toHaveBeenCalled()
  })

  it("a person with no email on file still gets a customer, without one", async () => {
    h.profiles = {}
    await expect(ensureUserStripeCustomer(PERSON)).resolves.toBe("cus_1")
    const params = h.customersCreate.mock.calls[0]![0] as { email?: string; metadata: unknown }
    expect(params.email).toBeUndefined()
    expect(params.metadata).toEqual({ userId: PERSON })
  })
})
