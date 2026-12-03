/**
 * An image job's routing decision (docs/design/alternate-routes.md, "Images"):
 * made once — at admission for a route-priced run, right after the hold for a
 * platform-priced one — stored on the job as `input_data.__imageRoute`, and
 * obeyed by the send (lib/image-route.ts). Never decided again.
 *
 * Signed like the video decision (lib/video-route-decision.ts), with a key of
 * its own derived from the deployment's internal secret: an HMAC over the job
 * id and every field. A stamp is honoured only when it verifies for the job
 * it sits on, in the environment that wrote it; a value that reached
 * `input_data` any other way is no decision at all. A `__` key: server-only,
 * dropped from every job read and stripped from every caller's body.
 */
import { createHash, createHmac } from "node:crypto"
import { config } from "./config.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { constantTimeEqualStr } from "./constant-time.js"
import { PLATFORM_ROUTE_MAX_WAIT_SEC } from "./video-route-decision.js"

export const IMAGE_ROUTE_STAMP_KEY = "__imageRoute"

/** Where the price comes from: the route's quote ("route"), or the default path's own ("platform"). */
export type ImageRoutePriceMode = "route" | "platform"

export interface ImageRouteStamp {
  readonly route: "alternate"
  readonly routeId: string
  /** The model the decision was made for (the send names the same one, or does not take the route). */
  readonly model: string
  readonly priceMode: ImageRoutePriceMode
  /** The platform price id the job was held under. */
  readonly priceId: string
  /** The key of the priced request's inputs ({@link imageRouteRequestKey}). */
  readonly requestKey: string
  /** The route's quote at the decision (USD; 0 when it gave none for a platform-priced run). */
  readonly quotedUsd: number
  /** The base credits the charge is built on: the quote's ("route"), or the default hold's ("platform"). */
  readonly baseCredits: number
  /** The credits held for the job ("route": the quote marked up), so a replayed reservation holds the same. */
  readonly heldCredits: number
  readonly decidedAt: string
  /** The environment that decided (`getRuntimeEnv()`): environments share one job database. */
  readonly env: string
  /**
   * How long a platform-priced run waits for the route to have room (whole
   * seconds, from the first start it refused or the first task it ended
   * busy), starting the send again meanwhile; then the job fails, refunded,
   * with the "try again later" sentence (lib/image-route.ts). At most
   * `PLATFORM_ROUTE_MAX_WAIT_SEC`, as for video. Absent: no wait.
   */
  readonly waitSec?: number
}

export type SignedImageRouteStamp = ImageRouteStamp & { readonly sig: string }

/** The job inputs a routed image's price and request depend on: what the request key covers. */
const PRICED_INPUT_KEYS = [
  "provider", "model", "resolution", "aspectRatio", "quality", "outputFormat", "background",
  "imageUrl", "baseImageUrl", "referenceImageUrls", "maskUrl", "imageSetCount",
] as const

/**
 * A key of the job inputs a routed image depends on (a SHA-256 over them, in
 * a fixed order). The send recomputes it and refuses a decision whose inputs
 * changed since it was made.
 */
export function imageRouteRequestKey(input: Readonly<Record<string, unknown>> | null | undefined): string {
  const values = PRICED_INPUT_KEYS.map((k) => (input?.[k] === undefined ? null : input[k]))
  return createHash("sha256").update(JSON.stringify(values)).digest("base64url")
}

function stampKey(): Buffer {
  return createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update("image-route-stamp/v1").digest()
}

function signatureOf(jobId: string, s: ImageRouteStamp): string {
  const payload = JSON.stringify([
    jobId, s.route, s.routeId, s.model, s.priceMode, s.priceId, s.requestKey, s.quotedUsd, s.baseCredits, s.heldCredits, s.decidedAt, s.env,
    // Signed only when present, so a stamp written before it existed keeps its exact signature.
    ...(s.waitSec !== undefined ? ["wait", s.waitSec] : []),
  ])
  return createHmac("sha256", stampKey()).update(payload).digest("base64url")
}

/** A wait a stamp may keep: whole seconds, positive, never past the bound. */
function isWaitSec(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= PLATFORM_ROUTE_MAX_WAIT_SEC
}

/** The signed stamp to store on job `jobId`. */
export function imageRouteStamp(
  jobId: string,
  args: Omit<ImageRouteStamp, "route" | "decidedAt" | "env"> & { now?: Date },
): SignedImageRouteStamp {
  const { now, ...fields } = args
  const stamp: ImageRouteStamp = {
    route: "alternate",
    routeId: fields.routeId,
    model: fields.model,
    priceMode: fields.priceMode,
    priceId: fields.priceId,
    requestKey: fields.requestKey,
    quotedUsd: fields.quotedUsd,
    baseCredits: fields.baseCredits,
    heldCredits: fields.heldCredits,
    decidedAt: (now ?? new Date()).toISOString(),
    env: getRuntimeEnv(),
    ...(isWaitSec(fields.waitSec) ? { waitSec: fields.waitSec } : {}),
  }
  return { ...stamp, sig: signatureOf(jobId, stamp) }
}

function finiteNonNeg(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0
}

/** Whether `input_data` carries any image routing decision at all (verified or not). */
export function carriesImageRouteStamp(inputData: unknown): boolean {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[IMAGE_ROUTE_STAMP_KEY]
  return raw !== undefined && raw !== null
}

/**
 * Whether the job carries a decision another environment made (environments
 * share one job database): that environment's processes own its run and its
 * recovery.
 */
export function foreignImageRouteStamp(inputData: unknown): boolean {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[IMAGE_ROUTE_STAMP_KEY] as Record<string, unknown> | undefined
  return typeof raw?.env === "string" && raw.env !== getRuntimeEnv()
}

/**
 * The job's decision, when it verifies for `jobId` and was made in THIS
 * environment; else undefined (with an alert for a stamp that does not
 * verify, since only this server writes one).
 */
export function imageRouteStampOf(inputData: unknown, jobId: string): ImageRouteStamp | undefined {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[IMAGE_ROUTE_STAMP_KEY]
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  if (r.route !== "alternate" || typeof r.sig !== "string") return undefined
  if (typeof r.routeId !== "string" || !r.routeId || typeof r.model !== "string" || typeof r.priceId !== "string") return undefined
  if (r.priceMode !== "route" && r.priceMode !== "platform") return undefined
  if (typeof r.requestKey !== "string" || typeof r.decidedAt !== "string" || typeof r.env !== "string") return undefined
  if (!finiteNonNeg(r.quotedUsd) || !finiteNonNeg(r.baseCredits) || !finiteNonNeg(r.heldCredits)) return undefined
  const stamp: ImageRouteStamp = {
    route: "alternate",
    routeId: r.routeId,
    model: r.model,
    priceMode: r.priceMode,
    priceId: r.priceId,
    requestKey: r.requestKey,
    quotedUsd: r.quotedUsd,
    baseCredits: r.baseCredits,
    heldCredits: r.heldCredits,
    decidedAt: r.decidedAt,
    env: r.env,
    ...(isWaitSec(r.waitSec) ? { waitSec: r.waitSec } : {}),
  }
  // A wait no host writes is no decision (never read as no wait).
  if (r.waitSec !== undefined && !isWaitSec(r.waitSec)) return undefined
  if (!constantTimeEqualStr(r.sig, signatureOf(jobId, stamp))) {
    console.error(`[ALERT] job ${jobId}: input_data carries an image route decision the server did not sign; ignored.`)
    return undefined
  }
  if (stamp.env !== getRuntimeEnv()) return undefined
  return stamp
}
