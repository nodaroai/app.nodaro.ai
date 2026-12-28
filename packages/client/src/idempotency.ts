/**
 * The `Idempotency-Key` the client core gives a `POST` by default.
 *
 * A request can reach the server twice without anyone asking for it: a
 * connection dropped after the server took the request, a proxy that sends it
 * again. Without a key the server cannot tell that from two requests, and
 * starts (and charges) two jobs. So every `POST` gets a key of its own, made
 * once per call: it goes with the call's bytes wherever they are sent again,
 * and two calls, however alike, have two keys and make two jobs.
 *
 * It is the default for every route, so a new resource has it without doing
 * anything; a route that starts nothing ignores it. The exceptions are listed
 * here, each with its reason ({@link KEYLESS_ROUTES}): they read no key, or
 * they already keep a repeat to one job by a key of their own. The platform
 * holds the list to its own routes and fails its build when the two part
 * (`backend/src/__tests__/sdk-idempotent-routes.test.ts`).
 *
 * A repeat is answered with the job the first copy started. On a route that
 * answers with its result itself, the core turns that into the result
 * (`result-routes.ts`).
 *
 * A key the caller gave always wins: in the call's headers, or as the
 * `idempotencyKey` field some request bodies have.
 */
import { NodaroError } from "./errors.js"
import { routeMatcher } from "./route-match.js"

export const IDEMPOTENCY_HEADER = "Idempotency-Key"

/** Why a route is sent without a key: the same words for every route with the same reason. */
export const KEY_NOT_READ =
  "leads to a charge and does not read a key; a key would say that sending the request again is safe, which here it is not"
const OWN_KEY = "the uploads resource decides the key of each of these itself"
const RUN_STEP =
  "a step of a run, told apart by the run and the request's own fields; a key of the request's own would replace that"
const OWN_TOKEN = "takes its own retry token (`clientRequestId`, in the body) and does not read a key"

/** The `POST` routes sent without a key of the SDK's, each with why. */
export const KEYLESS_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  "POST /v1/api/run": KEY_NOT_READ,
  "POST /v1/characters/:id/approve-portrait": KEY_NOT_READ,
  "POST /v1/characters/:id/llm-caption": KEY_NOT_READ,
  "POST /v1/copilot/threads/:id/messages": KEY_NOT_READ,
  "POST /v1/creatures/:id/approve-main-image": KEY_NOT_READ,
  "POST /v1/creatures/:id/llm-caption": KEY_NOT_READ,
  "POST /v1/locations/:id/approve-main-image": KEY_NOT_READ,
  "POST /v1/locations/:id/llm-caption": KEY_NOT_READ,
  "POST /v1/objects/:id/approve-main-image": KEY_NOT_READ,
  "POST /v1/objects/:id/llm-caption": KEY_NOT_READ,
  "POST /v1/pipelines": KEY_NOT_READ,
  "POST /v1/pipelines/**": KEY_NOT_READ,
  "POST /v1/present/:token/run": KEY_NOT_READ,
  "POST /v1/reduce": KEY_NOT_READ,
  "POST /v1/social/scheduled-posts": KEY_NOT_READ,
  "POST /v1/social/scheduled-posts/batch": KEY_NOT_READ,
  "POST /v1/webhooks/:token": KEY_NOT_READ,
  "POST /v1/upload": OWN_KEY,
  "POST /v1/uploads/large/**": OWN_KEY,
  "POST /v1/oauth/**": "a sign-in step: it creates no job, and has no signed-in user to keep a key for",
})

/** The same, for routes the hosted platform's own extensions serve: kept by hand. */
export const HOSTED_KEYLESS_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  "POST /v1/recast/:id/**": RUN_STEP,
  "POST /v1/studio/productions/**": OWN_TOKEN,
})

/**
 * The routes where one request can make several jobs. A server from before
 * November 2026 read a key on such a request as the key of each of its jobs
 * and refused the second, so the SDK's own key goes with several jobs only to
 * a server known to be newer ({@link needsKeyProof}).
 */
export const BATCH_ROUTES: readonly string[] = Object.freeze([
  "POST /v1/generate-character",
  "POST /v1/generate-creature",
  "POST /v1/generate-image",
  "POST /v1/generate-location",
  "POST /v1/generate-object",
  "POST /v1/video-sfx",
])

/** A server that has this route also allows the header across origins, and keys each job of a batch apart. */
export const KEY_PROOF_PATH = "/v1/uploads/limits"
/** The longest a call waits for {@link KEY_PROOF_PATH} before it goes without a key. */
export const KEY_PROOF_WAIT_MS = 5_000
/** How long "no" is kept when the server did not answer the question (it may next time). */
export const KEY_PROOF_RETRY_MS = 30_000

/** The wait before a call is sent again under its key ({@link firstCopyInProgress}). */
export const KEYED_RESEND_WAIT_MS = 2_000

const isKeyless = routeMatcher([...Object.keys(KEYLESS_ROUTES), ...Object.keys(HOSTED_KEYLESS_ROUTES)])
const isBatchRoute = routeMatcher(BATCH_ROUTES)

/** The fields of a JSON object; none for any other value. */
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/**
 * The key the caller gave the request: in its headers, in any letter case, or
 * as the `idempotencyKey` field some request bodies have. An empty string is
 * their choice too (or a field that is no string): it is sent as they gave it.
 */
export function givenKey(body: unknown, headers: Readonly<Record<string, string>> | undefined): string | undefined {
  const header = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === IDEMPOTENCY_HEADER.toLowerCase())
  if (header) return header[1]
  const { idempotencyKey } = fieldsOf(body)
  if (idempotencyKey === undefined) return undefined
  return typeof idempotencyKey === "string" ? idempotencyKey : ""
}

/** Whether the core gives this request a key of its own (when the caller gave none, {@link givenKey}). */
export function takesDefaultKey(method: string, path: string, body: unknown): boolean {
  if (method.toUpperCase() !== "POST") return false
  // No multipart route but the upload's own reads a key.
  if (typeof FormData !== "undefined" && body instanceof FormData) return false
  return !isKeyless(method, path)
}

/** Whether this request makes several jobs. */
function makesSeveralJobs(method: string, path: string, body: unknown): boolean {
  if (!isBatchRoute(method, path)) return false
  const { count, versions, models } = fieldsOf(body)
  return Number(count) > 1 || Number(versions) > 1 || Array.isArray(models)
}

/**
 * Whether a key of the SDK's own may only go to a server known to take it:
 * from a page on another origin (a server that does not allow the header
 * would refuse the preflight, and with it the whole call), or for several
 * jobs at once ({@link BATCH_ROUTES}).
 */
export function needsKeyProof(method: string, path: string, body: unknown, baseUrl: string): boolean {
  return crossOriginPage(baseUrl) || makesSeveralJobs(method, path, body)
}

/**
 * Whether the server's answer to a call sent with the SDK's own key is that
 * another copy of the call is still being taken in. The key was made for this
 * one call, so the other copy is this call too, sent twice on its way: sent
 * again under the same key, it is answered with the first copy's jobs.
 */
export function firstCopyInProgress(err: unknown): boolean {
  return err instanceof NodaroError && (err.code === "batch_in_progress" || err.code === "dedup_race_winner_unresolvable")
}

/** Whether this is a page (it has a `location`) whose API is on another origin. */
export function crossOriginPage(baseUrl: string): boolean {
  const here = (globalThis as { location?: { origin?: unknown } }).location?.origin
  if (typeof here !== "string" || baseUrl === "") return false
  try {
    return new URL(baseUrl).origin !== here
  } catch {
    return false
  }
}

/**
 * A new random key: a UUID where the runtime makes one (`crypto.randomUUID`
 * exists only on secure pages), else 16 random bytes in hex, else (no
 * `crypto` at all) the time and `Math.random`. Never derived from the request:
 * two calls with the same parameters are two jobs.
 */
export function newIdempotencyKey(prefix = "sdk"): string {
  const c = globalThis.crypto as Crypto | undefined
  let id: string | undefined
  try {
    id = c?.randomUUID?.()
  } catch {
    id = undefined
  }
  if (!id && c?.getRandomValues) {
    id = Array.from(c.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, "0")).join("")
  }
  id ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`
  return `${prefix}-${id}`
}

/**
 * `err` with the key it was sent with (`idempotencyKey`, not enumerable, so a
 * logged error does not print it). The caller's own abort reason is theirs
 * and is never changed, nor is a value that cannot hold the property.
 */
export function withKey(err: unknown, key: string, signal: AbortSignal | undefined): unknown {
  if ((typeof err !== "object" && typeof err !== "function") || err === null) return err
  if (signal?.aborted && err === signal.reason) return err
  try {
    Object.defineProperty(err, "idempotencyKey", { value: key, enumerable: false, configurable: true, writable: false })
  } catch {
    // A frozen error keeps its own fields.
  }
  return err
}
