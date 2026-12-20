/**
 * A small Fastify app for the editor agent routes: the app's own rate limiter
 * settings, and a stand-in for the auth hook that reads who is calling from
 * test headers — `x-test-user`, and `x-test-kind` (jwt, app_token, api_token,
 * internal) — so a test can be any caller without a real sign-in. The store
 * and relays run on the in-memory twin, or on a real Redis when one is given.
 */
import type { Writable } from "node:stream"
import Fastify, { type FastifyInstance } from "fastify"
import rateLimit from "@fastify/rate-limit"
import { rateLimitKeyGenerator } from "../../../lib/rate-limit-key.js"
import { requestLogSerializer } from "../../../lib/log-redaction.js"
import { createChannelSubscriber, type SubscriberConnection } from "../../lib/editor-agent/channel-subscriber.js"
import { namespaceFor } from "../../lib/editor-agent/keys.js"
import { createRelay, type Relay } from "../../lib/editor-agent/relay.js"
import { createSessionStore, type EditorAgentRedis, type SessionStore } from "../../lib/editor-agent/sessions.js"
import { createRunStore, type RunStore } from "../../lib/editor-agent/run-store.js"
import { createExportStore, type ExportStore } from "../../lib/editor-agent/export-store.js"
import { FakeRedisServer } from "../../lib/editor-agent/__tests__/fake-editor-agent-redis.js"

export const ME = "00000000-0000-4000-8000-000000000001"
export const OTHER = "00000000-0000-4000-8000-000000000002"
export const PROJECT = "00000000-0000-4000-8000-0000000000a1"

/** A real Redis for the store and relays: a command connection each, a subscriber per relay, under `namespace`. */
export interface TestRedis {
  namespace: string
  command(): EditorAgentRedis
  subscriber(): SubscriberConnection
}

export interface TestApp {
  app: FastifyInstance
  /** The in-memory twin (unused when the app runs on a real Redis). */
  server: FakeRedisServer
  store: SessionStore
  /** The session's Edit with AI runs, on the same Redis. */
  runs: RunStore
  /** The session's exports, on the same Redis. */
  exports: ExportStore
  /** The relay of the process the routes run in. */
  relay: Relay
  /** A relay standing for another process (the one an agent's call reached). */
  otherProcess: Relay
  /** Moves the clock the store and relays read forward (Redis key lifetimes are not moved). */
  advance(ms: number): void
}

export function jwt(userId = ME): Record<string, string> {
  return { "x-test-user": userId, "x-test-kind": "jwt" }
}

export async function buildTestApp(
  register: (app: FastifyInstance, deps: { store: SessionStore; relay: Relay; runs: RunStore; exports: ExportStore }) => Promise<void>,
  opts: { forceCloseConnections?: boolean; redis?: TestRedis; logStream?: Writable } = {},
): Promise<TestApp> {
  const server = new FakeRedisServer()
  const real = opts.redis
  const namespace = real?.namespace ?? namespaceFor("https://app.test.example")
  const command = (): EditorAgentRedis => (real ? real.command() : server.client())
  const subscriber = (): SubscriberConnection => (real ? real.subscriber() : server.subscriber())
  let shift = 0
  const now = () => Date.now() + shift
  const storeClient = command()
  const store = createSessionStore({ redis: async () => storeClient, namespace, now })
  const runs = createRunStore({ redis: async () => storeClient, namespace, now })
  const exports = createExportStore({ redis: async () => storeClient, namespace, now })
  const relayFor = (processId: string) => {
    const client = command()
    return createRelay({ store, redis: async () => client, namespace, processId, now, subscriber: createChannelSubscriber(subscriber) })
  }
  const relay = relayFor("routes")
  const otherProcess = relayFor("agent-call")

  // Open streams are cut on close, so a test that failed midway still ends (a test of the
  // routes' own shutdown turns it off: the production app leaves open requests to finish).
  const app = Fastify({
    forceCloseConnections: opts.forceCloseConnections ?? true,
    // Every line the app logs, at every level, for a test of what is logged (requests as the app's own logger writes them).
    ...(opts.logStream ? { logger: { level: "trace", stream: opts.logStream, serializers: { req: requestLogSerializer } } } : {}),
  })
  await app.register(rateLimit, {
    global: false,
    keyGenerator: rateLimitKeyGenerator,
    errorResponseBuilder: () => ({ statusCode: 429, error: { code: "rate_limit_exceeded", message: "Too many requests." } }),
  })
  app.addHook("preHandler", async (req) => {
    const user = req.headers["x-test-user"]
    const kind = req.headers["x-test-kind"]
    if (typeof user === "string") req.userId = user
    if (kind === "jwt" || kind === "internal") req.authKind = kind
    if (kind === "app_token") {
      req.authKind = "app_token"
      req.appAuthorization = { appId: "app", authorizationId: "auth", scopes: [] } as never
    }
    if (kind === "api_token") {
      req.authKind = "api_token"
      req.apiToken = { id: "tok" } as never
    }
  })
  await register(app, { store, relay, runs, exports })
  await app.ready()
  return { app, server, store, runs, exports, relay, otherProcess, advance: (ms) => void (shift += ms) }
}

export function panel(secret: string, userId = ME): Record<string, string> {
  return { ...jwt(userId), "x-editor-panel": secret }
}

/** Opens a session for ME on PROJECT and pairs a tab with it. */
export async function pairedSession(t: TestApp) {
  const created = await t.store.create({ userId: ME, appId: "app-1", clientName: "Claude", agentName: "editor-bot", grant: "edit", projectId: PROJECT })
  const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
  if (res.statusCode !== 200) throw new Error(`pairing failed: ${res.statusCode} ${res.body}`)
  const body = res.json() as { sessionId: string; panelSecret: string; rejoinToken: string }
  return { sessionId: body.sessionId, panelSecret: body.panelSecret, rejoinToken: body.rejoinToken, token: created.token }
}

export async function until(check: () => Promise<boolean> | boolean, withinMs = 10_000): Promise<void> {
  // A deadline, not a count of tries: on a loaded runner each check itself can take long.
  const deadline = Date.now() + withinMs
  for (;;) {
    if (await check()) return
    if (Date.now() >= deadline) throw new Error("timed out waiting")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export type StreamEventSeen = { type: string; data: Record<string, unknown> }

/** Opens the SSE stream over a real socket and collects its events. */
export async function openStream(base: string, sessionId: string, headers: Record<string, string>) {
  const controller = new AbortController()
  const res = await fetch(`${base}/v1/editor-agent/sessions/${sessionId}/stream`, { headers, signal: controller.signal })
  const events: StreamEventSeen[] = []
  let ended = false
  if (res.ok && res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          for (let at = buffer.indexOf("\n\n"); at >= 0; at = buffer.indexOf("\n\n")) {
            const chunk = buffer.slice(0, at)
            buffer = buffer.slice(at + 2)
            if (chunk.startsWith("data: ")) events.push(JSON.parse(chunk.slice(6)) as StreamEventSeen)
          }
        }
      } catch {
        // Aborted by the test.
      } finally {
        ended = true
      }
    })()
  }
  /** The stream id the server's pings name, once one came. */
  const pingedId = () => (events.find((e) => e.type === "editor_ping")?.data.streamId as string | undefined) ?? null
  return { res, events, close: () => controller.abort(), isEnded: () => ended, pingedId }
}
