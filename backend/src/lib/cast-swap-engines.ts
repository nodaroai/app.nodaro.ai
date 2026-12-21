/**
 * The video engines the loaded (or a recorded) Cast Swap engine runs. An
 * engine that predates the choice declares none and runs Seedance 2.5 alone:
 * it drops an `engine` it does not know, so a body naming another engine must
 * be held back rather than sent, or it would silently run on Seedance.
 *
 * Declared in any vocabulary: an engine that knows Video Remake's public ids
 * declares those — the current ones (`"nodaro-prism"`, `"nodaro-pulse"`), or
 * earlier ones (`"motion-prism"`, `"motion-pulse"`; `"motion-pro"`,
 * `"motion-lite"`, 0.394.0 – 0.397.0, with `engineAliases`) — and may list
 * the internal ids beside them; an older one
 * declares the internal ids only. Every form reads as the internal ids here,
 * the ones the platform stores and sends (`castSwapEngineFrom`), so a list of
 * the new ids alone still names both engines; a value that names no engine is
 * dropped.
 */
import {
  CAST_SWAP_ENGINE_OF_NODARO_MOTION,
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_LEGACY_ENGINE_OF,
  VIDEO_REMAKE_CHOICES,
  castSwapEngineFrom,
  type CastSwapEngine,
  type NodaroMotionEngine,
  type NodaroMotionLegacyEngine,
  type VideoRemakeChoiceId,
  type VideoRemakeChoiceKind,
  type VideoRemakeFlashEngine,
} from "@nodaro/shared/models"
import { getAppSettings, settingsReadFailed, type AppSettings } from "./app-settings.js"
import { getPluginSupports } from "./private-plugins/supports-registry.js"
import type { PluginSupports } from "./private-plugins/types.js"
import { engineTakesPlanRolesPreviz } from "./nodaro-motion-plan-roles.js"
import { namedRuntimeEnv } from "./runtime-env.js"
import { engineRunsFlashChoice } from "./video-remake-flash.js"
import { VIDEO_REMAKE_OFFER_LISTED_IDS, offeredUnderRule, type VideoRemakeOffer } from "./video-remake-offer.js"

export function castSwapEnginesOf(cs: { readonly engines?: readonly string[] } | undefined): readonly CastSwapEngine[] {
  if (!cs?.engines) return [CAST_SWAP_ENGINE_WHEN_OMITTED]
  const out: CastSwapEngine[] = []
  for (const declared of cs.engines) {
    const engine = castSwapEngineFrom(declared)
    if (engine && !out.includes(engine)) out.push(engine)
  }
  return out
}

/** Whether a (loaded or recorded) Cast Swap engine runs `engine`: Seedance 2.5, or one it declares. */
function engineDeclared(cs: CastSwapSupports, engine: CastSwapEngine): boolean {
  return engine === CAST_SWAP_ENGINE_WHEN_OMITTED || castSwapEnginesOf(cs).includes(engine)
}

/**
 * Whether this process's Cast Swap engine runs `engine` (Seedance 2.5, or one
 * it declares): the package's declaration ALONE. Whether the deployment
 * offers the engine here is `offeredVideoRemakeEngines`'s to say; the engine
 * routes refuse one it does not offer (middleware/nodaro-motion-engine.ts).
 */
export function loadedEngineRuns(engine: CastSwapEngine): boolean {
  return engineDeclared(getPluginSupports().castSwap, engine)
}

type CastSwapSupports = PluginSupports["castSwap"]

/**
 * Whether a (loaded or recorded) engine package declares a choice, per its
 * kind: a Flash choice as it always was (`flashChoices`, with the id among its
 * `engines`), any other in its `choices`.
 */
const CHOICE_DECLARED: { readonly [kind in VideoRemakeChoiceKind]: (cs: CastSwapSupports, id: VideoRemakeChoiceId) => boolean } = {
  flash: (cs, id) => engineRunsFlashChoice(cs, id as VideoRemakeFlashEngine),
  prime: (cs, id) => (cs?.choices ?? []).includes(id),
}

/** Whether a (loaded or recorded) engine package declares `id`: an engine (`engineDeclared`), or a choice (`CHOICE_DECLARED`). */
export function videoRemakeIdDeclared(cs: CastSwapSupports, id: NodaroMotionEngine | VideoRemakeChoiceId): boolean {
  const choice = VIDEO_REMAKE_CHOICES.find((row) => row.id === id)
  if (choice) return CHOICE_DECLARED[choice.kind](cs, choice.id)
  return engineDeclared(cs, CAST_SWAP_ENGINE_OF_NODARO_MOTION[id as NodaroMotionEngine])
}

/** The engines and choices offered here, each in its table's order. */
export interface VideoRemakeOffered {
  readonly engines: readonly NodaroMotionEngine[]
  readonly choices: readonly VideoRemakeChoiceId[]
}

/** Pure: what is offered, from the row (null: none), the package and this environment's name. A choice only with its engine. */
function offeredOf(offer: VideoRemakeOffer | null | undefined, cs: CastSwapSupports, env: string | undefined): VideoRemakeOffered {
  const engines = NODARO_MOTION_ENGINES.filter((engine) => offeredUnderRule(engine, videoRemakeIdDeclared(cs, engine), offer, env))
  const choices = VIDEO_REMAKE_CHOICES.filter(
    (choice) => engines.includes(choice.engine) && offeredUnderRule(choice.id, videoRemakeIdDeclared(cs, choice.id), offer, env),
  ).map((choice) => choice.id)
  return { engines, choices }
}

/**
 * What Video Remake offers here, from settings the caller already read (null:
 * not read, or the read failed): THE place the `video_remake_offer` row is
 * read. A read that failed offers no `listed` id; every `declared` one is
 * offered as the package declares it, whatever the read.
 */
export function videoRemakeOfferedIn(settings: AppSettings | null, cs: CastSwapSupports = getPluginSupports().castSwap): VideoRemakeOffered {
  return offeredOf(videoRemakeOfferFrom(settings), cs, namedRuntimeEnv())
}

/** A publisher checks the same settings against each target environment. */
export function videoRemakeOfferFrom(settings: AppSettings | null): VideoRemakeOffer | null {
  return settings !== null && !settingsReadFailed(settings) ? settings.video_remake_offer ?? null : null
}

/** The settings, for the readers: not read at all while the package declares no `listed` id, so nothing changes without one. Never rejects. */
async function settingsForOffer(cs: CastSwapSupports): Promise<AppSettings | null> {
  if (!VIDEO_REMAKE_OFFER_LISTED_IDS.some((id) => videoRemakeIdDeclared(cs, id))) return null
  try {
    return await getAppSettings()
  } catch (err) {
    console.warn(`[video_remake_offer] settings read failed; offering no listed engine or choice: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * The Video Remake engines offered here, in `NODARO_MOTION_ENGINES`' order:
 * every one the loaded package declares, and of the `listed` ones
 * (video-remake-offer.ts) only those the `video_remake_offer` row lists this
 * environment for. The settings through their cache. Never rejects.
 */
export async function offeredVideoRemakeEngines(): Promise<readonly NodaroMotionEngine[]> {
  const cs = getPluginSupports().castSwap
  return videoRemakeOfferedIn(await settingsForOffer(cs), cs).engines
}

/**
 * The Video Remake choices offered here, in `VIDEO_REMAKE_CHOICES`' order: by
 * the same rule as the engines, and only where the choice's engine is
 * offered. A Flash choice also has its own offer row (`flashChoiceOffered`,
 * lib/video-remake-flash.ts), read where it always was. Never rejects.
 */
export async function offeredVideoRemakeChoices(): Promise<readonly VideoRemakeChoiceId[]> {
  const cs = getPluginSupports().castSwap
  return videoRemakeOfferedIn(await settingsForOffer(cs), cs).choices
}

/**
 * Whether one engine or choice id is offered here, by the same rule as `offeredVideoRemakeEngines` /
 * `offeredVideoRemakeChoices` (a choice only with its engine), the settings read once. Never rejects.
 */
export async function videoRemakeIdOfferedHere(id: NodaroMotionEngine | VideoRemakeChoiceId): Promise<boolean> {
  const cs = getPluginSupports().castSwap
  const offered = videoRemakeOfferedIn(await settingsForOffer(cs), cs)
  return (offered.engines as readonly string[]).includes(id) || (offered.choices as readonly string[]).includes(id)
}

/**
 * Whether this process's Cast Swap engine takes an art style (`direction.style`
 * on a direct Flex run): it declares `castSwap.artStyle` (0.417.0+). An older
 * one strips a `direction` it does not know and runs without the style, so a
 * body naming one must be held back rather than sent.
 */
export function loadedEngineTakesArtStyle(): boolean {
  return getPluginSupports().castSwap?.artStyle === true
}

/**
 * Whether this process's Cast Swap engine takes a custom style
 * (`direction.customStyle`, the style in the person's own words, and its
 * `describe-style` route): it declares `castSwap.customStyle`. An older one's
 * strict schema refuses the key, so a body naming one must be held back rather
 * than sent. Whether the deployment offers it is the route's to say
 * (`custom_style_not_available`).
 */
export function loadedEngineTakesCustomStyle(): boolean {
  return getPluginSupports().castSwap?.customStyle === true
}

/**
 * Whether this process's Cast Swap engine plans roles from the prompt
 * (`POST /v1/video-remake/plan-roles`): it declares `castSwap.planRoles`. An
 * older one has no such route, so a caller must not ask it. Whether the
 * deployment offers it is the route's to say (`plan_roles_not_available`).
 */
export function loadedEngineTakesPlanRoles(): boolean {
  return getPluginSupports().castSwap?.planRoles === true
}

/**
 * Whether this process's Cast Swap engine takes a 3D previz clip
 * (`clipKind: "previz"` on the run and the estimate): it declares
 * `castSwap.previz`. An older one drops the key and would run an ordinary
 * edit of the clip, so a body naming one must be held back rather than sent.
 * Whether the deployment accepts it is the route's to say
 * (`previz_not_available`).
 */
export function loadedEngineTakesPreviz(): boolean {
  return getPluginSupports().castSwap?.previz === true
}

/**
 * Whether this process's Cast Swap engine plans the roles of a 3D previz clip
 * (`clipKind: "previz"` on `POST /v1/video-remake/plan-roles`): it declares
 * `castSwap.planRolesPreviz`, plans roles and takes such a clip. An older
 * one's plan route refuses the key (400 `validation_error`), so a caller must
 * not send it there: the clip's roles are then planned as an ordinary clip's.
 */
export function loadedEngineTakesPlanRolesPreviz(): boolean {
  return engineTakesPlanRolesPreviz(getPluginSupports().castSwap)
}

/**
 * The request key for a Nodaro Pulse run's length fit: `motionLength`
 * where the loaded engine takes Video Remake's names (`engineAliases`,
 * 0.394.0+), else the old `klingLength` (an older engine knows only that one
 * and would drop the other silently, cutting the clip's end).
 */
export function castSwapLengthKey(): "motionLength" | "klingLength" {
  return getPluginSupports().castSwap?.engineAliases === true ? "motionLength" : "klingLength"
}

/**
 * A body with its length fit under the key the loaded engine takes
 * (`castSwapLengthKey`): `motionLength` or `klingLength`, whichever the body
 * named, moved to that key. A body with neither is returned as it is. A new
 * object when it moves.
 */
export function withWireLengthKey<T extends object>(body: T): T {
  const b = body as Record<string, unknown>
  const value = b.motionLength ?? b.klingLength
  if (value === undefined) return body
  const { motionLength: _m, klingLength: _k, ...rest } = b
  return { ...rest, [castSwapLengthKey()]: value } as T
}

/**
 * Whether this process's engine package may be asked about `engine` outside a
 * run (the admin steps, prompt parts, masking and motion checks, the trend
 * editor's engine prompt): THE rule every such request follows. A package
 * drops an `engine` it does not know and answers for its default engine
 * (Nodaro Prism), so asking it about another would show Nodaro Prism's
 * defaults, problems or prompt under that engine's name.
 *
 * Known: the package declares the engine, by any of its ids (`loadedEngineRuns`,
 * the declaration the offer reader reads, so an engine offered here is always
 * one these routes may ask about), or the engine has an earlier id every
 * package has known since before the engine lists (Nodaro Prism, Nodaro Pulse),
 * asked exactly as before.
 */
export function loadedPackageKnowsEngine(engine: NodaroMotionEngine): boolean {
  return Object.hasOwn(NODARO_MOTION_LEGACY_ENGINE_OF, engine) || loadedEngineRuns(CAST_SWAP_ENGINE_OF_NODARO_MOTION[engine])
}

/**
 * The public id to send the loaded Cast Swap engine for `engine`, where a
 * route of the engine takes a public id (the steps route): never for an engine
 * `loadedPackageKnowsEngine` says no to, and only an id the package takes. The
 * current id once the package declares it among its `engines`, else the id
 * before it (`"motion-prism"`, `"motion-pulse"`), the only one an engine from
 * before the 2026-11-17 rename takes. `undefined` otherwise: an unknown
 * engine, or one with no earlier id (Nodaro Wave) the package declares by its
 * internal id alone. The package takes no public id for it, and asked with
 * none it answers as its default engine (Nodaro Prism) under the other's name,
 * so a caller refuses or skips the request instead.
 */
export function publicEngineIdForLoadedEngine(engine: NodaroMotionEngine): NodaroMotionEngine | NodaroMotionLegacyEngine | undefined {
  if (!loadedPackageKnowsEngine(engine)) return undefined
  const declared = getPluginSupports().castSwap?.engines ?? []
  if ((declared as readonly string[]).includes(engine)) return engine
  const legacy: Partial<Record<NodaroMotionEngine, NodaroMotionLegacyEngine>> = NODARO_MOTION_LEGACY_ENGINE_OF
  return legacy[engine]
}
