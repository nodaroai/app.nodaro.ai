import { randomUUID } from "node:crypto"
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { supabase } from "../../lib/supabase.js"
import { pricesOfPlan } from "./stripe-catalog.js"
import { ON_SALE_PRICE_TO_PLAN, SELLS_OWN_CATALOG, STRIPE_PRODUCTS } from "./stripe-config.js"
import type { BillingPlans } from "./plans.js"
import { SUBSCRIBER_PACK } from "./load-rate.js"

export const offerSchema = z.object({ revision: z.number().int().nonnegative(), variant: z.enum(["A", "B"]), pack: z.boolean() })
export type Offer = z.infer<typeof offerSchema>
export const original: Offer = { revision: -1, variant: "B", pack: false }
const cookieName = () => getRuntimeEnv() === "production" ? "__Secure-nodaro-pricing" : "__Secure-nodaro-pricing-next"
const guestId = (req: Pick<FastifyRequest, "headers">) => z.string().uuid().safeParse(req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(cookieName() + "="))?.slice(cookieName().length + 1)).data

// Installations with their own catalogue keep their whole policy. A database
// awaiting the migration never opens an additional price or subscriber pack.
export function experimentAvailable() {
  return getRuntimeEnv() !== "local" && !SELLS_OWN_CATALOG && !!STRIPE_PRODUCTS.starter
}

export async function offerFor(req: Pick<FastifyRequest, "userId" | "headers" | "log">, reply: FastifyReply): Promise<Offer> {
  if (!experimentAvailable()) return original
  const cookie = cookieName()
  const scope = getRuntimeEnv() === "production" ? "Path=/; Domain=nodaro.ai" : "Path=/v1/billing"
  try {
    const previous = guestId(req)
    const visitor = previous ?? randomUUID()
    const env = getRuntimeEnv()
    const { data, error } = await supabase.rpc("pricing_choice", {
      p_env: env, p_user: req.userId ?? null,
      p_bucket: Math.floor(Number.parseInt(visitor.slice(0, 8), 16) * 100 / 2 ** 32),
    })
    if (error) throw error
    const offer = offerSchema.parse(data)
    if (!req.userId && !previous && req.headers.origin) {
      reply.header("Set-Cookie", cookie + "=" + visitor + "; Max-Age=2592000; " + scope + "; Secure; HttpOnly; SameSite=Lax")
    }
    if (req.userId && previous && req.headers.origin) {
      // A second account on this browser cannot inherit the first one's impression.
      await supabase.from("pricing_observations").update({ user_id: req.userId })
        .eq("runtime_env", env).eq("revision", offer.revision).eq("variant", offer.variant)
        .eq("participant", previous).is("user_id", null)
      reply.header("Set-Cookie", cookie + "=; Max-Age=0; " + scope + "; Secure; HttpOnly; SameSite=Lax")
    }
    return offer
  } catch {
    req.log.warn("Pricing assignment unavailable")
    return original
  }
}

export function pricesFor(offer: Offer) {
  if (offer.variant === "B") return ON_SALE_PRICE_TO_PLAN
  return Object.fromEntries((["basic", "standard", "pro", "business"] as const).flatMap(id => pricesOfPlan(STRIPE_PRODUCTS, id)))
}

export function plansFor(plans: BillingPlans, offer: Offer): BillingPlans {
  let result = plans
  if (offer.variant === "A") {
    const all = [...plans.data, ...(plans.offSale ?? [])]
    const data = ["free", "basic", "standard", "pro", "business"].flatMap(id => all.filter(plan => plan.id === id))
    result = { ...plans, data, offSale: all.filter(plan => !data.includes(plan)) }
  }
  if (!offer.pack) return result
  const { usd, credits } = SUBSCRIBER_PACK
  return {
    ...result, topUpRange: { ...result.topUpRange, min: usd },
    topUps: [{ id: "subscriber", price: { amount: usd, currency: "USD" }, credits, priceId: null }, ...result.topUps],
  }
}

export type Step = "shown" | "checkout" | "mounted" | "closed" | "fallback" | "failed" | "declined" | "upgrade"
export async function observe(offer: Offer, step: Step, userId?: string, req?: FastifyRequest) {
  const participant = userId ?? (req && guestId(req))
  if (offer.revision < 0 || !participant) return
  try {
    const { error } = await supabase.from("pricing_observations").upsert({
      runtime_env: getRuntimeEnv(), revision: offer.revision, variant: offer.variant,
      step, participant, user_id: userId ?? null,
    }, { onConflict: "runtime_env,revision,participant,step", ignoreDuplicates: true })
    if (error) throw error
  } catch {
    console.warn("[billing] pricing observation unavailable")
  }
}
