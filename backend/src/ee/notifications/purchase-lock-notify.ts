/**
 * Founder alerts for purchase locks (ee/billing/payment-guard): an account was
 * locked for buying, or an account linked to a locked one tried to buy.
 *
 * Sent to the founders' Slack webhook while the admin's "purchase locks"
 * switch is on (Admin → Alerts, `notify_purchase_lock_enabled`, on unless
 * turned off). Staging stands by, as for every founder alert. Never throws;
 * answers whether the message was posted.
 *
 * The message names the account, what was being bought and the card's brand
 * and last four digits. Never a card number, and never the cardholder's name.
 */
import { supabase } from "../../lib/supabase.js"
import { config } from "../../lib/config.js"
import { getNotifyConfig } from "./notify-config.js"
import { sendSlack } from "./slack-client.js"
import { isStandbySender } from "./founder-notify.js"
import type { RefusedBy } from "../billing/payment-guard/rules.js"
import type { GuardProduct } from "../billing/payment-guard/attempt.js"
import type { LockEffects } from "../billing/payment-guard/on-lock.js"
import type { LinkVia } from "../billing/payment-guard/policy.js"

export interface PurchaseLockAlert {
  readonly userId: string
  /** Why it was locked, in the policy's own words; null when the policy gave none. */
  readonly reason: string | null
  readonly product: GuardProduct
  readonly amountMinor: number
  readonly currency: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
  readonly freezeSpending: boolean
  readonly effects: LockEffects
  /** Other locked accounts whose attempts carried the same cardholder name. */
  readonly sameNameAccounts: number
}

const PRODUCT_TEXT: Record<GuardProduct, string> = { plan: "a plan", upgrade: "a plan upgrade", credits: "credits" }

const REFUSED_TEXT: Record<RefusedBy, string> = { stripe: "refused by Stripe", bank: "declined by the bank", other: "failed" }

/** Text as Slack shows it literally: its three control characters cannot start a link, a mention or an entity. */
const plain = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

async function emailOf(userId: string): Promise<string> {
  const { data } = await supabase.from("profiles").select("email").eq("id", userId).maybeSingle()
  return plain((data as { email?: string | null } | null)?.email ?? userId)
}

function money(amountMinor: number, currency: string): string {
  const amount = (amountMinor / 100).toFixed(2)
  return currency.toLowerCase() === "usd" ? `$${amount}` : `${amount} ${currency.toUpperCase()}`
}

function adminLink(): string {
  const base = config.PUBLIC_URL?.trim().replace(/\/+$/, "")
  return base ? ` ${base}/admin/payment-checks` : ""
}

export function purchaseLockText(alert: PurchaseLockAlert, email: string): string {
  const card = alert.cardLast4 ? `${plain(alert.cardBrand ?? "card")} ••••${alert.cardLast4}` : "no card on record"
  const result = alert.succeeded ? "the payment went through" : REFUSED_TEXT[alert.refusedBy ?? "other"]
  const did = [
    alert.effects.sessionsClosed > 0 ? `closed ${alert.effects.sessionsClosed} open payment page${alert.effects.sessionsClosed === 1 ? "" : "s"}` : null,
    alert.effects.upgradeCancelled ? "cancelled a pending plan change" : null,
    alert.freezeSpending ? "froze spending" : null,
  ].filter(Boolean)
  const lines = [
    `:lock: Purchase lock — ${email}${alert.reason ? `: ${plain(alert.reason.trim().replace(/[.!]+$/, ""))}` : ""}.`,
    `Buying ${PRODUCT_TEXT[alert.product]} for ${money(alert.amountMinor, alert.currency)} with ${card}; ${result}.`,
    `Purchases paused${did.length > 0 ? `; ${did.join(", ")}` : ""}.`,
  ]
  if (alert.sameNameAccounts > 0) {
    lines.push(`The same cardholder name is on ${alert.sameNameAccounts} other locked account${alert.sameNameAccounts === 1 ? "" : "s"}.`)
  }
  return `${lines.join("\n")}${adminLink()}`
}

async function post(text: string): Promise<boolean> {
  if (isStandbySender()) return false
  const cfg = await getNotifyConfig()
  if (!cfg.slackWebhookUrl || !cfg.purchaseLockAlertsEnabled) return false
  return (await sendSlack(cfg.slackWebhookUrl, { text, noUnfurl: true })).ok
}

export async function notifyPurchaseLock(alert: PurchaseLockAlert): Promise<boolean> {
  try {
    return await post(purchaseLockText(alert, await emailOf(alert.userId)))
  } catch {
    return false
  }
}

export function linkedRefusalText(email: string, lockedEmail: string, via: LinkVia): string {
  return `:no_entry: Purchase refused — ${email} tried to buy while linked to the locked account ${lockedEmail}.${adminLink()}`
}

/** An account linked to a locked one asked to buy and was refused. */
export async function notifyLinkedPurchaseRefused(userId: string, lockedUserId: string, via: LinkVia): Promise<boolean> {
  try {
    const [email, lockedEmail] = await Promise.all([emailOf(userId), emailOf(lockedUserId)])
    return await post(linkedRefusalText(email, lockedEmail, via))
  } catch {
    return false
  }
}
