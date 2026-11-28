import type Stripe from "stripe"
import { supabase } from "../../lib/supabase.js"
import { purchaseOfStripeEvent, type PurchaseFacts } from "../billing/analytics/purchase-event.js"
import { majorUnits } from "../billing/analytics/report-purchase.js"
import { isStandbySender } from "./founder-notify.js"
import { getNotifyConfig } from "./notify-config.js"
import { sendSlack } from "./slack-client.js"
import { paymentBlocks, type PaymentSituation } from "./payment-images.js"
import { sourceLineFor } from "./journey-source.js"

/**
 * A Slack alert on every credit purchase: a credit pack, a credit load, an
 * organization pack, and an auto-recharge (marked as one, with its own switch,
 * since the card on file made it, not the person). Read from the same settled
 * Stripe events, and the same once-per-payment rule, as the purchase report
 * (billing/analytics/): a redelivered event is claimed once in Redis.
 * Live payments only. Never throws, never awaited by the webhook.
 */

const CREDIT_CATEGORIES: ReadonlySet<PurchaseFacts["item"]["category"]> = new Set(["credit_pack", "credit_load", "org_pack", "auto_recharge"])
const CLAIM_TTL_SECONDS = 30 * 24 * 60 * 60
const INTERNAL_EMAIL = /@nodaro\.ai$/i

export interface CreditPurchaseDeps {
  readonly claimOnce: (transactionId: string) => Promise<boolean>
}

async function claimInRedis(transactionId: string): Promise<boolean> {
  try {
    const { redis } = await import("../../lib/queue-connection.js")
    const set = await redis.set(`notify:credit-purchase:${transactionId}`, "1", "EX", CLAIM_TTL_SECONDS, "NX")
    return set === "OK"
  } catch {
    // A rare double alert beats a lost one.
    return true
  }
}

const KIND_LABEL: Readonly<Record<string, string>> = {
  credit_pack: "credit pack",
  credit_load: "credit load",
  org_pack: "organization credit pack",
  auto_recharge: "auto-recharge",
}

function money(facts: PurchaseFacts): string {
  const value = majorUnits(facts.amountMinor, facts.currency)
  return facts.currency === "USD" ? `$${value.toFixed(2)}` : `${value.toFixed(2)} ${facts.currency}`
}

export function creditPurchaseText(facts: PurchaseFacts, who: string): string {
  const auto = facts.item.category === "auto_recharge"
  const emoji = auto ? ":battery:" : ":moneybag:"
  const title = auto ? "Auto-recharge" : "Credits purchased"
  return `${emoji} ${title} — ${who}: ${money(facts)} (${KIND_LABEL[facts.item.category] ?? facts.item.category})`
}

export function situationOf(facts: PurchaseFacts): PaymentSituation {
  return facts.item.category === "auto_recharge" ? "auto-recharge" : "credits-purchased"
}

async function emailOf(userId: string): Promise<{ email: string | null; internal: boolean }> {
  const { data } = await supabase.from("profiles").select("email, role").eq("id", userId).maybeSingle()
  const row = data as { email?: string | null; role?: string | null } | null
  const email = row?.email ?? null
  return { email, internal: (row?.role ?? "user") !== "user" || (email !== null && INTERNAL_EMAIL.test(email)) }
}

export async function notifyCreditPurchaseNow(event: Stripe.Event, deps: CreditPurchaseDeps = { claimOnce: claimInRedis }): Promise<boolean> {
  try {
    if (isStandbySender()) return false
    const facts = purchaseOfStripeEvent(event)
    if (!facts || !CREDIT_CATEGORIES.has(facts.item.category)) return false
    const cfg = await getNotifyConfig()
    if (!cfg.slackWebhookUrl || !cfg.creditPurchasesEnabled) return false
    if (facts.item.category === "auto_recharge" && !cfg.autoRechargeAlertsEnabled) return false
    const account = facts.userId ? await emailOf(facts.userId) : { email: null, internal: false }
    if (account.internal) return false
    if (!(await deps.claimOnce(facts.transactionId))) return false
    const text = creditPurchaseText(facts, account.email ?? facts.userId ?? "unknown account")
    const source = facts.userId && facts.item.category !== "auto_recharge" ? await sourceLineFor(facts.userId) : null
    const res = await sendSlack(cfg.slackWebhookUrl, { text, blocks: paymentBlocks(source ? `${text}\n${source}` : text, situationOf(facts)) })
    return res.ok
  } catch {
    return false
  }
}

export function notifyCreditPurchase(event: Stripe.Event): void {
  void notifyCreditPurchaseNow(event).catch(() => {})
}
