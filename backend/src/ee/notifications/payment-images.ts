import { config } from "../../lib/config.js"

/**
 * One picture per payment situation, so the founder channel tells at a glance
 * what happened: green and gold when money comes in, orange for a warning, red
 * when money goes out. Served from the app's own public files
 * (frontend/public/notifications/). `text` stays the phone preview.
 */

export type PaymentSituation =
  | "paid-conversion"
  | "credits-purchased"
  | "auto-recharge"
  | "subscription-canceled"
  | "cancel-scheduled"
  | "double-subscription"

export const PAYMENT_IMAGES: Readonly<Record<PaymentSituation, { readonly path: string; readonly alt: string }>> = {
  "paid-conversion": { path: "/notifications/paid-conversion.jpg", alt: "New paying customer" },
  "credits-purchased": { path: "/notifications/credits-purchased.jpg", alt: "Credits purchased" },
  "auto-recharge": { path: "/notifications/auto-recharge.jpg", alt: "Credits auto-recharged" },
  "subscription-canceled": { path: "/notifications/subscription-canceled.jpg", alt: "Subscription canceled" },
  "cancel-scheduled": { path: "/notifications/cancel-scheduled.jpg", alt: "Subscription ends this period" },
  "double-subscription": { path: "/notifications/double-subscription.jpg", alt: "Second subscription on one account" },
}

const FALLBACK_ORIGIN = "https://app.nodaro.ai"

export function paymentImageUrl(situation: PaymentSituation): string {
  const origin = (config.PUBLIC_URL ?? "").trim().replace(/\/$/, "")
  return `${origin || FALLBACK_ORIGIN}${PAYMENT_IMAGES[situation].path}`
}

/** The message's text, then its situation's picture. */
export function paymentBlocks(text: string, situation: PaymentSituation): unknown[] {
  return [
    { type: "section", text: { type: "mrkdwn", text } },
    { type: "image", image_url: paymentImageUrl(situation), alt_text: PAYMENT_IMAGES[situation].alt },
  ]
}
