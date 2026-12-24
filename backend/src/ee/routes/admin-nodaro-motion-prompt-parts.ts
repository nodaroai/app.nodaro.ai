/**
 * Video Remake's prompt part overrides for direct runs, per engine and style
 * (registered by `adminNodaroMotionRoutes`, admin-nodaro-motion.ts, so it
 * shares its edition gate). Admin-only.
 *
 *   GET  /v1/admin/video-remake/prompt-parts           the overrides (null = never saved), the engines and the keys (`styles`)
 *   PUT  /v1/admin/video-remake/prompt-parts           { promptParts }: save the whole setting, each entry checked by the engine first; audit-logged
 *   POST /v1/admin/video-remake/prompt-parts/preview   { engine, style, overrides?, promptWording?, shotLock? }: the engine's parts, assembled prompt and problems
 *
 * The setting (`nodaro_motion_prompt_parts`, lib/nodaro-motion-prompt-parts.ts)
 * is read by the Cast Swap engine for every DIRECT run of the engine and style
 * it names; a trend run keeps its own trend's overrides.
 *
 * The preview asks this environment's engine (`POST /v1/cast-swap/prompt-parts`,
 * internal only, as the admin) with a sample run: one person role with three
 * placeholder pictures, a clip with sound, the engine's internal id and the
 * style, with the prompt style and clip preparation a direct run of that
 * style uses (`directRunPromptShape`: Precise — the Precise prompt on a face
 * mask; Motion — the SAVED Motion setting, `nodaro_motion_motion`, left out =
 * the Flexible prompt on a face mask) — only to an engine that declares
 * `castSwap.promptStyles`; an older one is asked exactly as before (no
 * `source`, no prompt style). The overrides stay keyed by the run's
 * style (`precise` / `motion`); the parts they edit are the prompt style's. `overrides` left out = the saved ones for that engine and style.
 * `promptWording` (`"current"` / `"new"`) is the Flex wording to preview (never
 * applied to `style: "styleOnly"`: the style-only set has no wording), left
 * out = the engine's saved one (`nodaro_motion_prompt_wording`); it is said
 * only for a Flex run worded Flexible, and only to an engine that lists it
 * (`directRunRequest`, `forLoadedEngine`), so a Precise preview is unchanged.
 * Each save's check (below) words a Flex run's overrides as the engine's
 * saved wording does. The
 * engine's answer is relayed as it is; an engine without the route is 503
 * `engine_unsupported`. A preview of an engine this environment's package
 * does not run is never asked: 503 `engine_unavailable`
 * (`nodaro-motion-engine-package-gate.ts`).
 *
 * The PUT takes the overrides as text (empty = the default, dropped; `"-"`
 * removes the part). Every engine and style with overrides is checked on a
 * large direct run, not the sample (`directRunPromptProblems`,
 * ee/lib/nodaro-motion-prompt-check.ts: every role, picture and fixed
 * reference the run takes, and room for the user's pre and post prompts, in
 * the saved Motion setting's shape); any problem in any of them is 422 `prompt_parts_invalid`
 * with every problem, each naming its `engine` and `style`, and nothing is
 * saved. Each save writes
 * an `admin_actions` row (`update_nodaro_motion_prompt_parts`, before and after).
 *
 * The style-only key (`styleOnly`, beside `precise` and `motion`): a style-only
 * run's own parts (a direct Prism Flex run with an art style and nothing to
 * swap). The GET lists it in `styles` only while this environment's engine
 * runs style-only runs (`castSwap.styleOnly`); its preview and its check ask
 * the engine for the style-only set (`directRunRequest`: no role, no masking,
 * no wording), and only an engine with the flag (else 503
 * `engine_unsupported`). Pulse takes no art style, so a Pulse `styleOnly`
 * entry or preview is 400 `style_only_engine` (the switch route's refusal). A save that sets or changes a `styleOnly` entry is
 * 409 `engine_unsupported` (`envs`: the environments that cannot) until EVERY
 * environment's engine declares the flag (`environmentsThatCannotRunStyleOnly`):
 * the row is shared, and an app from before the key drops the engine's whole
 * entry when it reads one. A save that leaves every `styleOnly` entry as it is,
 * or removes one, is never held by that rule. Saving one key never alters
 * another: each is checked and stored on its own.
 *
 * The previz key (`previz`): a 3D previz clip's own parts (a direct Prism run
 * that states `clipKind: "previz"`). The GET lists it in `styles` only while
 * this environment's engine takes such a clip (`castSwap.previz`); its preview
 * and its check ask the engine for the previz set (`directRunRequest`: the
 * roles, a clip without sound, no masking, no wording, no shot lock), and
 * only an engine with the flag (else 503 `engine_unsupported`). Pulse takes
 * no previz clip, so a Pulse `previz` entry or preview is 400 `previz_engine`.
 *
 * The shot lock's part (`shotLock`, the `nodaro_motion_shot_lock` setting):
 * the preview's `shotLock` (`"off"` / `"on"`) is the shot lock to preview on
 * a Precise, a Motion or a style-only tab, left out = the engine's saved one
 * for that tab (`shotLockShownOn`: the Precise and Motion previews are a run
 * with no art style, the style-only preview a style-only run); a save's
 * check asks for the line whenever some run made with the entry may carry it
 * (`shotLockMayBeOn`: an art style's switch or exception counts). It is said
 * only to an engine that declares `castSwap.shotLock`, and on a style-only
 * request only to one that declares `castSwap.shotLockRunTypes`.
 *
 * The platform hold: a save that sets or changes a `previz` entry, or an
 * override of a part id that came with it (`shotLock`, `sound`,
 * `referenceOnly`, under any key), is 422 `platform_unsupported` (`envs`)
 * until every environment's platform takes them
 * (`platformHoldOfPrevizPromptParts`): an app from before them reads such an
 * entry as invalid and drops the engine's whole entry. A save that leaves
 * them as they are, or removes them, is never held.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  CAST_SWAP_ENGINE_OF_NODARO_MOTION,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  type NodaroMotionEngine,
} from "@nodaro/shared/models"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { placeholderImageUrl, promptPartEditsSchema, type PromptPartTexts } from "../../lib/cast-swap-prompt-parts-contract.js"
import {
  NODARO_MOTION_PROMPT_PARTS_KEYS,
  type NodaroMotionEnginePromptParts,
  type NodaroMotionPromptParts,
  type NodaroMotionPromptPartsKey,
} from "../../lib/nodaro-motion-prompt-parts.js"
import { readNodaroMotionPromptParts, saveNodaroMotionPromptParts } from "../../lib/nodaro-motion-prompt-parts-store.js"
import { readNodaroMotionMasking } from "../../lib/nodaro-motion-masking-store.js"
import type { NodaroMotionMasking } from "../../lib/nodaro-motion-masking.js"
import type { NodaroMotionMotion } from "../../lib/nodaro-motion-motion.js"
import { readNodaroMotionMotion } from "../../lib/nodaro-motion-motion-store.js"
import { readNodaroMotionSteps } from "../../lib/nodaro-motion-steps-store.js"
import type { NodaroMotionSteps } from "../../lib/nodaro-motion-steps.js"
import { loadedEngineTakesShotList } from "../../lib/cast-swap-steps.js"
import { askPromptParts, nonEmptyTexts } from "../lib/cast-swap-prompt-parts.js"
import { enginePackageUnavailable, loadedPackageKnowsEngine } from "../lib/nodaro-motion-engine-package-gate.js"
import {
  directRunPromptPartsInvalid,
  directRunPromptProblems,
  directRunRequest,
  savedFlexWording,
  savedShotLock,
  type DirectRunPromptProblem,
} from "../lib/nodaro-motion-prompt-check.js"
import { promptWordingOf } from "../../lib/nodaro-motion-prompt-wording.js"
import { NODARO_MOTION_SHOT_LOCKS, shotLockMayBeOn, shotLockShownOn, type NodaroMotionShotLockValue } from "../../lib/nodaro-motion-shot-lock.js"
import { engineTakesPreviz, enginesTakingPreviz } from "../../lib/nodaro-motion-previz.js"
import { PREVIZ_REFUSED_FOR, platformHoldOfPrevizPromptParts, previzPromptPartsSetOrChanged } from "../lib/nodaro-motion-previz-prompt-parts-gate.js"
import type { EngineEntryRefusals } from "../../lib/nodaro-motion-engine-keys.js"
import { FLEX_REFUSED_FOR } from "../../lib/nodaro-motion-motion.js"
import { CAST_SWAP_PROMPT_WORDINGS, type CastSwapPromptWording } from "@nodaro/render-rules"
import { engineTakesStyleOnly } from "../../lib/nodaro-motion-style-only.js"
import { getPluginSupports } from "../../lib/private-plugins/supports-registry.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import { STYLE_ONLY_REFUSED_FOR, cannotRunStyleOnlyMessage, environmentsThatCannotRunStyleOnly } from "../lib/nodaro-motion-style-only-gate.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { defineNodaroMotionSettingsSection, sendRefusal, type NodaroMotionSaveRefusal } from "../lib/nodaro-motion-settings-section.js"
import { audit } from "./admin-trends-lifecycle.js"

/**
 * `admin_actions.target_id` is a NOT NULL uuid, and a deployment-wide setting
 * has no row id of its own: every save of this setting is filed under this
 * fixed id (its own, beside the masking setting's).
 */
export const NODARO_MOTION_PROMPT_PARTS_AUDIT_TARGET = "00000000-0000-4000-8000-00000000a0f2"

const engineId = z.enum(NODARO_MOTION_ENGINES)
const style = z.enum(NODARO_MOTION_PROMPT_PARTS_KEYS)

/** An admin's edit: per engine, per key (a style, or `styleOnly`), the text per part (empty = the default). */
const editsSchema = z.strictObject(
  Object.fromEntries(
    NODARO_MOTION_ENGINES.map((engine) => [
      engine,
      z.strictObject(Object.fromEntries(NODARO_MOTION_PROMPT_PARTS_KEYS.map((s) => [s, promptPartEditsSchema.optional()]))).optional(),
    ]),
  ),
) as unknown as z.ZodType<Partial<Record<NodaroMotionEngine, Partial<Record<NodaroMotionPromptPartsKey, PromptPartTexts>>>>>

const putBody = z.strictObject({ promptParts: editsSchema })
// `promptWording` left out = the engine's saved Flex wording (`nodaro_motion_prompt_wording`).
const previewBody = z.strictObject({
  engine: engineId,
  style,
  overrides: promptPartEditsSchema.optional(),
  promptWording: z.enum(CAST_SWAP_PROMPT_WORDINGS).optional(),
  // Left out = the engine's saved shot lock for this tab (`nodaro_motion_shot_lock`, `shotLockShownOn`).
  shotLock: z.enum(NODARO_MOTION_SHOT_LOCKS).optional(),
})

/** A sample direct run: one person with three pictures, each its own address. */
const SAMPLE_ROLES = [
  { kind: "person", name: "the person", images: [1, 2, 3].map((j) => placeholderImageUrl(1, j)), body: "new", outfit: "new", hair: "new" },
]

function badRequest(reply: FastifyReply, error: z.ZodError) {
  return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(error) } })
}

function preview(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  engine: NodaroMotionEngine,
  s: NodaroMotionPromptPartsKey,
  overrides: PromptPartTexts | undefined,
  motion: NodaroMotionMotion | null,
  masking: NodaroMotionMasking | null,
  steps: NodaroMotionSteps | null,
  wording: CastSwapPromptWording,
  shotLock: NodaroMotionShotLockValue,
) {
  return askPromptParts(
    app,
    req,
    reply,
    directRunRequest(
      engine,
      s,
      motion?.[engine],
      { hasAudio: true, roles: structuredClone(SAMPLE_ROLES), ...(overrides ? { overrides } : {}) },
      masking?.[engine],
      steps?.[engine],
      wording,
      shotLock,
    ),
  )
}

/** The steps setting, read only when this environment's engine takes the shot list (the one step a prompt shows). */
async function stepsForShotList(): Promise<NodaroMotionSteps | null> {
  return loadedEngineTakesShotList() ? (await readNodaroMotionSteps()).steps : null
}

/** The edit without empty texts, keys or engines (each left out uses the defaults). */
function savedFrom(edits: z.infer<typeof editsSchema>): NodaroMotionPromptParts {
  const out: NodaroMotionPromptParts = {}
  for (const engine of NODARO_MOTION_ENGINES) {
    const entry: NodaroMotionEnginePromptParts = {}
    for (const s of NODARO_MOTION_PROMPT_PARTS_KEYS) {
      const texts = nonEmptyTexts(edits[engine]?.[s] ?? {})
      if (texts) entry[s] = texts
    }
    if (Object.keys(entry).length > 0) out[engine] = entry
  }
  return out
}

/** Whether this environment's engine runs style-only runs, so its set may be previewed and checked. */
function loadedEngineTakesStyleOnly(): boolean {
  return engineTakesStyleOnly(getPluginSupports().castSwap)
}

/** 503 for a style-only preview or check on an engine without style-only runs (it would answer the plain Flex set). */
const STYLE_ONLY_UNSUPPORTED: NodaroMotionSaveRefusal = {
  status: 503,
  error: { code: "engine_unsupported", message: "This environment's Cast Swap engine cannot run style-only runs yet, so it cannot show or check their prompt parts." },
}

/**
 * Per key, the engines that have no such prompt, each with the 400's code and
 * its sentence (an entry for one would never be read): a style-only prompt on
 * an engine that takes no art style, a previz prompt on one that takes no 3D
 * previz clip, a Flex prompt on one that runs no Flex. Every engine has a
 * Precise prompt.
 */
const PROMPT_REFUSED_FOR: Readonly<Record<NodaroMotionPromptPartsKey, { code: string; refusals: EngineEntryRefusals } | null>> = {
  precise: null,
  motion: { code: "flex_engine", refusals: FLEX_REFUSED_FOR },
  styleOnly: { code: "style_only_engine", refusals: STYLE_ONLY_REFUSED_FOR },
  previz: { code: "previz_engine", refusals: PREVIZ_REFUSED_FOR },
}

/** The 400 for `engine`'s prompt of `key` when it has none, or null. */
function promptRefusal(engine: NodaroMotionEngine, key: NodaroMotionPromptPartsKey): NodaroMotionSaveRefusal | null {
  const refused = PROMPT_REFUSED_FOR[key]
  const message = refused?.refusals[engine]
  return refused && message ? { status: 400, error: { code: refused.code, message } } : null
}

/** The first prompt the edit holds that its engine has none of (key by key, then engine by engine), or null. */
function editRefusal(next: NodaroMotionPromptParts): NodaroMotionSaveRefusal | null {
  for (const key of NODARO_MOTION_PROMPT_PARTS_KEYS) {
    for (const engine of NODARO_MOTION_ENGINES) {
      const refusal = next[engine]?.[key] ? promptRefusal(engine, key) : null
      if (refusal) return refusal
    }
  }
  return null
}

/** Whether this environment's engine takes a 3D previz clip, so its set may be previewed and checked. */
function loadedEngineTakesPreviz(): boolean {
  return engineTakesPreviz(getPluginSupports().castSwap)
}

/** 503 for a previz preview or check on an engine that takes no 3D previz clip (it would answer the plain Flex set). */
const PREVIZ_UNSUPPORTED: NodaroMotionSaveRefusal = {
  status: 503,
  error: { code: "engine_unsupported", message: "This environment's Cast Swap engine takes no 3D previz clip yet, so it cannot show or check its prompt parts." },
}

/** Whether `next` sets or changes any engine's `previz` entry over `before` (removing one does not count). */
function setsOrChangesPreviz(next: NodaroMotionPromptParts, before: NodaroMotionPromptParts | null): boolean {
  return NODARO_MOTION_ENGINES.some((engine) => {
    const texts = next[engine]?.previz
    return texts !== undefined && !sameTexts(texts, before?.[engine]?.previz)
  })
}

/** The keys this environment's engine can show: the styles, and each extra set only with its flag. */
function shownKeys(): NodaroMotionPromptPartsKey[] {
  return NODARO_MOTION_PROMPT_PARTS_KEYS.filter((key) => (key !== "styleOnly" || loadedEngineTakesStyleOnly()) && (key !== "previz" || loadedEngineTakesPreviz()))
}

function styleOnlyUnsupported(reply: FastifyReply) {
  return sendRefusal(reply, STYLE_ONLY_UNSUPPORTED)
}

/**
 * The first engine this environment's package does not run whose entry the
 * edit sets or changes (any key), or undefined: such an entry cannot be checked
 * here. An entry removed needs no check.
 */
function uncheckableEngine(next: NodaroMotionPromptParts, before: NodaroMotionPromptParts | null): NodaroMotionEngine | undefined {
  return NODARO_MOTION_ENGINES.find(
    (engine) =>
      !loadedPackageKnowsEngine(engine) &&
      NODARO_MOTION_PROMPT_PARTS_KEYS.some((key) => {
        const texts = next[engine]?.[key]
        return texts !== undefined && !sameTexts(texts, before?.[engine]?.[key])
      }),
  )
}

/** Whether `a` and `b` hold the same texts (both absent counts as the same). */
function sameTexts(a: PromptPartTexts | undefined, b: PromptPartTexts | undefined): boolean {
  const ka = Object.keys(a ?? {})
  const kb = Object.keys(b ?? {})
  return ka.length === kb.length && ka.every((id) => (a as Record<string, string>)[id] === (b as Record<string, string> | undefined)?.[id])
}

/** Whether `next` sets or changes any engine's `styleOnly` entry over `before` (removing one does not count). */
function setsOrChangesStyleOnly(next: NodaroMotionPromptParts, before: NodaroMotionPromptParts | null): boolean {
  return NODARO_MOTION_ENGINES.some((engine) => {
    const texts = next[engine]?.styleOnly
    return texts !== undefined && !sameTexts(texts, before?.[engine]?.styleOnly)
  })
}

async function view() {
  const { promptParts, updatedAt } = await readNodaroMotionPromptParts()
  return {
    promptParts,
    updatedAt,
    engines: NODARO_MOTION_ENGINES.map((id) => ({ id, name: NODARO_MOTION_ENGINE_NAMES[id], internal: CAST_SWAP_ENGINE_OF_NODARO_MOTION[id] })),
    styles: shownKeys(),
    /** The engines whose `previz` prompt can be shown and saved here. */
    previzEngines: enginesTakingPreviz(getPluginSupports().castSwap),
  }
}

/** The setting as a stored settings set holds it (admin-nodaro-motion-settings-sets.ts): the non-empty texts only. */
export const NODARO_MOTION_PROMPT_PARTS_SECTION = defineNodaroMotionSettingsSection({
  key: "prompt-parts",
  path: "/v1/admin/video-remake/prompt-parts",
  label: "Engine prompt",
  body: putBody,
  prepare: (body) => {
    const next = savedFrom(body.promptParts)
    const refusal = editRefusal(next)
    if (refusal) return { refusal }
    return { value: { promptParts: next } }
  },
  // A new or changed style-only entry waits for every environment's engine (an older app drops the entry it holds).
  // A new or changed previz entry, or override of a part id that came with it, waits for every environment's platform.
  engineRefusal: async ({ promptParts }, before) => {
    const stored = before?.promptParts ?? null
    const styleOnly = setsOrChangesStyleOnly(promptParts, stored)
    const previzEra = previzPromptPartsSetOrChanged(promptParts, stored)
    if (!styleOnly && !previzEra) return null
    const environments = await listEngineEnvironments()
    if (previzEra) {
      const hold = platformHoldOfPrevizPromptParts(environments)
      if (hold) return { status: 422, error: hold }
    }
    if (styleOnly) {
      const envs = environmentsThatCannotRunStyleOnly(environments)
      if (envs.length > 0) return { status: 409, error: { code: "engine_unsupported", message: cannotRunStyleOnlyMessage(envs), envs } }
      if (!loadedEngineTakesStyleOnly()) return STYLE_ONLY_UNSUPPORTED
    }
    // A previz entry is checked by this environment's engine: one that takes no previz clip cannot.
    if (setsOrChangesPreviz(promptParts, stored) && !loadedEngineTakesPreviz()) return PREVIZ_UNSUPPORTED
    return null
  },
  readLive: async () => {
    const { promptParts } = await readNodaroMotionPromptParts()
    return promptParts === null ? null : { promptParts }
  },
})

export function registerNodaroMotionPromptPartRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-remake/prompt-parts", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the Video Remake prompt parts")
    }
  })

  app.post("/v1/admin/video-remake/prompt-parts/preview", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = previewBody.safeParse(req.body)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const { engine, style: s } = parsed.data
      const refusal = promptRefusal(engine, s)
      if (refusal) return sendRefusal(reply, refusal)
      // An engine this package does not run: never asked (it would answer its default engine's prompt under that name).
      if (!loadedPackageKnowsEngine(engine)) return sendRefusal(reply, enginePackageUnavailable(engine))
      if (s === "styleOnly" && !loadedEngineTakesStyleOnly()) return styleOnlyUnsupported(reply)
      if (s === "previz" && !loadedEngineTakesPreviz()) return sendRefusal(reply, PREVIZ_UNSUPPORTED)
      const overrides = parsed.data.overrides
        ? nonEmptyTexts(parsed.data.overrides)
        : (await readNodaroMotionPromptParts()).promptParts?.[engine]?.[s]
      const wording = parsed.data.promptWording ?? promptWordingOf(await savedFlexWording(), engine)
      const shotLock = parsed.data.shotLock ?? shotLockShownOn(await savedShotLock(), engine, s)
      const answer = await preview(
        app,
        req,
        reply,
        engine,
        s,
        overrides,
        (await readNodaroMotionMotion()).motion,
        (await readNodaroMotionMasking()).masking,
        await stepsForShotList(),
        wording,
        shotLock,
      )
      if (!answer) return reply
      return { data: answer }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to preview the Video Remake prompt")
    }
  })

  app.put("/v1/admin/video-remake/prompt-parts", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = NODARO_MOTION_PROMPT_PARTS_SECTION.body.safeParse(req.body)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const prepared = NODARO_MOTION_PROMPT_PARTS_SECTION.prepare(parsed.data)
      if ("refusal" in prepared) return sendRefusal(reply, prepared.refusal)
      const next = prepared.value.promptParts
      const before = (await readNodaroMotionPromptParts()).promptParts
      const refusal = await NODARO_MOTION_PROMPT_PARTS_SECTION.engineRefusal!(prepared.value, before === null ? null : { promptParts: before })
      if (refusal) return sendRefusal(reply, refusal)
      // An engine this package does not run is never asked (it would check its default engine's prompt): a new or
      // changed entry of it is refused, as it cannot be checked here; an unchanged one is kept as checked when saved.
      const unchecked = uncheckableEngine(next, before)
      if (unchecked) return sendRefusal(reply, enginePackageUnavailable(unchecked))
      const problems: DirectRunPromptProblem[] = []
      const motion = (await readNodaroMotionMotion()).motion
      const masking = (await readNodaroMotionMasking()).masking
      const steps = await stepsForShotList()
      // A Flex run's overrides are checked worded as the engine's direct Flex runs are (the new wording is longer).
      const wording = await savedFlexWording()
      // And with the engine's shot lock, whose line counts against the prompt's limit.
      const shotLock = await savedShotLock()
      for (const engine of NODARO_MOTION_ENGINES) {
        // Its entry is unchanged (else refused above): kept as checked when it was saved.
        if (!loadedPackageKnowsEngine(engine)) continue
        for (const s of NODARO_MOTION_PROMPT_PARTS_KEYS) {
          const texts = next[engine]?.[s]
          if (!texts) continue
          // An unchanged style-only entry on an engine that cannot ask for its set (only reached unchanged): kept as checked when saved.
          if (s === "styleOnly" && !loadedEngineTakesStyleOnly()) continue
          // An unchanged previz entry likewise.
          if (s === "previz" && !loadedEngineTakesPreviz()) continue
          const found = await directRunPromptProblems(
            app,
            req,
            reply,
            engine,
            s,
            texts,
            motion?.[engine],
            masking?.[engine],
            steps?.[engine],
            promptWordingOf(wording, engine),
            shotLockMayBeOn(shotLock, engine, s),
          )
          if (!found) return reply
          problems.push(...found)
        }
      }
      if (problems.length > 0) return directRunPromptPartsInvalid(reply, problems)
      await saveNodaroMotionPromptParts(next, req.userId!)
      await audit(req, "update_nodaro_motion_prompt_parts", "app_setting", NODARO_MOTION_PROMPT_PARTS_AUDIT_TARGET, {
        key: "nodaro_motion_prompt_parts",
        before,
        after: next,
      })
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to save the Video Remake prompt parts")
    }
  })
}
