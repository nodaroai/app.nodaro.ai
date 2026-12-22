/**
 * Refusing an upload whose body is still arriving (the MCP upload lanes,
 * `PUT /v1/upload-proxy/:token` and `POST /v1/upload-page/:token`, and the
 * web upload routes of routes/upload.ts), with a
 * bound on what is read after the refusal.
 *
 * The answer is written at once, so a sender that reads while it sends (curl
 * does) sees it and stops. What it already had in flight is then read and
 * dropped (never kept) up to a small allowance — at most
 * `REFUSAL_DRAIN_BYTES` more bytes and `REFUSAL_DRAIN_MS` — so a sender that
 * stops in time receives the answer on a cleanly closed connection instead of
 * a reset. A sender still sending past the allowance is cut: the socket is
 * destroyed and nothing more is read. The answer carries `Connection: close`
 * and the socket never returns to keep-alive either way.
 *
 * Without this, answering a request whose body was not read leaves Node to
 * read and drop the rest of it, bounded only by the server-wide request
 * timeout (`HTTP_REQUEST_TIMEOUT_MS`, minutes; lib/request-timeout.ts, and
 * none at all when it is set to 0).
 *
 * Why these numbers: 4 MB is about the most a sender has in flight (its
 * socket buffers and a proxy's) when it sees the answer and stops — small
 * beside the smallest upload limit (25 MB); 5 s covers that tail arriving
 * over a slow link, and caps a sender that trickles under the byte allowance.
 */
import type { FastifyReply, FastifyRequest } from "fastify"
import type { IncomingMessage, ServerResponse } from "node:http"
import { observeStructuredFailure } from "./http-errors.js"

/** The most read and dropped after a refusal before the connection is cut. */
export const REFUSAL_DRAIN_BYTES = 4 * 1024 * 1024
/** The longest a refusal waits for the rest of the body before the connection is cut. */
export const REFUSAL_DRAIN_MS = 5_000

/**
 * Read and drop what is left of `raw` within the allowance, then end `res`:
 * cleanly once the body has ended, or by destroying the socket past the
 * allowance (bytes or time).
 */
function endAfterBoundedDrain(raw: IncomingMessage, res: ServerResponse): void {
  let seen = 0
  let done = false
  const finish = (cut: boolean) => {
    if (done) return
    done = true
    clearTimeout(timer)
    raw.off("data", onData)
    raw.off("end", onEnd)
    res.end()
    if (cut) raw.socket?.destroy()
  }
  const onData = (chunk: Buffer | string) => {
    seen += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length
    if (seen > REFUSAL_DRAIN_BYTES) finish(true)
  }
  const onEnd = () => finish(false)
  const timer = setTimeout(() => finish(true), REFUSAL_DRAIN_MS)
  timer.unref?.()
  if (raw.readableEnded || raw.complete) {
    finish(false)
    return
  }
  raw.on("data", onData)
  raw.once("end", onEnd)
  raw.resume()
}

/**
 * Answer `status` with `body` (JSON) for an upload request whose body may still
 * be arriving, reading at most the allowance of it afterwards. A request whose
 * body has already been read whole is answered the ordinary way.
 *
 * The answer bypasses Fastify's reply (`hijack`): its own headers (CORS ones
 * set by earlier hooks included) are carried over; its send hooks do not run,
 * so the structured-failure telemetry they would make is made here instead.
 */
export function refuseUploadRequest(req: FastifyRequest, reply: FastifyReply, status: number, body: unknown): FastifyReply {
  return answerUploadRequest(req, reply, status, body)
}

/**
 * Answer an upload request whose body may still be arriving with any status, a
 * success included (a retried upload answered with the file its first request
 * stored, lib/upload-idempotency.ts): the same `Connection: close` and bounded
 * read of what keeps arriving as {@link refuseUploadRequest}. Headers set on
 * `reply` before the call are carried over.
 */
export function answerUploadRequest(req: FastifyRequest, reply: FastifyReply, status: number, body: unknown): FastifyReply {
  const raw = req.raw
  if (raw.complete) return reply.status(status).header("connection", "close").send(body)
  reply.hijack()
  // Written past `onSend`, so its failure telemetry is asked here, by the same funnel.
  observeStructuredFailure(req, status, body)
  const json = JSON.stringify(body)
  const res = reply.raw
  if (!res.headersSent) {
    const carried = Object.fromEntries(
      Object.entries(reply.getHeaders()).filter((entry): entry is [string, string | number | string[]] => entry[1] !== undefined),
    )
    res.writeHead(status, {
      ...carried,
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(json),
      connection: "close",
    })
  }
  res.write(json)
  endAfterBoundedDrain(raw, res)
  return reply
}
