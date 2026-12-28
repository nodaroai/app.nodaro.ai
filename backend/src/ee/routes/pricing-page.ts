/**
 * GET /v1/billing/pricing-page — the pricing page's data, the one source the
 * pricing block reads for both its tabs (plans and credits): the plans and
 * packs with their prices and struck prices, what each plan includes, the
 * models on the cards and in the full table with what each plan and pack makes
 * of them, the starting values of "What do you make?", and the facts the page
 * states. Shape: `PricingPage` (`@nodaro/shared/pricing-page`); where each
 * figure comes from: ee/billing/pricing-page/.
 *
 * Public (middleware/auth.ts lists the path) and Cloud only (registered under
 * `hasCredits()`). It answers whoever the plans list answers, by checkout's own
 * rule (`selfServePurchaseAllowed`): everyone where the deployment sells to its
 * users. Cached briefly: a minute here, a minute in the process.
 *
 * Decided on 6 December 2026, in code, in this file: the answer is sent
 * gzipped to a client that takes it (the server compresses nothing else, and
 * this answer lists every model), and each network may ask it
 * {@link PRICING_PAGE_RATE_LIMIT_PER_MINUTE} times a minute (a page asks once).
 */
import { gzipSync } from "node:zlib"
import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import type { PricingPage } from "@nodaro/shared/pricing-page"
import { rateLimitAddressKey } from "../../lib/client-address.js"
import { formatZodError } from "../../lib/zod-error.js"
import { runtimeSurfaceProfile } from "../../lib/surface-profile.js"
import { observe, offerFor } from "../billing/pricing-experiment.js"
import { readPricingPage, type PricingPageFailure } from "../billing/pricing-page/build.js"
import { selfServePurchaseAllowed } from "./billing.js"

/** The page takes no parameters; one sent anyway (a cache-buster) is ignored. */
const querySchema = z.looseObject({})

const FAILURES: Readonly<Record<PricingPageFailure, string>> = {
  stripe_not_configured: "Card payment is not configured on this deployment.",
  plan_prices_unavailable: "Plan prices are unavailable right now. Try again shortly.",
  price_list_unavailable: "The price list is unavailable right now. Try again shortly.",
}

/** Requests a minute from one network address. */
export const PRICING_PAGE_RATE_LIMIT_PER_MINUTE = 60

const RATE_LIMIT = {
  rateLimit: {
    max: PRICING_PAGE_RATE_LIMIT_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) => rateLimitAddressKey(req),
  },
}

/** The answer as sent, kept with the built page (one build serves a minute): its JSON, and that JSON gzipped. */
const encoded = new WeakMap<PricingPage, { readonly json: string; readonly gzip: Buffer }>()

function encodedOf(page: PricingPage): { readonly json: string; readonly gzip: Buffer } {
  const kept = encoded.get(page)
  if (kept) return kept
  const json = JSON.stringify(page)
  const made = { json, gzip: gzipSync(json) }
  encoded.set(page, made)
  return made
}

/** Whether the client takes gzip (a `q=0` refuses it). */
function takesGzip(header: string | string[] | undefined): boolean {
  const text = Array.isArray(header) ? header.join(",") : (header ?? "")
  return text.split(",").some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";")
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="))
    return (name === "gzip" || name === "*") && !(q !== undefined && Number(q.slice(2)) === 0)
  })
}

export async function pricingPageRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/billing/pricing-step", { config: RATE_LIMIT }, async (req, reply) => {
    const event = z.object({ step: z.enum(["shown", "mounted", "closed", "fallback", "failed"]) }).safeParse(req.body)
    if (!event.success) return reply.status(400).send({ error: "Invalid pricing event" })
    const choice = await offerFor(req, reply)
    await observe(choice, event.data.step, req.userId, req)
    return { ok: true }
  })
  app.get("/v1/billing/pricing-page", { config: RATE_LIMIT }, async (req, reply) => {
    reply.header("Vary", "Authorization, Accept-Encoding")
    const query = querySchema.safeParse(req.query ?? {})
    if (!query.success) return reply.status(400).header("Cache-Control", "no-store").send({ error: { code: "validation_error", ...formatZodError(query.error) } })
    if (!selfServePurchaseAllowed(req.userId)) {
      return reply.status(403).header("Cache-Control", "no-store").send({
        error: { code: "self_serve_disabled", message: "This deployment does not sell credits to its users. Credits are purchased by the deployment's billing account." },
      })
    }
    const choice = await offerFor(req, reply)
    const read = choice.revision < 0 ? await readPricingPage() : await readPricingPage(Date.now(), choice)
    if (!read.ok) return reply.status(503).header("Cache-Control", "no-store").send({ error: { code: read.code, message: FAILURES[read.code] } })
    const cache = choice.revision >= 0 || runtimeSurfaceProfile().billing.selfServe ? "no-store" : "private, max-age=60"
    const body = encodedOf(choice.revision < 0 ? read.page : Object.assign({}, read.page, { experiment: { variant: choice.variant, revision: choice.revision } }))
    reply.header("Cache-Control", cache).type("application/json; charset=utf-8")
    if (takesGzip(req.headers["accept-encoding"])) return reply.header("Content-Encoding", "gzip").send(body.gzip)
    return reply.send(body.json)
  })
}
