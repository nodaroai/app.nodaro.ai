import { config } from "./config.js"
import { PROXY_ANSWER_DEADLINE_MS } from "./pre-charge-probe-bounds.js"
import { LONG_CALL_BUDGET_MS } from "./long-call-budget.js"

/**
 * How long the synchronous LLM routes (`/v1/llm-chat/generate`, the stream,
 * `/v1/ai-writer/*`) may take before Fastify closes the connection.
 *
 * It was 120 s. A long answer — a 16k-token classification of a morning's
 * posts — takes longer than that, and the server then closed the socket
 * mid-call: the orchestrator's internal fetch failed with
 * "UND_ERR_SOCKET: other side closed", the node and the run were marked
 * failed, while the model call itself ran on and was billed (2026-10-07,
 * twice, on staging and production). The node's own ceiling is
 * `NODE_TIMEOUT_MS` (90 min); the LLM client bounds the provider call. This
 * only has to be longer than the longest honest answer.
 *
 * It is applied through `req.raw.setTimeout(...)` / `reply.raw.setTimeout(...)`
 * in the handlers — the SOCKET idle timeout, which is what actually destroys
 * the connection when no byte moves for that long. The route-level
 * `config.requestTimeout` is read by nothing; raising only the constant it
 * carried left the hand-typed 120 s socket timeouts in place, and the runs
 * kept dying at 121 s (2026-10-08, three scheduled runs on production).
 */
export const LLM_ROUTE_REQUEST_TIMEOUT_MS = LONG_CALL_BUDGET_MS

/** A Fastify request or reply: its `raw` is the Node message, whose `socket` carries the idle timeout. */
interface WithRaw {
  raw: unknown
}

/** A Fastify request: `isInternalCall` is set by the auth hook only for a matching internal secret. */
interface RouteRequest extends WithRaw {
  isInternalCall?: boolean
}

/**
 * Sets the socket idle timeout of a request to `ms` — on the connection's
 * socket itself, which is what `req.raw.setTimeout` / `reply.raw.setTimeout`
 * do underneath (request and reply share the one socket). A request a plugin
 * worker sends from inside the server (`app.inject`, through the toolkit's
 * worker request) has no real socket, so it is left as it is. Calling the
 * message's own `setTimeout` there failed twice (2026-10-27, the cast-swap
 * scene description on staging): first "req.raw.setTimeout is not a
 * function", then light-my-request's reply, whose `setTimeout` requires a
 * callback ("The listener argument must be of type function").
 */
export function extendSocketTimeout(req: WithRaw, reply: WithRaw, ms: number): void {
  for (const message of [req.raw, reply.raw]) {
    const socket = (message as { socket?: unknown } | null | undefined)?.socket
    const setTimeout = (socket as { setTimeout?: unknown } | null | undefined)?.setTimeout
    if (typeof setTimeout === "function") {
      setTimeout.call(socket, ms)
      return
    }
  }
}

// ── A synchronous route's own deadline (the composition routes) ─────────────

/**
 * What a synchronous route keeps for the work AFTER its model call — parsing
 * and validating the answer, the settle, the job's terminal write — inside its
 * whole budget.
 */
export const ROUTE_AFTER_WORK_MS = 5_000

/**
 * How much longer than the route's own answer the socket waits, so the route's
 * answer (its result or its own timeout error) always goes out before the
 * socket is closed under it.
 */
export const ROUTE_SOCKET_MARGIN_MS = 15_000

/** The answer a route sends when its model call ran out of time: 504 `llm_timeout`. */
export class RouteDeadlineError extends Error {
  readonly code = "llm_timeout"
  readonly statusCode = 504
  constructor(totalMs: number, options?: { cause?: unknown }) {
    super(
      `The model did not answer within ${Math.round(totalMs / 1000)} seconds, so the request was stopped. ` +
        "Try again, or choose a faster model or a lower reasoning effort.",
      options,
    )
    this.name = "RouteDeadlineError"
  }
}

/** The deadline one request's work runs under ({@link holdRouteForWork}). */
export interface RouteWorkBudget {
  /** The whole route's budget, in ms, counted from the request's arrival. */
  readonly totalMs: number
  /** What the work (the model call) may still take, in ms: an `LlmRequest.timeoutMs`. */
  readonly workMs: number
  /** The socket idle timeout set: `workMs + ROUTE_AFTER_WORK_MS + ROUTE_SOCKET_MARGIN_MS`. */
  readonly socketMs: number
  /**
   * Fires when `workMs` runs out. Its reason is a `TimeoutError`, so a model
   * stream stopped by it is a plain failure that billed nothing (refunded),
   * never a caller's stop billed for what the provider read
   * (`lib/llm/stream-abort.ts :: callerStopped`).
   */
  readonly signal: AbortSignal
  /**
   * Runs the work under the deadline: a rejection after `signal` fired becomes
   * a {@link RouteDeadlineError} (the original error as its `cause`). Clears the
   * deadline's timer when the work settles.
   */
  within<T>(work: () => Promise<T>): Promise<T>
}

/**
 * The whole budget of one request to a route under {@link holdRouteForWork}.
 *
 *  - The server's own call — the workflow engine's loopback, a worker's or a
 *    plugin's in-process request — authenticated by the internal secret
 *    (`req.isInternalCall`, set by the auth hook only when the secret
 *    matches): {@link LLM_ROUTE_REQUEST_TIMEOUT_MS}. It passes no proxy, and
 *    its reader waits a margin longer (`LOOPBACK_RESPONSE_TIMEOUT_MS`).
 *  - Anyone else: `SYNC_ROUTE_DEADLINE_MS`, which the configuration holds at
 *    or under the long-call budget.
 */
export function routeBudgetMs(req: RouteRequest): number {
  if (req.isInternalCall === true) return LLM_ROUTE_REQUEST_TIMEOUT_MS
  return config.SYNC_ROUTE_DEADLINE_MS ?? PROXY_ANSWER_DEADLINE_MS
}

/** `reply.elapsedTime` (ms since the request arrived) where it is a number, else 0. */
function elapsedMs(reply: unknown): number {
  const elapsed = (reply as { elapsedTime?: unknown } | null | undefined)?.elapsedTime
  return typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0
}

/**
 * Gives a synchronous route ONE budget, `totalMs` from the request's arrival,
 * and derives from it both limits that used to be written separately — so the
 * socket can never be shorter than the work it waits on:
 *
 *  - the work's limit, `workMs` (what is left of `totalMs`, less
 *    {@link ROUTE_AFTER_WORK_MS}), as a `signal` that stops it and an
 *    `LlmRequest.timeoutMs`;
 *  - the socket's idle timeout, `workMs + ROUTE_AFTER_WORK_MS +
 *    ROUTE_SOCKET_MARGIN_MS`, set here through {@link extendSocketTimeout}.
 *
 * `totalMs` defaults to {@link routeBudgetMs}: `SYNC_ROUTE_DEADLINE_MS` (90 s:
 * under the about 100 s a proxy in front of the server waits for an answer)
 * for an outside caller, the long-call budget for the server's own.
 */
export function holdRouteForWork(req: RouteRequest, reply: WithRaw, options: { totalMs?: number } = {}): RouteWorkBudget {
  const totalMs = options.totalMs ?? routeBudgetMs(req)
  const workMs = Math.max(0, totalMs - elapsedMs(reply) - ROUTE_AFTER_WORK_MS)
  const socketMs = workMs + ROUTE_AFTER_WORK_MS + ROUTE_SOCKET_MARGIN_MS
  extendSocketTimeout(req, reply, socketMs)

  // The deadline is fixed now; its timer is armed only when the work starts
  // (`within`), so a route that answers early (a 400, a refused reservation)
  // leaves no timer behind.
  const deadlineAt = Date.now() + workMs
  const controller = new AbortController()
  const signal = controller.signal
  const expire = () => controller.abort(new DOMException(`the route's ${workMs} ms for its work ran out`, "TimeoutError"))

  return {
    totalMs,
    workMs,
    socketMs,
    signal,
    async within<T>(work: () => Promise<T>): Promise<T> {
      const left = deadlineAt - Date.now()
      if (left <= 0) expire()
      const timer = left > 0 ? setTimeout(expire, left) : undefined
      try {
        return await work()
      } catch (err) {
        if (signal.aborted) throw new RouteDeadlineError(totalMs, { cause: err })
        throw err
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    },
  }
}
