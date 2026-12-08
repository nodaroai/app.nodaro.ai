/**
 * The admin price sheet's data (Cloud): the price list with what an admin
 * weighs beside each price, its history, a revert of any recorded change, and
 * "follow the seeded price again" (the one way an admin's lock is cleared).
 *
 *   GET  /v1/admin/model-pricing/sheet                        every row: base, charged, seeded, lock, reported figure, plan yields; and the words a plugin offers beside them
 *   GET  /v1/admin/model-pricing/sheet/price                  one row at a price being typed: what would be charged, the plan yields, and a plugin's words beside it (?identifier, ?baseCredits)
 *   GET  /v1/admin/model-pricing/changes                      the history, newest first (?identifier, ?limit, ?cursor)
 *   POST /v1/admin/model-pricing/changes/:changeId/revert     turn one recorded change back (recorded as a revert); with scope "price", its price alone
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
import { noteModelSwitch } from "../../lib/model-switch.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { creditCostSchema, modelPricingReasonSchema } from "../billing/model-pricing-save.js"
import { writeModelPricing } from "../billing/model-pricing-write.js"
import { priceRevertPlanOf, readModelPricingChange, readModelPricingChanges, revertPlanOf } from "../billing/model-pricing-history.js"
import { besideAskRowOf, priceSheetBesideList, priceSheetBesideOpen } from "../billing/price-sheet-beside.js"
import { readOpenPrice, readPriceSheet, seededBaseOf } from "../billing/price-sheet-read.js"

const changesQuery = z.object({
  identifier: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
})

/** The price typed: a whole number written in digits (never an empty value read as 0), within what a price may be. */
const openPriceQuery = z.object({
  identifier: z.string().min(1).max(200),
  baseCredits: z.string().regex(/^[0-9]+$/, "A price is a whole number of credits").transform(Number).pipe(creditCostSchema),
})

const changeParams = z.object({ changeId: z.string().uuid() })

const reasonBody = z.object({ reason: modelPricingReasonSchema.optional() }).nullish()

/**
 * An undo's body. `scope: "price"` is the price sheet's undo: the price alone
 * goes back to what it was before the change, and only while it is still
 * `ifCurrentCredits`, the price the admin saw. The two go together: the scope
 * needs the price seen, and the price seen is taken with the scope only, so a
 * guard is never dropped unread from an undo it does not guard.
 */
const revertBody = z
  .object({ reason: modelPricingReasonSchema.optional(), scope: z.literal("price").optional(), ifCurrentCredits: creditCostSchema.optional() })
  .refine((body) => body.scope !== "price" || body.ifCurrentCredits !== undefined, { message: 'ifCurrentCredits, the price shown when the undo was pressed, is required with scope "price"' })
  .refine((body) => body.scope === "price" || body.ifCurrentCredits === undefined, { message: 'ifCurrentCredits goes with scope "price"' })
  .nullish()

const err = (code: string, message: string) => ({ error: { code, message } })

/** An undo of a change that moved nothing an undo puts back (it only locked the row). */
const NOTHING_TO_UNDO = "Nothing to undo: this change moved nothing an undo puts back."
/** An undo of a change whose every part changed again since. */
const NOTHING_UNDONE = "Nothing was undone: what the change moved has changed again since."
/** An undo of the price alone, when the price seen is already the one before the change. */
const ALREADY_AT_PRICE = "Nothing to undo: the price is already what it was before this change."
/** An undo of the price alone, when the price is no longer the one the admin saw. */
const PRICE_CHANGED_MEANWHILE = "The price changed meanwhile: it was not put back."
/** An undo of a row deleted since, which somebody created again meanwhile. */
const CREATED_MEANWHILE = "This price was created again meanwhile: nothing was changed."

/** What a failure the admin cannot act on says; the full message is logged. */
const INTERNAL = "The price list could not be read or written just now. Try again."

/** Logs `detail` and answers the general 500. */
function internalError(req: FastifyRequest, reply: FastifyReply, what: string, detail: string) {
  req.log.error({ detail }, `[admin-price-sheet] ${what}`)
  return reply.status(500).send(err("internal_error", INTERNAL))
}

export async function adminPriceSheetRoutes(app: FastifyInstance): Promise<void> {
  // The same read a plugin's `tk.adminPricing.sheet()` answers with (price-sheet-read.ts), and beside it the words a
  // loaded plugin offers for the screen (`beside`, null without them). Asked here and never inside that read: a
  // plugin reads the sheet to answer, and would be asked again without end.
  app.get("/v1/admin/model-pricing/sheet", { preHandler: requireAdmin }, async (req, reply) => {
    const read = await readPriceSheet()
    if (!read.ok) return internalError(req, reply, "the price list could not be read", read.message)
    const beside = await priceSheetBesideList(req.userId ?? null, read.sheet.rows.map(besideAskRowOf))
    return { data: { ...read.sheet, beside } }
  })

  // The open price as it is typed: priced and counted here, by the sheet's own pricing, so the screen marks nothing up
  // itself; with the words a loaded plugin offers beside it at that price (`open`, null without them). Read only.
  app.get("/v1/admin/model-pricing/sheet/price", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = openPriceQuery.safeParse(req.query)
    if (!parsed.success) return reply.status(400).send(err("validation_error", parsed.error.issues[0]?.message ?? "Invalid query"))
    const read = await readOpenPrice(parsed.data.identifier, parsed.data.baseCredits)
    if (!read.ok) return internalError(req, reply, "a price of the price list could not be read", read.message)
    if (!read.price) return reply.status(404).send(err("not_found", `No price-list row for "${parsed.data.identifier}"`))
    const open = await priceSheetBesideOpen(req.userId ?? null, read.ask)
    return { data: { ...read.price, open } }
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
    const body = revertBody.safeParse(req.body)
    if (!body.success) return reply.status(400).send(err("validation_error", body.error.issues[0]?.message ?? "Invalid body"))

    const read = await readModelPricingChange(params.data.changeId)
    if (!read.ok) {
      if (read.reason === "not_available") return reply.status(503).send(err("not_available", read.message))
      return internalError(req, reply, "a change of the price list's history could not be read", read.message)
    }
    if (!read.change) return reply.status(404).send(err("not_found", "No such change in the price list's history"))

    const actor = req.userId ?? null
    const reason = body.data?.reason || null
    // The price alone, guarded by the price the admin saw; or all the change moved, each part guarded by what the change left.
    const seenCredits = body.data?.scope === "price" ? body.data.ifCurrentCredits : undefined
    const priceOnly = seenCredits !== undefined
    const plan = priceOnly ? priceRevertPlanOf(read.change, seenCredits, actor, reason) : revertPlanOf(read.change, actor, reason)
    // A change that moved nothing an undo puts back (one that only locked the row; for the price alone, one that moved
    // no price, or a price already back): nothing is written.
    if (plan.kind === "nothing") {
      return { data: null, reverted: null, outcome: "nothing", kept: [], message: plan.why === "at-price" ? ALREADY_AT_PRICE : NOTHING_TO_UNDO }
    }
    let write = plan.write
    let saved = await writeModelPricing(write)
    if (!saved.ok) return internalError(req, reply, "a change could not be turned back", saved.error)
    // Every part the change moved changed again since (another admin's undo of it, a later save): nothing was undone.
    // For the price alone: the price is no longer the one the admin saw. The row is answered as it is now.
    const sent = Object.keys(write.fields ?? {})
    if (write.op === "update" && saved.row && sent.length > 0 && sent.every((column) => saved.ok && saved.kept.includes(column))) {
      return { data: saved.row, reverted: null, outcome: "nothing", kept: saved.kept, message: priceOnly ? PRICE_CHANGED_MEANWHILE : NOTHING_UNDONE }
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
