/**
 * The server-wide limit on how long a request may take to ARRIVE (its headers
 * and its body), `HTTP_REQUEST_TIMEOUT_MS`, and the one log line written when
 * a request is cut for it.
 *
 * What it bounds: Node's `server.requestTimeout`, counted from the request's
 * first byte until its body has been received whole. Once the body is in, the
 * clock stops: a handler that takes long to answer, a streamed or hijacked
 * response (SSE, the MCP transport, a silent `GET /mcp` stream) is never cut
 * by it. Node checks for expired requests every `connectionsCheckingInterval`
 * (30 s by default), so a cut lands up to that much after the limit.
 *
 * What it deliberately does NOT set:
 *  - `connectionTimeout` (socket idle): a silent `GET /mcp` stream and the
 *    workflow engine's loopback calls send nothing for minutes.
 *  - `handlerTimeout`: it would write a 503 into a live SSE stream, and a
 *    route cannot opt out of it.
 *
 * The answer to a cut is Fastify's own (its default `clientErrorHandler`:
 * a 408 JSON body, then the socket is destroyed). This module only adds a
 * listener that reads and logs, never answers.
 */
import type { FastifyInstance, FastifyServerOptions } from "fastify"
import type { Socket } from "node:net"

/** The edge's 300 s body limit plus a margin: past it, nothing in front of the API would still be sending. */
export const DEFAULT_HTTP_REQUEST_TIMEOUT_MS = 330_000
/** The smallest non-zero value the setting takes: below it, a slow but genuine upload would be cut. */
export const MIN_HTTP_REQUEST_TIMEOUT_MS = 10_000

/** Node's own limit on receiving a request's headers, kept as it is unless the request limit is shorter. */
const NODE_HEADERS_TIMEOUT_MS = 60_000

/**
 * The Fastify options that set the limit. `checkIntervalMs` is for tests (a
 * short limit needs a short check interval to be cut on time); production
 * keeps Node's default.
 *
 * Node only cuts at the request limit when its headers limit is no longer
 * (with a 60 s headers limit, a 30 s request limit would act as 60 s), so the
 * headers limit is lowered to the request limit when that is shorter; at the
 * default it stays Node's 60 s.
 */
export function requestTimeoutServerOptions(
  timeoutMs: number,
  { checkIntervalMs }: { readonly checkIntervalMs?: number } = {},
): Pick<FastifyServerOptions, "requestTimeout"> & { http: { headersTimeout?: number; connectionsCheckingInterval?: number } } {
  // Only requestTimeout: connectionTimeout (socket idle) and handlerTimeout
  // stay off, since both would cut long-lived streams (see the module comment).
  return {
    requestTimeout: timeoutMs,
    http: {
      ...(timeoutMs > 0 ? { headersTimeout: Math.min(NODE_HEADERS_TIMEOUT_MS, timeoutMs) } : {}),
      ...(checkIntervalMs !== undefined ? { connectionsCheckingInterval: checkIntervalMs } : {}),
    },
  }
}

interface InFlight {
  readonly method: string
  /** The route's pattern (never the path: some carry signed tokens), or null for an unmatched route. */
  readonly route: string | null
  readonly startedAt: number
  /** `socket.bytesRead` when this request began, so earlier keep-alive requests are not counted. */
  readonly bytesBefore: number
}

/** What a cut request's log line carries: no headers, no body, no path, nothing about the sender. */
export interface RequestTimeoutLog {
  readonly method: string | null
  readonly route: string | null
  /** Bytes received for this request (headers included) before the cut. */
  readonly bytesReceived: number
  /** Since the request reached the server's routing, or null when its headers never finished. */
  readonly elapsedMs: number | null
}

/**
 * Log one structured line (warn) whenever Node cuts a request for the
 * request timeout. Install right after the instance is built, before any
 * route registers.
 */
export function installRequestTimeoutLog(app: FastifyInstance): void {
  // Keyed by socket: on it, at most one request is arriving at a time. The
  // entry is replaced by the next request on a keep-alive connection and
  // dropped once this one's body has been read whole (it can no longer time out).
  const inFlight = new WeakMap<Socket, InFlight>()
  /** `socket.bytesRead` when the socket's previous request finished arriving. */
  const doneAt = new WeakMap<Socket, number>()

  app.addHook("onRequest", async (req) => {
    const socket = req.raw.socket
    if (!socket) return
    inFlight.set(socket, {
      method: req.method,
      route: req.routeOptions.url ?? null,
      startedAt: Date.now(),
      bytesBefore: doneAt.get(socket) ?? 0,
    })
    const arrived = () => {
      doneAt.set(socket, socket.bytesRead)
      inFlight.delete(socket)
    }
    if (req.raw.complete) arrived()
    else req.raw.once("end", arrived)
  })

  app.server.on("clientError", (err: NodeJS.ErrnoException, socket: Socket) => {
    if (err?.code !== "ERR_HTTP_REQUEST_TIMEOUT") return
    const entry = inFlight.get(socket)
    const line: RequestTimeoutLog = {
      method: entry?.method ?? null,
      route: entry?.route ?? null,
      bytesReceived: Math.max(0, socket.bytesRead - (entry?.bytesBefore ?? doneAt.get(socket) ?? 0)),
      elapsedMs: entry ? Date.now() - entry.startedAt : null,
    }
    app.log.warn({ requestTimeout: line }, "request cut: it did not arrive within HTTP_REQUEST_TIMEOUT_MS")
  })
}
