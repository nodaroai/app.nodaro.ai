import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { posix } from "node:path"
import ts from "typescript"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import { db, seedProject, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { editorProjectRoutes } from "../editor-projects.js"
import { editorProjectReadScope, editorProjectWriteScope } from "../../lib/editor-projects/app-scopes.js"
import { SCOPES_WITHOUT_CONSENT } from "../../../lib/scopes.js"
import { eachSourceFile, SCAN_TIMEOUT_MS, walk } from "../../../lib/__tests__/source-scan.js"
import {
  ME, OTHER, TAB, TAB2, asCaller, envelope, heldProject, json, patchFile, putFile, saveWhole, startApp, stopApp, type Caller,
} from "./editor-projects-harness.js"

/**
 * What a connected app (an OAuth app token) needs on the editor-project
 * routes: `editor:read` to read, `editor:write` with it to change anything,
 * the editor scopes a person grants only on the consent screen. A library
 * scope (`assets:*`), or any other scope a client gets without that click,
 * opens none of them. A person's own session and their personal API key are
 * not scope-checked, and are unchanged. A request on the internal lane, which
 * carries no app token, finds no route, the MCP server's hop or any other
 * (`refuseTheInternalLane`; every route, through `mcpInject` itself and
 * unmarked: `editor-projects-internal-lane.test.ts`).
 */

beforeEach(startApp)
afterEach(stopApp)

/** One project of mine, saved twice with a version of the first save between: every route below answers 200 on it. */
async function scene() {
  db.reset()
  storage.reset()
  const p = heldProject()
  await saveWhole(p, { a: 1 })
  const cut = await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "First", author: "you", holder: TAB })
  expect(cut.statusCode, cut.body).toBe(200)
  const current = await saveWhole(p, { a: 2 })
  return { p, current }
}
type Scene = Awaited<ReturnType<typeof scene>>

/** What a request could change: the rows and the stored files. */
const rowsAndFiles = () => ({
  projects: db.projects,
  versions: db.versions,
  puts: storage.puts.length,
  deleted: storage.deleted.length,
  objects: [...storage.objects.keys()].sort(),
})
/** That, and every database call: a refused request must not reach the database at all. */
const stateOf = () => JSON.stringify({ ...rowsAndFiles(), rpcCalls: db.rpcCalls.length })

const next = envelope({ a: 3 })
type Call = readonly [label: string, route: string, call: (s: Scene) => ReturnType<typeof json>]

/** A well-formed request to every route, by the route it reaches. */
const CALLS: readonly Call[] = [
  ["list", "GET /v1/editor-projects", () => json("GET", "/v1/editor-projects")],
  ["list (HEAD)", "HEAD /v1/editor-projects", () => json("HEAD", "/v1/editor-projects")],
  ["create", "POST /v1/editor-projects", () => json("POST", "/v1/editor-projects", { name: "New" })],
  ["read", "GET /v1/editor-projects/:id", ({ p }) => json("GET", `/v1/editor-projects/${p.id}`)],
  ["read (HEAD)", "HEAD /v1/editor-projects/:id", ({ p }) => json("HEAD", `/v1/editor-projects/${p.id}`)],
  ["rename", "PATCH /v1/editor-projects/:id", ({ p }) => json("PATCH", `/v1/editor-projects/${p.id}`, { name: "Renamed" })],
  ["delete", "DELETE /v1/editor-projects/:id", ({ p }) => json("DELETE", `/v1/editor-projects/${p.id}`)],
  ["claim (takeover)", "POST /v1/editor-projects/:id/claim", ({ p }) => json("POST", `/v1/editor-projects/${p.id}/claim`, { holder: TAB2, takeover: true })],
  ["release", "POST /v1/editor-projects/:id/release", ({ p }) => json("POST", `/v1/editor-projects/${p.id}/release`, { holder: TAB })],
  ["read the file", "GET /v1/editor-projects/:id/file", ({ p }) => json("GET", `/v1/editor-projects/${p.id}/file`)],
  ["read a version's file", "GET /v1/editor-projects/:id/file", ({ p }) => json("GET", `/v1/editor-projects/${p.id}/file?version=1`)],
  ["read the file (HEAD)", "HEAD /v1/editor-projects/:id/file", ({ p }) => json("HEAD", `/v1/editor-projects/${p.id}/file`)],
  ["save whole", "PUT /v1/editor-projects/:id/file", ({ p }) => putFile(p.id, next.gz, next.hash)],
  ["save a patch", "PATCH /v1/editor-projects/:id/file", ({ p, current }) =>
    patchFile(p.id, [{ op: "replace", path: "/a", value: 3 }], current.hash, next.hash)],
  ["cut a version", "POST /v1/editor-projects/:id/versions", ({ p }) =>
    json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Second", author: "you", holder: TAB })],
  ["restore a version", "POST /v1/editor-projects/:id/versions/:n/restore", ({ p }) =>
    json("POST", `/v1/editor-projects/${p.id}/versions/1/restore`, { holder: TAB })],
]

const isRead = (route: string) => route.startsWith("GET ") || route.startsWith("HEAD ")

/** The routes the editor-project plugin registers, each with its preHandlers. */
async function registeredRoutes(): Promise<Map<string, unknown[]>> {
  const seen = new Map<string, unknown[]>()
  const probe = Fastify({ logger: false })
  probe.addHook("onRoute", (opts) => {
    for (const method of [opts.method].flat()) seen.set(`${method} ${opts.url}`, [opts.preHandler].flat().filter((h) => h !== undefined))
  })
  await probe.register(editorProjectRoutes)
  await probe.ready()
  await probe.close()
  return seen
}

describe("the rule every editor-project route declares for a connected app", () => {
  it("every route is under /v1/editor-projects, has a request below, and carries exactly its gate: GET and HEAD the read one, every other the write one", async () => {
    const seen = await registeredRoutes()
    expect([...seen.keys()].filter((route) => !route.split(" ")[1]!.startsWith("/v1/editor-projects"))).toEqual([])
    // A new route needs a request in CALLS, so the matrix below holds it too.
    expect([...seen.keys()].sort()).toEqual([...new Set(CALLS.map(([, route]) => route))].sort())
    for (const [route, handlers] of seen) {
      expect(handlers.length, route).toBe(1)
      expect(handlers[0], route).toBe(isRead(route) ? editorProjectReadScope : editorProjectWriteScope)
    }
  })

  it("no other source file registers a route under /v1/editor-projects", { timeout: SCAN_TIMEOUT_MS }, () => {
    const ROUTE_FILES = new Set(["ee/routes/editor-projects.ts", "ee/routes/editor-projects-file.ts", "ee/routes/editor-projects-versions.ts"])
    const outside: string[] = []
    eachSourceFile(["/v1/editor-projects"], (sf, rel) => {
      walk(sf, (n) => {
        if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)) && n.text.startsWith("/v1/editor-projects")) {
          if (!ROUTE_FILES.has(rel)) outside.push(`${rel}: ${n.text}`)
        }
      })
    })
    expect(outside).toEqual([])
  })

  /**
   * The modules that read and write a person's projects, their versions and
   * their stored files. A new importer is a new way to reach the projects
   * around the routes' gates: it fails here until it is listed with why it
   * may (a route that reaches them answers to its own scope rule).
   */
  const DATA_MODULES = ["rows", "store", "version-store", "bucket"].map((name) => `ee/lib/editor-projects/${name}.ts`)
  const DATA_IMPORTERS: Readonly<Record<string, string>> = {
    "ee/routes/editor-projects.ts": "The REST routes: a connected app passes only with the editor scopes (app-scopes.ts, held above).",
    "ee/routes/editor-projects-file.ts": "The REST save routes: a connected app passes only with the editor scopes (app-scopes.ts, held above).",
    "ee/routes/editor-projects-versions.ts": "The REST version routes: a connected app passes only with the editor scopes (app-scopes.ts, held above).",
    "ee/routes/editor-agent-internal.ts":
      "The editor-session routes, reached only by the MCP hop for an OAuth app's session holding editor:read (agentOf); it reads one of the caller's own projects to open a session on it.",
    "ee/lib/editor-agent/project-reads.ts":
      "An agent's reads of the caller's own projects (EDITOR_AGENT_FEATURES lists `projects`), reached only from the editor-session routes the MCP hop calls for an OAuth app's session holding editor:read (agentOf); it reads, never writes, and answers no address, key or hash.",
    "ee/lib/editor-agent/export-wire.ts":
      "A finished export's version, checked for the panel's own report route (the person's sign-in and the session's panel secret, EDITOR_AGENT_FEATURES lists `export`): it reads whether the caller's own project has a version of that number labelled Exported, never writes, and answers only the number.",
    "app.ts": "Resolves the private bucket once at boot so a misconfiguration is logged; reads no project.",
    "ee/lib/editor-projects/store.ts": "The data layer itself: stored file keys and reads over the bucket.",
    "ee/lib/editor-projects/version-store.ts": "The data layer itself: versions over the rows and the stored files.",
    "ee/lib/editor-projects/storage-ceiling.ts": "The data layer itself: the stored-files ceiling, summed from the rows.",
    "ee/lib/editor-projects/named-files-backfill.ts": "A backfill of stored file names started at boot (server.ts); no request reaches it.",
    "ee/lib/account-erasure/storage.ts": "The admin-only account erasure (requireAdmin, never an app): lists and deletes the erased account's own project files; answers no address, key or hash.",
  }

  it("only the listed files import the editor-project data modules", { timeout: SCAN_TIMEOUT_MS }, () => {
    const importers = new Set<string>()
    eachSourceFile(["rows.js", "store.js", "bucket.js"], (sf, rel) => {
      walk(sf, (n) => {
        let spec: string | undefined
        if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) spec = n.moduleSpecifier.text
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) spec = n.arguments[0].text
        if (!spec?.startsWith(".")) return
        const target = posix.normalize(posix.join(posix.dirname(rel), spec)).replace(/\.js$/, ".ts")
        if (DATA_MODULES.includes(target) && rel !== target) importers.add(rel)
      })
    })
    // Anti-vacuity: the scan sees the routes' own imports.
    expect(importers.has("ee/routes/editor-projects.ts")).toBe(true)
    expect([...importers].sort()).toEqual(Object.keys(DATA_IMPORTERS).sort())
  })
})

describe("who reaches the editor-project routes", () => {
  /** Sends every request as `caller`, each on a fresh scene; answers the status, the body, and whether anything changed. */
  async function sendAll(caller: Caller) {
    const out: Array<{ label: string; route: string; status: number; body: unknown; changed: boolean }> = []
    for (const [label, route, call] of CALLS) {
      const s = await scene()
      const before = stateOf()
      const res = await asCaller(caller, () => call(s))
      // A HEAD answer has no body; a file read's is gzip.
      const isJson = res.body.length > 0 && String(res.headers["content-type"] ?? "").startsWith("application/json")
      out.push({ label, route, status: res.statusCode, body: isJson ? res.json() : null, changed: stateOf() !== before })
    }
    return out
  }

  const refusal = (scope: string) => ({ error: { code: "insufficient_scope", message: `Missing required scope: ${scope}`, missingScope: scope } })

  /** Every refusal is the API's insufficient_scope naming `scope` (a HEAD answer has no body), and changes nothing. */
  function expectRefused(results: Awaited<ReturnType<typeof sendAll>>, scope: string) {
    for (const r of results) {
      expect(r.status, r.label).toBe(403)
      if (!r.route.startsWith("HEAD ")) expect(r.body, r.label).toEqual(refusal(scope))
      expect(r.changed, r.label).toBe(false)
    }
  }

  function expectAnswered(results: Awaited<ReturnType<typeof sendAll>>) {
    for (const r of results) expect(r.status, `${r.label}: ${JSON.stringify(r.body)}`).toBe(200)
  }

  it("a person's own session reaches every route, as before", async () => {
    expectAnswered(await sendAll({ kind: "session" }))
  })

  it("a personal API key reaches every route, as before", async () => {
    expectAnswered(await sendAll({ kind: "api_token" }))
  })

  it.each([
    ["an internal request with no mark", { kind: "internal" }],
    ["the MCP server's internal hop", { kind: "mcp" }],
  ] as const)("%s finds no route, on every route, and changes nothing", async (_label, caller) => {
    for (const r of await sendAll(caller)) {
      expect(r.status, r.label).toBe(404)
      expect(r.changed, r.label).toBe(false)
    }
  })

  it("an app holding only assets:read and assets:write is refused every route, naming editor:read, and changes nothing", async () => {
    expectRefused(await sendAll({ kind: "app", scopes: ["assets:read", "assets:write"] }), "editor:read")
  })

  it("an app holding every scope a client gets without a consent click is refused every route", async () => {
    expectRefused(await sendAll({ kind: "app", scopes: SCOPES_WITHOUT_CONSENT }), "editor:read")
  })

  it("an app holding editor:read reads, and is refused every change, naming editor:write", async () => {
    const results = await sendAll({ kind: "app", scopes: ["editor:read", "assets:write"] })
    expectAnswered(results.filter((r) => isRead(r.route)))
    expectRefused(results.filter((r) => !isRead(r.route)), "editor:write")
  })

  it("an app holding editor:write without editor:read is refused every route, naming editor:read", async () => {
    expectRefused(await sendAll({ kind: "app", scopes: ["editor:write", "assets:read", "assets:write"] }), "editor:read")
  })

  it("an app holding editor:read and editor:write reaches every route", async () => {
    expectAnswered(await sendAll({ kind: "app", scopes: ["editor:read", "editor:write"] }))
  })

  it("an app holding both editor scopes still finds another person's project not found on every route, and changes nothing", async () => {
    const theirs = (): ProjectRow =>
      seedProject({ user_id: OTHER, holder_id: TAB, holder_seen_at: new Date().toISOString(), content_hash: "a".repeat(64) })
    for (const [label, route, call] of CALLS.filter(([, r]) => r.includes("/:id"))) {
      db.reset()
      storage.reset()
      const p = theirs()
      const before = JSON.stringify(rowsAndFiles())
      const res = await asCaller({ kind: "app", scopes: ["editor:read", "editor:write"] }, () => call({ p, current: envelope({ a: 2 }) } as Scene))
      expect(res.statusCode, label).toBe(404)
      if (!route.startsWith("HEAD ")) expect(res.json(), label).toEqual({ error: "not_found" })
      expect(JSON.stringify(rowsAndFiles()), label).toBe(before)
    }
    // The list is the caller's own.
    db.reset()
    theirs()
    const list = await asCaller({ kind: "app", scopes: ["editor:read"] }, () => json("GET", "/v1/editor-projects", undefined, ME))
    expect(list.json()).toEqual({ projects: [] })
  })
})
