// @reads-none reads the app settings and the loaded engine's declaration, no repo file
/**
 * The sizes `video_remake` names in its description (decided 2026-11-27): the
 * sizes this deployment's engine really offers per engine choice, from the
 * same source `GET /v1/video-remake/style-choice` answers `resolutions` from
 * (`deliveredResolutionsOffered`: the engine's declared delivered sizes less
 * the steps the admin switched off), so the tool never names a size the route
 * would refuse.
 *
 * Resolved once per MCP request with the session (lib/mcp/server.ts
 * `resolveMcpSession`), handed to the registration and part of the shared
 * builds' shape (tools-built-once.ts `buildShapeOf`), so an admin's change is
 * in the next request's tool list. Three answers:
 *
 *   delivered  the engine reads `resolution` as the size delivered: each
 *              engine choice's sizes, smallest first;
 *   engine     the engine does not deliver resolutions yet: `resolution` is
 *              the size the engine makes, named from the shared catalog as
 *              before the change;
 *   unread     the settings could not be read: no size is named, only that a
 *              size not offered is refused with the sizes offered.
 *
 * Each also carries what is offered here (`offered`: the engines and choices,
 * read through `offeredVideoRemakeEngines` / `offeredVideoRemakeChoices`,
 * lib/cast-swap-engines.ts), and every text names only those engines and their
 * choices. Unresolved (off Nodaro Cloud, the generated docs): every id offered
 * wherever its package declares it (`VIDEO_REMAKE_OFFER_RULES` `declared`),
 * never a `listed` one.
 */
import { enginesTakingPreviz } from "../nodaro-motion-previz.js"
import {
  NODARO_MOTION_ENGINES,
  VIDEO_REMAKE_CHOICE_IDS,
  VIDEO_REMAKE_FLASH_ENGINES,
  nodaroMotionEngineOfFlash,
  videoRemakeFlashEngineFrom,
  type NodaroMotionEngine,
} from "@nodaro/shared/models"
import { requestStart, type VideoRemakeFormStart } from "../video-remake-form-start.js"
import { hasCredits } from "../config.js"
import { getAppSettings, settingsReadFailed } from "../app-settings.js"
import { offeredVideoRemakeChoices, offeredVideoRemakeEngines, type VideoRemakeOffered } from "../cast-swap-engines.js"
import { VIDEO_REMAKE_OFFER_RULES } from "../video-remake-offer.js"
import { getPluginSupports } from "../private-plugins/supports-registry.js"
import { enginePreciseUpscale } from "../video-remake-upscale-choice.js"
import {
  deliveredResolutionsOffered,
  deliveredResolutionsReadSettings,
  engineDeliversResolution,
  engineMadeSizes,
  type VideoRemakeDeliveredSize,
  type VideoRemakeEngineChoice,
  type VideoRemakeResolutions,
} from "../video-remake-delivered-resolution.js"

export type VideoRemakeSizesHere = (
  | { readonly kind: "delivered"; readonly resolutions: VideoRemakeResolutions }
  | { readonly kind: "engine" }
  | { readonly kind: "unread" }
) & {
  /** What is offered here; absent where it was not resolved (`videoRemakeOfferedOf`). */
  readonly offered?: VideoRemakeOffered
  readonly waveModes?: true
  /** Nodaro Wave takes a 3D previz clip here (`enginesTakingPreviz`). */
  readonly wavePreviz?: true
  readonly start?: VideoRemakeFormStart
}

const ENGINE_CHOICES: readonly VideoRemakeEngineChoice[] = [...NODARO_MOTION_ENGINES, ...VIDEO_REMAKE_FLASH_ENGINES]

/** Every id offered wherever its package declares it: what the texts name where nothing was resolved. */
const DECLARED_EVERYWHERE: VideoRemakeOffered = {
  engines: NODARO_MOTION_ENGINES.filter((engine) => VIDEO_REMAKE_OFFER_RULES[engine] === "declared"),
  choices: VIDEO_REMAKE_CHOICE_IDS.filter((choice) => VIDEO_REMAKE_OFFER_RULES[choice] === "declared"),
}

/** What the texts name: what is offered here, or (unresolved) every id offered wherever its package declares it. */
export function videoRemakeOfferedOf(here: VideoRemakeSizesHere | undefined): VideoRemakeOffered {
  return here?.offered ?? DECLARED_EVERYWHERE
}

/** The engine whose run an engine choice is. */
const engineOfChoice = (choice: VideoRemakeEngineChoice): NodaroMotionEngine => {
  const flash = videoRemakeFlashEngineFrom(choice)
  return flash ? nodaroMotionEngineOfFlash(flash) : (choice as NodaroMotionEngine)
}

/** The engine choices whose engine is offered (`engines`), in `ENGINE_CHOICES`' order. */
const choicesOfEngines = (engines: readonly NodaroMotionEngine[]): VideoRemakeEngineChoice[] =>
  ENGINE_CHOICES.filter((choice) => engines.includes(engineOfChoice(choice)))

/** The engine choices the texts name sizes for. */
const choicesForOffer = (offered: VideoRemakeOffered, waveModes?: boolean) => [
  ...choicesOfEngines(offered.engines),
  ...offered.choices.filter((choice) => waveModes && choice === "nodaro-wave-prime"),
]
const sizeChoices = (here: VideoRemakeSizesHere | undefined) => choicesForOffer(videoRemakeOfferedOf(here), here?.waveModes)
const SIZE_ORDER: readonly VideoRemakeDeliveredSize[] = ["480p", "720p", "1080p", "4k"]

/**
 * What this deployment offers, for `video_remake`'s description. Undefined off Nodaro Cloud (the tool is not
 * registered there). Reads the MCP selection alongside sizes for any loaded engine package. A read that
 * fails, or throws, answers `unread`. Never throws.
 */
export async function resolveVideoRemakeSizes(): Promise<VideoRemakeSizesHere | undefined> {
  if (!hasCredits()) return undefined
  const cs = getPluginSupports().castSwap
  const [engines, choices] = await Promise.all([offeredVideoRemakeEngines(), offeredVideoRemakeChoices()])
  const offered: VideoRemakeOffered = { engines, choices }
  const modes = cs?.waveModes === true && engines.includes("nodaro-wave") ? { waveModes: true as const } : {}
  const previz = engines.includes("nodaro-wave") && enginesTakingPreviz(cs).includes("nodaro-wave") ? { wavePreviz: true as const } : {}
  // The sizes of the engine choices offered here only, as style-choice's `resolutions` holds them.
  const only = (resolutions: VideoRemakeResolutions): VideoRemakeResolutions =>
    Object.fromEntries(choicesForOffer(offered, modes.waveModes).flatMap((choice) => (resolutions[choice] ? [[choice, resolutions[choice]]] : [])))
  const delivered = engineDeliversResolution(cs)
  const base = delivered
    ? { ...modes, ...previz, kind: "delivered" as const, resolutions: only(deliveredResolutionsOffered(cs, null)), offered }
    : { ...modes, ...previz, kind: "engine" as const, offered }
  if (!cs) return base
  try {
    const settings = await getAppSettings()
    if (!settingsReadFailed(settings)) {
      const start = requestStart(settings, "mcp", engines, cs)
      const defaults = start ? { start } : {}
      if (!delivered || !deliveredResolutionsReadSettings(cs)) return { ...base, ...defaults }
      return { ...modes, ...previz, ...defaults, kind: "delivered", resolutions: only(deliveredResolutionsOffered(cs, enginePreciseUpscale(settings.nodaro_motion_precise_upscale, cs))), offered }
    }
  } catch {
    // No guessed selection when settings fail. Keep only sizes independent of those settings.
  }
  return delivered && deliveredResolutionsReadSettings(cs) ? { ...modes, kind: "unread", offered } : base
}

const quoted = (size: VideoRemakeDeliveredSize) => `"${size}"`

/** A list of sizes, marking the first when it is the fixed default. */
function sizesInWords(sizes: readonly VideoRemakeDeliveredSize[], fixedDefault: boolean): string {
  const [first, ...rest] = sizes
  if (first === undefined) return ""
  const head = fixedDefault ? `${quoted(first)} (default)` : quoted(first)
  if (rest.length === 0) return `${head} only`
  const words = [head, ...rest.map(quoted)]
  return `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`
}

/** Each engine choice and its sizes, choices with the same sizes named together; null when a choice has none. */
function perChoice(
  choices: readonly VideoRemakeEngineChoice[],
  sizesOf: (choice: VideoRemakeEngineChoice) => readonly VideoRemakeDeliveredSize[] | undefined,
  fixedDefault: boolean,
): string | null {
  const groups: { choices: VideoRemakeEngineChoice[]; sizes: readonly VideoRemakeDeliveredSize[] }[] = []
  for (const choice of choices) {
    const sizes = sizesOf(choice)
    if (!sizes || sizes.length === 0) return null
    const same = groups.find((g) => g.sizes.join() === sizes.join())
    if (same) same.choices.push(choice)
    else groups.push({ choices: [choice], sizes })
  }
  return groups.map((g) => `${g.choices.join(" and ")}: ${sizesInWords(g.sizes, fixedDefault)}`).join("; ")
}

const REFUSED = "A size not offered is refused (resolution_not_offered, its offered naming the sizes offered)."

/** The engine's own sizes, per engine choice offered (an engine that does not deliver resolutions). */
const engineSizes = (here: VideoRemakeSizesHere | undefined) => perChoice(sizeChoices(here), (choice) => engineMadeSizes(choice), true)

/** The `resolution` argument's description. */
export function videoRemakeResolutionArg(here: VideoRemakeSizesHere | undefined): string {
  if (here?.kind === "delivered") {
    const named = perChoice(sizeChoices(here), (choice) => here.resolutions[choice], false)
    if (named) return `The size delivered: ${named}. If omitted, a configured deployment default applies; otherwise the smallest size applies. ${REFUSED}`
  }
  // An engine from before the delivered sizes: as the tool said before them, and no refusal it may not give.
  if (here?.kind === "engine") return `The size the engine makes: ${engineSizes(here)}; any other is refused.`
  return `The size delivered, by engine choice. ${REFUSED}`
}

/**
 * `modify_video`'s clause on the engines' `resolution` (it offers the engines offered here, not their choices): the
 * sizes each delivers here, the engine's own where it does not deliver resolutions, none where the settings were not
 * read.
 */
export function videoRemakeEnginesSizes(here: VideoRemakeSizesHere | undefined): string {
  const engines = videoRemakeOfferedOf(here).engines
  const compact = (sizesOf: (choice: VideoRemakeEngineChoice) => readonly VideoRemakeDeliveredSize[] | undefined, fixedDefault: boolean): string | null => {
    const groups: { choices: string[]; sizes: string }[] = []
    for (const choice of engines) {
      const sizes = sizesOf(choice)
      if (!sizes || sizes.length === 0) return null
      const words = sizes.map((size, i) => (i === 0 && fixedDefault ? `${size} (default)` : size)).join("/")
      const same = groups.find((g) => g.sizes === words)
      if (same) same.choices.push(choice)
      else groups.push({ choices: [choice], sizes: words })
    }
    return groups.map((g) => `${g.choices.join(" and ")} ${g.sizes}`).join(", ")
  }
  if (here?.kind === "delivered") {
    const named = compact((choice) => here.resolutions[choice], false)
    if (named) return `delivered: ${named} (deployment default if omitted)`
  }
  if (here?.kind === "engine") return `the engine's size: ${compact((choice) => engineMadeSizes(choice), true)}`
  return `${engines.join(" / ")}: the size delivered, as offered here (else resolution_not_offered)`
}

/** The description's sentence on `resolution`, after the engine's ("…; " + this + ". "). */
export function videoRemakeResolutionSentence(here: VideoRemakeSizesHere | undefined): string {
  if (here?.kind === "delivered") {
    const prism = here.resolutions["nodaro-prism"]
    const all = sizeChoices(here).flatMap((choice) => here.resolutions[choice] ?? [])
    const largest = [...SIZE_ORDER].reverse().find((size) => all.includes(size))
    if (prism && prism.length > 0 && largest !== undefined) {
      return prism[0] === largest
        ? `resolution is the size delivered, ${prism[0]}`
        : `resolution is the size delivered, up to ${largest} (see resolution for defaults)`
    }
  }
  if (here?.kind === "engine") return "resolution is the size the engine makes (see resolution)"
  return "resolution is the size delivered (see resolution)"
}

/** A stable key of the answer, for the shared builds' shape: the sizes and what is offered (both change the texts). */
export function videoRemakeSizesShape(here: VideoRemakeSizesHere | undefined): unknown {
  const offered = here?.offered ? [here.offered.engines, here.offered.choices] : null
  const start = here?.start ? [here.start.engine, here.start.style] : null
  if (here?.kind !== "delivered") return [here?.kind ?? null, offered, here?.waveModes === true, start, here?.wavePreviz === true]
  return [here.waveModes === true, sizeChoices(here).map((choice) => [choice, here.resolutions[choice] ?? []]), offered, start, here.wavePreviz === true]
}
