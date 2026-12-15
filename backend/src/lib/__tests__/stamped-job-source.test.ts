// @test-watches backend/src/**/*.ts
/**
 * The surface a job ROW records (`jobs.source` / `source_detail`) for a run
 * a plugin route starts and the steps its worker starts (Video Remake's run
 * and its engine's children, the shape every private plugin uses): the
 * surface of the person's original request, on the run and on every step.
 *
 *  - the run (a plugin route's `tk.http.insertJobWithProvenance`, Video
 *    Remake's lane) records the request's own surface: the web, the API, an
 *    OAuth app, and MCP, which reaches the route over `mcpInject` and records
 *    `mcp` with the client's name whether or not the tool's body says so;
 *  - a child (`tk.http.workerRequest` with a parent job, from the worker,
 *    outside any request) records its parent's, and a grandchild the root's;
 *  - a row records its parent's surface only together with its parent's id:
 *    the plugin toolkit's own lane, which stamps no parent, records the hop;
 *  - a top-level job reads no parent, on every insert lane;
 *  - an internal call nothing server-side vouches for still records
 *    `internal`, and nothing a caller sends (a body, a header) can name a
 *    parent or a surface.
 *
 * Through the REAL auth hook, against stand-in routes that create their job
 * through the platform's own funnels.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { has, type QueryResult, type RecordedQuery } from "./fake-supabase-query.js"

const USER = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const APP_ID = "00000000-0000-4000-8000-0000000000a1"
/** A job id no row has. */
const NO_ROW = "00000000-0000-4000-8000-0000000009f9"
const WEB_TOKEN = "web-session-token"
const API_TOKEN = `ndr_${"a".repeat(64)}`
const APP_TOKEN = "ndr_app_probe"

/** A stand-in for Video Remake's own route: its run through the toolkit's `insertJobWithProvenance`. */
const RUN_ROUTE = "/v1/probe-remake"
/** A stand-in for a core route a child reaches (`/v1/generate-video`): its job through `insertJobIdempotent`. */
const STEP_ROUTE = "/v1/probe-step"
/** A stand-in for a plugin route on the toolkit's own lane (`tk.http.insertJobWithIdempotencyKey`). */
const PLUGIN_LANE = "/v1/probe-plugin-lane"
/** A core route on `insertJob` (one row). */
const SINGLE_ROUTE = "/v1/probe-single"
/** A core route on `insertJobs` (a batch of two rows). */
const BATCH_ROUTE = "/v1/probe-batch"

const db = vi.hoisted(() => ({
  log: [] as RecordedQuery[],
  respond: null as null | ((q: RecordedQuery) => QueryResult),
}))
const inserted = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  next: 0,
  /** The next id a stand-in insert hands out, and its row kept. */
  keep(row: Record<string, unknown>): string {
    const id = `00000000-0000-4000-8000-${String(0x1a1 + this.next++).padStart(12, "0")}`
    this.rows.push({ ...row, id })
    return id
  },
}))

vi.mock("../supabase.js", async () => {
  const { makeFakeFrom } = await import("./fake-supabase-query.js")
  return {
    supabase: {
      from: makeFakeFrom(db.log, (q) => db.respond!(q)),
      auth: {
        getUser: vi.fn(async (token: string) =>
          token === "web-session-token"
            ? { data: { user: { id: "00000000-0000-4000-8000-000000000001", app_metadata: {} } }, error: null }
            : { data: { user: null }, error: new Error("Invalid token") }),
      },
    },
  }
})
vi.mock("../queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("../idempotent-insert.js", () => ({
  insertWithIdempotencyKey: vi.fn(async (_t: string, row: Record<string, unknown>) => ({ row: { id: inserted.keep(row) }, created: true })),
}))
vi.mock("../access-blocks.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../access-blocks.js")>()),
  isUserBlocked: vi.fn(async () => false),
}))
vi.mock("../job-policy-audit.js", () => ({ recordJobPolicyDecision: vi.fn(), hashGateSubject: vi.fn(() => "h") }))

import { registerAuthHook } from "../../middleware/auth.js"
import { insertJob, insertJobIdempotent, insertJobs } from "../insert-job.js"
import { sendInternalError } from "../http-errors.js"
import { buildToolkit } from "../private-plugins/toolkit.js"
import { mcpInject } from "../mcp/internal-request.js"
import { newSession } from "../mcp/session.js"
import type { Scope } from "../scopes.js"
import { deriveJobSource, mcpJobSource, withEditorAgentRun } from "../job-source.js"

const SECRET = process.env.INTERNAL_ORCHESTRATOR_SECRET as string

let app: FastifyInstance

beforeAll(async () => {
  app = Fastify({ logger: false })
  registerAuthHook(app)
  app.post(RUN_ROUTE, async (req, reply) => {
    try {
      const job = await buildToolkit().http.insertJobWithProvenance!(
        req, { user_id: req.userId!, status: "pending", input_data: { type: "probe-run" } }, null,
      )
      return { jobId: job.id }
    } catch (err) {
      return sendInternalError(reply, req, err, "probe run")
    }
  })
  app.post(STEP_ROUTE, async (req, reply) => {
    try {
      const { row } = await insertJobIdempotent(req, { user_id: req.userId!, status: "pending", input_data: { type: "probe-step" } }, null)
      return { jobId: row.id }
    } catch (err) {
      return sendInternalError(reply, req, err, "probe step")
    }
  })
  app.post(SINGLE_ROUTE, async (req, reply) => {
    const { data, error } = await insertJob(req, { user_id: req.userId!, status: "pending", input_data: { type: "probe-single" } })
    return error ? sendInternalError(reply, req, error, "probe single") : { jobId: data.id }
  })
  app.post(BATCH_ROUTE, async (req, reply) => {
    const row = { user_id: req.userId!, status: "pending", input_data: { type: "probe-batch" } }
    const { data, error } = await insertJobs(req, [row, row])
    return error ? sendInternalError(reply, req, error, "probe batch") : { jobIds: data.map((r) => r.id) }
  })
  app.post(PLUGIN_LANE, async (req, reply) => {
    const { own } = (req.body ?? {}) as { own?: string }
    try {
      const job = await buildToolkit().http.insertJobWithIdempotencyKey(
        { user_id: req.userId!, status: "pending", input_data: { type: "probe-lane" }, ...(own ? { source: own } : {}) },
        null, undefined, req,
      )
      return { jobId: job.id }
    } catch (err) {
      return sendInternalError(reply, req, err, "probe lane")
    }
  })
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

beforeEach(() => {
  db.log.length = 0
  inserted.rows.length = 0
  inserted.next = 0
  db.respond = (q) => {
    if (q.table === "api_tokens") {
      return { data: { id: "tok-1", user_id: USER, name: "probe", workflow_ids: [], rate_limit: 30, token_hash: "h", is_active: true, workspace_id: null }, error: null }
    }
    if (q.table === "developer_app_tokens") {
      return {
        data: {
          id: "app-tok-1", authorization_id: "auth-1", expires_at: null, revoked_at: null, grant_type: "authorization_code",
          developer_app_authorizations: {
            id: "auth-1", app_id: APP_ID, user_id: USER, scopes_granted: ["workflows:execute"], revoked_at: null,
            monthly_spend_cap_credits: null, developer_apps: { kind: "user", owner_user_id: null },
          },
        },
        error: null,
      }
    }
    // An insert through the funnel's own call (`insertJob`, `insertJobs`): kept, with its ids.
    const insert = q.table === "jobs" ? q.ops.find((op) => op.m === "insert") : undefined
    if (insert) {
      const rows = insert.a[0] as Record<string, unknown> | Record<string, unknown>[]
      return Array.isArray(rows)
        ? { data: rows.map((r) => ({ id: inserted.keep(r) })), error: null }
        : { data: { id: inserted.keep(rows) }, error: null }
    }
    // A job read by id: the row the stand-in insert stored, only as its owner's.
    if (q.table === "jobs" && has(q, "select", "source, source_detail")) {
      const row = inserted.rows.find((r) => has(q, "eq", "id", r.id) && has(q, "eq", "user_id", r.user_id))
      return { data: row ? { source: row.source ?? null, source_detail: row.source_detail ?? null } : null, error: null }
    }
    return { data: null, error: null }
  }
})

const rowOf = (id: unknown) => {
  const row = inserted.rows.find((r) => r.id === id)
  expect(row, `no row ${String(id)}`).toBeDefined()
  return row!
}
const surfaceOf = (id: unknown) => {
  const row = rowOf(id)
  return { source: row.source, source_detail: row.source_detail ?? null }
}
const parentReads = () => db.log.filter((q) => q.table === "jobs" && has(q, "select", "source, source_detail"))
const jobIdIn = (res: { statusCode: number; body: string }): string => {
  expect(res.statusCode, res.body).toBe(200)
  return (JSON.parse(res.body) as { jobId: string }).jobId
}

/** The worker's step: a child of `parentJobId`, sent from outside any request, as a job's handler does. */
const step = async (parentJobId: string, url: string = STEP_ROUTE, payload: object = {}) =>
  jobIdIn(await buildToolkit({ workerApp: async () => app }).http.workerRequest!({
    method: "POST", url, userId: USER, parentJobId, payload,
  }))

const mcp = (clientName = "Claude") =>
  newSession({ userId: USER, scopes: ["workflows:execute", "assets:write"] as Scope[], clientName })

describe("a run started from each door, and the steps it starts", () => {
  it("the web: the run, its child and its grandchild record the browser's surface", async () => {
    const run = jobIdIn(await app.inject({
      method: "POST", url: RUN_ROUTE,
      headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: {},
    }))
    expect(surfaceOf(run)).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(parentReads()).toHaveLength(0)

    const child = await step(run)
    expect(rowOf(child).parent_job_id).toBe(run)
    expect(surfaceOf(child)).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(parentReads()).toHaveLength(1)

    const grandchild = await step(child)
    expect(rowOf(grandchild).parent_job_id).toBe(child)
    expect(surfaceOf(grandchild)).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(parentReads()).toHaveLength(2)
  })

  it("an API key: the run and its child record `api`", async () => {
    const run = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${API_TOKEN}` }, payload: {} }))
    expect(surfaceOf(run)).toEqual({ source: "api", source_detail: null })
    expect(parentReads()).toHaveLength(0)
    expect(surfaceOf(await step(run))).toEqual({ source: "api", source_detail: null })
  })

  it("the SDK: the run and its child record the client header's label", async () => {
    const run = jobIdIn(await app.inject({
      method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${API_TOKEN}`, "x-nodaro-client": "sdk/2.40.0" }, payload: {},
    }))
    expect(surfaceOf(run)).toEqual({ source: "sdk", source_detail: "sdk/2.40.0" })
    expect(parentReads()).toHaveLength(0)
    expect(surfaceOf(await step(run))).toEqual({ source: "sdk", source_detail: "sdk/2.40.0" })
  })

  it("an OAuth app: the run and its child record the app", async () => {
    const run = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${APP_TOKEN}` }, payload: {} }))
    expect(surfaceOf(run)).toEqual({ source: "app", source_detail: APP_ID })
    expect(parentReads()).toHaveLength(0)
    expect(surfaceOf(await step(run))).toEqual({ source: "app", source_detail: APP_ID })
  })

  it("MCP: a tool whose body carries no mcp_client (video_remake's) records `mcp` and the client, and so do its steps", async () => {
    const run = jobIdIn(await mcpInject(app, mcp(), { method: "POST", url: RUN_ROUTE, payload: {} }))
    expect(rowOf(run)).not.toHaveProperty("mcp_client")
    expect(surfaceOf(run)).toEqual({ source: "mcp", source_detail: "Claude" })
    expect(parentReads()).toHaveLength(0)
    const child = await step(run)
    expect(surfaceOf(child)).toEqual({ source: "mcp", source_detail: "Claude" })
    expect(surfaceOf(await step(child))).toEqual({ source: "mcp", source_detail: "Claude" })
  })

  it("MCP: a tool that sends mcp_client records exactly the same values (and keeps its column)", async () => {
    const name = "A client with a name longer than fifty characters, cut the same way"
    const withField = jobIdIn(await mcpInject(app, mcp(name), { method: "POST", url: RUN_ROUTE, payload: { mcp_client: name } }))
    const without = jobIdIn(await mcpInject(app, mcp(name), { method: "POST", url: RUN_ROUTE, payload: {} }))
    expect(surfaceOf(withField)).toEqual(surfaceOf(without))
    expect(surfaceOf(without)).toEqual({ source: "mcp", source_detail: name.slice(0, 50) })
    expect(rowOf(withField).mcp_client).toBe(name.slice(0, 50))
    expect(rowOf(without)).not.toHaveProperty("mcp_client")
  })

  it("the plugin toolkit's own lane stamps no parent, so a child there records the hop, never its parent's surface", async () => {
    const run = jobIdIn(await app.inject({
      method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${APP_TOKEN}` }, payload: {},
    }))
    const onLane = rowOf(await step(run, PLUGIN_LANE))
    // Both or neither: a row with the app's surface and no parent would be a top-level job of the app.
    expect(onLane).not.toHaveProperty("parent_job_id")
    expect({ source: onLane.source, source_detail: onLane.source_detail ?? null }).toEqual({ source: "internal", source_detail: null })
    expect(parentReads()).toHaveLength(0)
  })

  it("the plugin toolkit's own lane, reached over MCP, records `mcp`; the plugin's own column wins", async () => {
    const run = jobIdIn(await app.inject({
      method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://studio.nodaro.ai" }, payload: {},
    }))
    expect(surfaceOf(jobIdIn(await mcpInject(app, mcp(), { method: "POST", url: PLUGIN_LANE, payload: {} }))))
      .toEqual({ source: "mcp", source_detail: "Claude" })
    expect(rowOf(await step(run, PLUGIN_LANE, { own: "web" })).source).toBe("web")
  })

  it("insertJob: a top-level job reads no parent; a child records its parent's surface and id", async () => {
    const top = jobIdIn(await app.inject({
      method: "POST", url: SINGLE_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: {},
    }))
    expect(surfaceOf(top)).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(rowOf(top)).not.toHaveProperty("parent_job_id")
    expect(parentReads()).toHaveLength(0)
    const child = await step(top, SINGLE_ROUTE)
    expect(rowOf(child).parent_job_id).toBe(top)
    expect(surfaceOf(child)).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(parentReads()).toHaveLength(1)
  })

  it("insertJobs: a batch reads its parent once, and every row records its surface and id", async () => {
    const top = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${API_TOKEN}`, "x-nodaro-client": "cli/3.1.0" }, payload: {} }))
    const asTop = await app.inject({ method: "POST", url: BATCH_ROUTE, headers: { authorization: `Bearer ${API_TOKEN}` }, payload: {} })
    expect(asTop.statusCode, asTop.body).toBe(200)
    for (const id of (JSON.parse(asTop.body) as { jobIds: string[] }).jobIds) {
      expect(surfaceOf(id)).toEqual({ source: "api", source_detail: null })
      expect(rowOf(id)).not.toHaveProperty("parent_job_id")
    }
    expect(parentReads()).toHaveLength(0)

    const res = await buildToolkit({ workerApp: async () => app }).http.workerRequest!({
      method: "POST", url: BATCH_ROUTE, userId: USER, parentJobId: top, payload: {},
    })
    expect(res.statusCode, res.body).toBe(200)
    const ids = (JSON.parse(res.body) as { jobIds: string[] }).jobIds
    expect(ids).toHaveLength(2)
    for (const id of ids) {
      expect(rowOf(id).parent_job_id).toBe(top)
      expect(surfaceOf(id)).toEqual({ source: "cli", source_detail: "cli/3.1.0" })
    }
    expect(parentReads()).toHaveLength(1)
  })
})

describe("a child whose parent's surface cannot be read records `internal`, and is still created", () => {
  it("the parent read fails", async () => {
    const respond = db.respond!
    const run = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: {} }))
    db.respond = (q) => (q.table === "jobs" && has(q, "select", "source, source_detail") ? { data: null, error: { message: "down" } } : respond(q))
    const child = await step(run)
    expect(rowOf(child).parent_job_id).toBe(run)
    expect(surfaceOf(child)).toEqual({ source: "internal", source_detail: null })
  })

  it("the parent is read only as the caller's own job", async () => {
    const run = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: {} }))
    rowOf(run).user_id = OTHER
    expect(surfaceOf(await step(run))).toEqual({ source: "internal", source_detail: null })
    expect(parentReads()).toHaveLength(1)
    expect(has(parentReads()[0]!, "eq", "id", run) && has(parentReads()[0]!, "eq", "user_id", USER)).toBe(true)
  })

  it("a stored surface outside the closed set is not carried on", async () => {
    const run = jobIdIn(await app.inject({ method: "POST", url: RUN_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: {} }))
    rowOf(run).source = "something-else"
    expect(surfaceOf(await step(run))).toEqual({ source: "internal", source_detail: null })
  })
})

describe("nothing a caller sends names a parent or a surface", () => {
  const forged = {
    parentJobId: NO_ROW, parent_job_id: NO_ROW, source: "web", source_detail: "forged.example",
    provenance: { source: { source: "web", sourceDetail: "forged.example" } }, trustedPluginCaller: true,
  }

  it("an internal call no server code vouches for records `internal`, reads no parent and is no child", async () => {
    const res = await app.inject({
      method: "POST", url: STEP_ROUTE,
      headers: {
        "x-internal-orchestrator-secret": SECRET, "x-internal-user-id": USER,
        "x-parent-job-id": NO_ROW, "x-nodaro-source": "web", "x-trusted-plugin-caller": "true",
      },
      payload: forged,
    })
    const row = rowOf(jobIdIn(res))
    expect({ source: row.source, source_detail: row.source_detail ?? null }).toEqual({ source: "internal", source_detail: null })
    expect(row).not.toHaveProperty("parent_job_id")
    expect(parentReads()).toHaveLength(0)
  })

  it("a signed-in browser records its own surface, whatever its body says", async () => {
    const row = rowOf(jobIdIn(await app.inject({
      method: "POST", url: STEP_ROUTE, headers: { authorization: `Bearer ${WEB_TOKEN}`, origin: "https://nodaro.ai" }, payload: forged,
    })))
    expect({ source: row.source, source_detail: row.source_detail ?? null }).toEqual({ source: "web", source_detail: "nodaro.ai" })
    expect(row).not.toHaveProperty("parent_job_id")
    expect(parentReads()).toHaveLength(0)
  })

  it("a caller cannot claim the internal hop without the secret", async () => {
    const res = await app.inject({
      method: "POST", url: STEP_ROUTE,
      headers: { "x-internal-orchestrator-secret": "wrong", "x-internal-user-id": USER, origin: "https://nodaro.ai" }, payload: forged,
    })
    expect(res.statusCode).toBe(403)
    expect(inserted.rows).toHaveLength(0)
  })
})

describe("what the request itself is told is unchanged", () => {
  it("deriveJobSource still answers `internal` for the hops whose rows now record their caller", () => {
    // The gates that read the request (payg surface, consent, presence) see what they saw.
    expect(deriveJobSource({ isInternalCall: true, headers: {}, body: {} } as never)).toEqual({ source: "internal", sourceDetail: null })
  })

  it("mcpJobSource is exactly the derivation of a body carrying mcp_client", () => {
    for (const name of ["Claude", "x".repeat(120)]) {
      expect(mcpJobSource(name)).toEqual(deriveJobSource({ headers: {}, body: { mcp_client: name } } as never))
    }
    expect(mcpJobSource("")).toBeNull()
  })

  it("an editor agent run is named once on a detail that already names it (a child records its parent's)", () => {
    const named = withEditorAgentRun("nodaro.ai", "app-1")
    expect(named).toBe("nodaro.ai · editor agent app-1")
    expect(withEditorAgentRun(named, "app-1")).toBe(named)
    expect(withEditorAgentRun(withEditorAgentRun(null, "app-1"), "app-1")).toBe("editor agent app-1")
  })
})

describe("an app's spend counts the jobs it asked for, not the steps they start", () => {
  // A child records its parent's surface, so a run an app starts has `app` steps
  // too. Every query that sums an app's jobs reads top-level jobs only, as it
  // counted before children recorded a surface (a source scan: a new query that
  // sums `source = 'app'` jobs has to decide).
  const SRC = join(__dirname, "..", "..")
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path)
      return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : []
    })

  it("every jobs query filtered to `source = 'app'` leaves children out", () => {
    const sites: string[] = []
    for (const path of files(SRC)) {
      const text = readFileSync(path, "utf8")
      let at = text.indexOf('.eq("source", "app")')
      while (at !== -1) {
        // The chain: from its table to the filters that follow this one.
        const chain = text.slice(text.lastIndexOf(".from(", at), at + 300)
        if (chain.startsWith('.from("jobs")')) {
          sites.push(relative(SRC, path))
          expect(chain, relative(SRC, path)).toContain('.is("parent_job_id", null)')
        }
        at = text.indexOf('.eq("source", "app")', at + 1)
      }
    }
    expect(sites.sort()).toEqual(["ee/lib/credit-guard-impl.ts", "ee/routes/connected-instances.ts"])
  })
})
