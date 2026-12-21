/**
 * The server-wide request timeout (`HTTP_REQUEST_TIMEOUT_MS`,
 * lib/request-timeout.ts), on a real server and raw sockets: it cuts a
 * request whose body stops arriving, with Fastify's own 408 and one log line;
 * it never touches a response, however long (a slow handler, SSE, a silent
 * hijacked stream, the MCP transport); a body that finishes in time is
 * served; 0 turns it off. A short limit and a short check interval keep it
 * fast — the same options production builds, with Node's 30 s interval.
 */
import { describe, it, expect, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { connect } from "node:net"
import type { AddressInfo } from "node:net"
import { Writable } from "node:stream"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { installRequestTimeoutLog, requestTimeoutServerOptions } from "../request-timeout.js"
import { createSSEStream } from "../sse.js"
import { handleMcpRequest } from "../mcp/fastify-adapter.js"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const LIMIT_MS = 2_000
const CHECK_MS = 50
/** Well past the limit: what a response must outlive. */
const OUTLIVE_MS = LIMIT_MS * 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let served: FastifyInstance | null = null
afterEach(async () => {
  await served?.close()
  served = null
})

/** A server with the limit (or 0), its log lines captured, and the test routes. */
async function start(limitMs: number): Promise<{ port: number; logs: Array<Record<string, unknown>> }> {
  const logs: Array<Record<string, unknown>> = []
  const stream = new Writable({
    write(chunk, _enc, done) {
      for (const line of String(chunk).split("\n")) if (line.trim()) logs.push(JSON.parse(line))
      done()
    },
  })
  const app = Fastify({ logger: { level: "warn", stream }, ...requestTimeoutServerOptions(limitMs, { checkIntervalMs: CHECK_MS }) })
  installRequestTimeoutLog(app)
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 64 * 1024 * 1024 }, (_req, body, done) => done(null, body))
  app.post("/v1/echo/:token", async (req) => ({ bytes: (req.body as Buffer).length }))
  // Answers long after the limit (a loopback sync call), its body long in.
  app.post("/v1/slow", async () => {
    await sleep(OUTLIVE_MS)
    return { ok: true }
  })
  // A body read whole, then a long stream written in pieces.
  app.post("/v1/then-stream", async (req, reply) => {
    reply.hijack()
    reply.raw.writeHead(200, { "content-type": "text/plain" })
    for (let i = 0; i < 6; i++) {
      reply.raw.write(`piece ${i}\n`)
      await sleep(OUTLIVE_MS / 6)
    }
    reply.raw.end(`got ${(req.body as Buffer).length}\n`)
  })
  app.get("/v1/sse", async (req, reply) => {
    const sse = await createSSEStream(req, reply)
    sse.sendComment("open")
    await sleep(OUTLIVE_MS)
    sse.sendComment("still here")
    sse.close()
  })
  // Headers, then nothing for a long time (a silent GET /mcp stream).
  app.get("/v1/silent", async (_req, reply) => {
    reply.hijack()
    reply.raw.writeHead(200, { "content-type": "text/plain" })
    reply.raw.flushHeaders()
    await sleep(OUTLIVE_MS)
    reply.raw.end("done\n")
  })
  // The MCP adapter (hijacked), with a tool that takes long to answer.
  app.post("/v1/mcp", async (req, reply) => {
    const mcp = new McpServer({ name: "t", version: "1.0.0" })
    mcp.registerTool("slow", { description: "waits" }, async () => {
      await sleep(OUTLIVE_MS)
      return { content: [{ type: "text", text: "waited" }] }
    })
    await handleMcpRequest(mcp, req, reply, { quiet: true })
  })
  await app.listen({ port: 0, host: "127.0.0.1" })
  served = app
  return { port: (app.server.address() as AddressInfo).port, logs }
}

interface Sent {
  status: number
  body: string
  ms: number
  /** When the server closed the connection, from the start. */
  closedAtMs: number
}

/**
 * Send a request on a raw socket: the head, then `body` in `pieces` spread
 * over `spreadMs`, or (with `stallAfter`) only that many bytes and then
 * nothing. Resolves when the server closes or the answer is complete.
 */
function rawSend(
  port: number,
  o: {
    method: string
    path: string
    headers?: Record<string, string>
    body?: Buffer
    pieces?: number
    spreadMs?: number
    stallAfter?: number
    /** Resolve once the answer contains this (a stream that keeps its connection open). */
    until?: string
  },
): Promise<Sent> {
  const started = Date.now()
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1")
    let received = ""
    let done = false
    const finish = () => {
      if (done) return
      done = true
      const split = received.indexOf("\r\n\r\n")
      resolve({
        status: Number(received.slice(9, 12)) || 0,
        body: split >= 0 ? received.slice(split + 4) : "",
        ms: Date.now() - started,
        closedAtMs: Date.now() - started,
      })
      socket.destroy()
    }
    socket.on("data", (d: Buffer) => {
      received += d.toString("latin1")
      if (o.until && received.includes(o.until)) finish()
    })
    socket.on("error", () => undefined)
    socket.on("close", finish)
    const body = o.body ?? Buffer.alloc(0)
    const head = [`${o.method} ${o.path} HTTP/1.1`, "Host: 127.0.0.1", "Connection: close", ...Object.entries(o.headers ?? {}).map(([k, v]) => `${k}: ${v}`)]
    if (o.method !== "GET") head.push(`Content-Length: ${body.length}`)
    socket.write(`${head.join("\r\n")}\r\n\r\n`)
    void (async () => {
      if (o.stallAfter !== undefined) {
        socket.write(body.subarray(0, o.stallAfter))
        return
      }
      const pieces = o.pieces ?? 1
      const size = Math.ceil(body.length / pieces)
      for (let i = 0; i < pieces && !done; i++) {
        socket.write(body.subarray(i * size, (i + 1) * size))
        if (i < pieces - 1) await sleep((o.spreadMs ?? 0) / Math.max(1, pieces - 1))
      }
    })()
  })
}

const octet = { "content-type": "application/octet-stream" }

describe("a request whose body stops arriving", () => {
  it("is cut at about the limit with Fastify's own 408, and one log line says what was cut", async () => {
    const { port, logs } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "POST", path: "/v1/echo/secret-token?x=1", headers: octet, body: Buffer.alloc(100_000, 1), stallAfter: 30_000 })
    expect(sent.status).toBe(408)
    expect(JSON.parse(sent.body)).toEqual({ error: "Request Timeout", message: "Client Timeout", statusCode: 408 })
    expect(sent.closedAtMs).toBeGreaterThanOrEqual(LIMIT_MS - 50)
    expect(sent.closedAtMs).toBeLessThan(LIMIT_MS + scaledTimeout(2_000))

    const cut = logs.filter((l) => l.requestTimeout)
    expect(cut).toHaveLength(1)
    const line = cut[0]!.requestTimeout as Record<string, unknown>
    expect(line.method).toBe("POST")
    // The route's pattern: never the path, its token or its query.
    expect(line.route).toBe("/v1/echo/:token")
    expect(JSON.stringify(cut[0])).not.toContain("secret-token")
    expect(line.bytesReceived as number).toBeGreaterThanOrEqual(30_000)
    expect(line.bytesReceived as number).toBeLessThan(31_000)
    expect(line.elapsedMs as number).toBeGreaterThanOrEqual(LIMIT_MS - 50)
    expect(cut[0]!.level).toBe(40)
  }, scaledTimeout(10_000))

  it("is cut on a kept-alive connection too, counting only its own bytes", async () => {
    const { port, logs } = await start(LIMIT_MS)
    const sent = await new Promise<string>((resolve) => {
      const socket = connect(port, "127.0.0.1")
      let received = ""
      socket.on("data", (d: Buffer) => {
        received += d.toString("latin1")
        if (received.includes('"bytes":5000') && !received.includes("second")) {
          received += "second"
          socket.write("POST /v1/echo/b HTTP/1.1\r\nHost: x\r\nContent-Type: application/octet-stream\r\nContent-Length: 9000\r\n\r\n")
          socket.write(Buffer.alloc(1_000, 1))
        }
      })
      socket.on("error", () => undefined)
      socket.on("close", () => resolve(received))
      socket.write("POST /v1/echo/a HTTP/1.1\r\nHost: x\r\nContent-Type: application/octet-stream\r\nContent-Length: 5000\r\n\r\n")
      socket.write(Buffer.alloc(5_000, 1))
    })
    expect(sent).toContain("HTTP/1.1 200")
    expect(sent).toContain("HTTP/1.1 408")
    const line = logs.find((l) => l.requestTimeout)!.requestTimeout as Record<string, number>
    expect(line.bytesReceived).toBeGreaterThanOrEqual(1_000)
    expect(line.bytesReceived).toBeLessThan(2_000)
  }, scaledTimeout(10_000))
})

describe("Node's headers limit beside it", () => {
  it("a headers limit shorter than the request limit (production: 60 s beside 330 s) still cuts the body at the request limit", async () => {
    const app = Fastify({ logger: false, requestTimeout: LIMIT_MS, http: { headersTimeout: LIMIT_MS / 4, connectionsCheckingInterval: CHECK_MS } })
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, body, done) => done(null, body))
    app.post("/v1/echo", async (req) => ({ bytes: (req.body as Buffer).length }))
    await app.listen({ port: 0, host: "127.0.0.1" })
    served = app
    const port = (app.server.address() as AddressInfo).port
    const sent = await rawSend(port, { method: "POST", path: "/v1/echo", headers: octet, body: Buffer.alloc(10_000, 1), stallAfter: 1_000 })
    expect(sent.status).toBe(408)
    expect(sent.closedAtMs).toBeGreaterThanOrEqual(LIMIT_MS - 50)
    expect(sent.closedAtMs).toBeLessThan(LIMIT_MS + scaledTimeout(2_000))
  }, scaledTimeout(10_000))
})

describe("what the limit never cuts", () => {
  it("serves a body that finishes just inside the limit", async () => {
    const { port, logs } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "POST", path: "/v1/echo/t", headers: octet, body: Buffer.alloc(200_000, 1), pieces: 8, spreadMs: LIMIT_MS * 0.6 })
    expect(sent.status).toBe(200)
    expect(JSON.parse(sent.body)).toEqual({ bytes: 200_000 })
    expect(logs.filter((l) => l.requestTimeout)).toEqual([])
  }, scaledTimeout(10_000))

  it("a handler that answers long after the limit (its body long in)", async () => {
    const { port } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "POST", path: "/v1/slow", headers: { "content-type": "application/json" }, body: Buffer.from("{}") })
    expect(sent.status).toBe(200)
    expect(sent.ms).toBeGreaterThanOrEqual(OUTLIVE_MS - 50)
    expect(JSON.parse(sent.body)).toEqual({ ok: true })
  }, scaledTimeout(15_000))

  it("a body read whole, then a stream written past the limit", async () => {
    const { port } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "POST", path: "/v1/then-stream", headers: octet, body: Buffer.alloc(10_000, 1) })
    expect(sent.status).toBe(200)
    expect(sent.body).toContain("piece 5")
    expect(sent.body).toContain("got 10000")
  }, scaledTimeout(15_000))

  it("an SSE stream (lib/sse.ts) that outlives the limit", async () => {
    const { port } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "GET", path: "/v1/sse", until: ": still here" })
    expect(sent.status).toBe(200)
    expect(sent.body).toContain(": open")
    expect(sent.body).toContain(": still here")
    expect(sent.ms).toBeGreaterThanOrEqual(OUTLIVE_MS - 50)
  }, scaledTimeout(15_000))

  it("a hijacked response that sends nothing for longer than the limit", async () => {
    const { port } = await start(LIMIT_MS)
    const sent = await rawSend(port, { method: "GET", path: "/v1/silent" })
    expect(sent.status).toBe(200)
    expect(sent.body).toContain("done")
  }, scaledTimeout(15_000))

  it("the MCP adapter's hijacked answer to a tool that takes longer than the limit", async () => {
    const { port } = await start(LIMIT_MS)
    const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow", arguments: {} } })
    const sent = await rawSend(port, {
      method: "POST",
      path: "/v1/mcp",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: Buffer.from(call),
    })
    expect(sent.status).toBe(200)
    expect(sent.body).toContain("waited")
  }, scaledTimeout(15_000))
})

describe("HTTP_REQUEST_TIMEOUT_MS=0", () => {
  it("turns the limit off: a body that stalls past it is still waited for, and served when it ends", async () => {
    const { port, logs } = await start(0)
    const sent = await rawSend(port, { method: "POST", path: "/v1/echo/t", headers: octet, body: Buffer.alloc(40_000, 1), pieces: 2, spreadMs: OUTLIVE_MS })
    expect(sent.status).toBe(200)
    expect(JSON.parse(sent.body)).toEqual({ bytes: 40_000 })
    expect(sent.ms).toBeGreaterThanOrEqual(OUTLIVE_MS - 50)
    expect(logs.filter((l) => l.requestTimeout)).toEqual([])
  }, scaledTimeout(15_000))
})
