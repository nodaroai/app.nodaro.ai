import type { FastifyRequest, FastifyReply } from "fastify"
import { isOriginAllowedDynamic } from "./dynamic-origins.js"
import { firstHeaderValue } from "./request-helpers.js"
import { shownStreamEvent } from "./stream-event-shown.js"

// ---------------------------------------------------------------------------
// SSE Event Protocol
// ---------------------------------------------------------------------------

export type StreamEvent =
  | { type: "token"; data: string }
  | { type: "metadata"; data: Record<string, unknown> }
  | { type: "progress"; step: number; total: number; message: string }
  | { type: "execution"; data: Record<string, unknown> }
  | { type: "done"; data: Record<string, unknown> }
  | { type: "error"; data: { code: string; message: string } }
  // Workflow Copilot turn events (ee/copilot). Additive — existing consumers
  // switch on `type` and ignore what they don't know. Mirrored verbatim in
  // frontend/src/lib/sse-client.ts.
  | { type: "tool_call"; data: { id: string; name: string; label: string; status: "started" | "finished" | "failed"; summary?: string } }
  | { type: "workflow_updated"; data: Record<string, unknown> }
  | { type: "run_proposed"; data: Record<string, unknown> }
  // The studio surface's proposal: one card the person confirms in the
  // editor. Its own member rather than a variant of `run_proposed` —
  // a client that knows only runs must not render an edit as one.
  | { type: "action_proposed"; data: Record<string, unknown> }
  | { type: "usage"; data: Record<string, unknown> }
  // One detail of a structured answer, sent the moment the model has finished
  // writing it (describe-to-picker's streamed answer). Provisional: the
  // stream's `done` carries the authoritative result.
  | { type: "field"; data: { field: string; value: string | string[] } }
  // Editor agent sessions (ee/routes/editor-agent.ts): a command an agent sent
  // for the editor tab to run, and the session's end, on the tab's own stream.
  | { type: "editor_command"; data: { commandId: string; kind: string; args: Record<string, unknown>; budgetMs: number; streamId: string } }
  | { type: "editor_session_ended"; data: { reason: string; by: "person" | "agent" | "system" } }
  // The server's ping on that stream (every 10 s, the first at once): the tab
  // answers it with a heartbeat naming `streamId`, from the stream's own read.
  // An event, not a comment: the client drops comments.
  | { type: "editor_ping"; data: { streamId: string; seq: number } }
  // The session's declared crew (its agents' names, colours, roles and home
  // lanes), sent when the stream attaches and again after every change.
  | { type: "editor_crew"; data: { crew: Array<{ agent: string; name: string; color: string; role: string | null; home: string }> } }
  // Edit with AI runs agents start were turned off on this server while the
  // session had some: the tab stops every run an agent started (never the
  // person's own); `interrupted` names the runs the server ended so.
  | { type: "editor_agent_runs_off"; data: { interrupted: string[] } }
  | { type: "editor_agent_export_off"; data: { interrupted: string[] } }

// ---------------------------------------------------------------------------
// SSE Controller
// ---------------------------------------------------------------------------

export interface SSEController {
  /** Send a structured event to the client. */
  sendEvent(event: StreamEvent): void
  /** Send an SSE comment (used for keepalive pings). */
  sendComment(text?: string): void
  /** End the stream and clean up resources. */
  close(): void
  /** True after close() is called or the client disconnects. */
  readonly isClosed: boolean
}

const KEEPALIVE_INTERVAL_MS = 15_000

/**
 * Create an SSE stream on a Fastify request/reply pair.
 *
 * Usage:
 * ```ts
 * app.get("/v1/my-stream", async (req, reply) => {
 *   const sse = await createSSEStream(req, reply)
 *   sse.sendEvent({ type: "token", data: "hello" })
 *   sse.close()
 * })
 * ```
 */
export async function createSSEStream(
  req: FastifyRequest,
  reply: FastifyReply,
  options: { readonly cacheControl?: string } = {},
): Promise<SSEController> {
  // -- Headers ---------------------------------------------------------------
  // Because we write to reply.raw directly, Fastify's onSend hooks (where
  // @fastify/cors injects headers) are bypassed. Only reflect origins that
  // are in the allowed set (H8 fix: prevents arbitrary origin reflection).
  const corsHeaders: Record<string, string> = {}
  const originStr = firstHeaderValue(req.headers.origin)
  if (originStr && await isOriginAllowedDynamic(originStr)) {
    corsHeaders["Access-Control-Allow-Origin"] = originStr
    corsHeaders["Access-Control-Allow-Credentials"] = "true"
  }

  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    // A stream that must never be stored anywhere asks for `no-store`.
    "Cache-Control": options.cacheControl ?? "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    ...corsHeaders,
  })

  let closed = false

  // -- Helpers ---------------------------------------------------------------

  function write(chunk: string): void {
    if (closed) return
    reply.raw.write(chunk)
  }

  function sendEvent(event: StreamEvent): void {
    // Its failure words as this deployment shows them (lib/stream-event-shown.ts).
    write(`data: ${JSON.stringify(shownStreamEvent(event))}\n\n`)
  }

  function sendComment(text = "keepalive"): void {
    write(`: ${text}\n\n`)
  }

  function cleanup(): void {
    if (closed) return
    closed = true
    clearInterval(keepaliveTimer)
  }

  function close(): void {
    cleanup()
    if (!reply.raw.writableEnded) {
      reply.raw.end()
    }
  }

  // -- Keepalive -------------------------------------------------------------

  const keepaliveTimer = setInterval(() => {
    sendComment()
  }, KEEPALIVE_INTERVAL_MS)

  // -- Client disconnect -----------------------------------------------------
  // The RESPONSE's close, never the request's. On current Node the request
  // stream closes as soon as its body has been read, not when the client
  // leaves: by a handler behind async hooks it has already closed (so a
  // listener there never hears a disconnect), and by one without them it
  // closes just after this attaches (which marked a healthy stream closed and
  // silenced every write). The response closes when the connection goes away
  // or the stream ends.

  reply.raw.once("close", cleanup)

  // --------------------------------------------------------------------------

  return {
    sendEvent,
    sendComment,
    close,
    get isClosed() {
      return closed
    },
  }
}
