import type { FastifyRequest, FastifyReply } from "fastify"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { agentFromInitialize, newMcpSessionId, type McpAgent } from "./client-agent.js"

/**
 * Bridges Fastify's request/reply pair to the SDK's StreamableHTTPServerTransport.
 *
 * The SDK transport reads JSON-RPC requests from Node's IncomingMessage and writes
 * responses (or SSE streams for long-lived connections) to ServerResponse. We wire
 * Fastify's `.raw` references through and let Fastify get out of the way — the SDK
 * fully owns the response lifecycle once we hand off.
 *
 * Fastify-side: we DO NOT call `reply.send()`; the transport flushes the response.
 * Calling reply.hijack() tells Fastify the handler is done managing the response.
 *
 * Error handling: any throw from `server.connect()` or `transport.handleRequest()`
 * is logged and (if the response is still clean) returned as an MCP-spec error
 * payload. Without this, an uncaught exception would leave the response stream
 * half-written and the host would show "Tool result could not be submitted —
 * the request may have expired or the connection was interrupted."
 */
export async function handleMcpRequest(
  // A request's own server: built for it (`buildMcpServer`), or made from a
  // shared build of its tools (`MCP_TOOLS_BUILT_ONCE`, tools-built-once.ts).
  server: McpServer | Server,
  request: FastifyRequest,
  reply: FastifyReply,
  /** `quiet`: the route writes its own line of what was asked for. */
  { quiet = false }: { readonly quiet?: boolean } = {},
): Promise<void> {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless — each request is independent
    // Force plain JSON responses (no SSE streaming). With SSE, the transport
    // keeps the response stream open for ~1s per request waiting for
    // additional progress events that never come (we don't use async
    // notifications), which adds 1100ms latency to EVERY tool call. Cursor
    // in particular is sensitive — it sees the slow responses and gets stuck
    // in a resources/subscribe loop, never advancing to tools/call. JSON
    // responses close the connection immediately; Claude.ai handles them
    // identically.
    enableJsonResponse: true,
  })

  reply.hijack()

  // What the client calls itself, on the one request that says it (its
  // `initialize`): logged, so two clients that register and send alike can
  // still be told apart, and carried on the session id handed out below.
  let initializeAgent: McpAgent | undefined
  try {
    initializeAgent = agentFromInitialize(request.body)
  } catch {
    // Labelling never affects serving the request.
  }

  // Log the JSON-RPC method + tool name (if any) before handing off to the
  // transport. Lets us trace per-client behaviour in Railway when something
  // breaks (e.g. Cursor cancelling generate_image without a clear cause).
  if (!quiet) try {
    const body = request.body as Record<string, unknown> | undefined
    const method = typeof body?.method === "string" ? body.method : undefined
    const params = body?.params as Record<string, unknown> | undefined
    const toolName = method === "tools/call" ? (params?.name as string | undefined) : undefined
    const ua = request.headers["user-agent"]
    request.log.info(
      { method, toolName, ua, mcpSession: request.headers["mcp-session-id"], ...(initializeAgent ? { clientInfo: initializeAgent } : {}) },
      "[mcp] incoming",
    )
  } catch {
    // Logging is best-effort.
  }

  // Every initialize gets a session id, which the client echoes on each later
  // request. The transport stays stateless and never validates it (the SDK's
  // validateSession returns early with no sessionIdGenerator): it is only a
  // label, and for Claude Code the one that tells its conversations apart
  // (flows/conversation-key.ts). Without it, Claude Code sends nothing. It
  // also carries the client's `clientInfo`, which no later request repeats
  // (client-agent.ts).
  try {
    const body = request.body as Record<string, unknown> | undefined
    if (body?.method === "initialize") reply.raw.setHeader("mcp-session-id", newMcpSessionId(initializeAgent))
  } catch {
    // Labelling never affects serving the request.
  }

  try {
    await server.connect(transport)
    await transport.handleRequest(request.raw, reply.raw, request.body)
  } catch (err) {
    request.log.error({ err }, "MCP request handler failed")
    // If the SDK already started writing the response, we can't write a clean
    // error — just end the stream so the client doesn't hang.
    if (reply.raw.headersSent || reply.raw.writableEnded) {
      try {
        reply.raw.end()
      } catch {
        // already closed
      }
      return
    }
    // Send an MCP-spec internal_error so the host shows a clear failure
    // instead of "request expired."
    try {
      reply.raw.writeHead(500, { "Content-Type": "application/json" })
      reply.raw.end(
        JSON.stringify({
          jsonrpc: "2.0",
          // id may be unknown at this point — null is the spec fallback for
          // malformed/unparseable requests.
          id: null,
          error: {
            // Generic message only — the full error is already logged above
            // (line: "MCP request handler failed"). Echoing err.message here
            // could leak internal detail (DB/SQL strings, internal hostnames)
            // to the client.
            code: -32603,
            message: "Internal MCP error",
          },
        }),
      )
    } catch {
      // raw.write/end can throw if the socket was already destroyed.
    }
  }
}
