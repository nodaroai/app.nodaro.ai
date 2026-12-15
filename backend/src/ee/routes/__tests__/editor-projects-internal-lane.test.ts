// The person-facing editor-project routes refuse the internal lane, on every route the plugin registers (read off the
// plugin itself, so a route added later is held too): a request authenticated by the internal secret finds no route,
// with the framework's own not-found answer, and reaches neither the database nor the stored files, however it is
// marked: the MCP server's hop as `mcpInject` makes it, each of its marks alone, the workflow engine's mark of a run an
// app started, and no mark at all. The lane carries no app token, so the routes' scope gates would read nothing on it.
// A person's own session is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import { config } from "../../../lib/config.js"
import { IMPORT_VIA_HEADER } from "../../../lib/import-via.js"
import { MCP_APP_HEADER, MCP_AUTH_KIND_HEADER } from "../../../lib/mcp-caller-auth.js"
import { mcpInject } from "../../../lib/mcp/internal-request.js"
import { newSession } from "../../../lib/mcp/session.js"
import { editorProjectRoutes } from "../editor-projects.js"
import { db, fakeSupabase, seedProject, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { ME, TAB } from "./editor-projects-harness.js"

/** Every route the editor-project plugin registers (its child plugins' included), as `[method, url]`. */
async function registeredRoutes(): Promise<Array<[string, string]>> {
  const seen: Array<[string, string]> = []
  const probe = Fastify({ logger: false })
  probe.addHook("onRoute", (opts) => {
    for (const method of [opts.method].flat()) seen.push([method, opts.url])
  })
  await probe.register(editorProjectRoutes)
  await probe.ready()
  await probe.close()
  return seen
}

/** The routes behind a stand-in for the auth hook: the internal secret is the internal lane, as the production hook reads it; `x-user-id` alone is a person's own session. */
async function appWithRoutes(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-internal-orchestrator-secret"] === config.INTERNAL_ORCHESTRATOR_SECRET) {
      req.authKind = "internal"
      req.isInternalCall = true
      const user = req.headers["x-internal-user-id"]
      if (typeof user === "string") req.userId = user
      return
    }
    const user = req.headers["x-user-id"]
    if (typeof user === "string") {
      req.userId = user
      req.authKind = "jwt"
    }
  })
  await app.register(editorProjectRoutes)
  await app.ready()
  return app
}

/** A route's path with every parameter filled: a project of mine for `:id`, version 1 for any other. */
const pathOf = (url: string, projectId: string) => url.replace(/:id\b/g, projectId).replace(/:[A-Za-z_]\w*/g, "1")
const bodyOf = (method: string) => (method === "GET" || method === "HEAD" || method === "DELETE" ? undefined : { name: "Renamed", holder: TAB, label: "x", author: "you" })

const session = () => newSession({ userId: ME, scopes: ["editor:read", "editor:write", "assets:read", "assets:write"], clientName: "Claude", callerAuthKind: "app_token", callerAppId: "app-1" })
const INTERNAL = () => ({ "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET, "x-internal-user-id": ME })

let app: FastifyInstance
let project: ProjectRow
beforeEach(async () => {
  db.reset()
  storage.reset()
  project = seedProject({ user_id: ME, holder_id: TAB, holder_seen_at: new Date().toISOString(), content_hash: "a".repeat(64) })
  app = await appWithRoutes()
})
afterEach(async () => {
  await app.close()
  vi.restoreAllMocks()
})

/**
 * Sends `send` for every route the plugin registers, and holds each answer to the framework's own not-found (no
 * route's handler answered) with nothing read or written: no database read or call, no stored file read, streamed,
 * written or deleted.
 */
async function expectNoRouteFound(send: (method: string, url: string) => Promise<LightMyRequestResponse>) {
  const routes = await registeredRoutes()
  // Anti-vacuity: the plugin's routes and its child plugins' are all seen.
  expect(routes.map(([method, url]) => `${method} ${url}`)).toEqual(expect.arrayContaining(["GET /v1/editor-projects", "PUT /v1/editor-projects/:id/file", "POST /v1/editor-projects/:id/versions/:n/restore"]))
  const reads = vi.spyOn(fakeSupabase, "from")
  const calls = vi.spyOn(fakeSupabase, "rpc")
  for (const [method, url] of routes) {
    const path = pathOf(url, project.id)
    const read = () => undefined
    const streamed = () => undefined
    storage.beforeRead = read
    storage.beforeStream = streamed
    const before = JSON.stringify({ projects: db.projects, versions: db.versions, puts: storage.puts, deleted: storage.deleted })
    const res = await send(method, path)
    const route = `${method} ${url}`
    expect(res.statusCode, route).toBe(404)
    if (method !== "HEAD") expect(res.json(), route).toEqual({ message: `Route ${method}:${path} not found`, error: "Not Found", statusCode: 404 })
    expect(reads, route).not.toHaveBeenCalled()
    expect(calls, route).not.toHaveBeenCalled()
    expect(storage.beforeRead, route).toBe(read)
    expect(storage.beforeStream, route).toBe(streamed)
    expect(JSON.stringify({ projects: db.projects, versions: db.versions, puts: storage.puts, deleted: storage.deleted }), route).toBe(before)
  }
}

describe("the internal lane on the editor-project routes", () => {
  it("the MCP server's hop, as mcpInject makes it, finds no route on any of them, and reads and writes nothing", async () => {
    await expectNoRouteFound((method, url) => {
      const payload = bodyOf(method)
      // HEAD is the framework's own twin of a GET; mcpInject is typed for the methods a tool sends.
      return mcpInject(app, session(), { method: method as "GET", url, ...(payload ? { payload } : {}) })
    })
  })

  it("a plain internal request, with no mark of the MCP hop, finds no route on any of them either", async () => {
    await expectNoRouteFound((method, url) => {
      const payload = bodyOf(method)
      return app.inject({ method: method as "GET", url, headers: INTERNAL(), ...(payload ? { payload } : {}) })
    })
  })

  it("the workflow engine's hop for a run an app started finds no route on any of them", async () => {
    await expectNoRouteFound((method, url) => {
      const payload = bodyOf(method)
      return app.inject({ method: method as "GET", url, headers: { ...INTERNAL(), [IMPORT_VIA_HEADER]: "app" }, ...(payload ? { payload } : {}) })
    })
  })

  it.each([
    ["the MCP way in", { [IMPORT_VIA_HEADER]: "mcp" }],
    ["the MCP session's credential", { [MCP_AUTH_KIND_HEADER]: "app_token" }],
    ["the MCP session's app", { [MCP_APP_HEADER]: "none" }],
  ])("an internal request carrying %s alone finds no route", async (_label, mark) => {
    const res = await app.inject({ method: "GET", url: "/v1/editor-projects", headers: { ...INTERNAL(), ...mark } })
    expect([res.statusCode, res.json()]).toEqual([404, { message: "Route GET:/v1/editor-projects not found", error: "Not Found", statusCode: 404 }])
  })

  it("a person's own session still reaches the routes, also naming the MCP marks without the internal secret", async () => {
    const own = await app.inject({ method: "GET", url: "/v1/editor-projects", headers: { "x-user-id": ME } })
    expect(own.statusCode, own.body).toBe(200)
    expect((own.json() as { projects: Array<{ id: string }> }).projects.map((p) => p.id)).toEqual([project.id])
    const marked = await app.inject({
      method: "GET",
      url: "/v1/editor-projects",
      headers: { "x-user-id": ME, [IMPORT_VIA_HEADER]: "mcp", [MCP_AUTH_KIND_HEADER]: "app_token", [MCP_APP_HEADER]: "app-1" },
    })
    expect(marked.statusCode, marked.body).toBe(200)
  })
})
