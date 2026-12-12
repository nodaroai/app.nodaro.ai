import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { newSession } from "../../session.js"
import type { Scope } from "../../../scopes.js"
import { buildServer, callTool, listTools } from "./_helpers.js"
import { JOB_STATUSES } from "../../../job-status.js"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("../../../supabase.js", () => ({
  supabase: { from: vi.fn() },
}))
// The public scope loads the gallery's moderation (settings + accounts); these
// tests are about which jobs it lists, so it loads the built-in word list alone.
vi.mock("../../../gallery-moderation.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../gallery-moderation.js")>()
  return { ...actual, loadGalleryModeration: async () => actual.OWNER_VIEW_MODERATION }
})
// The owner's favorite/rating reads have their own tests (jobs-favorites-ratings).
vi.mock("../../../job-owner-state.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../job-owner-state.js")>()),
  jobOwnerStateFor: async () => new Map(),
}))

// A run's steps (child jobs, lib/job-run-steps.ts): none unless a test says so.
const runSteps = vi.hoisted(() => ({ map: new Map<string, Array<{ id: string; parent_job_id: string; usage_log_id: string | null; credits: number | null }>>() }))
vi.mock("../../../job-run-steps.js", () => ({ runStepsOf: async () => ({ steps: runSteps.map, incomplete: new Set<string>() }) }))

// A job waiting for a slot: its place in line comes from the gate
// (queueInfoFor, which has its own tests); none unless a test says so.
const lanes = vi.hoisted(() => ({ queueInfoFor: vi.fn(async (_rows: Array<{ id: string; queuedAt: string | null }>) => new Map<string, unknown>()) }))
vi.mock("../../../concurrency-lanes/queue-info.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../concurrency-lanes/queue-info.js")>()),
  queueInfoFor: lanes.queueInfoFor,
}))

const { registerJobs } = await import("../jobs.js")
const { supabase } = await import("../../../supabase.js")
const { WAIT_FOR_JOB_CALL_CEILING_S, waitForJobCallSeconds } = await import("../_wait-for-job.js")

beforeEach(() => {
  vi.clearAllMocks()
  runSteps.map = new Map()
  lanes.queueInfoFor.mockResolvedValue(new Map())
})

function mockListJobs(rows: unknown[]) {
  // `.is("parent_job_id", null).is("deleted_at", null)`: the shared list
  // filters leave out child jobs and the Trash.
  const is = vi.fn()
  const tail: Record<string, unknown> = {
    order: vi.fn().mockReturnValue({
      limit: vi.fn().mockResolvedValue({ data: rows, error: null }),
    }),
  }
  tail.is = is
  is.mockReturnValue(tail)
  ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ is }),
    }),
  })
  return { is }
}

function mockGetJob(row: unknown | null) {
  // `.is("parent_job_id", null).is("deleted_at", null)`: a child job, and a
  // job in the Trash, read as one that does not exist.
  const is = vi.fn()
  is.mockReturnValue({
    is,
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  })
  ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ is }),
      }),
    }),
  })
  return { is }
}

describe("list_jobs tool", () => {
  it("returns rows scoped to the session userId", async () => {
    mockListJobs([
      {
        id: "j1",
        status: "completed",
        job_type: "generate-image",
        created_at: "2026-04-01T00:00:00Z",
        credits: 2,
      },
    ])
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "list_jobs", { limit: 10 })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain("\"j1\"")
  })

  it("leaves out a use-case run's steps (listed only through the run, whose charge holds theirs), and never returns the run embed", async () => {
    mockListJobs([
      // One media type for all three (the default kinds filter is not what is checked): only the run link differs.
      { id: "run", status: "completed", job_type: "generate-image", created_at: "2026-11-17T19:19:22Z", credits: 11, workflow_execution_id: null },
      { id: "step", status: "completed", job_type: "generate-image", created_at: "2026-11-17T19:20:26Z", credits: 22, workflow_execution_id: "exec-1", workflow_executions: { trigger_type: "use_case" } },
      { id: "node", status: "completed", job_type: "generate-image", created_at: "2026-11-17T19:21:00Z", credits: 2, workflow_execution_id: "exec-2", workflow_executions: [{ trigger_type: "manual" }] },
    ])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const text = (await callTool(server, "list_jobs", { limit: 10 })).content[0]?.text ?? ""
    expect(text).toContain("\"run\"")
    expect(text).toContain("\"node\"")
    expect(text).not.toContain("\"step\"")
    expect(text).not.toContain("workflow_executions")
  })

  it("leaves out child jobs (a step a worker-side handler ran for its parent)", async () => {
    const { is } = mockListJobs([])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    await callTool(server, "list_jobs", { limit: 10 })
    expect(is).toHaveBeenCalledWith("parent_job_id", null)
  })

  it("does NOT register without jobs:read scope", async () => {
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: [] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("list_jobs")
  })

  it("redacts private remux bases from nested job data", async () => {
    mockListJobs([
      {
        id: "j1",
        status: "completed",
        job_type: "generate-video",
        created_at: "2026-04-01T00:00:00Z",
        input_data: { nested: { unscoredUrl: "https://private.example/input.mp4" } },
        output_data: {
          pro: {
            unscoredUrl: "https://private.example/base.mp4",
            finalUrl: "https://public.example/final.mp4",
          },
        },
      },
    ])
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })

    const result = await callTool(server, "list_jobs", { limit: 10 })

    expect(result.content[0]?.text).toContain("https://public.example/final.mp4")
    expect(result.content[0]?.text).not.toContain("unscoredUrl")
    expect(result.content[0]?.text).not.toContain("private.example")
  })
})

describe("get_job tool", () => {
  it("never reads a child job: it answers as one that does not exist", async () => {
    const { is } = mockGetJob(null)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: "11111111-1111-4111-8111-111111111111" })
    expect(is).toHaveBeenCalledWith("parent_job_id", null)
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain("not found")
  })

  it("returns single job row when owned", async () => {
    mockGetJob({
      id: "11111111-1111-4111-8111-111111111111",
      user_id: "u1",
      status: "completed",
      output_data: { imageUrl: "https://r2/x.png" },
    })
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "get_job", {
      job_id: "11111111-1111-4111-8111-111111111111",
    })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain("11111111-1111-4111-8111-111111111111")
  })

  it("a Read Collection job answers the text derived from the records its route stores", async () => {
    mockGetJob({
      id: "33333333-3333-4333-8333-333333333333",
      user_id: "u1",
      status: "completed",
      job_type: "collection-read",
      output_data: { json: [{ id: "r1", title: "First", url: "https://a.test/1", createdAt: "2026-10-06T09:00:00.000Z" }], count: 1, collectionName: "News", textFormat: "headlines" },
    })
    const server = buildServer()
    registerJobs({ server, session: newSession({ userId: "u1", scopes: ["jobs:read"] as Scope[], clientName: "Claude" }), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: "33333333-3333-4333-8333-333333333333" })
    expect(result.isError).toBeUndefined()
    const body = JSON.parse(result.content[0]?.text ?? "{}") as { output_data?: Record<string, unknown>; data?: { output_data?: Record<string, unknown> } }
    const out = body.output_data ?? body.data?.output_data
    expect(out).toMatchObject({ text: "- First · 2026-10-06 · https://a.test/1", generatedText: "- First · 2026-10-06 · https://a.test/1" })
  })

  it("adds retryable=false for a content-policy failure", async () => {
    mockGetJob({
      id: "22222222-2222-4222-8222-222222222222",
      user_id: "u1",
      status: "failed",
      error_message:
        "Content policy violation: The output was blocked by the provider's safety filter. Try modifying your prompt or input image.",
    })
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "get_job", {
      job_id: "22222222-2222-4222-8222-222222222222",
    })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toContain('"retryable": false')
    expect(result.content[0]?.text).toMatch(/Content policy violation/)
  })

  it("PR9: offers suggestedProvider + guidance for a safety-block failure with a catalog fallback", async () => {
    mockGetJob({
      id: "44444444-4444-4444-8444-444444444444",
      user_id: "u1",
      status: "failed",
      error_message: "The provider's safety filter blocked this output.",
      error_hint: { kind: "safety-block", class: "safety", retried: true, suggestedProvider: "nano-banana-pro" },
    })
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "get_job", {
      job_id: "44444444-4444-4444-8444-444444444444",
    })
    expect(result.isError).toBeUndefined()
    const parsed = JSON.parse(result.content[0]?.text as string)
    expect(parsed.retryable).toBe(false)
    expect(parsed.suggestedProvider).toBe("nano-banana-pro")
    expect(parsed.guidance).toMatch(/retry the SAME/)
    expect(parsed.guidance).toContain("nano-banana-pro")
  })

  /**
   * A held job (spec 2026-09-03-job-policy-hook-design §6.4) takes neither the
   * failed branch nor a completed one: `status: "pending_review"` with
   * `output_data: null`. Technically correct and completely unactionable — the
   * agent polls forever or, worse, re-runs the request, and the duplicate is
   * held too.
   */
  it("explains a held job and tells the agent NOT to re-run it", async () => {
    mockGetJob({
      id: "55555555-5555-4555-8555-555555555555",
      user_id: "u1",
      status: "pending_review",
      output_data: null,
      error_message: null,
      progress: 100,
    })
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({ userId: "u1", scopes: ["jobs:read"] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "get_job", {
      job_id: "55555555-5555-4555-8555-555555555555",
    })
    expect(result.isError).toBeUndefined()
    const parsed = JSON.parse(result.content[0]?.text as string)
    expect(parsed.data.status).toBe("pending_review")
    expect(parsed.retryable).toBe(false)
    expect(parsed.guidance).toMatch(/do NOT re-run/i)
    expect(parsed.guidance).toMatch(/review/i)
    // It is NOT a failure — the failed-branch fields must not appear.
    expect(parsed.suggestedProvider).toBeUndefined()
  })

  it("list_jobs' status filter derives from JOB_STATUSES, so it admits pending_review", async () => {
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({ userId: "u1", scopes: ["jobs:read"] as Scope[], clientName: "Claude" }),
      fastify: Fastify(),
    })
    const tools = await listTools(server)
    const status = (tools.find((t) => t.name === "list_jobs")?.inputSchema as
      | { properties?: { status?: unknown } }
      | undefined)?.properties?.status
    // One status or a list of them: both forms carry the vocabulary.
    const enums: unknown[] = []
    const collect = (node: unknown): void => {
      if (!node || typeof node !== "object") return
      const n = node as { enum?: unknown; anyOf?: unknown[]; items?: unknown }
      if (Array.isArray(n.enum)) enums.push(n.enum)
      for (const member of n.anyOf ?? []) collect(member)
      collect(n.items)
    }
    collect(status)
    // A hand-rolled copy of the vocabulary silently omits every status added
    // after it was typed — this one omitted `pending_review` on day one.
    expect(enums).toEqual([[...JOB_STATUSES], [...JOB_STATUSES]])
  })

  it("redacts private remux bases from input and output data", async () => {
    mockGetJob({
      id: "33333333-3333-4333-8333-333333333333",
      user_id: "u1",
      status: "completed",
      input_data: { unscoredUrl: "https://private.example/input.mp4" },
      output_data: {
        pro: {
          unscoredUrl: "https://private.example/base.mp4",
          finalUrl: "https://public.example/final.mp4",
        },
      },
    })
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })

    const result = await callTool(server, "get_job", {
      job_id: "33333333-3333-4333-8333-333333333333",
    })

    expect(result.content[0]?.text).toContain("https://public.example/final.mp4")
    expect(result.content[0]?.text).not.toContain("unscoredUrl")
    expect(result.content[0]?.text).not.toContain("private.example")
  })

  it("returns isError when job not found", async () => {
    mockGetJob(null)
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    // Valid UUID that resolves to no row — exercises the maybeSingle-null
    // not-found path (a non-UUID would short-circuit at the guard below).
    const result = await callTool(server, "get_job", {
      job_id: "00000000-0000-0000-0000-000000000000",
    })
    expect(result.isError).toBe(true)
  })

  it("returns a clean not-found for a non-UUID job_id (no raw uuid-cast error)", async () => {
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["jobs:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const result = await callTool(server, "get_job", { job_id: "not-a-uuid" })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toMatch(/not found/)
    // The raw Postgres "invalid input syntax for type uuid" must never leak.
    expect(result.content[0]?.text).not.toMatch(/invalid input syntax/)
    // Guard short-circuits before touching Supabase.
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("does NOT register without jobs:read scope", async () => {
    const server = buildServer()
    registerJobs({
      server,
      session: newSession({
        userId: "u1",
        scopes: ["assets:read"] as Scope[],
        clientName: "Claude",
      }),
      fastify: Fastify(),
    })
    const tools = await listTools(server)
    expect(tools.map((t) => t.name)).not.toContain("get_job")
  })
})

// ── Audit 2026-09-06 fix #2: one envelope + a supported wait ────────────────
function mockJobReads(rows: Array<unknown | null>) {
  const queue = [...rows]
  const maybeSingle = vi.fn().mockImplementation(() => Promise.resolve({ data: queue.length > 1 ? queue.shift() : queue[0], error: null }))
  const chain: Record<string, unknown> = {}
  chain.select = vi.fn().mockReturnValue(chain)
  chain.eq = vi.fn().mockReturnValue(chain)
  chain.is = vi.fn().mockReturnValue(chain)
  chain.maybeSingle = maybeSingle
  ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue(chain)
  return { maybeSingle, is: chain.is as ReturnType<typeof vi.fn> }
}
const JOB = "11111111-1111-4111-8111-111111111111"
const jobsSession = () => newSession({ userId: "u1", scopes: ["jobs:read"] as Scope[], clientName: "Claude" })

describe("get_job — the one job envelope", () => {
  it("declares the envelope as outputSchema and returns it as structuredContent", async () => {
    mockGetJob({ id: JOB, user_id: "u1", status: "completed", job_type: "generate-image", progress: 100, output_data: { imageUrl: "https://r2/x.png" }, credits: 12 })
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const tools = await listTools(server)
    const tool = tools.find((t) => t.name === "get_job")
    expect((tool as { outputSchema?: unknown } | undefined)?.outputSchema).toBeDefined()
    expect((tool?.description ?? "")).toContain("every 5")
    const result = await callTool(server, "get_job", { job_id: JOB })
    expect(result.isError).toBeUndefined()
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.jobId).toBe(JOB)
    expect(sc.status).toBe("completed")
    expect(sc.outputUrl).toBe("https://r2/x.png")
    expect(sc.assetKind).toBe("image")
    // The text envelope is unchanged for existing clients.
    expect(result.content[0]?.text).toContain('"data"')
  })

  it("carries the allowlisted input so a server-side prompt fold can be verified (F12)", async () => {
    mockGetJob({
      id: JOB, user_id: "u1", status: "completed", job_type: "generate-video", progress: 100,
      output_data: { videoUrl: "https://r2/x.mp4" }, credits: 40,
      input_data: {
        prompt: "a woman turns, match cut", userPrompt: "a woman turns", direction: { transition: "match-cut" },
        endFrameUrl: "https://r2/b.png", workflowId: "wf-internal", nodeId: "n-internal",
      },
    })
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.input).toEqual({
      prompt: "a woman turns, match cut",
      userPrompt: "a woman turns",
      direction: { transition: "match-cut" },
      endFrameUrl: "https://r2/b.png",
    })
  })
})

describe("wait_for_job tool", () => {
  it("blocks until the owned job completes and returns the envelope", async () => {
    mockJobReads([
      { id: JOB, user_id: "u1", status: "processing", job_type: "generate-image", output_data: null, error_message: null },
      { id: JOB, user_id: "u1", status: "completed", job_type: "generate-image", output_data: { imageUrl: "https://r2/x.png" }, error_message: null },
    ])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    expect(result.isError).toBeUndefined()
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("completed")
    expect(sc.outputUrl).toBe("https://r2/x.png")
    expect(sc.jobId).toBe(JOB)
  })

  it("answers status timeout (not an error) when the job is still running at the deadline, with next-step guidance", async () => {
    mockJobReads([{ id: JOB, user_id: "u1", status: "processing", job_type: "generate-video", output_data: null, error_message: null }])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    expect(result.isError).toBeUndefined()
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("timeout")
    expect(result.content[0]?.text).toContain("wait_for_job again")
  })

  it("a timeout reports how far the still-running job got, and says to call again rather than re-run", async () => {
    mockJobReads([{
      id: JOB, user_id: "u1", status: "processing", progress: 40, job_type: "generate-video",
      output_data: null, error_message: null, created_at: new Date(Date.now() - 95_000).toISOString(), started_at: null,
    }])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("timeout")
    expect(sc.progress).toBe(40)
    expect(sc.jobType).toBe("generate-video")
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("processing, 40%")
    expect(text).toMatch(/9\d s since it was submitted/)
    expect(text).toContain("same job_id")
    expect(text).toContain("Do not re-run")
  })

  it("never waits past the per-call ceiling, whatever timeout_s asks — a client cuts a longer call off", async () => {
    expect(WAIT_FOR_JOB_CALL_CEILING_S).toBeLessThan(60)
    expect(waitForJobCallSeconds(undefined)).toBe(WAIT_FOR_JOB_CALL_CEILING_S)
    expect(waitForJobCallSeconds(120)).toBe(WAIT_FOR_JOB_CALL_CEILING_S)
    expect(waitForJobCallSeconds(10)).toBe(10)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const tool = (await listTools(server)).find((t) => t.name === "wait_for_job")
    expect(tool?.description).toContain(`at most ${WAIT_FOR_JOB_CALL_CEILING_S} s`)
    expect(tool?.description).not.toContain("120")
  })

  it("returns not found for a job the caller does not own — never waits on it", async () => {
    const { maybeSingle } = mockJobReads([null])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain("not found")
    expect(maybeSingle).toHaveBeenCalledTimes(1)
  })

  it("never waits on a child job: the ownership read leaves children out", async () => {
    const { maybeSingle, is } = mockJobReads([null])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    expect(is).toHaveBeenCalledWith("parent_job_id", null)
    expect(result.isError).toBe(true)
    expect(maybeSingle).toHaveBeenCalledTimes(1)
  })

  it("caps timeout_s at 120 in the schema and does NOT register without jobs:read", async () => {
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const tools = await listTools(server)
    const tool = tools.find((t) => t.name === "wait_for_job")
    const schema = tool?.inputSchema as { properties?: Record<string, { maximum?: number }> }
    expect(schema.properties?.timeout_s?.maximum).toBe(120)
    const noScope = buildServer()
    registerJobs({ server: noScope, session: newSession({ userId: "u1", scopes: [] as Scope[], clientName: "Claude" }), fastify: Fastify() })
    expect((await listTools(noScope)).map((t) => t.name)).not.toContain("wait_for_job")
  })
})

// The shared wait returns the stored words (its in-worker callers run on them); the tool serves the
// job, so the reader's view is applied here, on the envelope it builds from the wait alone (the row
// gone between the wait and the final read).
describe("wait_for_job: the envelope built from the wait alone, where provider details are hidden", () => {
  const output = () => ({
    videoUrl: "https://r2/final.mp4",
    generatedText: "KIE and Replicate are companies.",
    error: { code: "part_failed", message: "KIE returned 500 on the third part" },
  })
  const waitedThenGone = (stored: Record<string, unknown>) =>
    mockJobReads([
      { id: JOB },
      { id: JOB, user_id: "u1", status: "completed", job_type: "cast-swap", output_data: stored, error_message: null },
      null,
    ])
  const waited = async () => {
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    return (await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })).structuredContent as Record<string, unknown>
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(["", "false"])("HIDE_PROVIDER_DETAILS=%j: the output as the job holds it", async (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    waitedThenGone(output())
    const sc = await waited()
    expect(sc.status).toBe("completed")
    expect(sc.outputData).toStrictEqual(output())
    expect(sc.outputUrl).toBe("https://r2/final.mp4")
  })

  it("hidden: the output's failure names no provider; its result and link as made", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const stored = output()
    waitedThenGone(stored)
    const sc = await waited()
    expect(sc.outputData).toStrictEqual({ ...output(), error: { code: "part_failed", message: "The provider returned 500 on the third part" } })
    expect(sc.outputUrl).toBe("https://r2/final.mp4")
    expect(stored).toStrictEqual(output())
  })
})

// ── The settled charge beside the hold ─────────────────────────────────────
// A re-render ceiling: 888 held when the job was accepted, the run settled at
// 444 and the other 444 went back. `credits` stays the hold; `credits_charged`
// (`creditsCharged` in the envelope) is what the person paid.
const PARTIAL_LOG = { id: "ul-partial", status: "committed", credits_used: 888, credits_charged: 444 }
const OPEN_LOG = { id: "ul-open", status: "reserved", credits_used: 120, credits_charged: null }

/** Table-aware: `jobs` reads come from `jobRows` (in order), `usage_logs` answers the one `.in()` lookup. */
function mockJobsAndUsage(jobRows: unknown[], usageLogs: Array<{ id: string }>) {
  const queue = [...jobRows]
  const next = () => Promise.resolve({ data: queue.length > 1 ? queue.shift() : queue[0], error: null })
  const usageReads: string[][] = []
  ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
    if (table === "usage_logs") {
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockImplementation((_c: string, ids: string[]) => {
            usageReads.push(ids)
            return Promise.resolve({ data: usageLogs.filter((l) => ids.includes(l.id)), error: null })
          }),
        }),
      }
    }
    const chain: Record<string, unknown> = {}
    chain.select = vi.fn().mockReturnValue(chain)
    chain.eq = vi.fn().mockReturnValue(chain)
    chain.is = vi.fn().mockReturnValue(chain)
    chain.order = vi.fn().mockReturnValue(chain)
    chain.limit = vi.fn().mockImplementation(next)
    chain.maybeSingle = vi.fn().mockImplementation(next)
    return chain
  })
  return { usageReads }
}

describe("MCP job reads carry the settled charge", () => {
  const settled = { id: JOB, user_id: "u1", status: "completed", job_type: "generate-video", progress: 100,
    output_data: { videoUrl: "https://r2/x.mp4" }, credits: 888, usage_log_id: "ul-partial" }

  it("get_job: creditsCharged 444 under a credits hold of 888, in both the envelope and the text", async () => {
    mockJobsAndUsage([settled], [PARTIAL_LOG])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.credits).toBe(888)
    expect(sc.creditsCharged).toBe(444)
    const text = JSON.parse(result.content[0]!.text as string) as { data: Record<string, unknown> }
    expect(text.data.credits_charged).toBe(444)
    expect(text.data).not.toHaveProperty("usage_log_id")
  })

  it("get_job: a run's charge includes its steps (child jobs), and the envelope carries the run's hold", async () => {
    // The production Video Remake preview: Cast Swap 44 and its video step,
    // held 3,564 and charged 854 (the reference preps and mask left out here).
    const run = { ...settled, job_type: "cast-swap", credits: 44, usage_log_id: "ul-run" }
    runSteps.map = new Map([[JOB, [{ id: "video", parent_job_id: JOB, usage_log_id: "ul-video", credits: 3564 }]]])
    const logs: Array<{ id: string }> = [
      { id: "ul-run", status: "committed", credits_used: 44, credits_charged: 44 },
      { id: "ul-video", status: "committed", credits_used: 3564, credits_charged: 854 },
    ] as Array<{ id: string; status: string; credits_used: number; credits_charged: number }>
    mockJobsAndUsage([run], logs)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as Record<string, unknown>
    expect([sc.credits, sc.creditsCharged, sc.creditsHeld, sc.creditsReleased]).toEqual([44, 898, 3608, 2710])
    const text = JSON.parse(result.content[0]!.text as string) as { data: Record<string, unknown> }
    expect(text.data).toMatchObject({ credits: 44, credits_charged: 898, credits_held: 3608, credits_released: 2710 })
  })

  it("wait_for_job: the finished job's envelope carries the charge", async () => {
    mockJobsAndUsage([{ id: JOB }, settled], [PARTIAL_LOG])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("completed")
    expect([sc.credits, sc.creditsCharged]).toEqual([888, 444])
  })

  it("list_jobs (mine): credits_charged per job from one usage read — null while a hold is open", async () => {
    const { usageReads } = mockJobsAndUsage([[
      { ...settled, id: "j-partial", job_type: "generate-image", output_data: { imageUrl: "https://r2/a.png" }, created_at: "2026-10-13T00:00:02Z" },
      { ...settled, id: "j-open", job_type: "generate-image", status: "processing", output_data: null, credits: 120, usage_log_id: "ul-open", created_at: "2026-10-13T00:00:01Z" },
      { ...settled, id: "j-free", job_type: "generate-image", output_data: { imageUrl: "https://r2/c.png" }, credits: 0, usage_log_id: null, created_at: "2026-10-13T00:00:00Z" },
    ]], [PARTIAL_LOG, OPEN_LOG])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "list_jobs", { limit: 10 })
    const { data } = JSON.parse(result.content[0]!.text as string) as { data: Array<Record<string, unknown>> }
    const byId = Object.fromEntries(data.map((j) => [j.id, [j.credits, j.credits_charged]]))
    expect(byId).toEqual({ "j-partial": [888, 444], "j-open": [120, null], "j-free": [0, null] })
    expect(usageReads).toEqual([["ul-partial", "ul-open"]])
    expect(result.content[0]!.text).not.toContain("usage_log_id")
  })
})

// ── The Preview label on an old render (round 2, decided 2026-10-06) ────────
// A render recorded before its quality was stored carries none in output_data.
// The job reads fill it from the order, by the one rule (`jobRowStamp`), in the
// response only — the same fill the job-status routes apply.
describe("MCP job reads fill the Preview label of an old render", () => {
  const render = (over: Record<string, unknown>) => ({
    id: JOB,
    user_id: "u1",
    status: "completed",
    job_type: "apply-edl",
    progress: 100,
    input_data: { quality: "proxy" },
    output_data: { videoUrl: "https://r2/cut.mp4" },
    error_message: null,
    ...over,
  })

  it("get_job: an order at proxy is a Preview — output_data.quality filled, in the text and the envelope", async () => {
    mockGetJob(render({}))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as { outputData?: Record<string, unknown>; preview?: boolean }
    expect(sc.outputData?.quality).toBe("proxy")
    expect(sc.preview).toBe(true)
    const text = JSON.parse(result.content[0]?.text as string) as { data: { output_data: Record<string, unknown> } }
    expect(text.data.output_data.quality).toBe("proxy")
  })

  it("get_job: an order at any other quality is the final — labelled final, never a Preview", async () => {
    mockGetJob(render({ input_data: { quality: "final" } }))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as { outputData?: Record<string, unknown>; preview?: boolean }
    expect(sc.outputData?.quality).toBe("final")
    expect(sc.preview).toBeUndefined()
  })

  it("get_job: a stored label wins over the order, and a job that is not a render is left alone", async () => {
    mockGetJob(render({ input_data: { quality: "final" }, output_data: { videoUrl: "https://r2/cut.mp4", quality: "proxy" } }))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const stored = await callTool(server, "get_job", { job_id: JOB })
    expect((stored.structuredContent as { outputData?: Record<string, unknown> }).outputData?.quality).toBe("proxy")

    mockGetJob(render({ job_type: "generate-video", input_data: { quality: "proxy" } }))
    const other = await callTool(server, "get_job", { job_id: JOB })
    const sc = other.structuredContent as { outputData?: Record<string, unknown>; preview?: boolean }
    expect(sc.outputData).not.toHaveProperty("quality")
    expect(sc.preview).toBeUndefined()
  })

  it("wait_for_job: the finished render's envelope carries the filled label", async () => {
    mockJobReads([
      render({ status: "processing", output_data: null }),
      render({}),
    ])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    const sc = result.structuredContent as { status?: string; outputData?: Record<string, unknown>; preview?: boolean }
    expect(sc.status).toBe("completed")
    expect(sc.outputData?.quality).toBe("proxy")
    expect(sc.preview).toBe(true)
  })

  it("the envelope declares `preview` in its outputSchema", async () => {
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    for (const name of ["get_job", "wait_for_job"]) {
      const tool = (await listTools(server)).find((t) => t.name === name)
      const schema = (tool as { outputSchema?: { properties?: Record<string, unknown> } } | undefined)?.outputSchema
      expect(schema?.properties, name).toHaveProperty("preview")
    }
  })
})

// ── list_jobs lists Apply EDL renders (round 3, decided 2026-10-06) ─────────
// Apply EDL is on the `video` and `audio` kinds: a render is listed under the
// kind its OUTPUT is (a cut is a video, a mix is an audio), per job. It is
// OWNER-ONLY: `scope: "public"` never lists one — a Preview is private, and a
// final by a user whose outputs are public would be exposure nobody decided.
// The Preview label an old render lacks is filled from its order, with `preview`.
describe("list_jobs and Apply EDL renders", () => {
  const edl = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    status: "completed",
    job_type: "apply-edl",
    created_at: "2026-10-06T00:00:00Z",
    input_data: { quality: "proxy", output: "video" },
    output_data: { videoUrl: "https://r2/cut.mp4" },
    ...over,
  })
  const mix = (id: string, over: Record<string, unknown> = {}) =>
    edl(id, { input_data: { quality: "final", output: "audio" }, output_data: { audioUrl: "https://r2/mix.m4a" }, ...over })
  const generated = {
    id: "v1",
    status: "completed",
    job_type: "generate-video",
    created_at: "2026-10-06T00:00:00Z",
    input_data: { quality: "proxy" },
    output_data: { videoUrl: "https://r2/v.mp4" },
  }
  const listed = async (rows: unknown[], args: Record<string, unknown>) => {
    mockListJobs(rows)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "list_jobs", { limit: 10, ...args })
    return (JSON.parse(result.content[0]?.text as string) as { data: Array<Record<string, any>> }).data
  }
  const ids = (rows: Array<Record<string, any>>) => rows.map((r) => r.id)

  it("lists a render under the kind its output is — a cut under video, a mix under audio — per job", async () => {
    const rows = [edl("cut"), mix("mix")]
    expect(ids(await listed(rows, {}))).toEqual(["cut"])
    expect(ids(await listed(rows, { kinds: ["video"] }))).toEqual(["cut"])
    expect(ids(await listed(rows, { kinds: ["audio"] }))).toEqual(["mix"])
    expect(ids(await listed(rows, { kinds: ["image", "video", "audio"] }))).toEqual(["cut", "mix"])
    expect(ids(await listed(rows, { kinds: ["image"] }))).toEqual([])
  })

  it("an in-flight render has no output yet: its order's medium decides", async () => {
    const rows = [
      edl("run-v", { status: "processing", output_data: null }),
      edl("run-a", { status: "processing", output_data: null, input_data: { quality: "final", output: "audio" } }),
    ]
    expect(ids(await listed(rows, { kinds: ["video"] }))).toEqual(["run-v"])
    expect(ids(await listed(rows, { kinds: ["audio"] }))).toEqual(["run-a"])
  })

  it("an old proxy row has its output_data.quality filled and is marked a Preview; a final is labelled final, no marker", async () => {
    const rows = await listed([edl("old"), edl("fin", { input_data: { quality: "final", output: "video" } })], {})
    expect(rows[0]?.output_data.quality).toBe("proxy")
    expect(rows[0]?.preview).toBe(true)
    expect(rows[1]?.output_data.quality).toBe("final")
    expect(rows[1]).not.toHaveProperty("preview")
  })

  it("a stored label wins over the order", async () => {
    const [row] = await listed([edl("stored", { input_data: { quality: "final", output: "video" }, output_data: { videoUrl: "https://r2/cut.mp4", quality: "proxy" } })], {})
    expect(row?.output_data.quality).toBe("proxy")
    expect(row?.preview).toBe(true)
  })

  it("the rows around it are passed through as they were: no label, no marker, no helper columns", async () => {
    const rows = await listed([edl("e1"), generated], {})
    expect(ids(rows)).toEqual(["e1", "v1"])
    expect(rows[1]?.output_data).toEqual({ videoUrl: "https://r2/v.mp4" })
    expect(rows[1]).not.toHaveProperty("preview")
    expect(rows[1]).not.toHaveProperty("input_quality")
  })

  it("scope public never lists an Apply EDL render — not a Preview, not a final, whatever the rows hold", async () => {
    const rows = [edl("p1", { user_id: "someone-else" }), edl("f1", { user_id: "someone-else", input_data: { quality: "final", output: "video" } }), mix("m1", { user_id: "someone-else" }), { ...generated, user_id: "someone-else" }]
    ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      new Proxy({}, { get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => void) => res({ data: rows, error: null }) : () => (supabase.from as any)()) }),
    )
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "list_jobs", { limit: 10, scope: "public", kinds: ["image", "video", "audio"] })
    const data = (JSON.parse(result.content[0]?.text as string) as { data: Array<Record<string, any>> }).data
    expect(ids(data)).toEqual(["v1"])
  })

  /** Pins exactly where Apply EDL sits: the video and the audio kind, never the image kind. */
  it("every render (Apply EDL) is on exactly the video and audio kinds' allowlists, from the registry", () => {
    const src = readFileSync(join(__dirname, "..", "jobs.ts"), "utf8")
    const block = src.slice(src.indexOf("const setForKind"), src.indexOf("const kinds ="))
    expect(block.length).toBeGreaterThan(100)
    const arrays = Object.fromEntries([...block.matchAll(/\b(image|video|audio): \[([^\]]*)\]/g)].map((m) => [m[1], m[2] ?? ""]))
    expect(Object.keys(arrays).sort()).toEqual(["audio", "image", "video"])
    // The registry's render types, spread into the video and audio kinds only.
    expect(arrays.video).toMatch(/\.\.\.RENDER_NODE_TYPE_IDS\b/)
    expect(arrays.audio).toMatch(/\.\.\.RENDER_NODE_TYPE_IDS\b/)
    expect(arrays.image).not.toMatch(/RENDER_NODE_TYPE_IDS|["']apply-edl["']/)
    expect(block.match(/RENDER_NODE_TYPE_IDS/g)).toHaveLength(2)
    expect(block).not.toMatch(/["']apply-edl["']/)
  })
})

// ── list_jobs: another person's task (lib/provider-meta-shown.ts) ──────────
// Where the deployment hides its provider details, a job's task reaches its
// owner alone (they continue a result with it): another person's public job
// carries none, in its request or its result — its presence alone would tell
// the route the job took. The caller's own keep `providerTaskId`.
describe("list_jobs: the task of another person's public job", () => {
  const TASK_KEYS = /providerTaskId|kieTaskId|fallbackUsed/
  /** A public Extend Video of someone else's, as stored: the task it continues from, its own under both names, the backup-model flag. */
  const extendRow = (owner: string) => ({
    id: "v9",
    user_id: owner,
    status: "completed",
    job_type: "extend-video",
    created_at: "2026-12-01T00:00:00Z",
    input_data: { type: "extend-video", prompt: "keep going", kieTaskId: "task-src-1" },
    output_data: { videoUrl: "https://r2/v9.mp4", providerTaskId: "task-9", kieTaskId: "task-9", fallbackUsed: true },
  })
  const firstRow = (text: string) => (JSON.parse(text) as { data: Array<Record<string, any>> }).data[0]
  const listPublic = async (): Promise<string> => {
    const rows = [extendRow("someone-else")]
    ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      new Proxy({}, { get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => void) => res({ data: rows, error: null }) : () => (supabase.from as any)()) }),
    )
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    return (await callTool(server, "list_jobs", { limit: 10, scope: "public" })).content[0]?.text as string
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("hidden: neither its request nor its result carries the task", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const text = await listPublic()
    const row = firstRow(text)
    expect(row?.output_data).toStrictEqual({ videoUrl: "https://r2/v9.mp4" })
    expect(row?.input_data).toStrictEqual({ type: "extend-video", prompt: "keep going" })
    expect(text).not.toMatch(TASK_KEYS)
    expect(text).not.toMatch(/task-9|task-src-1/)
  })

  it.each(["", "false"])("HIDE_PROVIDER_DETAILS=%j: its request and result as stored", async (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    const row = firstRow(await listPublic())
    expect(row?.output_data).toStrictEqual(extendRow("someone-else").output_data)
    expect(row?.input_data).toStrictEqual(extendRow("someone-else").input_data)
  })

  it("hidden: the caller's own (scope mine) keep the task as providerTaskId", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    mockListJobs([extendRow("u1")])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const row = firstRow((await callTool(server, "list_jobs", { limit: 10 })).content[0]?.text as string)
    expect(row?.output_data).toStrictEqual({ videoUrl: "https://r2/v9.mp4", providerTaskId: "task-9" })
    expect(row?.input_data).toStrictEqual({ type: "extend-video", prompt: "keep going", providerTaskId: "task-src-1" })
  })
})

// Ruling 21: a top-level `__` key in output_data is server-only (a plugin's
// resume checkpoint) — no MCP job read returns one; normal keys stay.
describe("MCP job reads never return server-only `__` output keys", () => {
  const output = { videoUrl: "https://r2/x.mp4", __checkpoint: { stage: 2, secret: "resume-state" } }
  const row = { id: JOB, user_id: "u1", status: "completed", job_type: "generate-video", progress: 100, output_data: output, error_message: null, created_at: "2026-04-01T00:00:00Z" }

  it("get_job: neither the text nor the envelope carries them", async () => {
    mockGetJob(row)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const text = JSON.parse(result.content[0]!.text as string) as { data: Record<string, unknown> }
    expect(text.data.output_data).toEqual({ videoUrl: "https://r2/x.mp4" })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.outputData).toEqual({ videoUrl: "https://r2/x.mp4" })
    expect(sc.outputUrl).toBe("https://r2/x.mp4")
    expect(JSON.stringify(result)).not.toContain("__checkpoint")
  })

  it("list_jobs", async () => {
    mockListJobs([row])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "list_jobs", { limit: 10 })
    expect(result.content[0]?.text).toContain("https://r2/x.mp4")
    expect(JSON.stringify(result)).not.toContain("__checkpoint")
  })

  it("wait_for_job", async () => {
    mockJobReads([row, row])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("completed")
    expect(sc.outputData).toEqual({ videoUrl: "https://r2/x.mp4" })
    expect(JSON.stringify(result)).not.toContain("__checkpoint")
  })
})

// A routed video keeps its routing records on its input (server-only `__`
// keys: the signed decision, the admission's outcome, the route's record). No
// MCP job read returns them; the request beside them stays.
describe("MCP job reads never return a routed video's routing records", () => {
  const input = {
    type: "image-to-video", prompt: "a cat",
    __videoRoute: { route: "alternate", routeId: "r1", priceId: "seedance-2-5:8s:720p", quotedUsd: 0.5, sig: "stamp-signature" },
    __videoRouteOutcome: { route: "alternate", why: "accepted" },
    __alternateRoute: { state: "running", at: 1, routeId: "r1", taskRef: "route-task-ref", message: "the route's own words" },
  }
  const row = { id: JOB, user_id: "u1", status: "completed", job_type: "image-to-video", progress: 100, input_data: input, output_data: { videoUrl: "https://r2/x.mp4" }, error_message: null, created_at: "2026-04-01T00:00:00Z" }
  const TRACES = ["__videoRoute", "__alternateRoute", "quotedUsd", "stamp-signature", "route-task-ref", "the route's own words"]

  it("get_job: neither the text nor the envelope carries them", async () => {
    mockGetJob(row)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const text = JSON.parse(result.content[0]!.text as string) as { data: Record<string, unknown> }
    expect(text.data.input_data).toEqual({ type: "image-to-video", prompt: "a cat" })
    for (const trace of TRACES) expect(JSON.stringify(result)).not.toContain(trace)
  })

  it("list_jobs", async () => {
    mockListJobs([row])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "list_jobs", { limit: 10 })
    expect(result.content[0]?.text).toContain("a cat")
    for (const trace of TRACES) expect(JSON.stringify(result)).not.toContain(trace)
  })
})

// ── A job waiting for a free slot (concurrency lanes) ─────────────────────
// Waiting is never a failure to the agent: the answer says where the job
// stands in line and to keep waiting. With no queue known, every answer is
// what it was before.
describe("MCP job tools — a job waiting for a slot", () => {
  const QUEUE = { lane: "provider", position: 3, limit: 4, running: 4, reason: "user_lane", waitedSeconds: 42, upgradeHint: "plan" }
  // A waiting row carries the lane stamp the park writes before it marks the row `queued`.
  const queuedRow = { id: JOB, user_id: "u1", status: "queued", progress: 0, job_type: "generate-video", output_data: null, error_message: null, created_at: null, started_at: null, lane_queued_at: "2026-11-02T09:00:00.000Z" }

  it("a queued job's timeout says it is waiting, with position", async () => {
    mockJobReads([{ id: JOB }, queuedRow])
    lanes.queueInfoFor.mockResolvedValue(new Map([[JOB, QUEUE]]))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    expect(result.isError).toBeUndefined()
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("timeout")
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("Still waiting — 3rd in line (your plan runs 4 at once). Call wait_for_job again to keep waiting.")
    expect(text).toContain("Need more at once? Upgrade your plan.")
    expect(text).toContain("Do not re-run the generation")
    expect(text).not.toContain("still running")
    expect(text).toBe(`Job ${JOB} has not started yet. ${sc.guidance}`)
    expect(sc.guidance).toBe(
      "Still waiting — 3rd in line (your plan runs 4 at once). Call wait_for_job again to keep waiting. Need more at once? Upgrade your plan. " +
      "Waiting is not a failure: the job keeps its place and nothing is lost. Do not re-run the generation.",
    )
    expect(lanes.queueInfoFor).toHaveBeenCalledTimes(1)
  })

  it("a wait on a provider ceiling says the platform is busy, with no upgrade line", async () => {
    mockJobReads([{ id: JOB }, queuedRow])
    lanes.queueInfoFor.mockResolvedValue(new Map([[JOB, { ...QUEUE, reason: "provider_ceiling", position: 12, upgradeHint: null }]]))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("Waiting — busy across the platform, 12th in line. Call wait_for_job again to keep waiting.")
    expect(text).not.toContain("Need more at once?")
  })

  it("a queued job with no queue known answers exactly as before", async () => {
    mockJobReads([{ id: JOB }, queuedRow])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    expect(result.content[0]?.text).toBe(
      `Job ${JOB} is still running after this 1 s wait (queued, 0%). ` +
      "Call wait_for_job again with the same job_id to keep waiting — the job is not affected and nothing is lost. Do not re-run the generation.",
    )
    expect(result.structuredContent).not.toHaveProperty("guidance")
  })

  it("a running job's timeout never asks for a queue", async () => {
    mockJobReads([{ id: JOB }, { ...queuedRow, status: "processing" }])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 1 })
    expect(lanes.queueInfoFor).not.toHaveBeenCalled()
  })

  it("get_job shows the queue line", async () => {
    mockGetJob({ ...queuedRow, lane_queued_at: "2026-11-02T10:00:00.000Z" })
    lanes.queueInfoFor.mockResolvedValue(new Map([[JOB, { ...QUEUE, upgradeHint: "workspace" }]]))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    expect(result.isError).toBeUndefined()
    expect(lanes.queueInfoFor).toHaveBeenCalledWith([{ id: JOB, queuedAt: "2026-11-02T10:00:00.000Z" }])
    const parsed = JSON.parse(result.content[0]?.text as string)
    expect(parsed.data.status).toBe("queued")
    expect(parsed.data.queue).toEqual({ ...QUEUE, upgradeHint: "workspace" })
    expect(parsed.data).not.toHaveProperty("lane_queued_at")
    const line = "Still waiting — 3rd in line (your plan runs 4 at once). Call wait_for_job again to keep waiting. Need more at once? Ask your workspace owner to upgrade."
    expect(parsed.guidance).toContain(line)
    expect(parsed.guidance).toMatch(/not a failure/)
    expect(parsed.retryable).toBeUndefined()
    const sc = result.structuredContent as Record<string, unknown>
    expect(sc.status).toBe("queued")
    expect(sc.guidance).toBe(parsed.guidance)
  })

  it("get_job: a job that does not wait asks no gate, and the lane stamp never reaches the answer", async () => {
    mockGetJob({ ...queuedRow, status: "processing", lane_queued_at: null })
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    expect(lanes.queueInfoFor).not.toHaveBeenCalled()
    const parsed = JSON.parse(result.content[0]?.text as string)
    expect(Object.keys(parsed)).toEqual(["data"])
    expect(parsed.data).not.toHaveProperty("lane_queued_at")
    expect(parsed.data).not.toHaveProperty("queue")
  })

  it("get_job: a queued job with no queue known answers as before", async () => {
    mockGetJob(queuedRow)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const parsed = JSON.parse(result.content[0]?.text as string)
    expect(Object.keys(parsed)).toEqual(["data"])
    expect(parsed.data).not.toHaveProperty("queue")
    expect(result.structuredContent).not.toHaveProperty("guidance")
  })
})

/**
 * A clip delivered in part (decided 2026-11-27): a Video Remake made in parts whose later part failed completes with
 * the first parts and `output_data.partial`. get_job and wait_for_job carry the record as stored and say it in words.
 */
describe("get_job and wait_for_job: a clip delivered in part", () => {
  const PARTIAL = { deliveredSec: 48.25, sourceSec: 120, parts: { delivered: 2, planned: 5 }, reason: "part_failed", message: "We remade the first 0:48 of 2:00." }
  const OUTPUT = { videoUrl: "https://r2/remake.mp4", durationSec: 48.25, partial: PARTIAL }
  const ROW = { id: JOB, user_id: "u1", status: "completed", job_type: "cast-swap", progress: 100, output_data: OUTPUT, credits: 400, error_message: null }

  it("get_job passes partial through intact and says it is not the whole clip", async () => {
    mockGetJob(ROW)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    const sc = result.structuredContent as { outputData: Record<string, unknown>; guidance?: string }
    expect(sc.outputData.partial).toEqual(PARTIAL)
    expect(sc.outputData.durationSec).toBe(48.25)
    expect(sc.guidance).toContain("only the first 48.3 s of the 120 s clip (2 of its 5 parts)")
    expect(sc.guidance).toContain("not the whole clip")
    const text = JSON.parse(result.content[0]!.text!) as { data: { output_data: Record<string, unknown> }; guidance?: string }
    expect(text.data.output_data.partial).toEqual(PARTIAL)
    expect(text.guidance).toBe(sc.guidance)
  })

  it("wait_for_job's completion sentence says it too", async () => {
    mockJobReads([ROW, ROW])
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    const text = result.content[0]?.text ?? ""
    expect(text).toContain("completed: https://r2/remake.mp4.")
    expect(text).toContain("Partial result: this video is only the first 48.3 s of the 120 s clip")
    expect((result.structuredContent as { outputData: Record<string, unknown> }).outputData.partial).toEqual(PARTIAL)
  })

  it("a whole result says nothing more", async () => {
    const whole = { ...ROW, output_data: { videoUrl: "https://r2/remake.mp4", durationSec: 120 } }
    mockGetJob(whole)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: JOB })
    expect((result.structuredContent as { guidance?: string }).guidance).toBeUndefined()
    expect(JSON.parse(result.content[0]!.text!).guidance).toBeUndefined()
    mockJobReads([whole, whole])
    const waited = await callTool(server, "wait_for_job", { job_id: JOB, timeout_s: 30 })
    expect(waited.content[0]?.text).toBe(`Job ${JOB} completed: https://r2/remake.mp4.`)
  })
})

// The owner-only output fields (lib/job-owner-output.ts): a Video Remake run's version before upscale reaches the
// job's owner only — never another user reading a public job.
describe("Video Remake's version before upscale: the owner's reads only", () => {
  const remake = (id: string, userId: string) => ({
    id,
    user_id: userId,
    status: "completed",
    job_type: "cast-swap",
    created_at: "2026-11-27T10:00:00Z",
    credits: 400,
    output_data: {
      videoUrl: `https://r2/${id}.mp4`,
      resolution: "1080p",
      quality: "economy",
      __castSwapEngineResolution: "720p",
      __castSwapEngineVideoUrl: `https://r2/${id}-engine.mp4`,
      __castSwapEngineWidth: 1280,
      __castSwapEngineHeight: 720,
    },
  })
  const BEFORE = ["engineVideoUrl", "engineWidth", "engineHeight", "engineResolution"]
  const anyChain = (rows: unknown[]) =>
    (supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      new Proxy({}, { get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => void) => res({ data: rows, error: null }) : () => (supabase.from as any)()) }),
    )
  const listedOutputs = async (scope: "mine" | "public", rows: unknown[]) => {
    anyChain(rows)
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    // Mine: a Video Remake run is listed when its type is asked for (`types` lifts the default kinds). Public: the
    // gallery's kinds, and no owner filter (a row of a listed type carrying such an output, so the redaction is what
    // is held: whatever a public row's output holds, none of the owner's names reach it).
    const result = await callTool(server, "list_jobs", scope === "mine" ? { limit: 10, scope, types: ["cast-swap"] } : { limit: 10, scope, kinds: ["video"] })
    return (JSON.parse(result.content[0]?.text as string) as { data: Array<{ output_data: Record<string, unknown> }> }).data.map((r) => r.output_data)
  }

  it("list_jobs scope public: another user's public run carries none of them (nor its server-only keys)", async () => {
    const outputs = await listedOutputs("public", [{ ...remake("theirs", "someone-else"), job_type: "generate-video" }])
    expect(outputs).toHaveLength(1)
    for (const key of [...BEFORE, "__castSwapEngineVideoUrl"]) expect(outputs[0]).not.toHaveProperty(key)
  })

  it("list_jobs scope mine: the caller's own run carries them", async () => {
    const outputs = await listedOutputs("mine", [remake("mine", "u1")])
    expect(outputs[0]).toMatchObject({ engineVideoUrl: "https://r2/mine-engine.mp4", engineWidth: 1280, engineHeight: 720, engineResolution: "720p" })
    expect(outputs[0]).not.toHaveProperty("__castSwapEngineVideoUrl")
  })

  it("get_job: the owner reads them, in the text's row and the structured view", async () => {
    mockGetJob(remake("11111111-1111-4111-8111-111111111111", "u1"))
    const server = buildServer()
    registerJobs({ server, session: jobsSession(), fastify: Fastify() })
    const result = await callTool(server, "get_job", { job_id: "11111111-1111-4111-8111-111111111111" })
    const data = (JSON.parse(result.content[0]?.text as string) as { data: { output_data: Record<string, unknown> } }).data
    expect(data.output_data).toMatchObject({ engineVideoUrl: "https://r2/11111111-1111-4111-8111-111111111111-engine.mp4", engineResolution: "720p" })
    expect((result.structuredContent as { outputData: Record<string, unknown> }).outputData).toMatchObject({ engineVideoUrl: "https://r2/11111111-1111-4111-8111-111111111111-engine.mp4" })
  })
})
