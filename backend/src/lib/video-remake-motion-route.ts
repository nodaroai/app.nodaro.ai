/**
 * Whether Video Remake prices a typed motion change its own way on this deployment (decided 2026-12-01).
 *
 * Where the engine's switch is on, a request with no role whose typed text asks a person in the clip to
 * move, look or feel differently may be made another way and cost more (the estimate's `motionRoute`,
 * lib/nodaro-motion-quote.ts). The price of such a request then turns on its typed text, so a client
 * has to ask for a new estimate when the text changes; everywhere else the text never changes a price.
 * The engine says which it is (`castSwap.motionRoute`, read at load), and the platform passes that on,
 * as `motionRoute` on `GET /v1/video-remake/style-choice`.
 *
 * Three answers, kept apart on purpose: `{ live: true }`, `{ live: false }`, and nothing. An engine from
 * before the declaration may price that way without saying so, so "not declared" is never answered as
 * `live: false`: a client that reads `false` stops asking again as the text changes, and would show a
 * price the run is not charged. Never from a setting.
 */
import type { PluginSupports } from "./private-plugins/types.js"

/** A deployment's answer: whether a typed motion change is priced its own way here. */
export interface VideoRemakeMotionRouteLive {
  live: boolean
}

/**
 * What an engine's supports declare (`castSwap.motionRoute`), as a fresh record, or null when it declares
 * nothing readable: absent, not an object, or a `live` that is not a boolean.
 */
export function engineMotionRoute(cs: PluginSupports["castSwap"] | undefined): VideoRemakeMotionRouteLive | null {
  const declared: unknown = cs?.motionRoute
  if (!declared || typeof declared !== "object") return null
  const live = (declared as { live?: unknown }).live
  return typeof live === "boolean" ? { live } : null
}
