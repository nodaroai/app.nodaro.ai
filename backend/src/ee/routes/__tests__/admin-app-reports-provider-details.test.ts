/**
 * Admin -> App Reports where the deployment hides its provider details
 * (`HIDE_PROVIDER_DETAILS`).
 *
 * What must hold, hidden:
 *  - no report of a kind that exists to tell what generations cost the
 *    platform is listed, and the filter is in the query (the total counts only
 *    what is served);
 *  - no report or its job names the provider or provider kind that served it,
 *    and no report carries a failed job's own words (`errorDetail`);
 *  - the platform's own text (a title, an error, a diagnostic payload) names
 *    no provider, while what the user wrote (a prompt) is served as written;
 *  - a kept charge's reason never says it waits on the alternate route;
 *  - an error sentence names no provider.
 * And with the variable unset, the same fixtures answer exactly as before.
 * The hidden kinds are held to their writers' own constants.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))

import { supabase } from "@/lib/supabase.js"
import { adminAppReportsRoutes, PROVIDER_COST_REPORT_KINDS } from "../admin-app-reports.js"
import { COST_SHORTFALL_REPORT_KINDS } from "@/ee/billing/cost-shortfall-sweep.js"
import { DEFAULT_SEND_UNCOVERED_REPORT_KIND } from "@/lib/default-run-gate.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const REPORT_ID = "00000000-0000-4000-8000-0000000000aa"
const CHARGE_REPORT_ID = "00000000-0000-4000-8000-0000000000ab"
const JOB_ID = "00000000-0000-4000-8000-0000000000bb"

/** Chainable + thenable Supabase stub (the house style of admin-app-reports.test.ts), `not` included. */
function chain(result: Record<string, unknown>) {
  const obj: Record<string, any> = {}
  for (const m of ["select", "eq", "in", "or", "not", "order", "range", "update"]) obj[m] = vi.fn(() => obj)
  obj.then = (resolve: (v: unknown) => void) => Promise.resolve({ error: null, ...result }).then(resolve)
  return obj
}

const PRIOR = process.env.HIDE_PROVIDER_DETAILS
const hide = (): void => {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

const PROMPT = "a fal of snow over the replicate garden"
const FAILURE = {
  id: REPORT_ID,
  kind: "job-failure",
  node: "rejection-sweep",
  status: "new",
  title: "Job failed: model-a via replicate",
  job_id: JOB_ID,
  payload: {
    model: "model-a",
    jobType: "image-to-video",
    provider: "replicate",
    providerKind: "replicate-prediction",
    error: "replicate refused the request",
    // The failed job's words, as the sweep copies them (jobs.error_detail).
    errorDetail: '{"status":422,"detail":"input rejected upstream","request_id":"pred_123"}',
    // An internal error's frames, as the error net keeps them: identifiers the name rule leaves alone.
    stack: 'ReplicatePredictionError: failed'+String.fromCharCode(10)+'    at ReplicateVideoProvider.generate (providers/replicate/video.ts:10:5)',
    params: { resolution: "720p", note: "sent to kie" },
    prompt: PROMPT,
    promptTemplate: PROMPT,
    failedAt: "2026-12-10T08:00:00.000Z",
  },
}
const CHARGE = {
  id: CHARGE_REPORT_ID,
  kind: "content-check-charge-open",
  node: "content-check",
  status: "new",
  title: "A kept charge is still open",
  payload: { reason: "routed_pending", openHours: 3 },
}
const JOB = {
  id: JOB_ID, status: "failed", model_identifier: "model-a", provider: "replicate",
  error_message: "replicate refused the request", source: null, source_detail: null, workflow_execution_id: null,
}

let app: FastifyInstance
let reports: ReturnType<typeof chain>

function tables(rows: unknown[]): void {
  reports = chain({ data: rows, count: rows.length })
  const chains: Record<string, ReturnType<typeof chain>> = {
    app_reports: reports,
    profiles: chain({ data: [] }),
    jobs: chain({ data: [JOB] }),
  }
  vi.mocked(supabase.from).mockImplementation(((table: string) => chains[table] ?? chain({ data: [] })) as never)
}

beforeEach(async () => {
  delete process.env.HIDE_PROVIDER_DETAILS
  vi.mocked(supabase.from).mockReset()
  app = Fastify({ logger: false })
  await app.register(async (instance) => {
    await adminAppReportsRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  if (PRIOR === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = PRIOR
})

const list = () => app.inject({ method: "GET", url: "/v1/admin/app-reports" })

describe("the kinds a hidden deployment does not list", () => {
  it("are exactly the cost reports' kinds, as their writers name them", () => {
    expect([...PROVIDER_COST_REPORT_KINDS].sort()).toEqual([...Object.values(COST_SHORTFALL_REPORT_KINDS), DEFAULT_SEND_UNCOVERED_REPORT_KIND].sort())
  })
})

describe("GET /v1/admin/app-reports, unset", () => {
  it("lists every kind (no kind left out of the query) and every report as recorded, its job's provider included", async () => {
    tables([FAILURE, CHARGE])
    const res = await list()
    expect(res.statusCode).toBe(200)
    expect(reports.not).not.toHaveBeenCalled()
    expect(res.json()).toEqual({
      data: [
        {
          ...FAILURE,
          user_email: null,
          job: {
            status: "failed", model_identifier: "model-a", provider: "replicate", error_message: "replicate refused the request",
            source: null, source_detail: null, workflow_execution_id: null, execution_trigger: null, mcp_client: null, app_slug: null,
          },
          execution: null,
        },
        { ...CHARGE, user_email: null, job: null, execution: null },
      ],
      total: 2,
    })
    // The payloads byte for byte, key order and the failed job's words included.
    const [failure, charge] = res.json().data
    expect(JSON.stringify(failure.payload)).toBe(JSON.stringify(FAILURE.payload))
    expect(JSON.stringify(charge.payload)).toBe(JSON.stringify(CHARGE.payload))
  })

  it("false and 0 answer exactly as unset", async () => {
    tables([FAILURE, CHARGE])
    const unset = (await list()).body
    for (const value of ["false", "0", ""]) {
      process.env.HIDE_PROVIDER_DETAILS = value
      tables([FAILURE, CHARGE])
      expect((await list()).body).toBe(unset)
    }
  })

  it("an error is the database's sentence", async () => {
    vi.mocked(supabase.from).mockReturnValue(chain({ data: null, error: { message: "replicate is down" } }) as never)
    expect((await list()).json()).toEqual({ error: { message: "replicate is down" } })
  })
})

describe("GET /v1/admin/app-reports, hidden", () => {
  beforeEach(hide)

  it("leaves the cost reports' kinds out in the query, so the total counts only what is served", async () => {
    tables([])
    await list()
    expect(reports.not).toHaveBeenCalledWith("kind", "in", `(${PROVIDER_COST_REPORT_KINDS.map((k) => `"${k}"`).join(",")})`)
  })

  it("no report or job names its provider; the platform's text names none; the user's prompt is as written", async () => {
    tables([FAILURE])
    const res = await list()
    expect(res.statusCode).toBe(200)
    const [report] = res.json().data
    expect(report.payload).not.toHaveProperty("provider")
    expect(report.payload).not.toHaveProperty("providerKind")
    // The provider's own words are left out whole, never only rewritten.
    expect(report.payload).not.toHaveProperty("errorDetail")
    expect(report.payload).not.toHaveProperty("stack")
    expect(res.body).not.toContain("ReplicateVideoProvider")
    expect(res.body).not.toContain("pred_123")
    expect(report.job).not.toHaveProperty("provider")
    expect(report.title).not.toMatch(/replicate/i)
    expect(report.payload.error).not.toMatch(/replicate/i)
    expect(report.payload.params.note).not.toMatch(/kie/i)
    expect(report.job.error_message).not.toMatch(/replicate/i)
    expect(report.payload.prompt).toBe(PROMPT)
    expect(report.payload.promptTemplate).toBe(PROMPT)
    // Everything else as recorded, in its order.
    expect(Object.keys(report.payload)).toEqual(["model", "jobType", "error", "params", "prompt", "promptTemplate", "failedAt"])
    expect(report.payload).toMatchObject({ model: "model-a", jobType: "image-to-video", params: { resolution: "720p" }, failedAt: FAILURE.payload.failedAt })
    expect(Object.keys(report.job)).toEqual(["status", "model_identifier", "error_message", "source", "source_detail", "workflow_execution_id", "execution_trigger", "mcp_client", "app_slug"])
    expect(report).toMatchObject({ id: REPORT_ID, kind: "job-failure", node: "rejection-sweep", status: "new", job_id: JOB_ID, user_email: null, execution: null })
  })

  it("a kept charge waiting on the alternate route reads as a settle not landed yet", async () => {
    tables([CHARGE])
    const [report] = (await list()).json().data
    expect(report.payload).toEqual({ reason: "settle_not_landed", openHours: 3 })
    expect(report.title).toBe(CHARGE.title)
  })

  it("an error names no provider", async () => {
    vi.mocked(supabase.from).mockReturnValue(chain({ data: null, error: { message: "replicate is down" } }) as never)
    const res = await list()
    expect(res.statusCode).toBe(500)
    expect(res.json().error.message).not.toMatch(/replicate/i)
  })
})
