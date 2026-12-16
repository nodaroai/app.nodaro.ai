/**
 * Video Remake's "Offer Flash", per engine (decided 2026-11-22): whether
 * EVERY user may pick that engine's Flash choice — Nodaro Prism Flash
 * (`engine: "nodaro-prism-flash"`) beside Nodaro Prism, Nodaro Pulse Flash
 * (`"nodaro-pulse-flash"`) beside Nodaro Pulse — each its engine's run with
 * the video step on the faster, lower-cost model of the same family, at that
 * model's own price, picked per run. `"off"` (the default) or `"on"`.
 *
 * The `app_settings` row `nodaro_motion_flash_offer`:
 * `{ "nodaro-prism"?: FlashOffer, "nodaro-pulse"?: FlashOffer }`, keyed by
 * Video Remake's PUBLIC engine ids, `FlashOffer = "off" | "on"`. Only an
 * engine with a Flash choice has an entry (`NODARO_MOTION_FLASH_OFFER_ENGINES`,
 * read from the choices table): Nodaro Wave has none, so "on" for it is
 * refused on save and an entry for it is dropped on read.
 *
 * - No row, an engine left out, or `"off"`: that engine's Flash choice is not
 *   offered (`style-choice` answers `flash` false for it) and a request naming
 *   it is refused 409 `flash_not_offered` (`nodaro-motion-engine.ts` here, and
 *   the engine itself). There is no deployment default.
 * - `"on"`: offered to every account, on every surface (the app, an API key,
 *   MCP), while this environment's engine declares `castSwap.flashChoices`.
 *
 * It is a NEW key on purpose: the retired admin-only test
 * (`nodaro_motion_flash_model`, an admin account's runs silently moved to the
 * Flash model) is read by nothing any more, so its stored row cannot expose
 * Flash to anyone.
 *
 * What is stored: only the engines that are on. Who reads it: the platform
 * (`flashOffered`, lib/video-remake-flash.ts, for `style-choice` and the
 * engine hook) and the Cast Swap engine, through
 * `tk.settings.nodaroMotionFlashOffer()` (advertised as
 * `tk.capabilities.nodaroMotionFlashOffer`), which answers each engine that is
 * on, null when none is, and to an engine that does not declare
 * `castSwap.flashChoices`. Written only by
 * `PUT /v1/admin/video-remake/flash-offer` (ee/routes), through
 * `nodaro-motion-flash-offer-store.ts`. It IS one of the Video Remake
 * settings a stored settings set holds (decided 2026-11-22): a set saved with
 * Flash on offers it once saved live, through that PUT and its rules. This
 * module is pure (no database).
 */
import { z } from "zod"
import {
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  videoRemakeChoicesOf,
  videoRemakeFlashEngineFrom,
  type NodaroMotionEngine,
  type VideoRemakeFlashEngine,
} from "@nodaro/shared/models"
import { byEngineSchema, parseByEngine, type ByEngine, type EngineEntryRefusals } from "./nodaro-motion-engine-keys.js"

export const NODARO_MOTION_FLASH_OFFER_KEY = "nodaro_motion_flash_offer"

/** One engine's Offer Flash. */
export const NODARO_MOTION_FLASH_OFFERS = ["off", "on"] as const
export type NodaroMotionFlashOfferValue = (typeof NODARO_MOTION_FLASH_OFFERS)[number]

/** The saved setting: one value per engine an admin set. */
export type NodaroMotionFlashOffer = ByEngine<NodaroMotionFlashOfferValue>

/** What `tk.settings.nodaroMotionFlashOffer()` answers: each engine that is on, by its public id. */
export type NodaroMotionFlashOfferForPlugin = Partial<Record<NodaroMotionEngine, "on">>

const flashOfferSchema = z.enum(NODARO_MOTION_FLASH_OFFERS)

/** What an admin saves: strict (an unknown engine or value is refused; "on" for an engine with no Flash choice is refused by the route, `FLASH_OFFER_REFUSED_FOR`). */
export const nodaroMotionFlashOfferSchema: z.ZodType<NodaroMotionFlashOffer> = byEngineSchema(flashOfferSchema)

/**
 * An engine's Flash choice: its row of kind `"flash"` in the choices table
 * (`VIDEO_REMAKE_CHOICES`), or undefined for an engine that has none (Nodaro
 * Wave, whose faster choice is a Prime one).
 */
export function flashChoiceOf(engine: NodaroMotionEngine): VideoRemakeFlashEngine | undefined {
  return videoRemakeFlashEngineFrom(videoRemakeChoicesOf(engine).find((choice) => choice.kind === "flash")?.id)
}

/** The engines that have a Flash choice, in the engine list's order: the only ones Offer Flash has an entry for. */
export const NODARO_MOTION_FLASH_OFFER_ENGINES: readonly NodaroMotionEngine[] = NODARO_MOTION_ENGINES.filter((engine) => flashChoiceOf(engine) !== undefined)

/** Per engine, why Flash cannot be offered on it (400 `flash_offer_engine`: it has no Flash choice), or null where it can. */
export const FLASH_OFFER_REFUSED_FOR: EngineEntryRefusals = Object.fromEntries(
  NODARO_MOTION_ENGINES.map((engine) => [engine, flashChoiceOf(engine) ? null : `${NODARO_MOTION_ENGINE_NAMES[engine]} has no Flash choice, so it has no Offer Flash.`]),
) as Record<NodaroMotionEngine, string | null>

/**
 * The setting with every `"off"` entry left out (the same as never set), and
 * any entry for an engine with no Flash choice (it has nothing to offer):
 * what is stored. A new object.
 */
export function flashOffersOn(setting: NodaroMotionFlashOffer | null | undefined): NodaroMotionFlashOffer {
  const out: NodaroMotionFlashOffer = {}
  for (const engine of NODARO_MOTION_FLASH_OFFER_ENGINES) {
    if (setting?.[engine] === "on") out[engine] = "on"
  }
  return out
}

/** Whether any engine's Flash choice is offered by the setting. */
export function anyFlashOfferOn(setting: NodaroMotionFlashOffer | null | undefined): boolean {
  return Object.keys(flashOffersOn(setting)).length > 0
}

/** One engine's Offer Flash: `"off"` unless the setting turns it on; always `"off"` for an engine with no Flash choice. */
export function flashOfferOf(setting: NodaroMotionFlashOffer | null | undefined, engine: NodaroMotionEngine): NodaroMotionFlashOfferValue {
  return flashOffersOn(setting)[engine] ?? "off"
}

/**
 * What the plugin is answered: each engine that is on, by its public id (an
 * engine that takes Flash choices reads the public ids), a new object; null
 * when none is on.
 */
export function flashOfferForPlugin(setting: NodaroMotionFlashOffer | null | undefined): NodaroMotionFlashOfferForPlugin | null {
  const kept = flashOffersOn(setting)
  return Object.keys(kept).length > 0 ? (kept as NodaroMotionFlashOfferForPlugin) : null
}

/**
 * The tolerant read of the stored row (`parseByEngine`): each engine's value
 * validated on its own, an invalid one dropped with a warning (that engine
 * then stays off). Not an object reads as never saved (null).
 */
export function parseNodaroMotionFlashOffer(
  value: unknown,
  warn: (msg: string) => void = (msg) => console.warn(msg),
): NodaroMotionFlashOffer | null {
  const parsed = parseByEngine(value, NODARO_MOTION_FLASH_OFFER_KEY, flashOfferSchema, warn)
  return parsed ? flashOffersOn(parsed) : null
}

/**
 * Whether a (loaded or recorded) Cast Swap engine runs the Flash choices: it
 * declares `castSwap.flashChoices` (and lists the two ids in its `engines`).
 * An engine without it refuses a Flash id and never reads the row.
 */
export function engineTakesFlashChoices(cs: { readonly flashChoices?: boolean } | undefined): boolean {
  return cs?.flashChoices === true
}
