/**
 * Admin → Pricing page (Cloud): the content of the pricing block and what it
 * makes of it.
 *
 *   GET  /v1/admin/pricing-page           the saved content (or the default one, marked, while nothing is saved), who saved it and when, the page it makes,
 *                                         every model with every request it can be priced at, and each row's figures
 *   POST /v1/admin/pricing-page/preview   the page and the rows' figures for content not saved yet (nothing is saved)
 *   PUT  /v1/admin/pricing-page           saves the content (recorded with who and when; a save made meanwhile is named, never refused)
 *   GET  /v1/admin/pricing-page/changes   the saves, newest first (?limit)
 *
 * Every route answers an admin (`requireAdmin`). The content moves no money:
 * it changes no price a run is charged and grants nothing (a struck price is
 * only shown, and only above the actual price), so it is not behind the
 * platform operator's gate. A save is never refused for what the content
 * says: a row whose model is gone, a struck price that is not above the
 * price, no row shown — all are saved, and the page leaves out what it cannot
 * show. Only a body that is not content at all is a 400.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../../lib/http-errors.js"
import { formatZodError } from "../../lib/zod-error.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { CHANGES_LIMIT_MAX, pricingPageContentSchema, readPricingPageChanges, readPricingPageContent, savePricingPageContent, type PricingPageContent } from "../billing/pricing-page/content.js"
import { assemblePricingPage, effectiveContent, forgetPricingPage, readPricingPageInputs, type InputsRead, type PricingPageFailure } from "../billing/pricing-page/build.js"
import { modelOptions, rowReports } from "../billing/pricing-page/admin-view.js"

const contentBody = z.object({ content: pricingPageContentSchema })
/** A save names the save its screen was built on (`basedOn`, null: nothing was saved), so a save made meanwhile by another admin is named in the answer, never refused. */
const saveBody = contentBody.extend({ basedOn: z.string().max(64).nullable().optional() })
const changesQuery = z.object({ limit: z.coerce.number().int().min(1).max(CHANGES_LIMIT_MAX).default(50) })

const err = (code: string, message: string) => ({ error: { code, message } })

const NOT_AVAILABLE = "The pricing page's content is not available on this database yet."

/** The page and the rows' figures for `content`, or why the page cannot be made right now (never a 500: the content stays editable). */
function viewOf(req: FastifyRequest, read: InputsRead, content: PricingPageContent, withModels: boolean) {
  if (!read.ok) return { view: null, unavailable: read.code satisfies PricingPageFailure }
  try {
    const { page, ctx } = assemblePricingPage(read.inputs, content)
    return { view: { page, rows: rowReports(content.rows, ctx), ...(withModels ? { models: modelOptions(ctx) } : {}) }, unavailable: null }
  } catch (error) {
    req.log.error({ err: error }, "[admin-pricing-page] the page could not be put together")
    return { view: null, unavailable: "price_list_unavailable" satisfies PricingPageFailure }
  }
}

function badBody(reply: FastifyReply, error: z.ZodError) {
  return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(error) } })
}

export async function adminPricingPageRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/pricing-page", { preHandler: requireAdmin }, async (req: FastifyRequest) => {
    // Read from the table, never a cached copy: what the screen calls saved is what is saved.
    const stored = await readPricingPageContent(Date.now(), { fresh: true })
    const read = await readPricingPageInputs()
    // While nothing is saved: the default content, marked so (default-rows.ts).
    const { content, isDefault } = effectiveContent(stored, read.ok ? read.inputs : null)
    // The content is editable even while the page cannot be made (no prices to read): the screen never blocks.
    // `environment`: the content is this environment's own (content.ts), and the screen says which.
    return { content, saved: stored.saved, isDefault, environment: getRuntimeEnv(), ...viewOf(req, read, content, true) }
  })

  app.post("/v1/admin/pricing-page/preview", { preHandler: requireAdmin }, async (req: FastifyRequest, reply) => {
    const body = contentBody.safeParse(req.body)
    if (!body.success) return badBody(reply, body.error)
    return viewOf(req, await readPricingPageInputs(), body.data.content, false)
  })

  app.put("/v1/admin/pricing-page", { preHandler: requireAdmin }, async (req: FastifyRequest, reply) => {
    const body = saveBody.safeParse(req.body)
    if (!body.success) return badBody(reply, body.error)
    const saved = await savePricingPageContent(body.data.content, req.userId ?? null, { basedOn: body.data.basedOn })
    if (!saved.ok) {
      if (saved.reason === "not_available") return reply.status(503).send(err("not_available", NOT_AVAILABLE))
      return sendInternalError(reply, req, new Error(saved.message), "Failed to save the pricing page")
    }
    // The public page is built again on its next request in this process (others follow within a minute).
    forgetPricingPage()
    return { content: saved.value.content, saved: saved.value.saved, replaced: saved.replaced }
  })

  app.get("/v1/admin/pricing-page/changes", { preHandler: requireAdmin }, async (req: FastifyRequest, reply) => {
    const query = changesQuery.safeParse(req.query ?? {})
    if (!query.success) return badBody(reply, query.error)
    const read = await readPricingPageChanges(query.data.limit)
    if (!read.ok) {
      if (read.reason === "not_available") return reply.status(503).send(err("not_available", NOT_AVAILABLE))
      return sendInternalError(reply, req, new Error(read.message), "Failed to read the pricing page's history")
    }
    return { data: read.changes }
  })
}
