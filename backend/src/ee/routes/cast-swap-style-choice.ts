/**
 * Video Remake's Style choice, as clients read it (Cloud: registered under
 * `hasCredits()`, beside the trends routes). Public: no credential is needed
 * and none is read (middleware/auth.ts lists the path), so a guest's page
 * hides its Style control too.
 *
 *   GET /v1/video-remake/style-choice   { engines: { "nodaro-prism": Choice, "nodaro-pulse": Choice },
 *                                      styleOnly: { "nodaro-prism": boolean, "nodaro-pulse": boolean },
 *                                      preciseArtStyle: { "nodaro-prism": boolean, "nodaro-pulse": boolean },
 *                                      preciseArtStyleAlone: { "nodaro-prism": boolean, "nodaro-pulse": boolean },
 *                                      customStyle: { "nodaro-prism": boolean, "nodaro-pulse": false },
 *                                      planRoles: boolean,
 *                                      planRolesPreviz: boolean,
 *                                      previz: boolean,
 *                                      roleFace: boolean,
 *                                      flash: { "nodaro-prism": boolean, "nodaro-pulse": boolean },
 *                                      resolutions: { [engineChoice]?: size[] },
 *                                      portion: boolean,
 *                                      shortClips: boolean,
 *                                      longClips: { maxSourceSec: number } | null,
 *                                      motionRoute?: { live: boolean },
 *
 *                                      choices: { [engine]?: Choice[] } }
 *
 * ONLY THE ENGINES OFFERED HERE (`videoRemakeOfferedIn`, lib/cast-swap-engines.ts):
 * every per-engine map, and every map keyed by engine choice, holds only the
 * engines this deployment offers (and their choices), so a client never
 * shows an engine the platform then refuses (`503 engine_unavailable`). With
 * no `video_remake_offer` row that is every engine the loaded package
 * declares among Nodaro Prism and Nodaro Pulse, as before; Nodaro Wave only
 * where the deployment has switched it on for this environment.
 *
 * `choices` (2026-12-14) lists, per offered engine, each of its per-run
 * choices (`@nodaro/shared/models` `VIDEO_REMAKE_CHOICES`): `{ id, kind,
 * name, offered, resolutions, maxImages?, maxSec? }`, `offered` whether a
 * run may name it here (a Flash choice also needs its Offer Flash, as `flash`
 * says), `resolutions` and the limits the choice's own row in that table.
 * A client reading a server from before it finds none and reads `flash`.
 *
 * TRANSITION SHIM (the 2026-11-17 engine ids): each map also answers every
 * engine that had a previous id under it (`"motion-prism"`, `"motion-pulse"`),
 * the same value, for a client built before (`withPreviousEngineIds`). Remove
 * once no client reads those keys.
 *
 * `Choice = "user" | "precise" | "flex"`: `"user"` = people choose a direct
 * run's style (Precise or Flex) as before; `"flex"` = every direct run and
 * quote of that engine runs Flex whatever the request's `style` says;
 * `"precise"` = a client runs Precise, and the engine (from plugin 0.456.0)
 * makes a request that asks for Flex a Flex run. Either way a client shows no
 * Style control for it. Read
 * from the admin's setting (`nodaro_motion_style`, lib/nodaro-motion-style.ts)
 * through the settings cache (about 60 s), never the database per request.
 *
 * Every engine is answered `"user"` when this environment's Cast Swap engine
 * does not enforce the setting (`castSwap.styleChoice`): it would take the
 * request's `style`, so the control must stay. A settings read that failed is
 * answered the same way, uncached (`no-store`), keeping the answer's shape.
 * A trend run keeps its own trend's style whatever this says.
 *
 * `styleOnly` says, per engine, whether a direct style-only run (a Flex run
 * with an art style and nothing to swap: no role with pictures, no fixed
 * reference) is accepted there: Nodaro Prism while this environment's
 * engine declares `castSwap.styleOnly`, Nodaro Pulse never (it takes
 * no art style). It follows the engine alone, never the settings, so every
 * answer carries it, the failed-read one included. A client reading a server
 * from before it finds no `styleOnly` and treats every engine as false.
 *
 * `preciseArtStyle` says, per engine, whether a direct Precise run takes an
 * art style there (as a Flex run does): Nodaro Prism while this
 * environment's engine declares `castSwap.preciseArtStyle`, Nodaro
 * Pulse never (it takes no art style). Like `styleOnly` it follows the engine
 * alone and is in every answer; a client reading a server from before it
 * finds none and offers an art style on Flex alone. The request is taken either
 * way: while the admin's Precise art-style route is on (lib/nodaro-motion-precise-style-route.ts)
 * the engine runs it as Flex, which this does not say and the estimate shows.
 *
 * `preciseArtStyleAlone` says, per engine, whether an art style alone is a
 * direct Precise run's change there, so the run needs no role, reference or
 * prompt: Nodaro Prism while this environment's engine declares
 * `castSwap.preciseArtStyleAlone`, Nodaro Pulse never (it takes no art
 * style). It too follows the engine alone and is in every answer; a client
 * reading a server from before it finds none and treats every engine as false.
 * Such a request may run as Flex all the same: while the admin's Precise
 * art-style route is on the engine runs it as Flex, which this does not say and
 * the estimate shows.
 *
 * `customStyle` says, per engine, whether a direct run takes the style in the
 * person's own words there (`direction.customStyle`, in place of
 * `direction.style`): Nodaro Prism while this environment's engine declares
 * `castSwap.customStyle` AND this deployment offers it (the admin's saved
 * choice in `nodaro_motion_custom_style`, else the deployment's default: on
 * for Nodaro's own, off under a white-label surface profile;
 * lib/nodaro-motion-custom-style.ts), Nodaro Pulse never (it takes no art
 * style). Unlike the three maps above it reads the settings, so a settings
 * read that failed answers it false; an engine that does not declare it
 * answers false whatever is saved. A client reading a server from before it
 * finds none and treats every engine as false.
 *
 * `planRoles` says whether roles can be planned from the prompt here
 * (`POST /v1/video-remake/plan-roles`): one boolean for the deployment, never
 * per engine (the route takes either engine). True only while this
 * environment's engine declares `castSwap.planRoles` AND this deployment
 * offers it (the admin's saved choice in `nodaro_motion_plan_roles`, else the
 * deployment's default: on for Nodaro's own, off under a white-label surface
 * profile; lib/nodaro-motion-plan-roles.ts). It reads the settings as
 * `customStyle` does: a failed read answers false, and so does an engine that
 * does not declare it, whatever is saved. A client reading a server from
 * before it finds none and treats it as false.
 *
 * `previz` says whether a run may state that its clip is a 3D previz
 * (`clipKind: "previz"` on the run and the estimate): one boolean for the
 * deployment. True only while this environment's engine declares
 * `castSwap.previz` AND this deployment accepts it (the admin's saved choice
 * in `nodaro_motion_previz`, else the deployment's default: on for Nodaro's
 * own, off under a white-label surface profile; lib/nodaro-motion-previz.ts).
 * Read as `planRoles` is: a failed read answers false, and so does an engine
 * that does not declare it, whatever is saved. A client reading a server from
 * before it finds none and treats it as false.
 *
 * `planRolesPreviz` says whether the roles of a 3D previz clip can be planned
 * here (`clipKind: "previz"` on `POST /v1/video-remake/plan-roles`: each role
 * answered with its model's locator and what it becomes): one boolean for the
 * deployment. True only while this environment's engine declares
 * `castSwap.planRolesPreviz` (with `planRoles` and `previz`) AND `planRoles`
 * and `previz` above are both true: it has no switch of its own. So a failed
 * read answers false, and so does an engine that does not declare it. A
 * client reading a server from before it finds none and treats it as false:
 * it then sends no `clipKind` to the plan route (an engine without it refuses
 * the key, 400 `validation_error`).
 *
 * `roleFace` says whether a person role may keep its own face from the video
 * (the Face chip, `face: "original"`, decided 2026-11-20): one boolean for the
 * deployment, true only while this environment's engine declares
 * `castSwap.roleFace` (lib/cast-swap-role-face.ts; a run asking for it on any
 * other engine is refused, 409 `engine_unsupported`). Like `styleOnly` it
 * follows the engine alone and is in every answer, the failed-read one
 * included. A client reading a server from before it finds none and treats it
 * as false.
 *
 * `flash` says, per engine, whether its Flash choice is offered here — Nodaro Prism
 * Flash (`engine: "nodaro-prism-flash"`) beside Nodaro Prism, Nodaro Pulse Flash
 * (`"nodaro-pulse-flash"`) beside Nodaro Pulse (decided 2026-11-22): true only
 * while this environment's engine declares `castSwap.flashChoices` AND the
 * admin's Offer Flash is on for the engine (`flashOfferedEngines`,
 * lib/video-remake-flash.ts, the same rule the engine hook refuses by). It
 * reads the settings, so a failed read answers false for both, as does an
 * engine without it. Keyed by the ENGINES (a Flash choice reads every other map
 * here under its engine). A client reading a server from before it finds none
 * and offers no Flash choice.
 *
 * `resolutions` says, per engine choice (each engine and Flash choice), the
 * sizes a run is DELIVERED at here (`resolution` on a run and its estimate,
 * decided 2026-11-26), smallest (the default) first: e.g.
 * `{ "nodaro-prism": ["720p", "1080p", "4k"], "nodaro-pulse": ["720p",
 * "1080p", "4k"], "nodaro-prism-flash": ["720p", "1080p"],
 * "nodaro-pulse-flash": ["720p", "1080p"] }`. It is the engine's declared
 * sizes (`castSwap.deliveredResolutions`) less every step the admin switched
 * off, read as the engine reads them, with the engine's own sizes where no
 * step delivers them (lib/video-remake-delivered-resolution.ts
 * `deliveredResolutionsOffered`). `{}` while this environment's engine does
 * not declare `castSwap.deliveredResolution` (its `resolution` is then the
 * engine's size). A failed settings read offers no Prism-family step (Prism
 * and Prism Flash answer the sizes their engines make). Keyed by its own ids
 * only. A client reading a server from before it finds none and treats it as
 * `{}`.
 *
 * `quality` says, per engine choice, the delivered sizes where a run and its
 * estimate have a Quality choice here (`quality: "full" | "economy"`, decided
 * 2026-11-27), smallest first: e.g. `{ "nodaro-prism": ["720p", "1080p"],
 * "nodaro-pulse": ["1080p"] }`. A size is one when the engine can make it
 * itself ("full") AND it is delivered here by a step ("economy", the
 * default), so the two differ: the engine's declared `castSwap.qualityFull`
 * within the sizes `resolutions` delivers by a step this deployment offers
 * (lib/video-remake-quality.ts `qualityOffered`, reading the settings as
 * `resolutions` does). An engine choice with no such size is left out; `{}`
 * while this environment's engine does not declare `castSwap.quality` (it is
 * then never sent the choice), and for a Prism-family choice when the
 * settings read failed. Keyed by its own ids only. What a given request is
 * offered stays the estimate's `qualityOffered`. A client reading a server
 * from before it finds none and treats it as `{}`: no Quality control.
 *
 * `portion` says whether a run, its estimate and the plan-roles route take a
 * part of the clip (`portionStart` and `portionSec`, in seconds: an ordinary
 * run of that length, priced by it, decided 2026-11-25): one boolean for the
 * deployment, true only while this environment's engine declares
 * `castSwap.portion` (which it does only while the deployment's engine switch
 * is on; lib/video-remake-portion.ts). `shortClips` says whether a clip of
 * 2 s or more is accepted (else 4 s or more): true only while the engine
 * declares `castSwap.shortClips`. Like `roleFace` both follow the engine alone
 * and are in every answer, the failed-read one included. A client reading a
 * server from before them finds none and treats each as false.
 *
 * `longClips` (decided 2026-11-25 and 2026-11-27) says whether a whole run on
 * one engine with the Precise style takes a source longer than 30 s, run in
 * parts joined into one result, and up to how long (`maxSourceSec`): the
 * engine's own `castSwap.longClips`, declared only while the deployment's
 * engine switch is on, else `null`. It follows the engine alone and is in
 * every answer, as `portion` is. A client reading a server from before it
 * finds none and treats it as `null`.
 *
 * `motionRoute` (decided 2026-12-01) says whether a typed motion change is
 * priced its own way here (the estimate's `motionRoute`): `{ live: true }`
 * while the deployment's engine switch is on, `{ live: false }` while it is
 * off, so a client asks for a new estimate as the typed text changes only
 * where a price can turn on it. Unlike the fields above it is LEFT OUT when
 * the engine declares nothing (`castSwap.motionRoute`): such an engine may
 * still price that way, so its answer is never `live: false`. A client that
 * finds none keeps asking again as the text changes. It follows the engine
 * alone and is in every answer of an engine that declares it, the
 * failed-read one included (lib/video-remake-motion-route.ts).
 */
import type { FastifyInstance, RouteHandlerMethod } from "fastify"
import {
  NODARO_MOTION_LEGACY_ENGINE_OF,
  nodaroMotionEngineFrom,
  nodaroMotionEngineOfFlash,
  videoRemakeChoiceFrom,
  videoRemakeChoicesOf,
  videoRemakeFlashEngineFrom,
  type NodaroMotionEngine,
  type NodaroMotionLegacyEngine,
  type VideoRemakeChoiceId,
  type VideoRemakeChoiceKind,
} from "@nodaro/shared/models"
import { videoRemakeOfferedIn, type VideoRemakeOffered } from "../../lib/cast-swap-engines.js"
import { namedRuntimeEnv } from "../../lib/runtime-env.js"
import { toolsShownOf, type ToolsShownAnswer } from "../../lib/video-remake-tools-shown.js"
import { getAppSettings, settingsReadFailed } from "../../lib/app-settings.js"
import { engineTakesStyleChoice, styleChoices } from "../../lib/nodaro-motion-style.js"
import { engineTakesStyleOnly } from "../../lib/nodaro-motion-style-only.js"
import { engineTakesPreciseArtStyle, engineTakesPreciseArtStyleAlone } from "../../lib/nodaro-motion-precise-art-style.js"
import { customStyleEnabled, engineTakesCustomStyle } from "../../lib/nodaro-motion-custom-style.js"
import { customStyleOfferedByDefault } from "../../lib/nodaro-motion-custom-style-default.js"
import { engineTakesPlanRoles, engineTakesPlanRolesPreviz, planRolesEnabled } from "../../lib/nodaro-motion-plan-roles.js"
import { planRolesOfferedByDefault } from "../../lib/nodaro-motion-plan-roles-default.js"
import { engineTakesPreviz, enginesTakingPreviz, previzEnabled } from "../../lib/nodaro-motion-previz.js"
import { previzOfferedByDefault } from "../../lib/nodaro-motion-previz-default.js"
import { getPluginSupports } from "../../lib/private-plugins/supports-registry.js"
import { engineTakesRoleFace } from "../../lib/cast-swap-role-face.js"
import { flashOfferedEngines } from "../../lib/video-remake-flash.js"
import { enginePreciseUpscale } from "../../lib/video-remake-upscale-choice.js"
import { engineLongClips, engineTakesPortion, engineTakesShortClips } from "../../lib/video-remake-portion.js"
import { engineMotionRoute, type VideoRemakeMotionRouteLive } from "../../lib/video-remake-motion-route.js"
import { qualityOffered, type VideoRemakeQualityOffered } from "../../lib/video-remake-quality.js"
import { configuredStart, offeredStart, type VideoRemakeFormStart } from "../../lib/video-remake-form-start.js"
import { ENGINE_RUNS_FLEX, offeredVideoRemakeDefaults, type VideoRemakeDefaults } from "../../lib/video-remake-defaults.js"
import {
  deliveredResolutionsOffered,
  type VideoRemakeResolutions,
} from "../../lib/video-remake-delivered-resolution.js"

/** How long a client (or a CDN) may keep the answer: about the settings cache's own life. */
export const STYLE_CHOICE_MAX_AGE_SECONDS = 60

/** Whether each engine takes a style-only run: Prism as its engine declares, Wave with waveModes, Pulse never. A new object. */
function styleOnlyEngines(castSwap: Parameters<typeof engineTakesStyleOnly>[0]): Record<NodaroMotionEngine, boolean> {
  return { "nodaro-prism": engineTakesStyleOnly(castSwap), "nodaro-pulse": false, "nodaro-wave": ENGINE_RUNS_FLEX["nodaro-wave"] }
}

/** Whether each engine takes an art style on a Precise run: Prism as its engine declares, Wave with waveModes, Pulse never. A new object. */
function preciseArtStyleEngines(castSwap: Parameters<typeof engineTakesPreciseArtStyle>[0]): Record<NodaroMotionEngine, boolean> {
  return { "nodaro-prism": engineTakesPreciseArtStyle(castSwap), "nodaro-pulse": false, "nodaro-wave": ENGINE_RUNS_FLEX["nodaro-wave"] }
}

/** Whether an art style alone is a Precise run's change on each engine: Prism as its engine declares, Wave with waveModes, Pulse never. A new object. */
function preciseArtStyleAloneEngines(castSwap: Parameters<typeof engineTakesPreciseArtStyleAlone>[0]): Record<NodaroMotionEngine, boolean> {
  return { "nodaro-prism": engineTakesPreciseArtStyleAlone(castSwap), "nodaro-pulse": false, "nodaro-wave": ENGINE_RUNS_FLEX["nodaro-wave"] }
}

/** Whether each engine takes a custom style: Prism when its engine declares it and the deployment offers it (`offered`), Wave with waveModes, Pulse never. A new object. */
function customStyleEngines(offered: boolean): Record<NodaroMotionEngine, boolean> {
  return { "nodaro-prism": offered, "nodaro-pulse": false, "nodaro-wave": offered && ENGINE_RUNS_FLEX["nodaro-wave"] }
}

/** A map by engine holding only the engines offered here, in their order. A new object. */
function onlyOffered<T>(byEngine: Record<NodaroMotionEngine, T>, engines: readonly NodaroMotionEngine[]): Partial<Record<NodaroMotionEngine, T>> {
  return Object.fromEntries(engines.map((engine) => [engine, byEngine[engine]])) as Partial<Record<NodaroMotionEngine, T>>
}

/** The engine whose run an engine-choice key is (an engine id, or a Flash choice's), or undefined. */
function engineOfChoiceKey(key: string): NodaroMotionEngine | undefined {
  const flash = videoRemakeFlashEngineFrom(key)
  return flash ? nodaroMotionEngineOfFlash(flash) : nodaroMotionEngineFrom(key)
}

/**
 * A map by engine choice holding only what is offered here: an engine offered here, a Flash choice of one (as
 * before the choice table: whether it runs is `flash`'s to say), any other choice (Nodaro Wave Prime) only where
 * the choice itself is offered. A new object.
 */
function onlyOfferedChoices<M extends object>(byChoice: M, offered: VideoRemakeOffered): M {
  return Object.fromEntries(
    Object.entries(byChoice).filter(([key]) => {
      const other = videoRemakeFlashEngineFrom(key) === undefined ? videoRemakeChoiceFrom(key) : undefined
      if (other !== undefined) return offered.choices.includes(other)
      const engine = engineOfChoiceKey(key)
      return engine !== undefined && offered.engines.includes(engine)
    }),
  ) as M
}

/** Whether a choice of each kind also needs more than its own offer to be run here: a Flash choice its engine's Offer Flash (`flash`). */
const CHOICE_ALSO_NEEDS: { readonly [kind in VideoRemakeChoiceKind]: (engine: NodaroMotionEngine, flash: Record<NodaroMotionEngine, boolean>) => boolean } = {
  flash: (engine, flash) => flash[engine],
  prime: () => true,
}

/** A choice as the answer lists it. */
interface StyleChoiceChoice {
  id: VideoRemakeChoiceId
  kind: VideoRemakeChoiceKind
  name: string
  offered: boolean
  resolutions: string[]
  maxImages?: number
  maxSec?: number
}

/** Per offered engine, each of its choices (`VIDEO_REMAKE_CHOICES`), with whether a run may name it here. New objects. */
function choicesOf(offered: VideoRemakeOffered, resolutions: VideoRemakeResolutions, flash: Record<NodaroMotionEngine, boolean>): Partial<Record<NodaroMotionEngine, StyleChoiceChoice[]>> {
  return Object.fromEntries(
    offered.engines.map((engine) => [
      engine,
      videoRemakeChoicesOf(engine).map((choice): StyleChoiceChoice => ({
        id: choice.id,
        kind: choice.kind,
        name: choice.name,
        offered: offered.choices.includes(choice.id) && CHOICE_ALSO_NEEDS[choice.kind](engine, flash),
        resolutions: choice.kind === "prime" && ENGINE_RUNS_FLEX["nodaro-wave"] && offered.choices.includes(choice.id)
          ? [...(resolutions[choice.id] ?? [])] : [...choice.resolutions],
        ...("maxImages" in choice ? { maxImages: choice.maxImages } : {}),
        ...("maxSec" in choice ? { maxSec: choice.maxSec } : {}),
      })),
    ]),
  )
}

/**
 * A map by engine with each value also under the engine's previous id, for
 * the engines it holds that had one (an engine with no previous id, Nodaro
 * Wave, is answered under its own alone). A new object.
 */
export function withPreviousEngineIds<T>(byEngine: Partial<Record<NodaroMotionEngine, T>>): Partial<Record<NodaroMotionEngine | NodaroMotionLegacyEngine, T>> {
  const out: Partial<Record<NodaroMotionEngine | NodaroMotionLegacyEngine, T>> = { ...byEngine }
  const previous: Partial<Record<NodaroMotionEngine, NodaroMotionLegacyEngine>> = NODARO_MOTION_LEGACY_ENGINE_OF
  for (const [engine, value] of Object.entries(byEngine) as [NodaroMotionEngine, T][]) {
    const id = previous[engine]
    if (id !== undefined) out[id] = value
  }
  return out
}

/**
 * Each engine's style choice, `"precise"` on an engine that runs Precise only (`ENGINE_RUNS_FLEX`, Nodaro Wave) whatever
 * the forced-style setting holds for it, so no app shows it a style control. A new object.
 */
function withEngineStyleFacts<T>(engines: Record<NodaroMotionEngine, T>): Record<NodaroMotionEngine, T | "precise"> {
  return Object.fromEntries(
    (Object.keys(engines) as NodaroMotionEngine[]).map((engine) => [engine, ENGINE_RUNS_FLEX[engine] ? engines[engine] : "precise"]),
  ) as Record<NodaroMotionEngine, T | "precise">
}

/** The answer: every map holding only the engines offered here, with the previous ids beside the current ones. */
function answer(
  /** What is offered here (`videoRemakeOfferedIn`). */
  offered: VideoRemakeOffered,
  engines: Record<NodaroMotionEngine, unknown>,
  maps: Record<"styleOnly" | "preciseArtStyle" | "preciseArtStyleAlone" | "customStyle", Record<NodaroMotionEngine, boolean>>,
  planRoles: boolean,
  previz: boolean,
  /** The engines such a run may name (`enginesTakingPreviz`); answered only with `previz` and beyond Nodaro Prism (left out: Prism alone), those offered here. */
  previzEngines: readonly NodaroMotionEngine[],
  roleFace: boolean,
  /** The engine plans a previz clip's roles (`castSwap.planRolesPreviz`); answered only with `planRoles` and `previz`. */
  takesPlanRolesPreviz: boolean,
  /** Per engine, whether its Flash choice is offered (`flashOfferedEngines`). */
  flash: Record<NodaroMotionEngine, boolean>,
  /** Per engine choice, the sizes delivered here (`deliveredResolutionsOffered`); keyed by its own ids. */
  resolutions: VideoRemakeResolutions,
  /** Per engine choice, the delivered sizes with a Quality choice here (`qualityOffered`); keyed by its own ids. */
  quality: VideoRemakeQualityOffered,
  /** The engine's part-of-the-clip, short-clip and long-clip capabilities (`castSwap.portion`, `.shortClips`, `.longClips`); the engine alone. */
  clipLength: { portion: boolean; shortClips: boolean; longClips: { maxSourceSec: number } | null },
  /** Whether a typed motion change is priced its own way here (`castSwap.motionRoute`); null: the engine does not say, and neither does the answer. */
  motionRoute: VideoRemakeMotionRouteLive | null,
  defaults?: VideoRemakeDefaults,
  formStart?: VideoRemakeFormStart,
  /** What Nodaro Tools shows of it (lib/video-remake-tools-shown.ts); null: everything offered, and no key in the answer. */
  toolsShown?: ToolsShownAnswer | null,
) {
  const here = offered.engines
  const styles = onlyOffered(withEngineStyleFacts(engines), here)
  // Never name an unavailable engine. Older clients continue to read only run defaults.
  const start = formStart && offeredStart(formStart, here, styles)
  // Browser clients also read this map when an explicit engine link omits the style.
  const browserDefaults = defaults && start
    ? { ...defaults, [start.engine]: { ...defaults[start.engine], style: start.style } }
    : defaults
  return {
    engines: withPreviousEngineIds(styles),
    ...(start ? { formStart: start } : {}),
    styleOnly: withPreviousEngineIds(onlyOffered(maps.styleOnly, here)),
    preciseArtStyle: withPreviousEngineIds(onlyOffered(maps.preciseArtStyle, here)),
    preciseArtStyleAlone: withPreviousEngineIds(onlyOffered(maps.preciseArtStyleAlone, here)),
    customStyle: withPreviousEngineIds(onlyOffered(maps.customStyle, here)),
    planRoles,
    planRolesPreviz: takesPlanRolesPreviz && planRoles && previz,
    previz,
    ...(previz && previzEngines.some((engine) => engine !== "nodaro-prism") ? { previzEngines: previzEngines.filter((engine) => here.includes(engine)) } : {}),
    roleFace,
    flash: withPreviousEngineIds(onlyOffered(flash, here)),
    resolutions: onlyOfferedChoices(resolutions, offered),
    quality: onlyOfferedChoices(quality, offered),
    choices: choicesOf(offered, resolutions, flash),
    ...(browserDefaults ? { defaults: browserDefaults } : {}),
    portion: clipLength.portion,
    shortClips: clipLength.shortClips,
    // A fresh record in every answer: a caller's change to one never reaches the next.
    longClips: clipLength.longClips ? { maxSourceSec: clipLength.longClips.maxSourceSec } : null,
    // Only where the engine says: "not said" is no key at all, never `live: false`.
    ...(motionRoute ? { motionRoute: { live: motionRoute.live } } : {}),
    ...(toolsShown ? { toolsShown: { engines: [...toolsShown.engines], choices: [...toolsShown.choices] } } : {}),
  }
}

export async function castSwapStyleChoiceRoutes(app: FastifyInstance) {
  // Both prefixes, each written out so the route scans read them (lib/video-remake-paths.ts).
  app.get("/v1/video-remake/style-choice", styleChoiceHandler)
  app.get("/v1/cast-swap/style-choice", styleChoiceHandler)
}

const styleChoiceHandler: RouteHandlerMethod = async (req, reply) => {
  const castSwap = getPluginSupports().castSwap
  const styleOnly = styleOnlyEngines(castSwap)
  const preciseArtStyle = preciseArtStyleEngines(castSwap)
  const preciseArtStyleAlone = preciseArtStyleAloneEngines(castSwap)
  const takesStyleChoice = engineTakesStyleChoice(castSwap)
  const takesCustomStyle = engineTakesCustomStyle(castSwap)
  const takesPlanRoles = engineTakesPlanRoles(castSwap)
  const takesPreviz = engineTakesPreviz(castSwap)
  const roleFace = engineTakesRoleFace(castSwap)
  const clipLength = { portion: engineTakesPortion(castSwap), shortClips: engineTakesShortClips(castSwap), longClips: engineLongClips(castSwap) }
  const motionRoute = engineMotionRoute(castSwap)
  // What the answer says without the settings: people choose the style, no custom style, no roles planned from the prompt, no 3D previz clip.
  const withoutSettings = () =>
    answer(videoRemakeOfferedIn(null, castSwap), styleChoices(null), { styleOnly, preciseArtStyle, preciseArtStyleAlone, customStyle: customStyleEngines(false) }, false, false, [], roleFace, false, flashOfferedEngines(null, castSwap), deliveredResolutionsOffered(castSwap, null), qualityOffered(castSwap, null), clipLength, motionRoute)
  if (!castSwap) {
    return reply.header("Cache-Control", `public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`).send(withoutSettings())
  }
  let settings: Awaited<ReturnType<typeof getAppSettings>> | null = null
  try {
    settings = await getAppSettings()
  } catch (e) {
    req.log.warn({ err: e }, "cast-swap style-choice: the app settings could not be read")
  }
  if (!settings || settingsReadFailed(settings)) {
    return reply.header("Cache-Control", "no-store").send(withoutSettings())
  }
  const precise = enginePreciseUpscale(settings.nodaro_motion_precise_upscale, castSwap)
  const resolutions = deliveredResolutionsOffered(castSwap, precise)
  const quality = qualityOffered(castSwap, precise)
  const offered = videoRemakeOfferedIn(settings, castSwap)
  return reply.header("Cache-Control", `public, max-age=${STYLE_CHOICE_MAX_AGE_SECONDS}`).send(
    answer(
      offered,
      styleChoices(takesStyleChoice ? settings.nodaro_motion_style : null),
      {
        styleOnly,
        preciseArtStyle,
        preciseArtStyleAlone,
        customStyle: customStyleEngines(takesCustomStyle && customStyleEnabled(settings.nodaro_motion_custom_style, customStyleOfferedByDefault())),
      },
      takesPlanRoles && planRolesEnabled(settings.nodaro_motion_plan_roles, planRolesOfferedByDefault()),
      takesPreviz && previzEnabled(settings.nodaro_motion_previz, previzOfferedByDefault()),
      enginesTakingPreviz(castSwap),
      roleFace,
      engineTakesPlanRolesPreviz(castSwap),
      flashOfferedEngines(settings, castSwap),
      resolutions,
      quality,
      clipLength,
      motionRoute,
      offeredVideoRemakeDefaults(settings.video_remake_defaults, resolutions, quality, offered.engines),
      configuredStart(settings, "browser"),
      toolsShownOf(settings.video_remake_tools_shown, offered, namedRuntimeEnv()),
    ),
  )
}
