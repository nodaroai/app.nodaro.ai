import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../queue.js", () => ({ videoQueue: {}, tryRemoveFromQueue: vi.fn(), redis: {} }))

import { redactPrivateJobData, redactRecordedJobEvent, withoutVideoRouteSecrets } from "../public-job-data.js"
import { VIDEO_ROUTE_STAMP_KEY } from "../video-route-decision.js"
import { ALTERNATE_ROUTE_KEY } from "../alternate-route-request.js"
import { sanitizeJobForPublic, type JobRecord } from "../../routes/jobs.js"
import { jobView } from "../mcp/tools/_job-view.js"
import { publicSettingsOf, referencesOf } from "../share-links/settings.js"
import { adminJobRowShown } from "../../ee/routes/admin-job-provider-details.js"

/**
 * The routing records on a job hold the route's own figures (its quote in USD,
 * its task reference): no job a read returns may carry them. Every job
 * serializer — the job routes, the MCP job tools, the webhook event and the
 * SSE updates — goes through `redactPrivateJobData`, which drops the
 * server-only `__` keys of `input_data`.
 */
describe("routing records never leave the server", () => {
  const row = {
    id: "j",
    input_data: {
      prompt: "a cat",
      [VIDEO_ROUTE_STAMP_KEY]: { route: "alternate", quotedUsd: 0.5, sig: "s" },
      __videoRouteOutcome: { route: "alternate" },
      [ALTERNATE_ROUTE_KEY]: { state: "running", taskRef: "t" },
    },
  }

  it("strips signed run and pricing tokens before a checkpoint is stored and again on public reads", () => {
    const pro = { done: true, routeToken: "bound-secret", pricing: { feeBase: 3, route: { quote: "quote-secret" } } }
    const safe = { pro: { done: true, pricing: { feeBase: 3 } } }
    expect(withoutVideoRouteSecrets({ pro })).toEqual(safe)
    expect(redactPrivateJobData({ output_data: { pro }, input_data: { ugcClipAdmission: { v: 2, route: { quote: "quote-secret" } } } })).toEqual({ output_data: safe, input_data: {} })
    expect(pro.routeToken).toBe("bound-secret")
  })

  it("drops them from a row, a list of rows and an envelope", () => {
    for (const value of [row, [row], { data: { job: row } }]) {
      const out = JSON.stringify(redactPrivateJobData(value))
      expect(out).not.toContain(VIDEO_ROUTE_STAMP_KEY)
      expect(out).not.toContain("__videoRouteOutcome")
      expect(out).not.toContain(ALTERNATE_ROUTE_KEY)
      expect(out).toContain("a cat")
    }
  })
})

/**
 * Each owner-facing job read, with a row as a routed video stores it: the
 * signed decision (`__videoRoute`), the admission's outcome
 * (`__videoRouteOutcome`) and the route's record (`__alternateRoute`, with an
 * older resend's saved default request and the route's own words). The job's
 * owner reads none of them anywhere. An admin reads them on the admin job page
 * (`GET /v1/admin/jobs/:jobId`, ee/routes/__tests__/admin-jobs.test.ts), which
 * returns the raw row — except where the deployment hides its provider details
 * (lib/provider-details.ts), where that page serves the row as its owner reads
 * it (ee/routes/admin-job-provider-details.ts); the reads below drop them for
 * every caller.
 */
describe("a routed video's records reach none of its owner's reads", () => {
  const JOB = "11111111-2222-4333-8444-555555555555"
  const REQUEST = { type: "image-to-video", prompt: "a cat", provider: "seedance-2-5" }
  const routedRow = () => ({
    id: JOB, status: "failed", progress: 0, user_id: "u1", job_type: "image-to-video",
    input_data: {
      ...REQUEST,
      [VIDEO_ROUTE_STAMP_KEY]: { route: "alternate", routeId: "r1", priceId: "seedance-2-5:8s:720p", quotedUsd: 0.5, sig: "stamp-signature" },
      __videoRouteOutcome: { route: "alternate", why: "accepted" },
      [ALTERNATE_ROUTE_KEY]: {
        state: "failed", at: 1, routeId: "r1", taskRef: "route-task-ref", message: "the route's own words",
        fallback: { taskModel: "default-model", modelKey: "seedance-2-5", body: { image_url: "https://route-fallback.example/frame.png" } },
      },
    },
    output_data: null,
    error_message: "This video could not be finished.", created_at: "2026-11-30T10:00:00Z", started_at: null, completed_at: null, credits: 40,
  })
  const TRACES = [VIDEO_ROUTE_STAMP_KEY, ALTERNATE_ROUTE_KEY, "quotedUsd", "stamp-signature", "route-task-ref", "the route's own words", "route-fallback.example"]
  const expectNoRecords = (value: unknown) => {
    const text = JSON.stringify(value)
    for (const trace of TRACES) expect(text).not.toContain(trace)
  }

  it("the read by id and the lists (sanitizeJobForPublic, also the Trash, a session's items and a webhook's body) drop them", () => {
    const owner = sanitizeJobForPublic(routedRow() as unknown as JobRecord, false) as unknown as Record<string, unknown>
    expectNoRecords(owner)
    expect(owner.input_data).toEqual({ type: "image-to-video", prompt: "a cat" })
    // The `__` rule holds on this read for an admin too; the admin job page is where an admin reads them.
    const admin = sanitizeJobForPublic(routedRow() as unknown as JobRecord, true) as unknown as Record<string, unknown>
    expectNoRecords(admin)
    expect(admin.input_data).toEqual(REQUEST)
  })

  it("MCP get_job (jobView) shows none of them in the input it shows", () => {
    const view = jobView(routedRow() as never)
    expectNoRecords(view)
    expect(view.input).toMatchObject({ prompt: "a cat" })
  })

  it("MCP list_jobs (redactPrivateJobData over the rows) drops them from each row", () => {
    const rows = redactPrivateJobData([routedRow(), routedRow()])
    expectNoRecords(rows)
    expect(rows[0]!.input_data).toEqual(REQUEST)
  })

  it("a webhook body recorded with them is sent again and shown without them", () => {
    const body = redactRecordedJobEvent(JSON.stringify({ id: "d1", type: "job.failed", createdAt: "2026-11-30T10:00:00Z", data: { job: routedRow() } }))
    expectNoRecords(body)
    expect((JSON.parse(body) as { data: { job: { input_data: unknown } } }).data.job.input_data).toEqual(REQUEST)
  })

  it("a share page's settings and references, which anyone may read, leave them out", () => {
    const input = routedRow().input_data
    expectNoRecords(publicSettingsOf(input))
    expectNoRecords(referencesOf(input))
  })

  it("the stored row keeps them: the strip is on read, never on write", () => {
    const row = routedRow()
    sanitizeJobForPublic(row as unknown as JobRecord, false)
    jobView(row as never)
    redactPrivateJobData(row)
    adminJobRowShown(row)
    expect(row.input_data).toHaveProperty(VIDEO_ROUTE_STAMP_KEY)
    expect(row.input_data).toHaveProperty("__videoRouteOutcome")
    expect(row.input_data).toHaveProperty(ALTERNATE_ROUTE_KEY)
  })

  describe("where the deployment hides its provider details", () => {
    const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
    afterEach(() => {
      if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
      else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
    })

    it("the admin job page serves the row as its owner reads it, and so does every admin read", () => {
      process.env.HIDE_PROVIDER_DETAILS = "true"
      const page = adminJobRowShown(routedRow()) as Record<string, unknown>
      expectNoRecords(page)
      // The served model goes too: an admin reads the request its owner reads.
      expect(page.input_data).toEqual({ type: "image-to-video", prompt: "a cat" })
      const admin = sanitizeJobForPublic(routedRow() as unknown as JobRecord, true) as unknown as Record<string, unknown>
      expectNoRecords(admin)
      expect(admin.input_data).toEqual({ type: "image-to-video", prompt: "a cat" })
    })
  })
})
