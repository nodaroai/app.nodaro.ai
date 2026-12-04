// @registry-enumerates lists every price row with its seeded base (STATIC_CREDIT_COSTS) and its charged price (getChargedPriceTable), so a node unit's new price row changes what it lists
/**
 * The admin price sheet's data (Cloud): the price list with what an admin
 * weighs beside each price, its history, a revert of any recorded change, and
 * "follow the seeded price again" (the one way an admin's lock is cleared).
 *
 *   GET  /v1/admin/model-pricing/sheet                        every row: base, charged, seeded, lock, reported figure, plan yields
 *   GET  /v1/admin/model-pricing/changes                      the history, newest first (?identifier, ?limit, ?cursor)
 *   POST /v1/admin/model-pricing/changes/:changeId/revert     turn one recorded change back (recorded as a revert)
 *   POST /v1/admin/models/:identifier/pricing/follow-seeded   clear the lock and return the row to its seeded price
 *
 * Reads answer an admin (`requireAdmin`); writes move a price, so they take the
 * money gate (`requirePlatformOperator`), as every other price-list write. No
 * route here refuses a price for what it is: the panel blocks nothing.
 *
 * A failure the admin cannot act on answers a general sentence; the database's
 * own message goes to the log only.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { readAllRows } from "../../lib/postgrest-read-all.js"
import { noteModelSwitch } from "../../lib/model-switch.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { STATIC_CREDIT_COSTS, getChargedPriceTable } from "../billing/credits.js"
import { modelPricingReasonSchema } from "../billing/model-pricing-save.js"
import { writeModelPricing } from "../billing/model-pricing-write.js"
import { readModelPricingChange, readModelPricingChanges, revertPlanOf } from "../billing/model-pricing-history.js"
import { planMonthlyCredits } from "../billing/plan-yields.js"
import { priceFloorOf, priceSheetRows } from "../billing/price-sheet.js"

const changesQuery = z.object({
  identifier: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
})

const changeParams = z.object({ changeId: z.string().uuid() })

const reasonBody = z.object({ reason: modelPricingReasonSchema.optional() }).nullish()

const err = (code: string, message: string) => ({ error: { code, message } })

/** An undo of a change that moved nothing an undo puts back (it only locked the row). */
const NOTHING_TO_UNDO = "Nothing to undo: this change moved nothing an undo puts back."
/** An undo of a change whose every part changed again since. */
const NOTHING_UNDONE = "Nothing was undone: what the change moved has changed again since."
/** An undo of a row deleted since, which somebody created again meanwhile. */
const CREATED_MEANWHILE = "This price was created again meanwhile: nothing was changed."

/** What a failure the admin cannot act on says; the full message is logged. */
const INTERNAL = "The price list could not be read or written just now. Try again."

/** Logs `detail` and answers the general 500. */
function internalError(req: FastifyRequest, reply: FastifyReply, what: string, detail: string) {
  req.log.error({ detail }, `[admin-price-sheet] ${what}`)
  return reply.status(500).send(err("internal_error", INTERNAL))
}

/** The base the platform's own price list seeds an id with, or undefined (STATIC_CREDIT_COSTS, held to the latest seed migration). */
function seededBaseOf(id: string): number | undefined {
  const seeded = (STATIC_CREDIT_COSTS as Readonly<Record<string, number | undefined>>)[id]
  return typeof seeded === "number" ? seeded : undefined
}

export async function adminPriceSheetRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/model-pricing/sheet", { preHandler: requireAdmin }, async (req, reply) => {
    const { data, error } = await readAllRows((from, to) =>
      supabase.from("model_pricing").select("*").order("model_identifier", { ascending: true }).range(from, to),
    )
    if (error) return internalError(req, reply, "the price list could not be read", error.message)
    const [table, plans] = await Promise.all([getChargedPriceTable(), planMonthlyCredits()])
    // As a run is priced: a model the admin put on the alternate route is charged the route's price.
    const rows = priceSheetRows({
      rows: (data ?? []) as Array<Record<string, unknown>>,
      prices: table,
      seeded: seededBaseOf,
      floor: priceFloorOf,
      plans: plans.plans,
    })
    return { data: { plans: plans.plans, plansFrom: plans.source, rows } }
  })

  app.get("/v1/admin/model-pricing/changes", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = changesQuery.safeParse(req.query)
    if (!parsed.success) return reply.status(400).send(err("validation_error", parsed.error.issues[0]?.message ?? "Invalid query"))
    const read = await readModelPricingChanges(parsed.data)
    if (!read.ok) {
      if (read.reason === "invalid_cursor") return reply.status(400).send(err("validation_error", read.message))
      if (read.reason === "not_available") return reply.status(503).send(err("not_available", read.message))
      return internalError(req, reply, "the price list's history could not be read", read.message)
    }
    return { data: read.data, next: read.next }
  })

  app.post("/v1/admin/model-pricing/changes/:changeId/revert", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const params = changeParams.safeParse(req.params)
    if (!params.success) return reply.status(400).send(err("validation_error", params.error.issues[0]?.message ?? "Invalid change id"))
    const body = reasonBody.safeParse(req.body)
    if (!body.success) return reply.status(400).send(err("validation_error", body.error.issues[0]?.message ?? "Invalid body"))

    const read = await readModelPricingChange(params.data.changeId)
    if (!read.ok) {
      if (read.reason === "not_available") return reply.status(503).send(err("not_available", read.message))
      return internalError(req, reply, "a change of the price list's history could not be read", read.message)
    }
    if (!read.change) return reply.status(404).send(err("not_found", "No such change in the price list's history"))

    const plan = revertPlanOf(read.change, req.userId ?? null, body.data?.reason || null)
    // A change that moved nothing an undo puts back (one that only locked the row): nothing is written.
    if (plan.kind === "nothing") return { data: null, reverted: null, outcome: "nothing", kept: [], message: NOTHING_TO_UNDO }
    let write = plan.write
    let saved = await writeModelPricing(write)
    if (!saved.ok) return internalError(req, reply, "a change could not be turned back", saved.error)
    // Every part the change moved changed again since (another admin's undo of it, a later save): nothing was undone.
    const sent = Object.keys(write.fields ?? {})
    if (write.op === "update" && saved.row && sent.length > 0 && sent.every((column) => saved.ok && saved.kept.includes(column))) {
      return { data: saved.row, reverted: null, outcome: "nothing", kept: saved.kept, message: NOTHING_UNDONE }
    }
    // An update of a row deleted since: the row is created again as it was before the change (the panel
    // blocks nothing), and the answer says so. Only created: a row somebody created meanwhile is left.
    const recreated = write.op === "update" && !saved.row && plan.ifGone !== undefined
    if (recreated && plan.ifGone) {
      write = plan.ifGone
      saved = await writeModelPricing(write)
      if (!saved.ok) return internalError(req, reply, "a deleted row could not be created again", saved.error)
      if (!saved.row) return { data: null, reverted: null, outcome: "exists", kept: [], message: CREATED_MEANWHILE }
    }

    // The switch also hides the model (lib/model-switch.ts): a deleted row has none; an undo that
    // left the switch as it is (or kept it, changed since) says nothing about it.
    const switchSet = typeof write.fields?.is_enabled === "boolean" && !saved.kept.includes("is_enabled")
    if (write.op === "delete") noteModelSwitch(read.change.model_identifier, true)
    else if (switchSet) noteModelSwitch(read.change.model_identifier, write.fields?.is_enabled === true)
    return {
      data: write.op === "delete" ? null : saved.row,
      reverted: read.change.id,
      outcome: recreated ? "recreated" : "reverted",
      // The columns left as they are because they changed again since the change.
      kept: saved.kept,
    }
  })

  app.post("/v1/admin/models/:identifier/pricing/follow-seeded", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const { identifier } = req.params as { identifier: string }
    if (!identifier) return reply.status(400).send(err("validation_error", "A price id is required"))
    const body = reasonBody.safeParse(req.body)
    if (!body.success) return reply.status(400).send(err("validation_error", body.error.issues[0]?.message ?? "Invalid body"))

    // The lock is cleared and the row takes the seeded price again; an id the platform
    // seeds no price for keeps its price until a release seeds one.
    const seeded = seededBaseOf(identifier)
    const saved = await writeModelPricing({
      op: "update",
      target: { identifier },
      fields: { admin_locked: false, ...(seeded !== undefined ? { credit_cost: seeded } : {}) },
      actorUserId: req.userId ?? null,
      source: "unlock",
      reason: body.data?.reason || null,
    })
    if (!saved.ok) return internalError(req, reply, "the price could not go back to the seeded one", saved.error)
    if (!saved.row) return reply.status(404).send(err("not_found", `No price-list row for "${identifier}"`))
    return { data: saved.row, seededCredits: seeded ?? null }
  })
}
