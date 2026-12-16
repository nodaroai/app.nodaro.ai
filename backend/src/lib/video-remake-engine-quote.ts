/**
 * Video Remake's engines as NAMED choices of `POST /v1/video-to-video`.
 *
 * A request to that route whose `provider` is one of Video Remake's public
 * engine ids (`"nodaro-prism"`, `"nodaro-pulse"`, `"nodaro-wave"`) or one of
 * its per-run choice ids (the shared `VIDEO_REMAKE_CHOICES`: the Flash choices,
 * `"nodaro-wave-prime"`) starts nothing there: it is
 * answered with Video Remake's own quote for the same clip and instruction,
 * and with the request to send to `POST /v1/video-remake` to run it. This
 * file holds what that answer is made of: which ids are such a choice, the
 * run Video Remake would make of the request, the estimate asked of the
 * engine's own route, and the two shapes the quote is answered in (the run
 * route's and `POST /v1/quote`'s).
 *
 * The ids are the ROUTE's own accepted values. They are not Video to Video
 * models: not in `VIDEO_TO_VIDEO_NODE_PROVIDERS`, not in the node's menu, and
 * a workflow node cannot run on one (`assertNoVideoRemakeEngineOnNode`).
 *
 * Core reaches the engine as every other caller inside the platform does: an
 * internal request to its estimate route, as the user. Nothing of the engine
 * is imported.
 */
import type { FastifyRequest } from "fastify"
import { WORKSPACE_HEADER_LOWER } from "@nodaro/shared/organizations"
import {
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  NODARO_MOTION_ENGINES,
  castSwapEngineFrom,
  castSwapEngineOfRun,
  nodaroMotionEngineOfChoice,
  videoRemakeFlashEngineFrom,
  type VideoRemakeChoiceId,
  type VideoRemakeFlashEngine,
  nodaroMotionEngineName,
  nodaroMotionEngineOf,
  type CastSwapEngine,
  type NodaroMotionEngine,
  videoRemakeChoiceFrom,
  // The shared row of a choice id; this file's own `videoRemakeProviderChoiceOf` reads a `provider`.
  videoRemakeChoiceOf as videoRemakeChoiceRowOf,
} from "@nodaro/shared/models"
import { config } from "./config.js"
import { callerGrantOf, withJobSubmissionContext } from "./job-submission-context.js"
import { motionRouteOf, motionRoutePeople, neutralBreakdown, privacyCreditsOf, withStepFolded, type VideoRemakeMotionRoute } from "./nodaro-motion-quote.js"
import { CAST_SWAP_PREFIX, VIDEO_REMAKE_PREFIX } from "./video-remake-paths.js"
import { deliveredSizeOfQuote, type VideoRemakeDeliveredSize } from "./video-remake-delivered-resolution.js"

/** The engine's estimate route, in the spelling every engine version serves. */
export const VIDEO_REMAKE_ESTIMATE_ROUTE = `${CAST_SWAP_PREFIX}/estimate`

/** The route a quoted run is sent to. */
export const VIDEO_REMAKE_RUN_ROUTE = VIDEO_REMAKE_PREFIX

/**
 * The Video Remake engine `provider` names, by its current public id only. An
 * earlier public id or an internal one is not a choice of this route: it is
 * left for the route's own refusal of an unknown model.
 */
export function videoRemakeEngineOf(provider: unknown): NodaroMotionEngine | undefined {
  return NODARO_MOTION_ENGINES.find((engine) => engine === provider)
}

/** A Video Remake choice `provider` names: an engine, or a per-run choice beside its engine (a row of `VIDEO_REMAKE_CHOICES`). */
export interface VideoRemakeProviderChoice {
  /** The engine whose run it is. */
  readonly engine: NodaroMotionEngine
  /** The per-run choice named, when one is, as written (`"nodaro-prism-flash"`, `"nodaro-pulse-flash"`, `"nodaro-wave-prime"`). */
  readonly choice?: VideoRemakeChoiceId
  /** The same choice when it is a Flash one (decided 2026-11-22): it keeps its own offer and refusal (409 `flash_not_offered`). */
  readonly flash?: VideoRemakeFlashEngine
}

/**
 * The Video Remake choice `provider` names, by its current public id: an engine (`videoRemakeEngineOf`), or any id
 * of the shared choices table (`videoRemakeChoiceFrom`), never a hand-written list. Whether it is offered here is
 * the route's to say, before anything is asked: a Flash choice by its own offer (409 `flash_not_offered`), every
 * other id where the deployment offers it (`offeredVideoRemakeEngines` / `offeredVideoRemakeChoices`, 503
 * `engine_unavailable`), as the run route refuses it (middleware/nodaro-motion-engine.ts).
 *
 * Named apart from `@nodaro/shared`'s `videoRemakeChoiceOf` (a choice id's row), which this is not.
 */
export function videoRemakeProviderChoiceOf(provider: unknown): VideoRemakeProviderChoice | undefined {
  const choice = videoRemakeChoiceFrom(provider)
  if (choice) {
    const flash = videoRemakeFlashEngineFrom(choice)
    return { engine: nodaroMotionEngineOfChoice(choice), choice, ...(flash ? { flash } : {}) }
  }
  const engine = videoRemakeEngineOf(provider)
  return engine ? { engine } : undefined
}

/** The name people read for a choice: the per-run choice's, else the engine's. */
export function videoRemakeChoiceName(choice: VideoRemakeProviderChoice): string {
  return choice.choice ? videoRemakeChoiceRowOf(choice.choice).name : nodaroMotionEngineName(castSwapEngineFrom(choice.engine)!)
}

/** The fields of a Video to Video request Video Remake reads: the clip, the instruction and its own two levers. */
export interface VideoRemakeInstruction {
  readonly videoUrl: string
  readonly prompt: string
  /** The size delivered where the engine delivers resolutions (lib/video-remake-delivered-resolution.ts), else the engine's size. */
  readonly resolution?: VideoRemakeDeliveredSize
  readonly draft?: boolean
}

/** The `POST /v1/video-remake` body that runs a quoted request: the clip, the instruction, no role. */
export interface VideoRemakeInstructionRun {
  videoUrl: string
  roles: []
  postPrompt: string
  /** The engine, or the per-run choice named. */
  engine: NodaroMotionEngine | VideoRemakeChoiceId
  resolution?: VideoRemakeDeliveredSize
  draft?: boolean
  /** The quote's motion-route decision (`motionRoute.token`), when it has one: the run is made as it was quoted. */
  motionRoute?: { token: string }
}

/**
 * The run Video Remake makes of a Video to Video request: the clip, the
 * prompt as its `postPrompt`, no role, the engine, and `resolution` / `draft`
 * when named. Built field by field: nothing else of the request reaches it.
 */
export function videoRemakeRunOf(engine: NodaroMotionEngine | VideoRemakeChoiceId, input: VideoRemakeInstruction): VideoRemakeInstructionRun {
  return {
    videoUrl: input.videoUrl,
    roles: [],
    postPrompt: input.prompt,
    engine,
    ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
    ...(input.draft !== undefined ? { draft: input.draft } : {}),
  }
}

/** Video Remake's quote, as people read it: the neutral key names, the engine by its public id and its name. */
export interface VideoRemakeEngineQuote {
  /** The engine quoted, or the per-run choice. */
  engine: NodaroMotionEngine | VideoRemakeChoiceId
  engineName: string
  /** What the run holds when it starts. */
  totalCredits: number
  /** What the run is expected to be charged, when the engine says. */
  expectedCredits?: number
  breakdown: Record<string, number>
  /** Charged only if a refused clip is retried; in neither total. */
  privacyCredits?: number
  settlesLower: boolean
  /**
   * The size the run would deliver, as the engine answers it (lib/video-remake-delivered-resolution.ts
   * `deliveredSizeOfQuote`: an engine that still answers the earlier fields has its delivered size read from
   * them). How the engine makes the size is never named: none of the earlier fields is answered.
   */
  resolution?: VideoRemakeDeliveredSize
  /**
   * Why the price is higher, as the engine answers it: only for an instruction that asks a person in the clip to
   * move, look or feel differently, made with each person kept by their own face (`people` of them). Absent otherwise.
   */
  motionRoute?: VideoRemakeMotionRoute
}

/** The engine's estimate answer (bare, or under `data`) as a quote; undefined when it is not one. */
export function videoRemakeEngineQuoteOf(answer: unknown, asked: NodaroMotionEngine | VideoRemakeChoiceId): VideoRemakeEngineQuote | undefined {
  const outer = isRec(answer) ? answer : undefined
  const quote = outer && isRec(outer.data) ? outer.data : outer
  if (!quote || typeof quote.totalCredits !== "number" || !Number.isFinite(quote.totalCredits)) return undefined
  // A per-run choice (Flash, Prime): as the engine answers it, else as it was asked for.
  const choice = videoRemakeChoiceFrom(quote.engine) ?? videoRemakeChoiceFrom(asked)
  // The engine it priced: its own answer when it names one, else the one asked for.
  const priced: CastSwapEngine = castSwapEngineOfRun(quote.engine) ?? castSwapEngineOfRun(asked) ?? CAST_SWAP_ENGINE_WHEN_OMITTED
  const privacyCredits = privacyCreditsOf(quote)
  const delivered = deliveredSizeOfQuote(quote)
  const motionRoute = motionRouteOf(quote)
  return {
    engine: choice ?? nodaroMotionEngineOf(priced),
    engineName: choice ? videoRemakeChoiceRowOf(choice).name : nodaroMotionEngineName(priced),
    totalCredits: quote.totalCredits,
    ...(typeof quote.expectedCredits === "number" && Number.isFinite(quote.expectedCredits) ? { expectedCredits: quote.expectedCredits } : {}),
    // An engine that still prices the step on a line of its own has it in the engine's line (never named).
    breakdown: withStepFolded(neutralBreakdown(quote.breakdown)),
    ...(privacyCredits !== undefined ? { privacyCredits } : {}),
    settlesLower: quote.settlesLower === true,
    ...(delivered !== undefined ? { resolution: delivered } : {}),
    ...(motionRoute !== undefined ? { motionRoute } : {}),
  }
}

/** What `POST /v1/video-to-video` answers for a Video Remake engine: the quote and the request that runs it. No job. */
export interface VideoRemakeQuoteAnswer {
  /** Always true: nothing was started and nothing is held. */
  quoteOnly: true
  message: string
  videoRemake: {
    quote: VideoRemakeEngineQuote
    run: { method: "POST"; path: typeof VIDEO_REMAKE_RUN_ROUTE; body: VideoRemakeInstructionRun }
  }
}

export function videoRemakeQuoteAnswer(quote: VideoRemakeEngineQuote, asked: VideoRemakeInstructionRun): VideoRemakeQuoteAnswer {
  // A quote made the motion-change way: the run carries its decision, so it is made as quoted.
  const token = quote.motionRoute?.token
  const run: VideoRemakeInstructionRun = token !== undefined ? { ...asked, motionRoute: { token } } : asked
  return {
    quoteOnly: true,
    message: `${quote.engineName} is a Video Remake engine: this is its price quote, and nothing was started. To run it, send videoRemake.run.body to POST ${VIDEO_REMAKE_RUN_ROUTE}.`,
    videoRemake: { quote, run: { method: "POST", path: VIDEO_REMAKE_RUN_ROUTE, body: run } },
  }
}

/** The same quote in the shape `POST /v1/quote` answers for a node: the hold, the expected charge and what to know. */
export function videoRemakeNodeQuote(quote: VideoRemakeEngineQuote): {
  identifier: string
  reserve: number
  expected?: number
  adjustments: { code: string; message: string; credits?: number }[]
  warnings: { code: string; message: string }[]
} {
  const expected = quote.expectedCredits
  return {
    identifier: quote.engine,
    reserve: quote.totalCredits,
    ...(expected !== undefined && expected !== quote.totalCredits ? { expected: Math.min(expected, quote.totalCredits) } : {}),
    adjustments: [],
    warnings: [
      {
        code: "quote_only_provider",
        message: `${quote.engineName} is a Video Remake engine: POST /v1/video-to-video answers this quote and starts nothing. The run is POST ${VIDEO_REMAKE_RUN_ROUTE}.`,
      },
      ...(quote.settlesLower
        ? [{ code: "settles_to_actual", message: "The video's length is left to the model: the run is charged for what it delivers and the rest of the hold is released." }]
        : []),
      ...(quote.privacyCredits !== undefined && quote.privacyCredits > 0
        ? [{
            code: "refused_clip_retry",
            message: `If the video model refuses the clip the run is retried once, for ${quote.privacyCredits} more credits charged only then. They are in neither figure, and a run needs the balance for both.`,
          }]
        : []),
      // Why the price is higher, where the engine routed the run (the quote's `motionRoute`).
      ...(quote.motionRoute
        ? [{ code: "motion_route", message: `Priced for a motion change: ${motionRoutePeople(quote.motionRoute)} is kept by their own face.` }]
        : []),
    ],
  }
}

/**
 * Video Remake's estimate for `run`, asked of the engine's own route as the
 * request's user: an internal request carrying the user, the workspace, the
 * caller's grant and, for a web caller on the free pool, that flag. The
 * payload is `run` with the engine by its internal id (the one every engine
 * version takes) and nothing else. Nothing is held or created by it.
 */
export function requestVideoRemakeEstimate(
  req: FastifyRequest,
  run: VideoRemakeInstructionRun,
  opts: { webFreeMode?: boolean } = {},
): Promise<{ statusCode: number; body: string }> {
  const userId = req.userId!
  const grant = callerGrantOf(req)
  // A per-run choice as it is written (the engine hook admits it only where offered); an engine by its internal id.
  // Never without one: a run with no engine would be quoted as the package's default engine.
  const engine = videoRemakeChoiceFrom(run.engine) ?? castSwapEngineFrom(run.engine)
  if (engine === undefined) throw new Error(`Not a Video Remake engine or choice: ${String(run.engine)}`)
  const payload = { ...run, engine }
  return withJobSubmissionContext(
    { userId, method: "POST", url: VIDEO_REMAKE_ESTIMATE_ROUTE, ...(grant !== undefined ? { grant } : {}) },
    () =>
      req.server.inject({
        method: "POST",
        url: VIDEO_REMAKE_ESTIMATE_ROUTE,
        headers: {
          "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET,
          "x-internal-user-id": userId,
          ...(req.workspaceId ? { [WORKSPACE_HEADER_LOWER]: req.workspaceId } : {}),
          ...(opts.webFreeMode ? { "x-web-free-mode": "true" } : {}),
          "content-type": "application/json",
        },
        payload,
      }),
  )
}

/**
 * A workflow node's refusal of a Video Remake engine as its model: a Video to
 * Video node runs the node's own models only. Thrown with the code
 * `provider_not_supported` before anything is built for the node.
 */
export function assertNoVideoRemakeEngineOnNode(provider: unknown, nodeLabel: string): void {
  // Every choice too (Nodaro Prism Flash, Nodaro Pulse Flash, Nodaro Wave Prime): a node runs none of Video Remake's.
  const choice = videoRemakeProviderChoiceOf(provider)
  if (!choice) return
  const err = new Error(
    `provider_not_supported: node "${nodeLabel}" cannot run on ${choice.choice ?? choice.engine}. ${videoRemakeChoiceName(choice)} is a Video Remake engine, run through POST ${VIDEO_REMAKE_RUN_ROUTE}; a Video to Video node takes its own models only.`,
  ) as Error & { code?: string }
  err.code = "provider_not_supported"
  throw err
}

function isRec(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v)
}
