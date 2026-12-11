/**
 * Provider egress seam.
 *
 * Every outbound provider HTTP call flows through `providerFetch`. With NO
 * decorator registered it is byte-identical to a bare `fetch` — that is
 * mainline's behavior. A registered `EgressDecorator` (e.g. an external
 * metering/proxy adapter, built in that deployment's own repo) may add
 * request headers via `decorate(call)` and inspect the response via
 * `observe(call, res)`; `observe` may mark an error message user-safe, which
 * `createSanitizedError` then passes through verbatim instead of sanitizing.
 *
 * `modelKey` is OUR key (MODEL_CATALOG / KIE model key), never the provider's
 * model id, and it is a REQUIRED field of `EgressCall` — money is per-call and
 * never ambient. Identity (userId) is the one thing that DOES ride ambiently,
 * via the job-cancellation AsyncLocalStorage (see `getJobUserId`), because a
 * decorator that needs it reads it there rather than threading a param through
 * every provider method.
 *
 * Concurrency lanes: a billing call (`modelKey !== null`) runs through
 * `withConcurrencySlot` (lib/concurrency-lanes/slot.ts), which takes a slot of
 * its lane according to the hold it runs under — none under a job's leaf slot,
 * a front slot under a coordinator, the request's slot inside a request, and
 * none (counted as ungated) under no hold at all. A poll or status read
 * (`modelKey: null`) never takes one. The SDK clients (Replicate, fal) send
 * every call with `modelKey: null` and say which of their calls create work
 * (`createsWork`), so those take a slot here too.
 *
 * Network failures (decided 2026-12-10: send again only when it is safe): a
 * request that fails in the network never leaves here as Node's raw
 * `TypeError("fetch failed")`. It is a `ProviderTransportError`, whose message
 * a person can read and which says whether the request provably never left
 * (no connection was made) or may have reached the provider (a reset, a
 * timeout after the connect). A request that never left is sent again here,
 * twice at most, when its body can be sent again and, when the request has a
 * time limit of its own (`providerDeadline`), only while one more connect fits
 * inside it. A call that starts paid work (`EgressCall.startsPaidWork`; when a
 * call does not say, any method but a read or a delete) that may have reached
 * the provider is never sent again here, and its error carries the
 * `mayHaveStartedWork` mark: the worker ends the job on it when the job holds
 * nothing to resume from (no saved task, no checkpoint), so BullMQ does not
 * run the send a second time. A provider SDK sends a request again by itself
 * (Replicate after any thrown error, with the same `init`; fal after a network
 * failure it finds on the `cause` chain, with a new `init`): such a send
 * reaches the SDK with no `cause` chain, and a second try with the same `init`
 * is answered with the first one's error (`egressSdkFetch`). A read is
 * idempotent: it keeps its retries, and the pollers keep polling through short
 * drops (`poll-read.ts`). A successful call is untouched.
 */
import { withConcurrencySlot } from "../lib/concurrency-lanes/slot.js"
import type { LeafLane } from "../lib/concurrency-lanes/leaf-lanes.js"
import { ProviderTransportError, callCreatesWork, deadlineOf, noteProviderAnswer, providerTransportErrorOf } from "./transport-error.js"
import { DrainAbortError, isWorkerDraining } from "../lib/worker-drain.js"
import { sleep } from "../lib/sleep.js"

/** The request as it is actually leaving us — after every per-model remap. */
export interface EgressCall {
  /** Coarse provider family: "kie" | "elevenlabs" | "replicate" | "fal" | "heygen" | "beeble" | "nodaro" | … */
  provider: string
  /** Stable operation label, e.g. "jobs.createTask" | "veo.generate" | "tts". */
  operation: string
  /** OUR Nodaro key (MODEL_CATALOG / KIE_MODELS), NOT the provider's id. `null` for non-billing calls (polls, audit). */
  modelKey: string | null
  /** The body actually being sent (post-resolutionMap/extraParams/duration-snap). */
  body: unknown
  /**
   * Whether this call starts paid work at the provider (a generation, a task,
   * a saved resource). A network failure of such a call after it may have
   * reached the provider is never sent again. Absent: any method but a read or
   * a delete is taken to (`callCreatesWork`); a POST that starts nothing paid
   * (an upload, a lookup) says `false`, and keeps the retries it always had.
   */
  startsPaidWork?: boolean
  /** Billing dimensions the wire body implies: resolution, audio, videoInput,
   *  durationLabel, duration, characters, … Booleans are allowed (audio /
   *  videoInput are two-state cost levers). */
  dimensions: Record<string, string | number | boolean | undefined>
}

/** The two billing-bearing fields a client entry point threads to a call site. */
export interface EgressMeta {
  modelKey: string | null
  dimensions?: Record<string, string | number | boolean | undefined>
}

export interface EgressObservation {
  status: number
  headers: Headers
  /** Parsed JSON body, when the response was JSON; otherwise undefined. */
  body?: unknown
}

export interface EgressDecorator {
  /** Return request headers to merge, or null for none. */
  decorate(call: EgressCall): { headers?: Record<string, string> } | null
  /** Observe the response; may mark a message user-safe. Best-effort — may not throw meaningfully. */
  observe?(call: EgressCall, res: EgressObservation): { userSafeMessage?: string } | void
}

// A single replaceable slot. One adapter per deployment; register at composition root.
let decorator: EgressDecorator | null = null
export function setEgressDecorator(d: EgressDecorator | null): void {
  decorator = d
}
export function getEgressDecorator(): EgressDecorator | null {
  return decorator
}
export function clearEgressDecorator(): void {
  decorator = null
}

// Per-Response user-safe mark. Keyed by the Response instance (each call gets
// its own), so it is race-free and never mutates the Response.
const userSafeMarks = new WeakMap<Response, string>()
export function readUserSafeMessage(res: Response): string | null {
  const m = userSafeMarks.get(res)
  return m && m.trim() ? m : null
}

/**
 * The lane a provider call counts in. `local` (in-house compute) never leaves
 * through the egress, and no LLM text call does either: the LLM router's lanes
 * use their own clients and take their `llm` slot in the router. So every
 * egress call is a `provider` call; a hand-kept list of LLM vendors here would
 * only drift. An LLM call that one day leaves through the egress states its
 * lane here, from the call itself.
 */
export function laneForEgress(_call: Pick<EgressCall, "provider">): Exclude<LeafLane, "local"> {
  return "provider"
}

// ---------------------------------------------------------------------------
// Network failures (the typed error lives in ./transport-error.ts)
// ---------------------------------------------------------------------------

export {
  PROVIDER_READ_DROPPED_MESSAGE,
  PROVIDER_SEND_DROPPED_MESSAGE,
  PROVIDER_UNREACHABLE_MESSAGE,
  ProviderTransportError,
  callCreatesWork,
  isProviderTransportError,
  providerDeadline,
  providerTransportErrorOf,
  readProviderAnswer,
} from "./transport-error.js"

/**
 * The pauses before each re-send of a request that never left (2 re-sends,
 * ~2.5 s): long enough to ride out a DNS blip or a connection refused during a
 * restart, short enough that a real outage still fails the call.
 */
const NEVER_DELIVERED_RESEND_DELAYS_MS: readonly number[] = [500, 2_000]

/**
 * The time one more send needs before its connect can fail by itself: undici's
 * connect timeout (10 s, the global dispatcher's default) and a second of
 * margin. A re-send that would start with less of the request's own time limit
 * left is not started, so the limit never cuts a re-send in the middle of its
 * connect — a request that never connected then still ends as one that never
 * left, not as a timeout that may have reached the provider.
 */
const RESEND_ROOM_MS = 11_000

/** A request body that can be sent a second time (a stream is read once). */
function bodyResendable(body: RequestInit["body"]): boolean {
  return (
    body === undefined ||
    body === null ||
    typeof body === "string" ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    body instanceof URLSearchParams ||
    body instanceof Blob ||
    body instanceof FormData
  )
}

/**
 * `fetch`, with its network failures typed. A request that never left is sent
 * again (when its body can be); anything else is thrown as a
 * `ProviderTransportError`, or as itself when it is not a network failure.
 */
async function fetchClassified(call: EgressCall, url: string, init: RequestInit, createsWork: boolean): Promise<Response> {
  const deadlineAt = deadlineOf(init.signal)
  for (let attempt = 0; ; attempt++) {
    try {
      // Noted, so a body read later is typed by this send's own rule (`readProviderBody`).
      return noteProviderAnswer(await fetch(url, init), { call, createsWork })
    } catch (err) {
      const failure = providerTransportErrorOf(call, err, createsWork)
      if (!failure) throw err
      const delay = NEVER_DELIVERED_RESEND_DELAYS_MS[attempt]
      const canResend =
        failure.neverDelivered &&
        delay !== undefined &&
        bodyResendable(init.body) &&
        !init.signal?.aborted
      if (!canResend) {
        console.warn(
          `[egress] ${failure.transportDetails}${failure.mayHaveStartedWork ? " — may have reached the provider, not sent again" : ""}`,
        )
        throw failure
      }
      // A dying container does not spend its drain window here. A call that
      // starts work hands its job back (nothing was sent, so the successor
      // sends it once); a read fails as it is, and its poll loop reads again.
      if (isWorkerDraining()) {
        if (createsWork) throw new DrainAbortError()
        throw failure
      }
      if (deadlineAt !== undefined && deadlineAt - Date.now() < delay + RESEND_ROOM_MS) {
        console.warn(`[egress] ${failure.transportDetails} — not sent again: the request's time limit leaves no room for another connect`)
        throw failure
      }
      console.warn(`[egress] ${failure.transportDetails} — sending again (${attempt + 1}/${NEVER_DELIVERED_RESEND_DELAYS_MS.length}) in ${delay}ms`)
      try {
        await sleep(delay, init.signal ?? undefined)
      } catch {
        // The caller's own deadline ran out in the pause: the request still never left.
        throw failure
      }
    }
  }
}

/**
 * A `fetch`-shaped adapter for provider SDKs (Replicate, fal) that own their
 * transport. The SDK boundary does not expose OUR modelKey or the parsed body,
 * so those are null/undefined — identity (via the ALS-reading decorator) and
 * observation still apply. `operation` is derived from the request URL path.
 *
 * `createsWork(method, url)` names the calls that take a concurrency slot like
 * a billing call (a prediction, a queue submit); every other call (status,
 * result, uploads) takes none. `startsPaidWork(method, url)` names the calls
 * whose network failure after they may have reached the provider is final
 * (`EgressCall.startsPaidWork`); absent, the `createsWork` calls are, and
 * without either, any method but a read or a delete. Every other call keeps
 * the SDK's own retries.
 */
export function egressSdkFetch(
  provider: string,
  opts: {
    createsWork?: (method: string, url: string) => boolean
    startsPaidWork?: (method: string, url: string) => boolean
  } = {},
): (input: Request | string | URL, init?: RequestInit) => Promise<Response> {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    let path = url
    try {
      path = new URL(url).pathname
    } catch {
      /* leave the raw url as the operation suffix */
    }
    const call: EgressCall = { provider, operation: `${provider}${path}`, modelKey: null, body: undefined, dimensions: {} }
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase()
    const paidWorkRule = opts.startsPaidWork ?? opts.createsWork
    const startsPaidWork = paidWorkRule ? paidWorkRule(method, url) : callCreatesWork(method)
    // An SDK may send a request again after a thrown error. Replicate's
    // transport retries every one, POST included, with the same `init`: a
    // second try of a send that may have reached the provider is answered with
    // the first one's error. fal's builds a new `init` for each try, and
    // retries only a failure whose `cause` chain carries a network code: the
    // error it gets has no chain at all.
    const prior = init && startsPaidWork ? ambiguousSdkSends.get(init) : undefined
    if (prior) return Promise.reject(prior)
    const sent = opts.createsWork?.(method, url)
      ? withConcurrencySlot({ lane: laneForEgress(call), provider, jobType: call.operation, model: null }, () => sendEgress(call, url, init ?? {}, startsPaidWork))
      : sendEgress(call, url, init ?? {}, startsPaidWork)
    return sent.catch((err: unknown) => {
      if (!(err instanceof ProviderTransportError) || !err.mayHaveStartedWork) throw err
      const answer = err.withoutCause()
      if (init) ambiguousSdkSends.set(init, answer)
      throw answer
    })
  }
}

/** SDK requests (by their `init`) whose send may have reached the provider: never sent again. */
const ambiguousSdkSends = new WeakMap<RequestInit, ProviderTransportError>()

// Deliberately NOT `async`: both branches already return a promise, and an
// async wrapper around them would add microtask turns to every provider call —
// including the lane-free poll path, which must cost exactly what a bare
// sendEgress costs (nothing lane-related may delay a call).
export function providerFetch(
  call: EgressCall,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const createsWork = call.startsPaidWork ?? callCreatesWork(init.method)
  // A poll or status read (no billing model) never takes a concurrency slot.
  if (call.modelKey === null) return sendEgress(call, url, init, createsWork)
  return withConcurrencySlot(
    { lane: laneForEgress(call), provider: call.provider, jobType: call.operation, model: call.modelKey },
    () => sendEgress(call, url, init, createsWork),
  )
}

async function sendEgress(call: EgressCall, url: string, init: RequestInit, createsWork: boolean): Promise<Response> {
  const dec = decorator
  // Inert default: no decorator ⇒ exactly a fetch (no headers, no clone); a
  // network failure is typed (`fetchClassified`).
  if (!dec) return fetchClassified(call, url, init, createsWork)

  const extra = dec.decorate(call)
  let outgoing = init
  if (extra?.headers) {
    const headers = new Headers(init.headers)
    for (const [k, v] of Object.entries(extra.headers)) headers.set(k, v)
    outgoing = { ...init, headers }
  }

  const res = await fetchClassified(call, url, outgoing, createsWork)

  if (dec.observe) {
    // Best-effort + observe-only: an observer failure must never break the
    // provider call, and the response the caller receives is unchanged.
    try {
      let body: unknown
      const ct = res.headers.get("content-type") ?? ""
      // Only tee JSON — never clone a large binary body (audio/video).
      if (ct.includes("json")) {
        try {
          body = await res.clone().json()
        } catch {
          /* malformed JSON error body — leave body undefined */
        }
      }
      const out = dec.observe(call, { status: res.status, headers: res.headers, body })
      if (out && typeof out.userSafeMessage === "string" && out.userSafeMessage.trim()) {
        userSafeMarks.set(res, out.userSafeMessage)
      }
    } catch (err) {
      console.error(`[egress] observe threw for ${call.provider}/${call.operation}`, err)
    }
  }

  return res
}
