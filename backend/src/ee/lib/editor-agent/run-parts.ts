/**
 * The paid parts of an agent-started Edit with AI run: how each is priced on
 * the server (`run-pricing.ts`) and which job routes it is started on.
 *
 * The run's quote lists its paid parts, each priced by THIS server from what
 * the tab says the part needs (never from a figure the tab states), and the
 * quote's total is what the run is debited against the person's limit. A job
 * the run's panel starts is bound to one of those parts (`run-claims.ts`) by
 * the route it is started on: the part codes each route can be, in the order
 * they are tried. A route not listed is no part of any run.
 *
 * The part codes are the panel's price line's (`panel-model.ts` `costOf`):
 * reading the request, listening, the creative pass, the podcast pack, and the
 * paid steps, but for one: the face tracking the phone version, the speaker
 * layout and vertical clips share is ONE job, whichever of them the run makes,
 * so it is one part (`faces`, decided 2026-12-13), quoted once: the limit is
 * debited what the run can really cost. `extra` is what an agent's yes to the run's question added
 * beyond the quote (`RUN_ANSWER_SCRIPT`'s debit). That figure is the panel's
 * own, priced nowhere on the server, so only a route that holds the price of
 * its credit id (a job that cannot settle above its hold) may be bound to it.
 */

/** The part a yes to the run's question adds beyond its quote. */
export const EXTRA_PART = "extra"

/**
 * How the server prices a quoted part:
 *  - `llm`: one metered model call (`llm-structured`), quoted at its ceiling:
 *    the hold of the largest request the part can make for the video's length
 *    (`run-pricing.ts`). It settles at what it uses, never above its hold.
 *  - `fixed`: credit ids at their charged price (a whole-run unit quote id
 *    `<rate>:<units>u` for a part priced per unit), each a given number of
 *    times: what the part's routes hold for them.
 */
export const RUN_PART_PRICING = {
  read: "llm",
  choose: "llm",
  listen: "fixed",
  pack: "fixed",
  mistakes: "fixed",
  music: "fixed",
  broll: "fixed",
  picture: "fixed",
  faces: "fixed",
  cameras: "fixed",
} as const satisfies Record<string, "llm" | "fixed">

export type QuotablePart = keyof typeof RUN_PART_PRICING

/** The part codes a quote may list (`extra` is never quoted: it comes from an answer). */
export const QUOTABLE_PART_CODES = Object.keys(RUN_PART_PRICING) as [QuotablePart, ...QuotablePart[]]

/** Route → the quote part codes a job started on it can be, tried in this order. */
export const RUN_PART_ROUTES: Readonly<Record<string, readonly QuotablePart[]>> = {
  // The planner reading the request, and the creative pass (b-roll moments, zooms, titles).
  "/v1/llm/structured": ["read", "choose"],
  "/v1/transcribe": ["listen"],
  "/v1/podcast-pack": ["pack"],
  "/v1/edit-plan": ["mistakes"],
  "/v1/suno/generate": ["music"],
  "/v1/generate-image": ["broll"],
  // The changed shot: trimmed, then changed by the video model.
  "/v1/trim-video": ["picture"],
  "/v1/video-to-video": ["picture"],
  // Face tracking, one job the phone version, the speaker layout and vertical clips share.
  "/v1/speaker-frames": ["faces"],
  "/v1/camera-switch": ["cameras"],
}

/**
 * The routes a job bound to `extra` may be started on: those whose hold is the
 * price of their credit id, so a job there cannot settle above it. Not the
 * metered model calls, not a length measured after the run (transcription),
 * not a video model whose run may be priced by its route.
 */
export const EXTRA_ROUTES: ReadonlySet<string> = new Set([
  "/v1/podcast-pack",
  "/v1/edit-plan",
  "/v1/suno/generate",
  "/v1/generate-image",
  "/v1/trim-video",
  "/v1/speaker-frames",
  "/v1/camera-switch",
])

/** Every part code a job can be bound to. */
export const RUN_PART_CODES: readonly string[] = [...QUOTABLE_PART_CODES, EXTRA_PART]

/** The part codes a job started on `route` can be (with `extra` last where it may), or none for a route that is no part of a run. */
export function runPartsOfRoute(route: string): readonly string[] {
  const parts = RUN_PART_ROUTES[route]
  if (!parts) return []
  return EXTRA_ROUTES.has(route) ? [...parts, EXTRA_PART] : [...parts]
}
