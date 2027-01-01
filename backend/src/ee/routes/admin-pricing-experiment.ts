import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { experimentAvailable } from "../billing/pricing-experiment.js"
import { pricingRange } from "../billing/pricing-range.js"
import { readPricingSales } from "../billing/pricing-sales.js"
import { readBillingPlans } from "../billing/plans.js"

const change = z.object({
  revision: z.number().int().min(0).max(2147483646),
  bPercent: z.number().int().min(0).max(100),
  subscriberPack: z.boolean(),
}).strict()
const unavailable = { error: { code: "experiment_unavailable", message: "Pricing controls are unavailable on this deployment." } }

export async function pricingExperimentAdmin(app: FastifyInstance) {
  app.get("/v1/admin/pricing-page/experiment", { preHandler: requireAdmin }, async (req, reply) => {
    reply.header("Cache-Control", "no-store")
    if (!experimentAvailable()) return reply.status(503).send(unavailable)
    const range = pricingRange(req.query)
    if (!range) return reply.status(400).send({ error: "Invalid reporting range" })
    const env = getRuntimeEnv()
    const { data, error } = await supabase.from("pricing_rollouts").select("revision,b_percent,subscriber_pack,changed_at")
      .eq("runtime_env", env).order("revision", { ascending: false }).limit(1).maybeSingle()
    if (error) return reply.status(503).send(unavailable)
    const revision = data?.revision ?? 0
    const settings = { revision, bPercent: data?.b_percent ?? 0, subscriberPack: data?.subscriber_pack ?? false, ...range }
    try {
      return { ...settings, ...await readPricingSales(env, range.since, range.until) }
    } catch {
      req.log.warn("Pricing results could not be read")
      return { ...settings, report: null, sales: null }
    }
  })
  // An append is both the audit log and an optimistic lock. Report filters never change the split.
  app.put("/v1/admin/pricing-page/experiment", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const parsed = change.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: "Invalid pricing split" })
    if (!experimentAvailable()) return reply.status(503).send(unavailable)
    const { revision, bPercent, subscriberPack } = parsed.data
    const env = getRuntimeEnv()
    const last = await supabase.from("pricing_rollouts").select("revision").eq("runtime_env", env)
      .order("revision", { ascending: false }).limit(1).maybeSingle()
    const conflict = { error: "The rollout changed. Refresh before saving." }
    if (last.error) return reply.status(503).send(unavailable)
    if ((last.data?.revision ?? 0) !== revision) return reply.status(409).send(conflict)
    if (bPercent < 100) {
      const prices = await readBillingPlans()
      if (!prices.ok || !["basic", "standard"].every(id => prices.plans.offSale?.some(p => p.id === id && p.prices?.monthly && p.prices.yearly))) {
        return reply.status(503).send(unavailable)
      }
    }
    const { error } = await supabase.from("pricing_rollouts").insert({
      runtime_env: env, revision: revision + 1, b_percent: bPercent, subscriber_pack: subscriberPack, changed_by: req.userId,
    })
    if (error?.code === "23505") return reply.status(409).send(conflict)
    if (error) return reply.status(503).send(unavailable)
    return { ok: true }
  })
}
