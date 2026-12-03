/**
 * The check a save of Video Remake's direct-run prompt part overrides passes
 * (admin-nodaro-motion-prompt-parts.ts), and a save of the Motion setting
 * re-runs on the Motion overrides already saved (admin-nodaro-motion-motion.ts):
 * the engine's problems for one engine and style on a LARGE direct run
 * (`largeDirectRun`: every role, picture and fixed reference the run takes,
 * the longest names and lines, and room for the user — a pre and a post
 * prompt of `DIRECT_RUN_USER_PROMPT_ROOM` characters each). Every problem
 * blocks, `prompt_too_long` included; a rarer, longer user prompt is refused
 * at run, as the user's to fix.
 *
 * The engine is asked with the prompt shape a direct run of the style uses
 * (`directRunPromptShape`, from the Motion setting `entry` — the one being
 * saved, or the saved one) only when it declares `castSwap.promptStyles`; an
 * older one is asked exactly as before (its parts follow `style` alone).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { CAST_SWAP_ENGINE_OF_NODARO_MOTION, CAST_SWAP_FACE_MASKING_DEFAULTS, type CastSwapStyle, type NodaroMotionEngine } from "@nodaro/shared/models"
import { largeDirectRun, type PromptPartTexts, type PromptPartsAnswer, type PromptPartsRequest } from "../../lib/cast-swap-prompt-parts-contract.js"
import {
  NODARO_MOTION_MOTION_DEFAULT_PROMPT_STYLE,
  directRunDepthLook,
  directRunDrawsFaceMesh,
  directRunPromptShape,
  type NodaroMotionMotionEntry,
} from "../../lib/nodaro-motion-motion.js"
import { depthColormapSent, faceMeshOn, faceMeshPartsSent, type FaceMasking } from "../../lib/cast-swap-face-masking.js"
import { faceMeshLayersSent } from "../../lib/cast-swap-face-mesh-layers.js"
import { getPluginSupports } from "../../lib/private-plugins/supports-registry.js"
import { loadedEngineTakesShotList, type CastSwapSteps } from "../../lib/cast-swap-steps.js"
import { overridesShotLockPart, overridesWordingPart, type CastSwapPromptWording } from "@nodaro/render-rules"
import { engineTakesShotLock, shotLockAsEngineReads, type NodaroMotionShotLock, type NodaroMotionShotLockValue } from "../../lib/nodaro-motion-shot-lock.js"
import { readNodaroMotionShotLock } from "../../lib/nodaro-motion-shot-lock-store.js"
import { engineTakesPromptWording, type NodaroMotionPromptWording } from "../../lib/nodaro-motion-prompt-wording.js"
import { readNodaroMotionPromptWording } from "../../lib/nodaro-motion-prompt-wording-store.js"
import type { NodaroMotionPromptPartsKey } from "../../lib/nodaro-motion-prompt-parts.js"
import { askPromptParts } from "./cast-swap-prompt-parts.js"

/** One problem, naming the engine and the key (a style, or `styleOnly`) it was found for. */
export type DirectRunPromptProblem = PromptPartsAnswer["problems"][number] & { engine: NodaroMotionEngine; style: NodaroMotionPromptPartsKey }

/** Whether the loaded engine words a direct run's prompt from the Motion setting (`castSwap.promptStyles`). */
export function loadedEngineHasPromptStyles(): boolean {
  return (getPluginSupports().castSwap?.promptStyles ?? []).length > 0
}

/**
 * What the engine is asked for a direct run of this engine and style, with
 * `body` (the run's roles, prompts and overrides). `preciseMasking` is the
 * engine's masking setting (`nodaro_motion_masking`): a run that draws the
 * face mesh says so (`faceMesh: true`, `directRunDrawsFaceMesh`), so the
 * engine counts the mesh's line (sent only to an engine that draws it,
 * `forLoadedEngine`). `steps` is the engine's steps setting
 * (`nodaro_motion_steps`): a Precise run whose shot list is on says so
 * (`shotList: true`). On an engine with the shot list (`castSwap.shotList`) a
 * Flex run is Full depth with a shot list whatever the Motion setting's
 * masking (`directRunPromptShape`). `wording` is the engine's Flex prompt
 * wording (`nodaro_motion_prompt_wording`, or a preview's choice): `"new"` is
 * said only for a Flex (`motion`) run worded Flexible (`flexRunWording`) —
 * never for Precise — and the request names its wording
 * (`promptWordingNamed`), reaching only an engine that lists it
 * (`forLoadedEngine`).
 *
 * `"styleOnly"` (a style-only run's own set): a Flex run with the Flexible
 * prompt style and `styleOnly: true`, no role and no fixed reference (it has
 * none), with a clip with sound and `body`'s pre and post prompts and
 * overrides. Of the rest only the shot lock shapes it: no masking, no face
 * mesh, no depth look, no shot list and no wording (the "new" Flex wording
 * never reaches it), so `entry`, `preciseMasking`, `steps` and `wording` are
 * not read.
 *
 * `shotLock` is the shot lock for the request (`nodaro_motion_shot_lock`
 * read for its key, or a preview's choice): `"on"` says so
 * (`shotLock: true`) on a Precise, a Motion or a style-only request, so the
 * engine assembles and measures the line and lists its part; a request whose
 * overrides hold the part names it too, whatever the setting (so the
 * override can be seen and reset, and is checked at its longest). It reaches
 * only an engine that declares `castSwap.shotLock`, and a style-only request
 * only one that declares `castSwap.shotLockRunTypes` (`forLoadedEngine`).
 *
 * `"previz"` (a 3D previz clip's own set): `clipKind: "previz"` on a Flex
 * request, with `body`'s roles, fixed references, prompts and overrides, and
 * a clip WITHOUT sound, so the engine counts the sound line it then writes
 * (such a prompt at its longest). Nothing else shapes it: no masking, no face
 * mesh, no depth look, no wording and no shot lock (its opener carries those
 * sentences already).
 */
export function directRunRequest(
  engine: NodaroMotionEngine,
  style: NodaroMotionPromptPartsKey,
  entry: NodaroMotionMotionEntry | undefined,
  body: Omit<PromptPartsRequest, "engine" | "style">,
  preciseMasking?: FaceMasking,
  steps?: CastSwapSteps,
  wording?: CastSwapPromptWording,
  shotLock?: NodaroMotionShotLockValue,
): PromptPartsRequest {
  if (style === "styleOnly") return styleOnlyRunRequest(engine, body, shotLock)
  if (style === "previz") return previzRunRequest(engine, body)
  const shotList = loadedEngineTakesShotList()
  const named = promptWordingNamed(style, entry, wording, body.overrides)
  return {
    engine: CAST_SWAP_ENGINE_OF_NODARO_MOTION[engine],
    style,
    ...(loadedEngineHasPromptStyles() ? directRunPromptShape(style, entry, { shotList }) : {}),
    ...(directRunDrawsFaceMesh(style, entry, preciseMasking, { shotList }) ? { faceMesh: true as const } : {}),
    // A depth drawn in another map than its source's default: the defaults naming the depth look worded by it.
    ...directRunDepthLook(style, entry, preciseMasking, { shotList }),
    // The engine's Precise shot list on (its steps setting): the marker in its place.
    ...(style === "precise" && steps?.shotList?.precise?.mode === "on" ? { shotList: true as const } : {}),
    // The Flex wording a run of this style is worded with (named so the engine lists the new wording's parts).
    ...(named ? { promptWording: named } : {}),
    // The shot lock's line: on for the engine, or an override of its part to show and check.
    ...(shotLock === "on" || overridesShotLockPart(body.overrides) ? { shotLock: true as const } : {}),
    ...body,
  }
}

/** The previz set's request (`directRunRequest`'s `"previz"`): `body`'s roles, references, prompts and overrides, on a clip without sound. */
function previzRunRequest(engine: NodaroMotionEngine, body: Omit<PromptPartsRequest, "engine" | "style">): PromptPartsRequest {
  return {
    engine: CAST_SWAP_ENGINE_OF_NODARO_MOTION[engine],
    style: "motion",
    clipKind: "previz",
    hasAudio: false,
    roles: body.roles,
    ...(body.references ? { references: body.references } : {}),
    ...(body.prePrompt !== undefined ? { prePrompt: body.prePrompt } : {}),
    ...(body.postPrompt !== undefined ? { postPrompt: body.postPrompt } : {}),
    ...(body.overrides ? { overrides: body.overrides } : {}),
  }
}

/**
 * The style-only set's request (`directRunRequest`'s `"styleOnly"`): `body`'s prompts and overrides, never its roles or
 * references; the shot lock's line when it is on for the request, or its overrides hold the part.
 */
function styleOnlyRunRequest(engine: NodaroMotionEngine, body: Omit<PromptPartsRequest, "engine" | "style">, shotLock?: NodaroMotionShotLockValue): PromptPartsRequest {
  return {
    engine: CAST_SWAP_ENGINE_OF_NODARO_MOTION[engine],
    style: "motion",
    promptStyle: "flexible",
    styleOnly: true,
    hasAudio: true,
    roles: [],
    ...(shotLock === "on" || overridesShotLockPart(body.overrides) ? { shotLock: true as const } : {}),
    ...(body.prePrompt !== undefined ? { prePrompt: body.prePrompt } : {}),
    ...(body.postPrompt !== undefined ? { postPrompt: body.postPrompt } : {}),
    ...(body.overrides ? { overrides: body.overrides } : {}),
  }
}

/**
 * The wording a prompt-parts request for a direct run of `style` names: a
 * Flex run worded Flexible, its wording (`flexRunWording`, "current"
 * included); any other run, "current" only when `overrides` hold one of the
 * new wording's parts (so the engine lists it, and the override can be seen
 * and reset); else none, the request of before.
 */
export function promptWordingNamed(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  wording: CastSwapPromptWording | undefined,
  overrides: PromptPartTexts | undefined,
): CastSwapPromptWording | undefined {
  if (style === "motion" && (entry?.promptStyle ?? NODARO_MOTION_MOTION_DEFAULT_PROMPT_STYLE) === "flexible") return flexRunWording(style, entry, wording)
  return overridesWordingPart(overrides) ? "current" : undefined
}

/**
 * The wording a direct run of `style` is worded with: `wording` (the
 * engine's setting) for a Flex (`motion`) run whose prompt style is
 * Flexible (the Motion setting's, left out = Flexible); `"current"` for every
 * other run, Precise above all.
 */
export function flexRunWording(
  style: CastSwapStyle,
  entry: NodaroMotionMotionEntry | undefined,
  wording: CastSwapPromptWording | undefined,
): CastSwapPromptWording {
  if (style !== "motion") return "current"
  if ((entry?.promptStyle ?? NODARO_MOTION_MOTION_DEFAULT_PROMPT_STYLE) !== "flexible") return "current"
  return wording === "new" ? "new" : "current"
}

/**
 * The saved Flex prompt wording per engine (`nodaro_motion_prompt_wording`),
 * read only when this environment's engine words a Flex prompt the new way
 * (`castSwap.promptWordings` lists "new"): an engine without it is never
 * sent a wording, so its checks need no read. Pass each engine's
 * (`promptWordingOf`) to `directRunRequest` / `directRunPromptProblems`, so
 * an override is checked worded as the engine's direct Flex runs are.
 */
export async function savedFlexWording(): Promise<NodaroMotionPromptWording | null> {
  if (!engineTakesPromptWording(getPluginSupports().castSwap, "new")) return null
  return (await readNodaroMotionPromptWording()).promptWording
}

/**
 * The saved shot lock per engine (`nodaro_motion_shot_lock`) as this
 * environment's engine reads it (`shotLockAsEngineReads`: an entry by run
 * type only when it declares `castSwap.shotLockRunTypes`), read only when it
 * writes the line (`castSwap.shotLock`): an engine without it is never sent
 * the key, so its checks need no read. Pass what it says for the engine and
 * the key — `shotLockShownOn` to a preview, `shotLockMayBeOn` to a check —
 * to `directRunRequest` / `directRunPromptProblems`, so an override is
 * checked on the longest prompt the engine's direct runs send.
 */
export async function savedShotLock(): Promise<NodaroMotionShotLock | null> {
  const cs = getPluginSupports().castSwap
  if (!engineTakesShotLock(cs)) return null
  const { shotLock } = await readNodaroMotionShotLock()
  return shotLock === null ? null : shotLockAsEngineReads(shotLock, cs)
}

/**
 * The problems of `texts` for this engine and style on a large direct run
 * (empty = they may be saved), worded in `wording` (the engine's saved Flex
 * wording, `savedFlexWording`; a Precise check ignores it), with the engine's
 * saved shot lock (`savedShotLock`, `shotLockMayBeOn`). For `"styleOnly"`
 * the large run is its pre and post prompts alone (a style-only run has no
 * role or reference). Null after replying (the engine could not
 * be asked or answered unusably).
 */
export async function directRunPromptProblems(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  engine: NodaroMotionEngine,
  style: NodaroMotionPromptPartsKey,
  texts: PromptPartTexts,
  entry: NodaroMotionMotionEntry | undefined,
  preciseMasking?: FaceMasking,
  steps?: CastSwapSteps,
  wording?: CastSwapPromptWording,
  shotLock?: NodaroMotionShotLockValue,
): Promise<DirectRunPromptProblem[] | null> {
  const run = largeDirectRun(CAST_SWAP_ENGINE_OF_NODARO_MOTION[engine])
  const answer = await askPromptParts(app, req, reply, directRunRequest(engine, style, entry, { ...run, overrides: texts }, preciseMasking, steps, wording, shotLock))
  if (!answer) return null
  return answer.problems.map((p) => ({ ...p, engine, style }))
}

/** Reply 422 `prompt_parts_invalid` with every problem (nothing was saved). */
export function directRunPromptPartsInvalid(reply: FastifyReply, problems: readonly DirectRunPromptProblem[], message?: string) {
  return reply.status(422).send({
    error: {
      code: "prompt_parts_invalid",
      message: message ?? problems[0]?.message ?? "These prompt parts cannot be used.",
      problems,
    },
  })
}

/** A set of face mesh layers as one comparable text (`faceMeshLayersSent` answers each layer on, in order); null for none. */
const layersText = (layers: object | undefined): string | null => (layers ? JSON.stringify(layers) : null)

/** What of an engine's Precise masking setting shapes its direct runs' prompt; null while it masks nothing (off). */
function promptShapeOf(m: FaceMasking | undefined) {
  if (!m || m.mode === "off") return null
  const mesh = faceMeshOn(m)
  return {
    mesh,
    fill: m.fill ?? CAST_SWAP_FACE_MASKING_DEFAULTS.fill,
    colormap: depthColormapSent(m) ?? null,
    parts: mesh ? (faceMeshPartsSent(m) ?? null) : null,
    // The layers no parts value names (`faceMeshLayersSent`), as one comparable text: the mesh line names each layer.
    layers: layersText(mesh ? faceMeshLayersSent(m) : undefined),
  }
}

/**
 * Whether saving `after` over `before` (an engine's Precise masking setting)
 * may make its direct runs' prompt longer, so the saved prompt overrides are
 * checked again: the masking turned on, the face mesh turned on, or the fill
 * (a fill's guard; the fill none's mesh line in place of the masked heads'),
 * the depth colormap or the face mesh's parts or layers changed. Turning the mesh off,
 * or the masking off, only shortens it: not checked.
 */
export function directRunPromptMayGrow(before: FaceMasking | undefined, after: FaceMasking | undefined): boolean {
  const a = promptShapeOf(after)
  if (!a) return false
  const b = promptShapeOf(before)
  if (!b) return true
  return (a.mesh && !b.mesh) || a.fill !== b.fill || a.colormap !== b.colormap || a.parts !== b.parts || a.layers !== b.layers
}
