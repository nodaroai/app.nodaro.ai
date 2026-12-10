import type { FastifyBaseLogger, FastifyInstance } from "fastify"
import { z } from "zod"
import { clientAddress, clientCountry, clientNetworkKey } from "../../lib/client-address.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { deviceCategoryOf } from "../billing/analytics/visit-ids.js"
import { countDayOf, countEnvOf } from "../lib/consent-count.js"
import { getSiteStepConfig, isSiteStepOffIn } from "../lib/site-step-config.js"
import { trackJourneyStep } from "../journey/track.js"
import { isLikelyBot } from "../funnel/bots.js"
import { bumpSiteStep } from "../funnel/bump.js"
import { daySaltOf, underSalt } from "../funnel/day-key.js"
import { admitVisitor } from "../funnel/network-cap.js"
import { isStagingPageOnProduction, siteOriginOf } from "../funnel/site.js"
import { stepRedis } from "../funnel/redis.js"
import { firstTodayFor, noteForJoin, rowsFor, type StepDims } from "../funnel/step-store.js"
import { countUniqueVisitor, visitorTextOf } from "../funnel/unique.js"
import { countedReason, countedService, SIGNIN_REASONS } from "../funnel/vocabulary.js"

/**
 * POST /v1/site/step: one visitor step of a Nodaro site (a visit, a sign-in
 * offered, the pricing opened, a service opened or touched, a run blocked or
 * resumed, and what followed a sign-in offer: a try, an error, or the window
 * closed with no try), counted once a day per browser without knowing who it is
 * (migration 892, ee/funnel/). Sent by the shared header, Tools and the
 * marketing site, fire and forget.
 *
 * Public. A signed-out page sends plain text with no credential (a request a
 * browser sends without asking first); a signed-in page may add its session,
 * and a session that does not verify is simply not there. The site is never
 * in the body: it is the request's `Origin`, and a page that is not one of
 * ours counts nothing.
 *
 * A body that is not the contract's is a 400. Anything else answers 204 at
 * once, and the counting runs after the answer: the page never waits on it or
 * sees it fail. Nothing is counted on a backend other than production and
 * staging, for a staging page (`next.`) on production, for a crawler, for an
 * address that cannot be known, or in a place the admin's switch turns off
 * (`site_steps_off_countries`).
 *
 * Where the admin turned it on (`site_steps_unique_periods`), a signed-out
 * visit is also counted once in its UTC week and once in its UTC month
 * (ee/funnel/unique.ts), under a key that lives for that period.
 *
 * A service outside the closed list is counted as `other`, and so is a
 * `generate_blocked` reason, or the reason of a sign-in outcome
 * (`signin_tried`, `signin_error`, `signin_closed`), outside its list
 * (ee/funnel/vocabulary.ts). A
 * signed-out step is admitted under the per-network cap (ee/funnel/network-cap.ts):
 * past 50 new visitor-days on one network in a day, a new one is held back.
 *
 * The route logs at warn: the request line Fastify writes at info carries the
 * client's address, and nothing of the counter keeps one.
 */

export const SITE_STEP_MARKS = [
  "visit",
  "signin_shown",
  "signin_tried",
  "signin_error",
  "signin_closed",
  "pricing_open",
  "service_open",
  "service_touch",
  "generate_blocked",
  "resumed_run",
] as const

export { SIGNIN_REASONS }

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/

/** Marks counted with no service, whatever the body names: the funnel reads their totals from those rows only. */
const SERVICELESS_MARKS: ReadonlySet<string> = new Set(["visit", "signin_shown", "signin_tried", "signin_error", "signin_closed", "pricing_open"])

export const siteStepBody = z
  .object({
    mark: z.enum(SITE_STEP_MARKS),
    service: z.string().regex(SLUG).optional(),
    reason: z.string().regex(SLUG).optional(),
    signedIn: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.mark !== "signin_shown" || b.reason === undefined || (SIGNIN_REASONS as readonly string[]).includes(b.reason), {
    message: "Not a reason a sign-in is offered for",
    path: ["reason"],
  })

export type SiteStepBody = z.infer<typeof siteStepBody>

/**
 * Counted after the auth hook: per network signed out, per account signed in
 * (the shared key generator). A page sends a visit and a few
 * steps; 60 a minute leaves room for an office behind one address.
 */
const STEP_LIMIT = { rateLimit: { max: 60, timeWindow: "1 minute", hook: "preHandler" as const } }

/** A step is a few dozen bytes. */
const STEP_BODY_LIMIT = 1024

/** The body as sent: JSON already parsed, or plain text still to parse. Undefined when the text is not JSON. */
function bodyOf(body: unknown): unknown {
  if (typeof body !== "string") return body
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

interface StepRequest {
  readonly body: SiteStepBody
  readonly origin: string | undefined
  readonly userAgent: string | undefined
  /** What the browser sends by default beside its User-Agent: its languages and the platform it names. */
  readonly acceptLanguage?: string
  readonly platform?: string
  readonly mobile?: string
  readonly address: string | null
  /** The client's network (IPv4 address, IPv6 /64), for the per-network cap. */
  readonly network: string | null
  readonly country: string | null
  readonly userId: string | undefined
  readonly signedInSession: boolean
}

/** The counting of one step, after the answer. Throws only to be logged once by the caller. */
async function countStep(step: StepRequest, log: FastifyBaseLogger): Promise<void> {
  const env = countEnvOf(getRuntimeEnv())
  if (!env) return
  const origin = siteOriginOf(step.origin)
  if (!origin || isStagingPageOnProduction(env, origin)) return
  const { site } = origin
  if (isLikelyBot(step.userAgent)) return
  if (!step.address) return
  const config = await getSiteStepConfig()
  if (isSiteStepOffIn(config, step.country)) return

  const day = countDayOf(new Date())
  const { mark } = step.body

  // The account's own step: a signed-in session opened the pricing, once a day.
  if (mark === "pricing_open" && step.signedInSession && step.userId) {
    trackJourneyStep(step.userId, "pricing_opened", { site }, { onceKey: `pricing_opened:${step.userId}:${day}`, log })
  }

  const client = await stepRedis()
  if (!client) throw new Error("the step store cannot be reached")
  const salt = await daySaltOf(client, env, day)
  const key = underSalt(salt, `${step.address}\n${step.userAgent ?? ""}`)

  const audience = step.signedInSession || step.body.signedIn ? "in" : "out"
  // A visit, a sign-in offer and a pricing open are counted with no service:
  // the funnel reads their totals from those rows only, so a sender that names
  // one would otherwise drop its visitors from them.
  const service = SERVICELESS_MARKS.has(mark) ? "" : countedService(step.body.service ?? "")
  const reason = countedReason(mark, step.body.reason ?? "")
  const dims: StepDims = { env, day, site, audience, mark, service, reason }
  const country = step.country ?? "??"
  const device = deviceCategoryOf(step.userAgent) ?? ""

  // The per-network cap: every step but a verified session's, which cannot be
  // made up at will. A page's own signedIn claim can be, so it is capped too,
  // and its held-back day is filed under the audience it claimed.
  if (!step.signedInSession) {
    const admission = await admitVisitor(client, env, day, key, underSalt(salt, step.network ?? step.address))
    if (admission === "held") return
    if (admission === "held-now") {
      const failure = await bumpSiteStep({ env, day, site: "*", audience, mark: "held_back", service: "", reason: "*" }, country, device)
      if (failure) throw new Error(`count not stored: ${failure}`)
      return
    }
  }

  const failures: string[] = []
  let storeFailed = false
  const noteStoreFailure = () => {
    storeFailed = true
  }
  for (const row of rowsFor(dims)) {
    if (!(await firstTodayFor(client, row, key, noteStoreFailure))) continue
    const failure = await bumpSiteStep(row, country, device)
    if (failure) failures.push(failure)
  }

  // A signed-out visit is also one browser of its week and of its month, where the admin turned that count on.
  if (config.uniquePeriods === true && mark === "visit" && audience === "out") {
    try {
      const text = visitorTextOf(step.network ?? step.address, { userAgent: step.userAgent, acceptLanguage: step.acceptLanguage, platform: step.platform, mobile: step.mobile })
      failures.push(...(await countUniqueVisitor(client, env, day, text)))
    } catch {
      failures.push("the week and month counts failed")
    }
  }

  if (audience === "out") await noteForJoin(client, env, day, key, mark, service, reason)
  if (storeFailed) failures.unshift("the step store failed")
  if (failures.length > 0) throw new Error(`count not stored: ${failures[0]}`)
}

/** The counting still running, so a test can wait for it. */
const running = new Set<Promise<void>>()

/** Tests: resolves once every step answered so far has been counted (or not). */
export async function __siteStepsSettledForTest(): Promise<void> {
  while (running.size > 0) await Promise.all([...running])
}

export async function siteStepRoutes(app: FastifyInstance): Promise<void> {
  // logLevel warn: Fastify's per-request info lines carry the client's address.
  app.post("/v1/site/step", { config: STEP_LIMIT, bodyLimit: STEP_BODY_LIMIT, logLevel: "warn" }, async (req, reply) => {
    reply.header("Cache-Control", "no-store")
    const parsed = siteStepBody.safeParse(bodyOf(req.body))
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Not a site step" } })
    }
    const step: StepRequest = {
      body: parsed.data,
      origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
      acceptLanguage: typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"] : undefined,
      platform: typeof req.headers["sec-ch-ua-platform"] === "string" ? req.headers["sec-ch-ua-platform"] : undefined,
      mobile: typeof req.headers["sec-ch-ua-mobile"] === "string" ? req.headers["sec-ch-ua-mobile"] : undefined,
      address: clientAddress(req),
      network: clientNetworkKey(req),
      country: clientCountry(req),
      userId: req.userId,
      signedInSession: Boolean(req.userId) && req.authKind === "jwt",
    }
    reply.status(204).send()
    // After the answer, never awaited by the page. Every failure is said once, with no address in it.
    const work: Promise<void> = countStep(step, req.log)
      .catch((err: unknown) => {
        req.log.warn({ mark: step.body.mark, err: err instanceof Error ? err.message : String(err) }, "[site-step] step not counted")
      })
      .finally(() => running.delete(work))
    running.add(work)
    return reply
  })
}
