/**
 * "Which route will this request take?" — the ONE decision for a routable
 * video model (docs/design/alternate-routes.md, "Routing per model"). Made
 * once, at admission (before credits are held), stored on the job as
 * `input_data.__videoRoute`, and obeyed by the run: never decided again, so
 * an admin change affects only new jobs.
 *
 * `decideVideoRoute` is pure: the admin's policy, what this process's route
 * service can do (`RouteView`), and the request. No I/O here; the stored
 * decision is signed with a key derived from the deployment's internal secret.
 */
import { createHash, createHmac } from "node:crypto"
import { config } from "./config.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { constantTimeEqualStr } from "./constant-time.js"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "./private-plugins/types.js"
import type { RouteTaskTypeSwitches } from "@nodaro/render-rules"
import { isRoutableVideoModel, videoRouteChoiceFor, type VideoRoutePolicy } from "./video-route-policy.js"

/** What a process's route service can do, as the decision reads it. */
export interface RouteView {
  /** The service speaks the second version of the contract (`prices` is a function). */
  readonly v2: boolean
  /** Whether the route knows `model` at all. Never throws. */
  capable(model: string): boolean
  /** The plugin's `accepts`, made safe: a throw reads as "not mine". */
  accepts(req: PluginAlternateRouteRequest): { routeId: string } | null
  /** The plugin's reason code for a refusal (`explain`), made safe: null when it has none. */
  explain?(req: PluginAlternateRouteRequest): string | null
}

export type VideoRouteDefaultReason =
  /** The policy keeps this model (or service) on the default route — the shipped state. */
  | "setting"
  /** Not a model a route can be chosen for. */
  | "not-routable"

export type VideoRouteRefusalReason =
  /** This process has no route service. */
  | "no-route"
  /** The route service predates per-model routing. */
  | "route-v1"
  /** The route does not know the model. */
  | "not-capable"
  /** The route's `accepts` declined this request. */
  | "not-accepted"

export type VideoRouteDecision =
  | {
      readonly route: "default"
      readonly why: VideoRouteDefaultReason
    }
  | {
      readonly route: "refused"
      readonly why: VideoRouteRefusalReason
      /** For "not-accepted": the reason code (the route's `explain`, or the host's own), when known. */
      readonly detail?: string
    }
  | { readonly route: "alternate"; readonly routeId: string; readonly service: string }

export interface VideoRouteAsk {
  readonly model: string
  readonly service: string
  /** The request as it is known at admission; `service` and `kind` set. */
  readonly request: PluginAlternateRouteRequest
  /**
   * This environment's switches of the route's switchable task types
   * (`routeTaskTypeSwitchesHere`, lib/video-route-task-type-switches.ts), read
   * by the caller: this decision is pure. Absent: every switch off, the answer
   * from before the switch existed.
   */
  readonly switches?: RouteTaskTypeSwitches
}

/**
 * The decision. The policy is read first, so with the model on "default" the
 * route service is never consulted (an older plugin's `accepts` is never
 * reached from a lane it did not know).
 */
export function decideVideoRoute(
  policy: VideoRoutePolicy | null | undefined,
  view: RouteView | null,
  ask: VideoRouteAsk,
): VideoRouteDecision {
  if (!isRoutableVideoModel(ask.model)) return { route: "default", why: "not-routable" }
  if (videoRouteChoiceFor(policy, ask.model, ask.service, ask.request.referenceTaskType, ask.switches) !== "alternate") return { route: "default", why: "setting" }
  if (!view) return { route: "refused", why: "no-route" }
  if (!view.v2) return { route: "refused", why: "route-v1" }
  if (!view.capable(ask.model)) return { route: "refused", why: "not-capable" }
  const asked = { ...ask.request, service: ask.service, kind: ask.request.kind ?? "generate" }
  const accepted = view.accepts(asked)
  const routeId = accepted?.routeId
  if (typeof routeId !== "string" || routeId.length === 0) {
    const detail = view.explain?.(asked) ?? null
    return detail ? { route: "refused", why: "not-accepted", detail } : { route: "refused", why: "not-accepted" }
  }
  return { route: "alternate", routeId, service: ask.service }
}

/** Whether a price id names `model` (the bare id, or a composite of it). */
function priceIdNamesModel(id: string, model: string): boolean {
  return id === model || id.startsWith(`${model}:`)
}

/**
 * The plugin's `accepts`, made safe: a throw reads as "not mine" and writes a
 * line. `mayLog` (a price lookup's, which asks once per id of a batch): asked
 * before the line is written, so one broken route writes one line a lookup.
 */
export function guardedAccepts(service: PluginAlternateRoutesService, mayLog: () => boolean = () => true): RouteView["accepts"] {
  return (req) => {
    try {
      return service.accepts(req) ?? null
    } catch (err) {
      if (mayLog()) console.warn(`[video-route] accepts threw; the selected route is unavailable: ${err instanceof Error ? err.message : String(err)}`)
      return null
    }
  }
}

/**
 * The view of a plugin's route service. V2 is the presence of `prices`.
 * `capable` falls back to "a model `prices()` names" when the plugin has no
 * `capable`. Every call into the plugin is guarded: a throw is a "no".
 */
export function routeViewOf(
  service: PluginAlternateRoutesService | undefined,
  prices: Readonly<Record<string, number>> | null,
  /** The model a price id prices (an extend's or a finalize's id names its model differently); default: the id's model prefix. */
  modelOf?: (priceId: string) => string | undefined,
): RouteView | null {
  if (!service) return null
  const v2 = typeof service.prices === "function"
  return {
    v2,
    capable: (model) => {
      try {
        if (typeof service.capable === "function") return service.capable(model) === true
        return prices !== null && Object.keys(prices).some((id) => (modelOf ? modelOf(id) === model : priceIdNamesModel(id, model)))
      } catch {
        return false
      }
    },
    accepts: guardedAccepts(service),
    explain: (req) => {
      try {
        const code = typeof service.explain === "function" ? service.explain(req) : null
        // A stable kebab-case code only: anything else is not recorded.
        return typeof code === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(code) && code.length <= 60 ? code : null
      } catch {
        return null
      }
    },
  }
}

/**
 * The service a job belongs to, as the policy names it: the parent job's
 * type for a plugin's child job (cast-swap, generate-video-pro, ugc, …), else
 * the job's own type (the platform lane).
 */
export function videoRouteServiceOf(job: { jobType: string; parentJobType?: string | null }): string {
  return job.parentJobType && job.parentJobType.length > 0 ? job.parentJobType : job.jobType
}

// ── The stored decision ──

/**
 * The job's stored decision on `input_data`. A `__` key: server-only — dropped
 * from every job a read returns (`redactPrivateJobData`, lib/public-job-data.ts,
 * which every job route, MCP tool, webhook and SSE serializer goes through) and
 * stripped from every caller's body before a route reads it
 * (middleware/server-only-body-keys.ts).
 *
 * It is SIGNED for its job and for the request it priced: an HMAC (a key
 * derived from the deployment's internal secret) over the job id, the price
 * id, a key of the priced request's inputs ({@link videoRouteRequestKey}) and
 * every field. A stamp is honoured only when its signature verifies for the
 * job it sits on, so a value that reached `input_data` any other way — a
 * workflow node's data, an import, a copy onto another job by a retry — is no
 * decision at all: that job is admitted afresh (decided, priced, held).
 */
export const VIDEO_ROUTE_STAMP_KEY = "__videoRoute"

export interface VideoRouteStamp {
  readonly route: "alternate"
  readonly routeId: string
  readonly service: string
  readonly model: string
  readonly decidedAt: string
  /** The environment that admitted the job (`getRuntimeEnv()`): staging and production share one database, and each counts only its own. */
  readonly env: string
  /** The platform price id the job was held under. */
  readonly priceId: string
  /** The key of the priced request's inputs ({@link videoRouteRequestKey}): the run checks its inputs still match. */
  readonly requestKey: string
  /** The route's quote at admission (USD before any factor, and its billed seconds): what settlement compares with. */
  readonly quotedUsd: number
  readonly quotedSec: number
  /** The correction factor the hold was multiplied by. */
  readonly factor: number
  /** The factor's key (video-route-policy.ts `priceFactorKey`). */
  readonly factorKey: string
  /** The measured lengths of the request's reference clips the quote was made on. */
  readonly referenceVideoDurationsSec?: readonly number[]
  /** The output length the quote was made on. */
  readonly outputSec?: number
  /** A draft finalize: the route's own task reference of the draft (without `alt:`). */
  readonly draftRouteTaskRef?: string
  /**
   * "platform": the run goes to the route while the person is held and charged
   * exactly what the default provider's run of the same request costs them;
   * the route's bill is a cost of ours only. Absent: priced on the route (its
   * quote held, its verified bill charged).
   */
  readonly priceMode?: "platform"
  /**
   * How long a platform-priced run waits for the route to have room (whole
   * seconds, from the first start it refused or the first task it ended
   * busy), starting the send again meanwhile; then the job fails, refunded,
   * with the "try again later" sentence (lib/alternate-route.ts). Absent: the
   * route's usual retries.
   */
  readonly waitSec?: number
}

/** The longest a platform-priced run waits for its route to have room (`waitSec`). */
export const PLATFORM_ROUTE_MAX_WAIT_SEC = 30 * 60

/** A wait the route asked for, in minutes, as the whole seconds a stamp keeps; undefined for none (not a positive number). */
export function platformRouteWaitSec(waitMinutes: unknown): number | undefined {
  if (typeof waitMinutes !== "number" || !Number.isFinite(waitMinutes) || waitMinutes <= 0) return undefined
  return Math.max(1, Math.min(PLATFORM_ROUTE_MAX_WAIT_SEC, Math.round(waitMinutes * 60)))
}

/** The stamp as stored: its fields and their signature. */
export type SignedVideoRouteStamp = VideoRouteStamp & { readonly sig: string }

/** The job inputs a routed price depends on: what the request key covers. */
const PRICED_INPUT_KEYS = [
  "provider", "duration", "resolution", "aspectRatio", "referenceTaskType", "draft", "generateAudio", "sound", "outputFormat",
  "imageUrl", "sourceImageUrl", "endFrameUrl", "videoUrl", "audioUrl",
  "referenceImageUrls", "referenceVideoUrls", "referenceVideoUrl", "referenceAudioUrls", "refVideoDurationsSec",
  "taskId", "kieTaskId", "sourceJobId", "draftOutputSec", "draftRefVideoDurationsSec",
] as const

/**
 * A key of the job inputs a routed price depends on (a SHA-256 over them, in
 * a fixed order). Admission stores it with the decision; the run recomputes
 * it from the job's inputs and refuses a decision whose inputs changed since
 * (an edited job would otherwise run against a hold priced for other inputs).
 */
export function videoRouteRequestKey(input: Readonly<Record<string, unknown>> | null | undefined): string {
  const values = PRICED_INPUT_KEYS.map((k) => (input?.[k] === undefined ? null : input[k]))
  return createHash("sha256").update(JSON.stringify(values)).digest("base64url")
}

function stampKey(): Buffer {
  return createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update("video-route-stamp/v1").digest()
}

function signatureOf(jobId: string, s: VideoRouteStamp): string {
  const payload = JSON.stringify([
    jobId, s.route, s.routeId, s.service, s.model, s.decidedAt, s.env, s.priceId, s.requestKey, s.quotedUsd, s.quotedSec, s.factor, s.factorKey,
    s.referenceVideoDurationsSec ?? null, s.outputSec ?? null, s.draftRouteTaskRef ?? null,
    // Signed only when present, so a stamp written before it existed keeps its exact signature.
    ...(s.priceMode ? [s.priceMode] : []),
    ...(s.waitSec !== undefined ? ["wait", s.waitSec] : []),
  ])
  return createHmac("sha256", stampKey()).update(payload).digest("base64url")
}

/** The signed stamp to store on job `jobId` for an "alternate" decision. */
export function videoRouteStamp(
  jobId: string,
  decision: Extract<VideoRouteDecision, { route: "alternate" }>,
  args: {
    model: string
    priceId: string
    requestKey: string
    quotedUsd: number
    quotedSec: number
    factor: number
    factorKey: string
    referenceVideoDurationsSec?: readonly number[]
    outputSec?: number
    draftRouteTaskRef?: string
    priceMode?: "platform"
    waitSec?: number
    now?: Date
  },
): SignedVideoRouteStamp {
  const stamp: VideoRouteStamp = {
    route: "alternate",
    routeId: decision.routeId,
    service: decision.service,
    model: args.model,
    decidedAt: (args.now ?? new Date()).toISOString(),
    env: getRuntimeEnv(),
    priceId: args.priceId,
    requestKey: args.requestKey,
    quotedUsd: args.quotedUsd,
    quotedSec: args.quotedSec,
    factor: args.factor,
    factorKey: args.factorKey,
    ...(args.referenceVideoDurationsSec && args.referenceVideoDurationsSec.length > 0 ? { referenceVideoDurationsSec: [...args.referenceVideoDurationsSec] } : {}),
    ...(args.outputSec !== undefined ? { outputSec: args.outputSec } : {}),
    ...(args.draftRouteTaskRef ? { draftRouteTaskRef: args.draftRouteTaskRef } : {}),
    ...(args.priceMode ? { priceMode: args.priceMode } : {}),
    ...(isWaitSec(args.waitSec) ? { waitSec: args.waitSec } : {}),
  }
  return { ...stamp, sig: signatureOf(jobId, stamp) }
}

const finiteNonNeg = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0
const isWaitSec = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= PLATFORM_ROUTE_MAX_WAIT_SEC

/**
 * Job `jobId`'s stored "alternate" decision, or undefined: no stamp, a
 * malformed one, or one whose signature does not verify for THIS job (never
 * written by the admission for it). Undefined = the job runs as the platform
 * always ran it.
 */
export function foreignVideoRouteStamp(inputData: unknown): boolean {
  const stamp = (inputData as Record<string, unknown> | null)?.[VIDEO_ROUTE_STAMP_KEY] as Record<string, unknown> | undefined
  return typeof stamp?.env === "string" && stamp.env !== getRuntimeEnv()
}

export function videoRouteStampOf(inputData: unknown, jobId: string): VideoRouteStamp | undefined {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[VIDEO_ROUTE_STAMP_KEY]
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  if (r.route !== "alternate" || typeof r.sig !== "string") return undefined
  if (typeof r.routeId !== "string" || !r.routeId || typeof r.service !== "string" || typeof r.model !== "string" || typeof r.decidedAt !== "string") return undefined
  if (typeof r.priceId !== "string" || typeof r.requestKey !== "string" || typeof r.env !== "string") return undefined
  if (!finiteNonNeg(r.quotedUsd) || !finiteNonNeg(r.quotedSec) || !finiteNonNeg(r.factor) || typeof r.factorKey !== "string") return undefined
  // A price mode this host does not know is no decision it can honour.
  if (r.priceMode !== undefined && r.priceMode !== "platform") return undefined
  const stamp: VideoRouteStamp = {
    route: "alternate",
    routeId: r.routeId,
    service: r.service,
    model: r.model,
    decidedAt: r.decidedAt,
    env: r.env,
    priceId: r.priceId,
    requestKey: r.requestKey,
    quotedUsd: r.quotedUsd,
    quotedSec: r.quotedSec,
    factor: r.factor,
    factorKey: r.factorKey,
    ...(Array.isArray(r.referenceVideoDurationsSec) && r.referenceVideoDurationsSec.every(finiteNonNeg) ? { referenceVideoDurationsSec: r.referenceVideoDurationsSec as number[] } : {}),
    ...(finiteNonNeg(r.outputSec) ? { outputSec: r.outputSec } : {}),
    ...(typeof r.draftRouteTaskRef === "string" && r.draftRouteTaskRef ? { draftRouteTaskRef: r.draftRouteTaskRef } : {}),
    ...(r.priceMode === "platform" ? { priceMode: "platform" as const } : {}),
    ...(isWaitSec(r.waitSec) ? { waitSec: r.waitSec } : {}),
  }
  if (!constantTimeEqualStr(r.sig, signatureOf(jobId, stamp))) {
    console.error(`[ALERT] job ${jobId}: input_data carries a video route decision the server did not sign; ignored.`)
    return undefined
  }
  return stamp
}

/**
 * Whether the decision stored on a job (`input_data.__videoRoute`, read raw)
 * is settled by the routed settlement: any decision present, except one that
 * verifies for this job as priced at the platform's own price — that job is
 * held, charged and refunded exactly as a default-provider job. A decision
 * that does not verify here still proves one is there: its settlement reads it.
 */
export function stampSettlesOnRoute(raw: unknown, jobId: string): boolean {
  if (raw === undefined || raw === null) return false
  return videoRouteStampOf({ [VIDEO_ROUTE_STAMP_KEY]: raw }, jobId)?.priceMode !== "platform"
}

// ── A rowless run's decision (a plugin's segments, sent inside their parent) ──

/**
 * What a routed rowless run carries, signed. Two stages:
 *   - "quote" (a run's pricing, before it has a job): its route, model,
 *     service and the charged credits it was priced at — what
 *     `reserveRoutedRun` holds; it can send nothing;
 *   - "run" (bound by `reserveRoutedRun` to the parent job that holds it, its
 *     user and an expiry): the only token a segment is sent with.
 */
export interface RowlessRouteToken {
  readonly routeId: string
  readonly model: string
  readonly service: string
  readonly env: string
  readonly decidedAt: string
  readonly stage?: "quote" | "run"
  /** Charged credits: the run's fee, and fee + every segment (what it holds). */
  readonly feeChargedCredits?: number
  readonly reserveChargedCredits?: number
  /** The price id the run is held under (its fee's). */
  readonly feeId?: string
  /** Keyframes: one anchor image's base credits, and the most anchors the hold covers. */
  readonly anchorUnitBase?: number
  readonly anchorsMax?: number
  /** Maximum non-video add-ons reserved by a planned run. */
  readonly nonVideoChargedCreditsMax?: number
  /** "run" only: the parent job holding the run, its user, and when the token stops sending. */
  readonly parentJobId?: string
  readonly userId?: string
  readonly expiresAt?: string
}

/** How long a bound run token sends segments: a long multi-segment run, with margin. */
export const ROWLESS_RUN_TOKEN_TTL_MS = 48 * 3_600_000

function signRowless(body: RowlessRouteToken): string {
  const json = Buffer.from(JSON.stringify(body)).toString("base64url")
  const sig = createHmac("sha256", stampKey()).update(`rowless:${json}`).digest("base64url")
  return `${json}.${sig}`
}

/**
 * Binds a run's "quote" token to the parent job that now holds it (its user,
 * and an expiry): the token its segments are sent with. Undefined when the
 * quote does not verify.
 */
export function bindRowlessRouteToken(quote: unknown, bind: { parentJobId: string; userId: string; now?: Date }): string | undefined {
  const t = rowlessRouteTokenOf(quote)
  if (!t || (t.stage ?? "quote") !== "quote") return undefined
  const now = bind.now ?? new Date()
  return signRowless({ ...t, stage: "run", parentJobId: bind.parentJobId, userId: bind.userId, expiresAt: new Date(now.getTime() + ROWLESS_RUN_TOKEN_TTL_MS).toISOString() })
}

/** A bound run token's decision when it may send a segment of `parentJobId` now; undefined otherwise. */
export function rowlessRunTokenFor(token: unknown, parentJobId: string | undefined, now = Date.now()): RowlessRouteToken | undefined {
  const t = rowlessRouteTokenOf(token)
  if (!t || t.stage !== "run" || !parentJobId || t.parentJobId !== parentJobId) return undefined
  const expires = Date.parse(t.expiresAt ?? "")
  return Number.isFinite(expires) && expires > now ? t : undefined
}

/** The signed token for a rowless routed run (`PluginRoutedRunPricing.token`). */
export function rowlessRouteToken(t: Pick<RowlessRouteToken, "routeId" | "model" | "service" | "feeChargedCredits" | "reserveChargedCredits" | "feeId" | "anchorUnitBase" | "anchorsMax" | "nonVideoChargedCreditsMax"> & { now?: Date }): string {
  return signRowless({
    routeId: t.routeId,
    model: t.model,
    service: t.service,
    env: getRuntimeEnv(),
    decidedAt: (t.now ?? new Date()).toISOString(),
    stage: "quote",
    ...(t.feeChargedCredits !== undefined ? { feeChargedCredits: t.feeChargedCredits } : {}),
    ...(t.reserveChargedCredits !== undefined ? { reserveChargedCredits: t.reserveChargedCredits } : {}),
    ...(t.nonVideoChargedCreditsMax !== undefined ? { nonVideoChargedCreditsMax: t.nonVideoChargedCreditsMax } : {}),
    ...(t.feeId !== undefined ? { feeId: t.feeId } : {}),
    ...(t.anchorUnitBase !== undefined && t.anchorsMax !== undefined ? { anchorUnitBase: t.anchorUnitBase, anchorsMax: t.anchorsMax } : {}),
  })
}

/**
 * Whether a run token CLAIMS another environment (staging and production share
 * one database): it names an environment other than this one, whatever its
 * signature. The signature is not checked here on purpose: an environment
 * signing with a different secret cannot verify the other's tokens, and would
 * otherwise read one as merely invalid and go on to release or record its
 * reservation. Every caller refuses on true, so a forged claim only refuses.
 * A token that names this environment (or none) and does not verify is not
 * foreign: it is invalid, and refused where it is read.
 */
export function foreignRowlessRouteToken(token: unknown): boolean {
  if (typeof token !== "string") return false
  const [json] = token.split(".")
  if (!json) return false
  try {
    const env = (JSON.parse(Buffer.from(json, "base64url").toString("utf8")) as { env?: unknown } | null)?.env
    return typeof env === "string" && env !== getRuntimeEnv()
  } catch {
    return false
  }
}

/** A token's decision when the server signed it in this environment; undefined otherwise. */
export function rowlessRouteTokenOf(token: unknown): RowlessRouteToken | undefined {
  if (typeof token !== "string") return undefined
  const [json, sig] = token.split(".")
  if (!json || !sig) return undefined
  const want = createHmac("sha256", stampKey()).update(`rowless:${json}`).digest("base64url")
  if (!constantTimeEqualStr(sig, want)) return undefined
  try {
    const t = JSON.parse(Buffer.from(json, "base64url").toString("utf8")) as RowlessRouteToken
    if (typeof t.routeId !== "string" || typeof t.model !== "string" || typeof t.service !== "string" || t.env !== getRuntimeEnv()) return undefined
    return t
  } catch {
    return undefined
  }
}

/** The task id a rowless routed segment is checkpointed under: the route and its task, so a resume can read it. */
export function rowlessRouteTaskId(routeId: string, taskRef: string, segmentKey?: string): string {
  const route = Buffer.from(routeId).toString("base64url")
  // With the segment's key (`alt:r:<route>.<key>:<ref>`), so a resume records its billed cost on the parent under it.
  return segmentKey ? `alt:r:${route}.${Buffer.from(segmentKey).toString("base64url")}:${taskRef}` : `alt:r:${route}:${taskRef}`
}

/** The route and task of a rowless routed segment's checkpointed id, or undefined. */
export function rowlessRouteTaskOf(taskId: unknown): { routeId: string; taskRef: string; segmentKey?: string } | undefined {
  if (typeof taskId !== "string" || !taskId.startsWith("alt:r:")) return undefined
  const rest = taskId.slice("alt:r:".length)
  const i = rest.indexOf(":")
  if (i <= 0) return undefined
  const [routePart, keyPart] = rest.slice(0, i).split(".")
  const routeId = Buffer.from(routePart ?? "", "base64url").toString("utf8")
  const segmentKey = keyPart ? Buffer.from(keyPart, "base64url").toString("utf8") : undefined
  const taskRef = rest.slice(i + 1)
  return routeId && taskRef ? { routeId, taskRef, ...(segmentKey ? { segmentKey } : {}) } : undefined
}
