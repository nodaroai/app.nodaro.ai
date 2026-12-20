import type { BillingPlan, BillingPlansResult } from "@nodaro/sdk/billing"

/** A plans answer with Starter on sale, sold billed monthly only, Basic and Standard renewing, and packs from $25. */
const plan = (id: string, monthly: number, yearly: number | null, credits: number): BillingPlan => ({
  id,
  name: id.charAt(0).toUpperCase() + id.slice(1),
  prices: {
    monthly: { amount: monthly, currency: "USD", priceId: `price_${id}_m`, credits: { amount: credits, per: "month" } },
    yearly: yearly === null ? null : { amount: yearly, currency: "USD", priceId: `price_${id}_y`, perMonth: yearly / 12, credits: { amount: credits, per: "month" } },
  },
  signupCredits: null,
  parallelism: 4,
  storageBytes: 1024 ** 3,
})

const pack = (usd: number, credits: number) => ({ id: `topup-${usd}`, credits, price: { amount: usd, currency: "USD" }, priceId: `price_pack_${usd}` })

export const PLANS_ON_SALE: BillingPlansResult = {
  data: [
    { id: "free", name: "Free", prices: null, signupCredits: 300, parallelism: 2, storageBytes: 1024 ** 3 },
    plan("starter", 19, null, 7000),
    plan("pro", 59, 588, 23000),
    plan("business", 129, 1308, 52000),
  ],
  offSale: [plan("basic", 12, 120, 4500), plan("standard", 29, 288, 11000)],
  topUps: [pack(25, 8000), pack(75, 25000), pack(150, 52000)],
  topUpRange: { min: 25, max: 1000, currency: "USD" },
}
