/**
 * A routed video request that the route selected for its model cannot take
 * (docs/design/alternate-routes.md, "Routing per model"). The run is refused,
 * never sent to the default upstream, and every surface that prices or admits
 * it (the run's credit guard, `POST /v1/quote`, the workflow estimate, the
 * reference-video and Pro estimates, a standalone orchestrator's admission)
 * answers with ONE stable code and a sentence that says why in plain words:
 *
 *   { "error": { "code": "route_cannot_take_request", "reason": <reason>, "message": <sentence>, "identifier": <price id> } }
 *
 * 422 when the request is the problem (change a setting or the input), 503
 * when the model cannot run at all right now (`unavailable`). A request that
 * makes a choice its model is not offered right now (lib/route-choices.ts) is
 * `choice_not_offered`, and its answer names the choice (`choice`). A run of a
 * model served only by a route (lib/route-only-gate.ts) that carries a setting
 * its request has no field for is `setting_not_offered`, and its answer names
 * the setting (`setting`); one on a step such a model is not run on (a lip
 * sync, an extend, a character's picture) is `step_not_offered`. A finish of a
 * draft at a size the route takes only for shorter drafts (a 4K finish of a
 * draft over the longest it finishes at 4K, lib/route-draft-finish.ts) is
 * `choice_not_offered` naming the size, and its answer also names that longest
 * draft (`maxDraftSec`), as its sentence does.
 *
 * Nothing here names where a run goes. `reason` is the platform's own
 * vocabulary; the route's refusal code and the decision's reason stay in the
 * server log and Admin → Video route's coverage (`__videoRouteOutcome`),
 * never in an answer or a job's error.
 *
 * A leaf module (no `ee/` import; the choice sentence is the shared rule's,
 * `@nodaro/render-rules`): core recognises the error by its name without
 * importing `ee/`, and `ee/` throws it.
 */
import type { FastifyReply } from "fastify"
import { hiddenRouteChoiceSentence, ROUTE_CHOICE_SETTINGS, type HiddenRouteChoice, type RouteChoiceSetting } from "@nodaro/render-rules"
import { SEEDANCE_DRAFT_FINALIZE_RESOLUTION } from "@nodaro/shared/model-catalog"

export const ROUTE_CANNOT_TAKE_REQUEST = "route_cannot_take_request" as const

/** Why a routed request is refused, in the platform's words. */
export const ROUTE_REFUSAL_REASONS = ["draft_edit", "reference_unreadable", "size_or_length", "choice_not_offered", "setting_not_offered", "step_not_offered", "unavailable", "other"] as const
export type RouteRefusalReason = (typeof ROUTE_REFUSAL_REASONS)[number]

/**
 * The person's sentence for each reason. No supplier, host, rate or route is
 * named. `choice_not_offered` says its own sentence naming the choice
 * (`hiddenRouteChoiceSentence`); the one here stands only where the choice is
 * not known.
 */
export const ROUTE_REFUSAL_MESSAGES: Readonly<Record<RouteRefusalReason, string>> = {
  draft_edit: "A draft can't be an edit or an extension on this model right now. Turn off draft, or try another model.",
  reference_unreadable: "The reference video could not be read. Check that it is still available, then try again.",
  size_or_length: "This size or length is not offered on this model right now. Try another resolution, length or model.",
  choice_not_offered: "A setting of this request isn't available for this model right now. Pick another value, or another model.",
  setting_not_offered: "This model can't run with a setting you chose. Change it, turn it off, or pick another model.",
  step_not_offered: "This model can't be used for this kind of step. Pick another model.",
  unavailable: "This model can't run right now. Try another model, or try again later.",
  other: "This model can't run this request right now; try another model or setting.",
}

/** 503 only when the model cannot run at all; every refusal of the request itself is a 422. */
export function routeRefusalStatus(reason: RouteRefusalReason): 422 | 503 {
  return reason === "unavailable" ? 503 : 422
}

export class RouteCannotTakeRequestError extends Error {
  readonly code = ROUTE_CANNOT_TAKE_REQUEST
  readonly reason: RouteRefusalReason
  readonly status: 422 | 503
  /** The platform price id the request was priced under (public: a quote names it too). */
  readonly priceId: string
  /** Server-only: the decision's reason and the route's code, for the log. Never sent. */
  readonly internalWhy: string | undefined
  /** For `choice_not_offered`: the choice the request makes that its model is not offered (public: it is the caller's own setting). */
  readonly choice: HiddenRouteChoice | undefined
  /** For `setting_not_offered`: the setting's name as the person reads it (public: it is the caller's own setting). */
  readonly setting: string | undefined
  /** For a finish size the route takes only for shorter drafts (`choice_not_offered`): the longest draft it finishes at that size, in whole seconds. */
  readonly maxDraftSec: number | undefined
  constructor(priceId: string, reason: RouteRefusalReason, internalWhy?: string, choice?: HiddenRouteChoice, setting?: string, maxDraftSec?: number) {
    super(
      choice && maxDraftSec !== undefined ? draftFinishTooLongSentence(choice.value, maxDraftSec)
        : choice ? hiddenRouteChoiceSentence(choice)
        : setting && reason === "setting_not_offered" ? settingNotOfferedSentence(setting)
        : ROUTE_REFUSAL_MESSAGES[reason],
    )
    this.name = "RouteCannotTakeRequestError"
    this.reason = reason
    this.status = routeRefusalStatus(reason)
    this.priceId = priceId
    this.internalWhy = internalWhy
    this.choice = choice
    this.setting = reason === "setting_not_offered" ? setting : undefined
    this.maxDraftSec = choice ? maxDraftSec : undefined
  }
}

/**
 * The sentence of a finish refused because its draft is longer than the route
 * finishes at that size: the size, the longest draft it is offered for, and
 * the size every draft is finished at.
 */
export function draftFinishTooLongSentence(size: string, maxDraftSec: number): string {
  const word = /^\d+k$/i.test(size) ? size.toUpperCase() : size
  return `A ${word} finish is offered for drafts up to ${maxDraftSec} seconds. Pick ${SEEDANCE_DRAFT_FINALIZE_RESOLUTION}.`
}

/** The refusal of a finish at `size` of a draft longer than `maxDraftSec`, the longest the route finishes at that size. */
export function draftFinishTooLongRefusal(priceId: string, size: string, maxDraftSec: number): RouteCannotTakeRequestError {
  return new RouteCannotTakeRequestError(priceId, "choice_not_offered", `finish-size-draft-too-long:${size}>${maxDraftSec}s`, { setting: "resolution", value: size }, undefined, maxDraftSec)
}

/** The sentence of a `setting_not_offered` refusal, naming the setting. */
export function settingNotOfferedSentence(setting: string): string {
  return `This model can't run with the "${setting}" setting you chose. Change it, turn it off, or pick another model.`
}

/** The refusal of a run of a model served only by a route that carries `setting`, which its request has no field for. */
export function settingNotOfferedRefusal(priceId: string, setting: string, internalWhy?: string): RouteCannotTakeRequestError {
  return new RouteCannotTakeRequestError(priceId, "setting_not_offered", internalWhy, undefined, setting)
}

/** The refusal of a request that makes a choice its model is not offered right now (lib/route-choices.ts). */
export function hiddenChoiceRefusal(priceId: string, choice: HiddenRouteChoice): RouteCannotTakeRequestError {
  return new RouteCannotTakeRequestError(priceId, "choice_not_offered", `hidden-choice:${choice.setting}=${choice.value}`, choice)
}

/** Recognised by name, as a module loaded twice (a test's mock, a dynamic import) still is. */
export function isRouteCannotTakeRequestError(err: unknown): err is RouteCannotTakeRequestError {
  return err instanceof Error && err.name === "RouteCannotTakeRequestError"
}

/**
 * The route's own refusal codes (its `explain`) the platform says in plain
 * words. Any other code is the generic sentence. A code is never shown.
 */
const EXPLAINED: Readonly<Record<string, RouteRefusalReason>> = {
  "draft-edit": "draft_edit",
  "unpriced-missing-reference-lengths": "reference_unreadable",
  "reference-lengths-mismatch": "reference_unreadable",
  "resolution-not-offered": "size_or_length",
  "duration-out-of-range": "size_or_length",
  "reference-video-length-out-of-range": "size_or_length",
  "reference-videos-too-long": "size_or_length",
}

/** The decision reasons that mean the model cannot run at all here, whatever the request. */
const UNAVAILABLE_WHY: ReadonlySet<string> = new Set(["no-route", "route-v1", "not-capable"])

/**
 * The reason for a refused routed request.
 *   - `why`: the decision's reason (`decideVideoRoute`: no-route | route-v1 |
 *     not-capable | not-accepted), or "no-quote" for a request the route took
 *     but gave no quote for;
 *   - `detail`: the route's code for a "not-accepted" (its `explain`), or the host's own;
 *   - `referenceUnreadable`: the host's own measurement of a reference clip failed.
 *
 * A model that cannot run here at all is `unavailable`, whatever the request.
 * Otherwise a draft that is an edit or an extension wins over everything a
 * request can fix; then an unreadable reference (whatever code the route gave:
 * a length check on a clip that cannot be read means nothing); then a size or
 * length. A request the route took but could not quote is `unavailable`.
 */
export function routeRefusalReasonOf(args: { why: string; detail?: string; referenceUnreadable?: boolean }): RouteRefusalReason {
  if (UNAVAILABLE_WHY.has(args.why)) return "unavailable"
  const explained = args.detail ? EXPLAINED[args.detail] : undefined
  if (explained === "draft_edit") return explained
  if (args.referenceUnreadable || explained === "reference_unreadable") return "reference_unreadable"
  if (args.why === "no-quote") return "unavailable"
  return explained ?? "other"
}

/** The refusal of a decision that did not route: its reason, and what the log keeps. */
export function routeRefusalOf(
  priceId: string,
  decision: { why: string; detail?: string },
  opts: { referenceUnreadable?: boolean } = {},
): RouteCannotTakeRequestError {
  const internalWhy = decision.detail ? `${decision.why}:${decision.detail}` : decision.why
  return new RouteCannotTakeRequestError(priceId, routeRefusalReasonOf({ ...decision, ...opts }), internalWhy)
}

/** The answer's body. A refusal of a choice names it (`choice`), as its sentence does. */
export function routeRefusalBody(err: RouteCannotTakeRequestError): {
  error: { code: typeof ROUTE_CANNOT_TAKE_REQUEST; reason: RouteRefusalReason; message: string; identifier: string; choice?: HiddenRouteChoice; setting?: string; maxDraftSec?: number }
} {
  return {
    error: {
      code: err.code,
      reason: err.reason,
      message: err.message,
      identifier: err.priceId,
      ...(err.choice ? { choice: { setting: err.choice.setting, value: err.choice.value } } : {}),
      ...(err.setting ? { setting: err.setting } : {}),
      ...(err.maxDraftSec !== undefined ? { maxDraftSec: err.maxDraftSec } : {}),
    },
  }
}

/** Answer `err` when it is a routed refusal (logging what the answer leaves out); false (nothing sent) otherwise. */
export function replyIfRouteRefused(reply: FastifyReply, err: unknown, routeName: string): boolean {
  if (!isRouteCannotTakeRequestError(err)) return false
  console.warn(`[video-route] ${routeName}: refused "${err.priceId}" (${err.reason}${err.internalWhy ? `; ${err.internalWhy}` : ""})`)
  reply.status(err.status).send(routeRefusalBody(err))
  return true
}

/**
 * The refusal a loopback answer carries (the standalone orchestrator asks
 * this container's API to admit or price a routed run), re-raised in the
 * caller's process with the same reason (and the same choice, and the
 * longest draft a finish size is offered for); null for any other answer.
 */
export function routeRefusalFromBody(priceId: string, body: unknown): RouteCannotTakeRequestError | null {
  const error = (body as { error?: { code?: unknown; reason?: unknown; choice?: unknown; setting?: unknown; maxDraftSec?: unknown } } | null)?.error
  if (error?.code !== ROUTE_CANNOT_TAKE_REQUEST) return null
  const reason = (ROUTE_REFUSAL_REASONS as readonly unknown[]).includes(error.reason) ? (error.reason as RouteRefusalReason) : "other"
  const choice = choiceOf(error.choice)
  const maxDraftSec = typeof error.maxDraftSec === "number" && Number.isInteger(error.maxDraftSec) && error.maxDraftSec > 0 ? error.maxDraftSec : undefined
  if (reason === "choice_not_offered" && choice && maxDraftSec !== undefined) return draftFinishTooLongRefusal(priceId, choice.value, maxDraftSec)
  if (reason === "choice_not_offered" && choice) return hiddenChoiceRefusal(priceId, choice)
  if (reason === "setting_not_offered" && typeof error.setting === "string" && error.setting.length > 0) return settingNotOfferedRefusal(priceId, error.setting)
  return new RouteCannotTakeRequestError(priceId, reason)
}

/** A refusal body's `choice`, when it names a known setting and a value. */
function choiceOf(raw: unknown): HiddenRouteChoice | undefined {
  const c = raw as { setting?: unknown; value?: unknown } | null | undefined
  if (typeof c?.setting !== "string" || typeof c.value !== "string" || c.value.length === 0) return undefined
  return (ROUTE_CHOICE_SETTINGS as readonly string[]).includes(c.setting) ? { setting: c.setting as RouteChoiceSetting, value: c.value } : undefined
}
