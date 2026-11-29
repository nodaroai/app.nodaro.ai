/**
 * A plugin's hold cap on one LLM call (decided 2026-11-29: "hold what we
 * quote"). A private plugin that quoted a run already knows what each of the
 * run's LLM calls is quoted at; the chat route, left to itself, holds one
 * attempt of a call at its whole output cap and its media at an unknown
 * length, which can be several times that quote. So the plugin sends the
 * call its share (`holdCapCredits` on `POST /v1/llm-chat/generate`), and:
 *
 *  - the guard's balance pre-check prices the call at `min(pre-check, cap)`
 *    (`creditGuard`'s `capCredits`);
 *  - the metered hold is `min(hold, cap)` (`reserveLlmCall`'s
 *    `holdCapCredits`), so a payer the cap covers is never refused;
 *  - the settle is UNCHANGED: the call is charged its real cost, an overrun
 *    above the hold collected as for any metered call (D1). Only a cost that
 *    cannot be computed is charged its hold whole (D10), and that hold is the
 *    capped one.
 *
 * Honoured only on a trusted plugin worker request with a parent job
 * (`trustedPluginParentJobId`: internal auth plus the plugin toolkit's own
 * server-only scope, which no header or body can claim). For every other
 * caller — a browser, an API key, an app token, an MCP relay, an internal
 * request with no plugin parent — the field is ignored exactly as if it were
 * absent. The tier rollback (`LLM_TIER_PRICING_ROLLBACK`) ignores it too: there
 * the hold is the tier's price, and capping it would cap the charge.
 *
 * The cap is never stored: the hold it leaves is the usage log's own, which
 * is what every later settle (the route's, the reconcile sweep's) reads.
 */
import type { FastifyRequest } from "fastify"
import { trustedPluginParentJobId } from "./job-submission-context.js"

/** A cap as the route takes it: a positive whole number of credits. */
export const isHoldCap = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0

/** The cap this request's body asks for, when the caller may set one (a trusted plugin worker request with a parent job); else undefined. */
export function honouredHoldCap(req: FastifyRequest, value: unknown): number | undefined {
  if (!isHoldCap(value)) return undefined
  return trustedPluginParentJobId(req) !== undefined ? value : undefined
}

/** The cap a raw request body asks for (the guard reads the body before the route parses it), honoured as {@link honouredHoldCap}. */
export function honouredHoldCapOfBody(req: FastifyRequest): number | undefined {
  const body = req.body
  if (typeof body !== "object" || body === null) return undefined
  return honouredHoldCap(req, (body as { holdCapCredits?: unknown }).holdCapCredits)
}
