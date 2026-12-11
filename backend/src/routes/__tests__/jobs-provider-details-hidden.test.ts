import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify"

/**
 * The job reads on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): an admin reads every job
 * exactly as its owner does — no provider, no USD cost, no reconcile counter,
 * no provider words, the model fields out of `input_data`, a trend run's
 * failure masked. Which jobs an admin may open is unchanged: the admin flag
 * still decides the query. With the variable unset an admin reads what an
 * admin always read.
 *
 * The fake `jobs` table projects to the columns the route selected (as
 * PostgREST would) and records every filter the route put on its query.
 */

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/workflow-delete.js", () => ({ deleteJobWithPrivateMedia: vi.fn() }))
vi.mock("@/lib/job-owner-state.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/job-owner-state.js")>()),
  jobOwnerStateFor: async () => new Map(),
}))

import { jobRoutes, sanitizeJobForPublic } from "../jobs.js"
import { supabase } from "../../lib/supabase.js"
import { config } from "../../lib/config.js"
import { CHILD_JOB_COLUMN, TREND_RUN_FAILURE_MESSAGE } from "../../lib/public-job-data.js"

type Row = Record<string, unknown>
type Role = "user" | "admin" | "super_admin"

const OWNER = "00000000-0000-4000-8000-000000000001"
const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const WORDS = "task failed: [400] Request blocked by the upstream service."

const FAILED: Row = {
  id: "job-failed",
  user_id: OWNER,
  status: "failed",
  progress: 0,
  job_type: "generate-image",
  input_data: { type: "generate-image", prompt: "a lighthouse", provider: "kling-3.0", resolvedModel: "kling-3.0-pro" },
  output_data: null,
  error_message: "The image model declined one of your pictures. Try a different picture.",
  error_detail: WORDS,
  error_hint: null,
  created_at: "2026-11-01T10:00:00Z",
  started_at: "2026-11-01T10:00:01Z",
  completed_at: "2026-11-01T10:00:09Z",
  credits: 40,
  provider: "kie",
  provider_cost: 0.04,
  display_cost: 0.05,
  credits_actual: null,
  reconcile_attempts: 0,
  source: "web",
  source_detail: null,
  session_id: null,
  usage_log_id: null,
  workflow_execution_id: null,
}
/** A row the reconcile system has touched: the owner reads `recovering`, an admin the counter. */
const RECOVERING: Row = { ...FAILED, id: "job-recovering", status: "processing", completed_at: null, error_message: null, error_detail: null, reconcile_attempts: 2 }
/** A trend run: its failure text can quote its hidden input. */
const TREND_RUN: Row = {
  ...FAILED,
  id: "job-trend",
  input_data: { type: "generate-video", trend: { slug: "slow-zoom" } },
  error_message: "Could not read the source clip of role 'hero'.",
}

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function project(row: Row, select: string): Row {
  const out: Row = {}
  for (const raw of select.split(",").map((c) => c.trim()).filter(Boolean)) {
    const alias = /^(\w+):(\w+)->>?(\w+)$/.exec(raw)
    if (alias) {
      const src = row[alias[2]!]
      const v = src && typeof src === "object" ? (src as Row)[alias[3]!] : undefined
      out[alias[1]!] = v === undefined ? null : v
    } else if (raw in row) {
      out[raw] = row[raw]
    }
  }
  return out
}

/** Every filter the last `jobs` query was given: `[method, ...args]`. */
let filters: unknown[][] = []

/** The `jobs` table holds exactly `row`; `usage_logs` holds nothing. */
function seed(row: Row): void {
  filters = []
  vi.mocked(supabase.from).mockImplementation((table: string) => {
    if (table === "usage_logs") {
      return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) } as never
    }
    if (table !== "jobs") throw new Error(`unexpected table ${table}`)
    let select = ""
    const proxy: unknown = new Proxy({}, {
      get(_t, prop) {
        if (prop === "then") return (res: (v: unknown) => void) => res({ data: [project(row, select)], error: null })
        if (prop === "single") return () => Promise.resolve({ data: project(row, select), error: null })
        if (prop === "select") return (s: string) => { select = s; return proxy }
        return (...args: unknown[]) => {
          filters.push([prop, ...args])
          return proxy
        }
      },
    })
    return proxy as never
  })
}

let app: FastifyInstance

interface Surface {
  name: string
  ask: (id: string, headers: Record<string, string>) => Promise<LightMyRequestResponse>
  pick: (body: { data?: unknown; jobs?: unknown }) => unknown
}
const SURFACES: Surface[] = [
  { name: "GET /v1/jobs/:id", ask: (id, headers) => app.inject({ method: "GET", url: `/v1/jobs/${id}`, headers }), pick: (body) => body.data },
  { name: "GET /v1/jobs/:id/status", ask: (id, headers) => app.inject({ method: "GET", url: `/v1/jobs/${id}/status`, headers }), pick: (body) => body.data },
  { name: "GET /v1/jobs/status?ids=", ask: (id, headers) => app.inject({ method: "GET", url: `/v1/jobs/status?ids=${id}`, headers }), pick: (body) => (body.jobs as unknown[])[0] },
  {
    name: "POST /v1/jobs/batch-status",
    ask: (id, headers) => app.inject({ method: "POST", url: "/v1/jobs/batch-status", headers, payload: { jobIds: [id] } }),
    pick: (body) => (body.data as unknown[])[0],
  },
  { name: "GET /v1/jobs (list)", ask: (_id, headers) => app.inject({ method: "GET", url: "/v1/jobs", headers }), pick: (body) => (body.data as unknown[])[0] },
]

const prevEdition = config.EDITION

beforeEach(async () => {
  vi.clearAllMocks()
  // Business keeps the run-credit reads from reading anything.
  config.EDITION = "business"
  delete process.env.HIDE_PROVIDER_DETAILS
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const user = req.headers["x-test-user"]
    if (typeof user !== "string") return
    req.userId = user
    const role = req.headers["x-test-role"]
    req.userRole = role === "admin" || role === "super_admin" ? role : undefined
  })
  await app.register(async (i) => { await jobRoutes(i) })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  config.EDITION = prevEdition
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

describe.each(SURFACES)("$name", (surface) => {
  /** The job as `role` reads it, the jobs table holding only `row`. */
  async function read(row: Row, role: Role, reader = OWNER): Promise<Row> {
    seed(row)
    const res = await surface.ask(String(row.id), { "x-test-user": reader, "x-test-role": role })
    expect(res.statusCode).toBe(200)
    const job = surface.pick(res.json()) as Row | undefined
    expect(job).toBeDefined()
    return job!
  }

  it("hidden: an admin or super_admin reads every job exactly as its owner does", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    for (const row of [FAILED, RECOVERING, TREND_RUN]) {
      const owner = await read(row, "user")
      for (const role of ["admin", "super_admin"] as const) {
        expect(await read(row, role)).toStrictEqual(owner)
      }
    }
  })

  it("hidden: an admin reads no provider, no cost, no counter, no provider words, and a trend run masked", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const failed = await read(FAILED, "admin")
    for (const key of ["provider", "provider_cost", "display_cost", "credits_actual", "reconcile_attempts"]) {
      expect(failed).not.toHaveProperty(key)
    }
    expect(failed.error_detail ?? null).toBeNull()
    expect(JSON.stringify(failed)).not.toContain("kling-3.0-pro")
    expect(await read(TREND_RUN, "admin")).toMatchObject({ error_message: TREND_RUN_FAILURE_MESSAGE })
  })

  it("unset: an admin reads the provider words and a trend run's own text, as always", async () => {
    expect(await read(FAILED, "admin")).toMatchObject({ error_detail: WORDS })
    expect(await read(TREND_RUN, "admin")).toMatchObject({ error_message: TREND_RUN.error_message })
  })
})

describe("GET /v1/jobs/:id — what an admin reads, and which jobs an admin may open", () => {
  async function readOne(row: Row, role: Role, reader: string): Promise<Row> {
    seed(row)
    const res = await app.inject({ method: "GET", url: `/v1/jobs/${String(row.id)}`, headers: { "x-test-user": reader, "x-test-role": role } })
    expect(res.statusCode).toBe(200)
    return res.json().data as Row
  }

  it("unset: an admin reads the provider, the USD costs, the counter and the model fields, as always", async () => {
    const job = await readOne(RECOVERING, "admin", ADMIN)
    expect(job).toMatchObject({ provider: "kie", provider_cost: 0.04, display_cost: 0.05, credits_actual: null, reconcile_attempts: 2 })
    expect(job).not.toHaveProperty("recovering")
    expect(job.input_data).toEqual(RECOVERING.input_data)
  })

  it("hidden: the same admin reads the owner's answer — recovering, not the counter — while still opening another user's job", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const job = await readOne(RECOVERING, "admin", ADMIN)
    expect(job).toMatchObject({ recovering: true })
    for (const key of ["provider", "provider_cost", "display_cost", "credits_actual", "reconcile_attempts"]) expect(job).not.toHaveProperty(key)
    expect(job.input_data).toEqual({ type: "generate-image", prompt: "a lighthouse" })
    // Access still follows the admin flag: no owner filter, child jobs open.
    expect(filters.some(([method, column]) => method === "eq" && column === "user_id")).toBe(false)
    expect(filters.some(([method, column]) => method === "is" && column === CHILD_JOB_COLUMN)).toBe(false)
  })

  it("hidden: an admin still lists another user's jobs", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    seed(FAILED)
    const res = await app.inject({ method: "GET", url: `/v1/jobs?userId=${OWNER}`, headers: { "x-test-user": ADMIN, "x-test-role": "admin" } })
    expect(res.statusCode).toBe(200)
    expect(filters).toContainEqual(["eq", "user_id", OWNER])
    expect(res.json().data[0]).not.toHaveProperty("provider")
  })
})

describe("sanitizeJobForPublic — every caller follows the setting", () => {
  it("hidden: the admin branch returns exactly the owner's projection", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(sanitizeJobForPublic(RECOVERING as never, true)).toStrictEqual(sanitizeJobForPublic(RECOVERING as never, false))
  })

  it("unset: the admin branch keeps the admin-only keys", () => {
    const out = sanitizeJobForPublic(RECOVERING as never, true) as unknown as Row
    expect(out).toMatchObject({ provider: "kie", provider_cost: 0.04, display_cost: 0.05, reconcile_attempts: 2 })
  })
})
