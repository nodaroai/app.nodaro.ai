/**
 * Whether a run of a model served only by a route (`routeOnly`, decided
 * 2026-12-21; lib/route-only-models.ts) may be held at all: asked before any
 * credit is held, on every lane that holds under a price id (the run routes'
 * credit guard, a workflow node's reservation, a pipeline stage's job, the
 * internal reserve endpoint). Such a model runs only where
 * its route request carries the run, so a hold its send can only fail is
 * refused here, in words the person can act on:
 *
 *  - a step the model is not run on (a lip sync, an extend, an edit, a
 *    Generate Video Pro segment, a character's or a location's picture, a hold
 *    no route's admission sees: a metered or covered hold, a pre-admitted
 *    run): `step_not_offered`;
 *  - a setting the model offers that its route request has no field for (web
 *    search on, HDR, a GIF): `setting_not_offered`, naming it
 *    (lib/route-only-levers.ts; a setting the model does not offer at all,
 *    another model's left on the node, is dropped at the send instead).
 *
 * Pure past its inputs: the caller reads the job (and only for a price id
 * whose head is such a model, `routeOnlyModelOfPriceId`).
 */
import { routeOnlyKindOf, routeOnlyRunsOnJobType } from "@nodaro/render-rules"
import { getVideoAudioCapability } from "@nodaro/shared/models"
import { ROUTE_ONLY_IMAGE_KEYS, routeOnlyEntryOf, routeOnlyImageInput, routeOnlyVideoRefusals } from "./route-only-levers.js"
import { RouteCannotTakeRequestError, settingNotOfferedRefusal } from "./video-route-refusal.js"

/** The model a hold's price id runs (its head, as every routed price id names it), when it is one served only by a route. */
export function routeOnlyModelOfPriceId(priceId: unknown): string | undefined {
  if (typeof priceId !== "string" || priceId.length === 0) return undefined
  const head = priceId.split(":")[0]!
  return routeOnlyKindOf(head) !== undefined ? head : undefined
}

/**
 * A hold no route's admission sees: a metered hold, a step a pack covers, a
 * run admitted before its job (a pro segment's), a hold made straight on the
 * credits service (a pipeline stage's job, the internal reserve endpoint).
 */
export type RouteOnlyUnseenHold = "metered" | "covered" | "pre-admitted" | "unadmitted"

/** The refusal of a step a model served only by a route is not run on. */
function stepRefusal(priceId: string, why: string): RouteCannotTakeRequestError {
  return new RouteCannotTakeRequestError(priceId, "step_not_offered", `route-only:${why}`)
}

/**
 * The refusal of a hold under `priceId` for a job of `jobType` with `input`,
 * when `priceId` runs a model served only by a route and the run can only
 * fail; null otherwise (any other price id, or a run its route request
 * carries). `unseen`: the hold is one no route's admission sees.
 */
export function routeOnlyHoldRefusal(args: {
  priceId: string
  jobType: string | undefined
  input: Readonly<Record<string, unknown>> | undefined
  unseen?: RouteOnlyUnseenHold
}): RouteCannotTakeRequestError | null {
  const model = routeOnlyModelOfPriceId(args.priceId)
  if (!model) return null
  if (args.unseen) return stepRefusal(args.priceId, `${args.unseen}-hold`)
  if (!routeOnlyRunsOnJobType(model, args.jobType)) return stepRefusal(args.priceId, `job-type:${args.jobType ?? "unknown"}`)
  const entry = routeOnlyEntryOf(model)
  if (!entry) return stepRefusal(args.priceId, "no-entry")
  const input = args.input ?? {}
  if (routeOnlyKindOf(model) === "video") {
    // A voiced run's send carries its dialogue track as reference audio (providers/route-only):
    // only a model that takes the track that way is voiced on its route.
    if (args.jobType === "voiced-video" && getVideoAudioCapability(model).mode !== "audio_driven") {
      return stepRefusal(args.priceId, "voiced-not-audio-driven")
    }
    const refused = routeOnlyVideoRefusals(entry, input)
    return refused[0] ? settingNotOfferedRefusal(args.priceId, refused[0].label, `route-only:setting:${refused[0].key}`) : null
  }
  const refused = routeOnlyImageInput(entry, input).refused[0]
  if (!refused) return null
  // A picture to edit or a mask makes the run an edit, a step of its own.
  if (IMAGE_MEDIA_KEYS.has(refused.key)) return stepRefusal(args.priceId, `media:${refused.key}`)
  return settingNotOfferedRefusal(args.priceId, refused.label, `route-only:setting:${refused.key}`)
}

/** The image inputs that make a run an edit (lib/route-only-levers.ts `media`). */
const IMAGE_MEDIA_KEYS: ReadonlySet<string> = new Set(ROUTE_ONLY_IMAGE_KEYS.filter((k) => k.rule.kind === "media").map((k) => k.input))
