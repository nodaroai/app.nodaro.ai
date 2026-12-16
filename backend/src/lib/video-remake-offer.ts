/**
 * Where Video Remake offers each engine and each per-run choice (pure): ONE
 * rule per id, typed over every engine id (`NODARO_MOTION_ENGINES`) and every
 * choice id (`VIDEO_REMAKE_CHOICE_IDS`), so a new id does not compile until
 * it states its rule.
 *
 * - `declared`: offered wherever this environment's engine package declares
 *   it. Nodaro Prism, Nodaro Pulse and the two Flash choices, as they always
 *   were; the Flash choices also keep their own offer row
 *   (`nodaro_motion_flash_offer`, lib/video-remake-flash.ts), read where it
 *   always was.
 * - `listed`: offered only where the package declares it AND the
 *   `video_remake_offer` row lists this environment by name
 *   (`namedRuntimeEnv`). No row, a malformed row, or a deployment with no
 *   name of its own: offered nowhere.
 *
 * Read only through `offeredVideoRemakeEngines` / `offeredVideoRemakeChoices`
 * (lib/cast-swap-engines.ts); written only by `PUT
 * /v1/admin/video-remake/offer`. Not a stored settings section: loading or
 * saving a settings set never changes where an engine is offered.
 */
import { NODARO_MOTION_ENGINES, VIDEO_REMAKE_CHOICE_IDS, type NodaroMotionEngine, type VideoRemakeChoiceId } from "@nodaro/shared/models"
import { z } from "zod"

export const VIDEO_REMAKE_OFFER_KEY = "video_remake_offer"

export type VideoRemakeOfferRule = "declared" | "listed"

/** Every id a rule is stated for: the engines, then the choices. */
export type VideoRemakeOfferId = NodaroMotionEngine | VideoRemakeChoiceId

export const VIDEO_REMAKE_OFFER_RULES: { readonly [id in VideoRemakeOfferId]: VideoRemakeOfferRule } = Object.freeze({
  "nodaro-prism": "declared",
  "nodaro-pulse": "declared",
  "nodaro-wave": "listed",
  "nodaro-prism-flash": "declared",
  "nodaro-pulse-flash": "declared",
  "nodaro-wave-prime": "listed",
})

/** Every id, engines first, each list in its table's order. */
export const VIDEO_REMAKE_OFFER_IDS: readonly VideoRemakeOfferId[] = [...NODARO_MOTION_ENGINES, ...VIDEO_REMAKE_CHOICE_IDS]

/** The ids the row may name (rule `listed`), in `VIDEO_REMAKE_OFFER_IDS`' order. */
export const VIDEO_REMAKE_OFFER_LISTED_IDS: readonly VideoRemakeOfferId[] = VIDEO_REMAKE_OFFER_IDS.filter(
  (id) => VIDEO_REMAKE_OFFER_RULES[id] === "listed",
)

/** The row: per listed id, the environments that offer it. Keys are listed ids only. */
export type VideoRemakeOffer = Partial<Record<VideoRemakeOfferId, { environments: string[] }>>

/**
 * Whether `id` is offered, given whether the engine package declares it, the
 * row (null/undefined: none, or unreadable) and this environment's name
 * (undefined: it has none).
 */
export function offeredUnderRule(
  id: VideoRemakeOfferId,
  declared: boolean,
  offer: VideoRemakeOffer | null | undefined,
  env: string | undefined,
): boolean {
  if (!declared) return false
  if (VIDEO_REMAKE_OFFER_RULES[id] === "declared") return true
  return env !== undefined && (offer?.[id]?.environments.includes(env) ?? false)
}

const readEntry = z.object({ environments: z.array(z.string()) })

const isListed = (k: string): k is VideoRemakeOfferId => (VIDEO_REMAKE_OFFER_LISTED_IDS as readonly string[]).includes(k)

/**
 * The stored row, read: each listed id's entry on its own (an entry that is
 * not `{ environments: string[] }` is dropped with a warning, and its id is
 * then offered nowhere; a key that is not a listed id is dropped too). A value
 * that is not an object reads as no row (null). Never throws. New objects.
 */
export function parseVideoRemakeOffer(value: unknown, warn: (msg: string) => void = (msg) => console.warn(msg)): VideoRemakeOffer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (value !== undefined && value !== null) warn(`[${VIDEO_REMAKE_OFFER_KEY}] not an object; read as never saved`)
    return null
  }
  const out: VideoRemakeOffer = {}
  for (const [k, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isListed(k)) {
      warn(`[${VIDEO_REMAKE_OFFER_KEY}] "${k}" is not an id this row lists; dropped`)
      continue
    }
    const parsed = readEntry.safeParse(raw)
    if (!parsed.success) {
      warn(`[${VIDEO_REMAKE_OFFER_KEY}] invalid entry for "${k}" dropped: ${parsed.error.issues[0]?.message ?? "invalid"}`)
      continue
    }
    out[k] = { environments: [...parsed.data.environments] }
  }
  return out
}

/** An environment's name, as recorded (`engine_environments`). */
const ENVIRONMENT_NAME = /^[a-z0-9-]{1,40}$/

const saveEntry = z.strictObject({ environments: z.array(z.string().regex(ENVIRONMENT_NAME)).max(50) })

/** What the admin route saves: listed ids only, each with the environments that offer it. */
export const videoRemakeOfferSchema = z.strictObject(
  Object.fromEntries(VIDEO_REMAKE_OFFER_LISTED_IDS.map((id) => [id, saveEntry.optional()])) as Record<VideoRemakeOfferId, z.ZodOptional<typeof saveEntry>>,
) as unknown as z.ZodType<VideoRemakeOffer>
