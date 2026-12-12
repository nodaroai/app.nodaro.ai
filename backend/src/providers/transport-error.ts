/**
 * A provider call that failed in the network, typed: what the egress
 * (`egress.ts`) throws instead of Node's raw `TypeError("fetch failed")`, and
 * what a create's body read and the poll helper (`poll-read.ts`) throw.
 *
 * Its own module so that a caller importing it (and the tests that mock the
 * egress) never needs the egress itself. No imports but the shared
 * classifier (`lib/network-errors.ts`).
 */
import {
  describeFetchError,
  isNeverDeliveredTransportError,
  isTimeoutError,
  isTransportError,
  transportCodeOf,
} from "../lib/network-errors.js"

/** The provider call a failure belongs to, as its log lines and its detail name it. */
export interface TransportCall {
  provider: string
  operation: string
}

/** What a person reads when a call that starts work could not connect, after the re-sends. */
export const PROVIDER_UNREACHABLE_MESSAGE =
  "The model's service could not be reached, so this run did not start. Please try again in a moment."
/** What a person reads when a call that starts work may have reached the provider before the connection dropped. */
export const PROVIDER_SEND_DROPPED_MESSAGE =
  "The connection to the model's service dropped while this run was starting, so it was stopped. Please run it again."
/**
 * What a person reads when a call that starts work was answered with a gateway
 * error (502 / 503 / 504): it reached the provider, which may have started the
 * run without saying so.
 */
export const PROVIDER_SEND_UNCONFIRMED_MESSAGE =
  "The model's service did not confirm that this run started, so it was stopped. Please run it again."
/** What a person reads when a read (a status check, a download) dropped. */
export const PROVIDER_READ_DROPPED_MESSAGE =
  "The connection to the model's service dropped. Please try again in a moment."

/**
 * A provider call that failed in the network. Its `message` is the sentence a
 * person reads (no vendor, no host, no code). `transportDetails` is the cause
 * chain's codes and words, for a server log line only (it can name a host or
 * an address, and `jobs.error_detail` is returned to the job's owner);
 * `summary` is the most a stored detail may say. Marked structurally
 * (`providerTransport`), so a reader in `lib/` finds it on a `cause` chain
 * without importing this module.
 */
export class ProviderTransportError extends Error {
  readonly providerTransport = true as const
  readonly provider: string
  readonly operation: string
  /** No connection was made: the provider cannot have seen the request. */
  readonly neverDelivered: boolean
  /** The call starts paid work at the provider (see `EgressCall.startsPaidWork`). */
  readonly createsWork: boolean
  /** The request's own time limit ran out (after it may have been sent), not a dropped connection. */
  readonly timedOut: boolean
  /** The first network code the failure carried, if any. */
  readonly transportCode: string | undefined
  /** Operator detail for a server log line: the provider, the call and the cause chain. Never stored. */
  readonly transportDetails: string
  /** What a stored detail may say of it: no provider, host, address or code. */
  readonly summary: string
  /** What a person reads (the same as `message`). */
  readonly userMessage: string
  /**
   * A call that starts paid work and may have reached the provider: never sent
   * again here, and a second run of the job could start a second paid task.
   * Its own mark (`lib/network-errors.ts :: mayHaveStartedProviderWork`), NOT
   * `deterministic`: the failure says nothing about the job's inputs, and the
   * worker decides from the job's state whether it ends now
   * (`workers/video-worker.ts`).
   */
  readonly mayHaveStartedWork: boolean
  /** `runFailureClassOf`: such a send is "in-provider" (it may still be running there). */
  readonly failureClass: "in-provider" | undefined

  constructor(
    call: TransportCall,
    cause: unknown,
    opts: { createsWork: boolean; timedOut?: boolean; withoutCause?: boolean },
  ) {
    const timedOut = opts.timedOut === true
    const neverDelivered = !timedOut && isNeverDeliveredTransportError(cause)
    const mayHaveStartedWork = opts.createsWork && !neverDelivered
    const userMessage = !opts.createsWork
      ? PROVIDER_READ_DROPPED_MESSAGE
      : neverDelivered
        ? PROVIDER_UNREACHABLE_MESSAGE
        : PROVIDER_SEND_DROPPED_MESSAGE
    // `withoutCause`: the copy handed to a provider SDK's transport. An SDK
    // decides to send a request again by reading network codes down the
    // `cause` chain (fal's `isRetryableNetworkError`), so a send that may have
    // reached the provider reaches it with no chain to read.
    super(userMessage, opts.withoutCause === true ? undefined : { cause })
    this.name = "ProviderTransportError"
    this.provider = call.provider
    this.operation = call.operation
    this.neverDelivered = neverDelivered
    this.createsWork = opts.createsWork
    this.timedOut = timedOut
    this.transportCode = transportCodeOf(cause)
    this.summary = timedOut ? "timed out" : neverDelivered ? "network failure before connecting" : "network failure"
    this.transportDetails = `${call.provider} ${call.operation}: ${this.summary} — ${describeFetchError(cause)}`
    this.userMessage = userMessage
    this.mayHaveStartedWork = mayHaveStartedWork
    this.failureClass = mayHaveStartedWork ? "in-provider" : undefined
    Object.setPrototypeOf(this, new.target.prototype)
  }

  /** The same failure with no `cause` chain, for a provider SDK's transport (see the constructor). */
  withoutCause(): ProviderTransportError {
    return new ProviderTransportError({ provider: this.provider, operation: this.operation }, this.cause, {
      createsWork: this.createsWork,
      timedOut: this.timedOut,
      withoutCause: true,
    })
  }
}

/** True when `err`, or anything on its `cause` chain, is a `ProviderTransportError` (by its mark). */
export function isProviderTransportError(err: unknown): boolean {
  return providerTransportErrorIn(err) !== undefined
}

/** The `ProviderTransportError` on `err`'s cause chain (by its mark), if there is one. */
export function providerTransportErrorIn(err: unknown): ProviderTransportError | undefined {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    if ((cur as { providerTransport?: unknown }).providerTransport === true) return cur as ProviderTransportError
    cur = (cur as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * The detail of a failed send that may be stored, for a caller that wraps it
 * in an error of its own (whose `internalDetails` becomes `jobs.error_detail`,
 * which the job's owner reads): a network failure's `summary` (no provider,
 * host, address or code — the full detail is {@link sendFailureLogOf}'s, for
 * the log), else the error's own message.
 */
export function sendFailureDetailOf(err: unknown): string {
  const transport = providerTransportErrorIn(err)
  if (transport) return transport.summary
  return err instanceof Error ? err.message : String(err)
}

/** The detail of a failed send for a server log line: a network failure's whole cause chain, else the error's message. */
export function sendFailureLogOf(err: unknown): string {
  const transport = providerTransportErrorIn(err)
  if (transport) return transport.transportDetails
  return err instanceof Error ? err.message : String(err)
}

/**
 * Methods that start nothing at the provider: a read, or a delete. Sending one
 * again is safe whatever happened to the first.
 */
const NO_WORK_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS", "DELETE"])

/**
 * Whether a call starts paid work at the provider, when the call does not say
 * (`EgressCall.startsPaidWork`): every method but a read or a delete. A POST
 * that starts nothing paid (an upload, a lookup) says so at its call site.
 */
export function callCreatesWork(method: string | undefined): boolean {
  return !NO_WORK_METHODS.has((method ?? "GET").toUpperCase())
}

/**
 * The typed error for a failure of `call`, or null when it is not a network
 * failure (an answer, a caller's cancellation, a read's own timeout — each
 * reaches the caller as itself). A timeout of a call that starts work is one:
 * the request may have been sent, and nothing says whether the provider made
 * the task. A timeout is told from a cancellation by its name: our own time
 * limits end a request with a `TimeoutError` (`AbortSignal.timeout`, or
 * {@link providerDeadline}), a caller's cancellation with an `AbortError`.
 */
export function providerTransportErrorOf(
  call: TransportCall,
  err: unknown,
  createsWork: boolean,
): ProviderTransportError | null {
  if (err instanceof ProviderTransportError) return err
  if (isTransportError(err)) return new ProviderTransportError(call, err, { createsWork })
  if (createsWork && isTimeoutError(err)) return new ProviderTransportError(call, err, { createsWork, timedOut: true })
  return null
}

/** Which call an answer came from, and whether that call starts paid work. */
export interface AnswerOrigin {
  readonly call: TransportCall
  readonly createsWork: boolean
}

/** The call each answer the egress returned came from (`noteProviderAnswer`). */
const answerOrigins = new WeakMap<Response, AnswerOrigin>()

/**
 * Notes which call `res` answered, so a body read later is typed by the same
 * rule its send was (`readProviderBody`). The egress notes every answer it
 * returns; nothing else needs to.
 */
export function noteProviderAnswer(res: Response, origin: AnswerOrigin): Response {
  // A stub `fetch` in a test may answer something that is not an object.
  if (typeof res === "object" && res !== null) answerOrigins.set(res, origin)
  return res
}

/**
 * An answer's body, read by `read`. The connection can still drop while the
 * body arrives (`TypeError("terminated")`): for a call that starts paid work
 * the provider answered, so the task may exist, and the failure is a
 * `ProviderTransportError` that is never sent again; for a read it is a drop
 * like any other. Whether the call starts work is `origin` when given, else
 * what the egress decided when it sent the call; an answer that came from
 * neither is not a provider's, and its failure is thrown as itself.
 */
export async function readProviderBody<T>(res: Response, read: (res: Response) => Promise<T>, origin?: AnswerOrigin): Promise<T> {
  try {
    return await read(res)
  } catch (err) {
    const from = origin ?? answerOrigins.get(res)
    if (!from) throw err
    throw providerTransportErrorOf(from.call, err, from.createsWork) ?? err
  }
}

/** An answer's body as text (see {@link readProviderBody}). */
export async function readProviderAnswer(call: TransportCall, res: Response, createsWork = true): Promise<string> {
  return readProviderBody(res, (r) => r.text(), { call, createsWork })
}

/** An answer's body as bytes (see {@link readProviderBody}). */
export async function readProviderBytes(res: Response, origin?: AnswerOrigin): Promise<Buffer> {
  return Buffer.from(await readProviderBody(res, (r) => r.arrayBuffer(), origin))
}

/**
 * An answer's body as JSON (see {@link readProviderBody}). A body that is not
 * JSON throws the parser's `SyntaxError`, which is not a network failure and
 * reaches the caller as itself.
 */
export async function readProviderJson<T = unknown>(res: Response, origin?: AnswerOrigin): Promise<T> {
  return readProviderBody(res, (r) => r.json() as Promise<T>, origin)
}

/**
 * An answer's body as JSON, or `undefined` when the body is not JSON. A
 * connection that drops while the body arrives still throws (typed as in
 * {@link readProviderBody}): only a malformed body reads as `undefined`.
 */
export async function readProviderJsonOrUndefined<T = unknown>(res: Response, origin?: AnswerOrigin): Promise<T | undefined> {
  try {
    return await readProviderJson<T>(res, origin)
  } catch (err) {
    if (err instanceof SyntaxError) return undefined
    throw err
  }
}

/** The end of each time limit made by {@link providerDeadline}, by its signal (epoch ms). */
const deadlines = new WeakMap<AbortSignal, number>()

/** A request's own time limit (see {@link providerDeadline}). */
export interface ProviderDeadline {
  /** The request's signal: the time limit, and the caller's own signal when one was given. */
  readonly signal: AbortSignal
  /** Whether the time limit (not the caller's signal) ended the request. */
  timedOut(): boolean
  /** Stop the timer (the request is done). */
  clear(): void
}

/**
 * THE way a provider request gets a time limit of its own. When it runs out
 * the request ends with a `TimeoutError` — never the bare `AbortError` a
 * `setTimeout(() => controller.abort())` gives, which reads exactly like a
 * caller's cancellation — so the egress types it like any other timeout: a
 * call that starts paid work and timed out may have reached the provider. A
 * caller's own signal (`outer`: a stop, a drain) still ends the request as a
 * cancellation. The egress reads the limit's end too, and fits the re-sends of
 * a request that never left inside it (`egress.ts`), so a request that never
 * connected is never cut by its own limit in the middle of a re-send.
 */
export function providerDeadline(ms: number, outer?: AbortSignal): ProviderDeadline {
  const controller = new AbortController()
  let fired = false
  const timer = setTimeout(() => {
    fired = true
    controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
  }, ms)
  ;(timer as { unref?: () => void }).unref?.()
  const signal = outer ? AbortSignal.any([controller.signal, outer]) : controller.signal
  deadlines.set(signal, Date.now() + ms)
  return { signal, timedOut: () => fired, clear: () => clearTimeout(timer) }
}

/** When a request's own time limit ends (epoch ms), for a signal made by {@link providerDeadline}. */
export function deadlineOf(signal: AbortSignal | null | undefined): number | undefined {
  return signal ? deadlines.get(signal) : undefined
}
