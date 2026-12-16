// Admin → Video Remake, where its listed engines and choices are offered (the
// `video_remake_offer` setting, GET and PUT /v1/admin/video-remake/offer): for
// each listed id (Nodaro Wave, Nodaro Wave Prime), the environments that offer
// it. An environment offers an id only while its engine package also runs it,
// so a tick saved for one that does not has no effect there until it does.
//
// Not one of the stored settings sections (settings-sections.ts): a settings
// set never holds it and loading one never changes it. It is saved on its own
// (OfferedInSection.tsx).
//
// Pure: how the setting reads and is saved, and the sentences said about it.

import type { VideoRemakeOffer, VideoRemakeOfferView } from "@/lib/api"

export const OFFERED_IN_HEADING = "Offered in"

export const OFFERED_IN_HINT =
  "Where each engine and choice below is offered to people: tick an environment to offer it there. An environment offers it only while its engine package runs it. Saved on its own with the button below; not part of the stored settings sets, and loading a set never changes it."

/** Said beside a tick whose environment's engine package does not run the id. */
export const OFFER_NOT_RUN_THERE = "Its engine package does not run this yet: the tick can be saved, but has no effect there until it does."

/** Said beside a tick for an environment the setting names and no engine package reports any more. */
export const OFFER_ENVIRONMENT_UNREPORTED = "No engine package reports this environment."

/** Said while nothing is listed. */
export const OFFER_NOTHING_LISTED = "Nothing is listed: every engine and choice is offered as before."

/** The line a section shows under an engine's own settings when some environment's engine package does not run it. */
export function engineNotRunNote(name: string, environments: readonly string[]): string {
  return `The engine package of ${environments.join(", ")} does not run ${name} yet: these settings have no effect there until it does.`
}

/** The environments whose engine package does not run `id` (`runs[id] === false`), in the view's order. */
export function environmentsNotRunning(view: VideoRemakeOfferView | undefined, id: string): string[] {
  return (view?.environments ?? []).filter((env) => env.runs[id] === false).map((env) => env.id)
}

/** One tick of an id's row: an environment, and what its engine package says of the id. */
export interface OfferTick {
  readonly environment: string
  /** false: the package does not run the id; undefined: it says nothing of it (an environment the view does not list). */
  readonly runs: boolean | undefined
  /** Whether the view lists the environment (an unlisted one is shown only while the setting names it, to be unticked). */
  readonly reported: boolean
}

/** An id's ticks: every environment the view lists, in its order, then any other the setting names for the id. */
export function offerTicksOf(view: VideoRemakeOfferView, id: string, offer: VideoRemakeOffer): OfferTick[] {
  const listed = view.environments.map((env): OfferTick => ({ environment: env.id, runs: env.runs[id], reported: true }))
  const known = new Set(listed.map((tick) => tick.environment))
  const others = [...new Set(offer[id]?.environments ?? [])]
    .filter((environment) => !known.has(environment))
    .map((environment): OfferTick => ({ environment, runs: undefined, reported: false }))
  return [...listed, ...others]
}

/**
 * The setting as it is saved: each listed id, in the view's order, with the environments that offer it (the view's
 * order, then any other the setting names, each once); an id offered nowhere is left out, and so is a key the view
 * does not list (the server takes listed ids only). New objects.
 */
export function offerToSaved(offer: VideoRemakeOffer | null | undefined, view: VideoRemakeOfferView): VideoRemakeOffer {
  const out: VideoRemakeOffer = {}
  for (const { id } of view.ids) {
    const chosen = new Set(offer?.[id]?.environments ?? [])
    const environments = offerTicksOf(view, id, offer ?? {})
      .map((tick) => tick.environment)
      .filter((environment) => chosen.has(environment))
    if (environments.length > 0) out[id] = { environments }
  }
  return out
}

/** The setting with one tick changed. A new object, as saved. */
export function offerWithTick(offer: VideoRemakeOffer, view: VideoRemakeOfferView, id: string, environment: string, on: boolean): VideoRemakeOffer {
  const current = offer[id]?.environments ?? []
  const environments = on ? [...current, environment] : current.filter((env) => env !== environment)
  return offerToSaved({ ...offer, [id]: { environments } }, view)
}
