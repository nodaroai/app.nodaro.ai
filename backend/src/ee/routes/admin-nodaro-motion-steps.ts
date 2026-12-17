/**
 * Video Remake's preparation steps for direct runs, per engine, and the
 * engine's defaults and check behind the step editors (registered by
 * `adminNodaroMotionRoutes`, admin-nodaro-motion.ts, so it shares its edition
 * gate). Admin-only.
 *
 *   GET  /v1/admin/video-remake/steps            { steps, updatedAt, engines } (steps null = never saved: every direct run is today's)
 *   PUT  /v1/admin/video-remake/steps            { steps }: save the whole setting; audit-logged
 *   GET  /v1/admin/video-remake/steps/defaults?engine=<id>
 *                                                 the engine's vocabulary, default texts and layout prompts (null: this engine takes no steps)
 *   POST /v1/admin/video-remake/steps/check      { engine, steps }: { problems }, the platform's and the engine's; nothing is saved
 *
 * The setting (`nodaro_motion_steps`, lib/nodaro-motion-steps.ts) is read by
 * the Cast Swap engine for every DIRECT run of the engine it names; a trend
 * run carries its own trend's `steps`.
 *
 * The PUT checks each entry as a save (`nodaroMotionStepsSaveSchema`: a known
 * model that can see what it is shown); a refusal is 400 `validation_error`
 * with every problem (`issues`: path under `steps`, code, message). Empty
 * entries are dropped. A setting with anything set is 409 `engine_unsupported`
 * while any environment's engine cannot take steps
 * (`nodaro-motion-steps-gate.ts`: the row is shared by every environment);
 * nothing set is saved whatever the engines. "Body from the clip" Off (or On
 * with no prompt) counts as nothing for these gates: it is safe on every
 * engine (one without the step has it stripped). A setting in which any
 * engine sets it On with an image prompt of its own (`clipBodyNeedsEngine`)
 * is 409 while any environment's engine does not declare
 * `castSwap.clipBodySheet`. Likewise the shot list away from its defaults
 * (`shotListNeedsEngine`: Precise on, or an LLM of its own) while any
 * environment's engine does not declare `castSwap.shotList`; and "Style the
 * role pictures" On (`styleRefsNeedsEngine`; Off, its default, needs nothing)
 * while any environment's engine does not declare `castSwap.styleRefs`. The
 * shot list's speech (decided 2026-11-18: any style's `speech` "who" or
 * "words"; "off" is never stored) is held first, 422 `platform_unsupported`,
 * while any environment's platform does not claim `shotListSpeech` (an older
 * platform refuses the key and drops the engine's whole entry when it reads
 * the shared row), then 409 while any environment's engine does not declare
 * `castSwap.shotListSpeech`. A shot list shown the clip by Gemini 4 Hydrogen
 * (decided 2026-11-18, `shotListOnlyClipModelSet`) is held the same way, 422
 * while any environment's platform lacks that claim (an older platform's save
 * schema refuses the model, and with it every save of the shared row). Both
 * holds are on presence: while the setting saved holds the value. Each save writes an
 * `admin_actions` row (`update_nodaro_motion_steps`, before and after). A
 * save that turns an engine's Precise shot list on re-checks that engine's
 * saved Precise prompt overrides on a large run (as the masking save does for
 * the face mesh): 422 `prompt_parts_invalid` when they no longer fit.
 *
 * Defaults and check ask this environment's engine (`POST
 * /v1/cast-swap/steps`, internal only, as the admin through `engineRequest`)
 * with the engine's public id, whatever form the admin sent: the current one
 * once the engine lists it in `castSwap.engines`, else the one before
 * (`publicEngineIdForLoadedEngine`). An engine the package knows by no id
 * (one it does not run) is never asked: 503 `engine_unavailable`
 * (`nodaro-motion-engine-package-gate.ts`). The
 * default texts live in the engine and are only relayed here, never kept. An
 * engine that does not declare `castSwap.steps` is never asked: defaults
 * answers null, check the platform's problems alone; the engine's 404 reads
 * the same. The check never forwards `clipBody` to an engine that does not
 * declare `castSwap.clipBodySheet`, nor `shotList` to one that does not
 * declare `castSwap.shotList`, nor `styleRefs` to one that does not declare
 * `castSwap.styleRefs`, nor a shot list style's `speech` to one that does not
 * declare `castSwap.shotListSpeech` (the platform still checks them all). Any other
 * refusal, or an answer outside the contract, is 502
 * `engine_error` with a fixed sentence (never the engine's words).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  CAST_SWAP_ENGINE_IDS_ACCEPTED,
  CAST_SWAP_ENGINE_OF_NODARO_MOTION,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  nodaroMotionEngineFrom,
  type NodaroMotionEngine,
} from "@nodaro/shared/models"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import {
  castSwapStepsSaveSchema,
  clipBodyNeedsEngine,
  shotListNeedsEngine,
  shotListSpeechSet,
  styleRefsNeedsEngine,
  stepsThatNeedTheEngine,
  loadedEngineTakesClipBodySheet,
  loadedEngineTakesShotList,
  loadedEngineTakesShotListSpeech,
  loadedEngineTakesSteps,
  loadedEngineTakesStyleRefs,
  stepsProblems,
  type CastSwapStepsProblem,
} from "../../lib/cast-swap-steps.js"
import { NODARO_MOTION_STEPS_KEY, nodaroMotionStepsSaveSchema, withoutEmptySteps, type NodaroMotionSteps } from "../../lib/nodaro-motion-steps.js"
import { readNodaroMotionSteps, saveNodaroMotionSteps } from "../../lib/nodaro-motion-steps-store.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import {
  cannotTakeClipBodyMessage,
  cannotTakeShotListMessage,
  cannotTakeShotListSpeechMessage,
  cannotTakeStepsMessage,
  cannotTakeStyleRefsMessage,
  environmentsThatCannotTakeClipBody,
  environmentsThatCannotTakeShotList,
  environmentsThatCannotTakeShotListSpeech,
  environmentsThatCannotTakeSteps,
  environmentsThatCannotTakeStyleRefs,
  platformHoldOfShotListModels,
  platformHoldOfShotListSpeech,
} from "../lib/nodaro-motion-steps-gate.js"
import { engineRequest, isRec, parseJson } from "../lib/trends/run-helpers.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { loadedEngineHasPromptParts } from "../lib/cast-swap-prompt-parts.js"
import { directRunPromptPartsInvalid, directRunPromptProblems, type DirectRunPromptProblem } from "../lib/nodaro-motion-prompt-check.js"
import { readNodaroMotionPromptParts } from "../../lib/nodaro-motion-prompt-parts-store.js"
import { readNodaroMotionMotion } from "../../lib/nodaro-motion-motion-store.js"
import { readNodaroMotionMasking } from "../../lib/nodaro-motion-masking-store.js"
import type { CastSwapSteps } from "../../lib/cast-swap-steps.js"
import { publicEngineIdForLoadedEngine } from "../../lib/cast-swap-engines.js"
import { enginePackageUnavailable, loadedPackageKnowsEngine } from "../lib/nodaro-motion-engine-package-gate.js"

/** Whether an engine's steps turn its Precise shot list on (its marker in the Precise prompt). */
const preciseShotListOn = (s: CastSwapSteps | undefined): boolean => s?.shotList?.precise?.mode === "on"
import { defineNodaroMotionSettingsSection, sendRefusal } from "../lib/nodaro-motion-settings-section.js"
import { audit } from "./admin-trends-lifecycle.js"
import type { NodaroMotionAdminEngine } from "./admin-nodaro-motion.js"

/** Every save of this deployment-wide setting is filed under this fixed id (its own, beside the other Video Remake settings'). */
export const NODARO_MOTION_STEPS_AUDIT_TARGET = "00000000-0000-4000-8000-00000000a0f6"

/** The engine's steps route (internal only). */
const ENGINE_STEPS_ROUTE = "/v1/cast-swap/steps"

/** The path every problem is named under (the editors' `steps` object). */
const STEPS_PATH = "steps"

const putBody = z.strictObject({ steps: z.unknown() })
const engineId = z.enum(CAST_SWAP_ENGINE_IDS_ACCEPTED)
const defaultsQuery = z.object({ engine: engineId })
const checkBody = z.strictObject({ engine: engineId, steps: z.unknown() })

/** The engine's own problems, as its route answers them (paths inside `steps`). */
const engineProblemsSchema = z.array(z.object({ path: z.string(), code: z.string(), message: z.string() }))

export interface NodaroMotionStepsView {
  /** null = never saved: every direct run is today's. An engine left out runs as today. */
  steps: NodaroMotionSteps | null
  updatedAt: string | null
  engines: NodaroMotionAdminEngine[]
}

async function view(): Promise<NodaroMotionStepsView> {
  const { steps, updatedAt } = await readNodaroMotionSteps()
  return {
    steps,
    updatedAt,
    engines: NODARO_MOTION_ENGINES.map((id) => ({ id, name: NODARO_MOTION_ENGINE_NAMES[id], internal: CAST_SWAP_ENGINE_OF_NODARO_MOTION[id] })),
  }
}

function badRequest(reply: FastifyReply, error: z.ZodError) {
  return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(error) } })
}

/** 400 naming each problem of the setting, in `formatZodError`'s message style. */
function stepsRefused(reply: FastifyReply, problems: CastSwapStepsProblem[]) {
  const first = problems[0]
  const head = first ? `${first.path}: ${first.message}` : "Invalid steps"
  const message = problems.length > 1 ? `${head} (+${problems.length - 1} more)` : head
  return reply.status(400).send({ error: { code: "validation_error", message, issues: problems } })
}

function engineError(reply: FastifyReply) {
  return reply.status(502).send({ error: { code: "engine_error", message: "Video Remake answered unexpectedly." } })
}

/**
 * Ask this environment's engine. `absent` = never asked (no `castSwap.steps`)
 * or the route is not there (404); `failed` = any other refusal or an answer
 * that is not an object (bare or under `data`).
 */
async function askEngine(
  app: FastifyInstance,
  req: FastifyRequest,
  body: { engine: NodaroMotionEngine; steps?: unknown },
): Promise<{ kind: "answer"; answer: Record<string, unknown> } | { kind: "absent" } | { kind: "failed" } | { kind: "unknown-engine" }> {
  if (!loadedEngineTakesSteps()) return { kind: "absent" }
  // The engine's route takes a public id: the one this engine knows (an engine that does not list the current ids takes the one before).
  const engine = publicEngineIdForLoadedEngine(body.engine)
  // An engine this package knows by no id: never asked (it would answer its default engine's steps under that name).
  if (engine === undefined) return { kind: "unknown-engine" }
  const res = await engineRequest(app, req, ENGINE_STEPS_ROUTE, { ...body, engine })
  if (res.statusCode === 404) return { kind: "absent" }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    req.log.warn({ status: res.statusCode }, "cast-swap steps: the engine refused")
    return { kind: "failed" }
  }
  const raw = parseJson(res.body)
  const answer = isRec(raw) && isRec(raw.data) ? raw.data : raw
  return isRec(answer) ? { kind: "answer", answer } : { kind: "failed" }
}

/** The platform's problems, then the engine's not already among them (same path and code), each under `steps`. */
function mergedProblems(platform: CastSwapStepsProblem[], fromEngine: CastSwapStepsProblem[]): CastSwapStepsProblem[] {
  const seen = new Set(platform.map((p) => `${p.path}\u0000${p.code}`))
  const out = [...platform]
  for (const p of fromEngine) {
    const path = [STEPS_PATH, p.path].filter(Boolean).join(".")
    const key = `${path}\u0000${p.code}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ path, code: p.code, message: p.message })
  }
  return out
}

/**
 * The setting as this environment's engine may be shown it: no `clipBody` unless it declares
 * `castSwap.clipBodySheet`, no `shotList` unless it declares `castSwap.shotList`, no `styleRefs`
 * unless it declares `castSwap.styleRefs`, and no shot list style's `speech` unless it declares
 * `castSwap.shotListSpeech` (the rest of that style kept).
 */
function forLoadedEngine(steps: unknown): unknown {
  if (!isRec(steps)) return steps
  const dropClipBody = Object.hasOwn(steps, "clipBody") && !loadedEngineTakesClipBodySheet()
  const dropShotList = Object.hasOwn(steps, "shotList") && !loadedEngineTakesShotList()
  const dropStyleRefs = Object.hasOwn(steps, "styleRefs") && !loadedEngineTakesStyleRefs()
  const dropSpeech = !dropShotList && isRec(steps.shotList) && !loadedEngineTakesShotListSpeech()
  if (!dropClipBody && !dropShotList && !dropStyleRefs && !dropSpeech) return steps
  const rest: Record<string, unknown> = { ...steps }
  if (dropClipBody) delete rest.clipBody
  if (dropShotList) delete rest.shotList
  if (dropStyleRefs) delete rest.styleRefs
  if (dropSpeech) rest.shotList = withoutSpeechKeys(steps.shotList as Record<string, unknown>)
  return rest
}

/** A shot list as sent unchecked: each style object without its `speech` and `speechMouth` keys (anything else as it is). */
function withoutSpeechKeys(shotList: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(shotList).map(([style, step]) => {
      if (!isRec(step) || (!Object.hasOwn(step, "speech") && !Object.hasOwn(step, "speechMouth"))) return [style, step]
      const { speech: _speech, speechMouth: _mouth, ...kept } = step
      return [style, kept]
    }),
  )
}

/**
 * The setting as a stored settings set holds it (admin-nodaro-motion-settings-sets.ts): empty entries left out. Its
 * body is the PUT's envelope around the save's own schema (the PUT parses the two apart to name each problem).
 */
export const NODARO_MOTION_STEPS_SECTION = defineNodaroMotionSettingsSection({
  key: "steps",
  path: "/v1/admin/video-remake/steps",
  label: "Preparation steps",
  body: z.strictObject({ steps: nodaroMotionStepsSaveSchema }),
  prepare: (body) => ({ value: { steps: withoutEmptySteps(body.steps) } }),
  engineRefusal: async ({ steps }) => {
    // Anything set is saved only once every environment's engine takes steps (the row is shared by every environment).
    // "Body from the clip" Off is safe everywhere and needs nothing.
    const needing = Object.values(steps).map((entry) => stepsThatNeedTheEngine(entry))
    if (needing.some((entry) => entry !== undefined)) {
      const environments = await listEngineEnvironments()
      // The shot list's speech is held first while any environment's PLATFORM does not take it (decided 2026-11-18):
      // an older platform refuses the key, and with it the engine's whole entry, when it reads this shared row.
      const held = platformHoldOfShotListSpeech(Object.values(steps), environments) ?? platformHoldOfShotListModels(Object.values(steps), environments)
      if (held) return { status: 422, error: held }
      const envs = environmentsThatCannotTakeSteps(environments)
      if (envs.length > 0) {
        return { status: 409, error: { code: "engine_unsupported", message: cannotTakeStepsMessage(envs), envs } }
      }
      // "Body from the clip" On with a prompt of its own likewise, once any engine's entry sets it.
      if (needing.some((entry) => clipBodyNeedsEngine(entry?.clipBody))) {
        const lacking = environmentsThatCannotTakeClipBody(environments)
        if (lacking.length > 0) {
          return { status: 409, error: { code: "engine_unsupported", message: cannotTakeClipBodyMessage(lacking), envs: lacking } }
        }
      }
      // The shot list away from its defaults likewise.
      if (needing.some((entry) => shotListNeedsEngine(entry?.shotList))) {
        const lacking = environmentsThatCannotTakeShotList(environments)
        if (lacking.length > 0) {
          return { status: 409, error: { code: "engine_unsupported", message: cannotTakeShotListMessage(lacking), envs: lacking } }
        }
      }
      // The shot list's speech likewise, once any engine's entry asks for it ("off" is never stored).
      if (needing.some((entry) => shotListSpeechSet(entry?.shotList))) {
        const lacking = environmentsThatCannotTakeShotListSpeech(environments)
        if (lacking.length > 0) {
          return { status: 409, error: { code: "engine_unsupported", message: cannotTakeShotListSpeechMessage(lacking), envs: lacking } }
        }
      }
      // "Style the role pictures" On likewise (Off is its default everywhere).
      if (needing.some((entry) => styleRefsNeedsEngine(entry?.styleRefs))) {
        const lacking = environmentsThatCannotTakeStyleRefs(environments)
        if (lacking.length > 0) {
          return { status: 409, error: { code: "engine_unsupported", message: cannotTakeStyleRefsMessage(lacking), envs: lacking } }
        }
      }
    }
    return null
  },
  readLive: async () => {
    const { steps } = await readNodaroMotionSteps()
    return steps === null ? null : { steps }
  },
})

export function registerNodaroMotionStepsRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-remake/steps", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the Video Remake steps")
    }
  })

  app.put("/v1/admin/video-remake/steps", { preHandler: requireAdmin }, async (req, reply) => {
    const envelope = putBody.safeParse(req.body)
    if (!envelope.success) return badRequest(reply, envelope.error)
    const parsed = nodaroMotionStepsSaveSchema.safeParse(envelope.data.steps)
    if (!parsed.success) return stepsRefused(reply, stepsProblems(parsed.error, STEPS_PATH))
    try {
      const prepared = NODARO_MOTION_STEPS_SECTION.prepare({ steps: parsed.data })
      if ("refusal" in prepared) return sendRefusal(reply, prepared.refusal)
      const { steps } = prepared.value
      const refusal = await NODARO_MOTION_STEPS_SECTION.engineRefusal!(prepared.value, null)
      if (refusal) return sendRefusal(reply, refusal)
      const before = (await readNodaroMotionSteps()).steps
      // An engine whose Precise shot list turns on adds the list to its Precise runs' prompt: the saved Precise
      // prompt overrides are checked again on a large run (the masking save's rule), refused when they no longer fit.
      const listOn = loadedEngineTakesShotList() && loadedEngineHasPromptParts()
        ? NODARO_MOTION_ENGINES.filter((engine) => preciseShotListOn(steps[engine]) && !preciseShotListOn(before?.[engine]))
        : []
      if (listOn.length > 0) {
        const saved = (await readNodaroMotionPromptParts()).promptParts
        // An engine this package does not run is never asked (it would check its default engine's prompt): its list
        // turning on with a saved Precise prompt cannot be checked here, so the save is refused.
        const unchecked = listOn.find((engine) => saved?.[engine]?.precise !== undefined && !loadedPackageKnowsEngine(engine))
        if (unchecked) return sendRefusal(reply, enginePackageUnavailable(unchecked))
        const motion = (await readNodaroMotionMotion()).motion
        const masking = (await readNodaroMotionMasking()).masking
        const problems: DirectRunPromptProblem[] = []
        for (const engine of listOn) {
          const texts = saved?.[engine]?.precise
          if (!texts) continue
          const found = await directRunPromptProblems(app, req, reply, engine, "precise", texts, motion?.[engine], masking?.[engine], steps[engine])
          if (!found) return reply
          problems.push(...found)
        }
        if (problems.length > 0) {
          return directRunPromptPartsInvalid(
            reply,
            problems,
            `With the Precise shot list on, the saved Video Remake prompt no longer fits: ${problems[0]!.message} Shorten or reset the prompt overrides first.`,
          )
        }
      }
      await saveNodaroMotionSteps(steps, req.userId!)
      await audit(req, "update_nodaro_motion_steps", "app_setting", NODARO_MOTION_STEPS_AUDIT_TARGET, {
        key: NODARO_MOTION_STEPS_KEY,
        before,
        after: steps,
      })
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to save the Video Remake steps")
    }
  })

  app.get("/v1/admin/video-remake/steps/defaults", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = defaultsQuery.safeParse(req.query)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const engine = nodaroMotionEngineFrom(parsed.data.engine)!
      const asked = await askEngine(app, req, { engine })
      if (asked.kind === "unknown-engine") return sendRefusal(reply, enginePackageUnavailable(engine))
      if (asked.kind === "failed") return engineError(reply)
      return { data: asked.kind === "answer" ? asked.answer : null }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the Video Remake step defaults")
    }
  })

  app.post("/v1/admin/video-remake/steps/check", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = checkBody.safeParse(req.body)
    if (!parsed.success) return badRequest(reply, parsed.error)
    try {
      const { steps } = parsed.data
      const own = castSwapStepsSaveSchema.safeParse(steps)
      const platform = own.success ? [] : stepsProblems(own.error, STEPS_PATH)
      const engine = nodaroMotionEngineFrom(parsed.data.engine)!
      const asked = await askEngine(app, req, { engine, steps: forLoadedEngine(steps) })
      if (asked.kind === "unknown-engine") return sendRefusal(reply, enginePackageUnavailable(engine))
      if (asked.kind === "failed") return engineError(reply)
      let fromEngine: CastSwapStepsProblem[] = []
      if (asked.kind === "answer") {
        const problems = engineProblemsSchema.safeParse(asked.answer.problems)
        if (!problems.success) return engineError(reply)
        fromEngine = problems.data
      }
      return { data: { problems: mergedProblems(platform, fromEngine) } }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to check the Video Remake steps")
    }
  })
}
