import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { newSession } from "../../session.js"
import type { Scope } from "../../../scopes.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

// The content check's mark (lib/content-check-mark.ts): unset, so no failure text here is withheld
// (what diagnose_run does once it may be set: provider-words-diagnose.test.ts).
vi.mock("../../../content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))
vi.mock("../../../supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

const { registerDiagnose, classifyFailure } = await import("../diagnose.js")
const { supabase } = await import("../../../supabase.js")

let batchFilters: Array<Record<string, unknown>> = []
let singleFilters: Array<Record<string, unknown>> = []

beforeEach(() => {
  vi.clearAllMocks()
  batchFilters = []
  singleFilters = []
})

/**
 * Route supabase.from() per table: workflow_executions resolves via
 * select→eq→eq→maybeSingle; jobs resolves via the single-row chain
 * (eq→eq→maybeSingle) AND the batch chain (select→in).
 */
function mockSupabase(opts: {
  execution?: unknown
  jobSingle?: unknown
  jobsBatch?: unknown[]
  /** The workflow run_workflow's access read finds (in the caller's "mcp" project), or none. */
  mcpWorkflow?: unknown
}): void {
  ;(supabase.from as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    (table: string) => {
      if (table === "projects" || table === "workflows") {
        const row = table === "projects" ? { id: "mcp-project" } : (opts.mcpWorkflow ?? null)
        const q: Record<string, unknown> = {}
        for (const m of ["select", "eq", "order", "limit"]) q[m] = () => q
        q.maybeSingle = () => Promise.resolve({ data: row, error: null })
        return q
      }
      if (table === "workflow_executions") {
        // The by-id read, and the resume hint's lineage read (which finds the
        // run itself: no later continuation supersedes it).
        const q: Record<string, unknown> = {}
        for (const m of ["select", "eq", "in", "not", "order", "limit"]) q[m] = () => q
        q.maybeSingle = () => Promise.resolve({ data: opts.execution ?? null, error: null })
        return q
      }
      if (table === "jobs") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                // A child job, and a job in the Trash, read as one that does not
                // exist (`.is("parent_job_id", null).is("deleted_at", null)`).
                is: function isFilter(col: string, v: unknown) {
                  singleFilters.push({ [col]: v })
                  return {
                    is: isFilter,
                    maybeSingle: () =>
                      Promise.resolve({ data: opts.jobSingle ?? null, error: null }),
                  }
                },
              }),
            }),
            // The batch chain may narrow by owner: rows carrying a `user_id`
            // must match it (fixtures without one stand for the caller's).
            in: () => {
              const filters: Record<string, unknown> = {}
              const q = {
                eq: (col: string, v: unknown) => { filters[col] = v; return q },
                is: (col: string, v: unknown) => { filters[col] = v; return q },
                then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
                  batchFilters.push({ ...filters })
                  const rows = (opts.jobsBatch ?? []).filter((r) =>
                    Object.entries(filters).every(([k, v]) => {
                      const row = r as Record<string, unknown>
                      return !(k in row) || row[k] === v
                    }))
                  return Promise.resolve({ data: rows, error: null }).then(res, rej)
                },
              }
              return q
            },
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  )
}

function diagnoseSession(scopes: Scope[] = ["jobs:read"]) {
  return newSession({ userId: "u1", scopes, clientName: "Claude" })
}

function parse(result: { content: { text?: string }[] }) {
  return JSON.parse(result.content[0]?.text ?? "{}")
}

describe("classifyFailure", () => {
  it("flags content-policy rejections", () => {
    expect(classifyFailure("Request blocked by content moderation").class).toBe(
      "content_policy",
    )
    expect(classifyFailure("NSFW content detected").class).toBe("content_policy")
  })

  it("flags copyright blocks as content_policy (the sanitized KIE copyright message)", () => {
    expect(
      classifyFailure(
        "Blocked for copyright: the provider refused this generation because the output may contain copyrighted material (recognizable characters, footage, music, or logos). Change the input image/clip or rephrase the prompt — retrying the same request will fail again.",
      ).class,
    ).toBe("content_policy")
  })

  it("flags input validation errors", () => {
    expect(classifyFailure("prompt is required").class).toBe("validation")
    expect(classifyFailure("Invalid aspect ratio: 7:3").class).toBe("validation")
  })

  it("flags rate-limit / quota errors", () => {
    expect(classifyFailure("429 Too Many Requests").class).toBe("rate_limited")
    expect(classifyFailure("provider quota exceeded").class).toBe("rate_limited")
  })

  it("flags transient timeout / network errors", () => {
    expect(classifyFailure("Request timed out after 30s").class).toBe("timeout")
    expect(classifyFailure("ECONNRESET").class).toBe("timeout")
  })

  it("flags post-processing (post-delivery) failures", () => {
    expect(classifyFailure("ffmpeg failed: invalid codec").class).toBe(
      "post_processing",
    )
    expect(classifyFailure("Failed to upload to R2").class).toBe("post_processing")
  })

  it("defaults a generic provider message to provider_error", () => {
    expect(classifyFailure("Provider returned status 500").class).toBe(
      "provider_error",
    )
  })

  it("classifies a missing message as unknown", () => {
    expect(classifyFailure(null).class).toBe("unknown")
    expect(classifyFailure("").class).toBe("unknown")
  })

  it("always returns a non-empty remediation hint", () => {
    for (const msg of [
      "moderation",
      "invalid",
      "quota",
      "timeout",
      "ffmpeg",
      "boom",
      null,
    ]) {
      expect(classifyFailure(msg).remediation.length).toBeGreaterThan(0)
    }
  })
})

describe("diagnose_run tool", () => {
  it("does NOT register without jobs:read scope", async () => {
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession([]), fastify: Fastify() })
    const tools = await listTools(server)
    expect(tools.find((t) => t.name === "diagnose_run")).toBeUndefined()
  })

  it("diagnoses a failed execution, surfacing each failed node + its job error", async () => {
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        node_states: {
          n1: { status: "completed", nodeType: "text-prompt" },
          n2: {
            status: "failed",
            nodeType: "generate-video",
            jobId: "job-v",
            error: "node-level error",
          },
          n3: {
            status: "failed",
            nodeType: "generate-image",
            jobId: "job-i",
          },
        },
        error_message: "Execution failed",
      },
      jobsBatch: [
        {
          id: "job-v",
          error_message: "429 Too Many Requests",
          input_data: { provider: "veo3" },
          credits_estimated: 63,
          credits_actual: null,
        },
        {
          id: "job-i",
          error_message: "ffmpeg failed: invalid codec",
          input_data: { provider: "flux" },
          credits_estimated: 2,
          credits_actual: 2,
        },
      ],
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))

    expect(out.kind).toBe("execution")
    expect(out.status).toBe("failed")
    expect(out.failures).toHaveLength(2)
    const byNode = Object.fromEntries(
      out.failures.map((f: { nodeId: string }) => [f.nodeId, f]),
    )
    expect(byNode.n2.provider).toBe("veo3")
    expect(byNode.n2.class).toBe("rate_limited")
    expect(byNode.n3.class).toBe("post_processing")
    expect(byNode.n3.creditsActual).toBe(2)
    expect(out.summary).toContain("2")
    // Not a saved workflow's run (no workflow id): no resume hint.
    expect(out.resumeHint).toBeUndefined()
  })

  it("carries the provider's own words beside each failed node's error (providerReason): the job's, else the state's", async () => {
    const words = "task failed: [400] Request blocked: The uploaded image may contain protected or restricted IP content."
    mockSupabase({
      // The run executed the caller's own workflow: its words are theirs to
      // read (who else may is provider-words-diagnose.test.ts).
      mcpWorkflow: { id: "wf-1", user_id: "u1" },
      execution: {
        id: "exec1",
        status: "failed",
        workflow_id: "wf-1",
        node_states: {
          n1: { status: "failed", nodeType: "image-to-video", jobId: "job-v", error: "node-level error" },
          n2: { status: "failed", nodeType: "generate-image", error: "boom", errorDetail: "the state's own words" },
          n3: { status: "failed", nodeType: "generate-image", error: "plain" },
        },
        error_message: "Execution failed",
      },
      jobsBatch: [
        {
          id: "job-v",
          error_message: "The video model declined one of your pictures as possibly copyrighted. Try a different picture.",
          error_detail: words,
          input_data: { provider: "gemini-omni-flash" },
          credits_actual: null,
        },
      ],
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))
    const byNode = Object.fromEntries(out.failures.map((f: { nodeId: string }) => [f.nodeId, f]))
    expect(byNode.n1.providerReason).toBe(words)
    expect(byNode.n2.providerReason).toBe("the state's own words")
    expect(byNode.n3).not.toHaveProperty("providerReason")
  })

  it("a trend run's provider words are replaced along with its text (an MCP session is never an admin one)", async () => {
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        node_states: { n1: { status: "failed", nodeType: "trend-run", jobId: "job-t", error: "the hidden role was refused" } },
        error_message: "Execution failed",
      },
      jobsBatch: [
        {
          id: "job-t",
          error_message: "the hidden role was refused",
          error_detail: "task failed: [400] the hidden role was refused",
          input_data: { trend: { id: "t1" } },
          credits_actual: null,
        },
      ],
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))
    expect(out.failures[0]).not.toHaveProperty("providerReason")
    expect(JSON.stringify(out)).not.toContain("hidden role")
  })

  it("a failed saved-workflow run says how to continue it from where it stopped (decided 2026-10-17)", async () => {
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        workflow_id: "wf-1",
        trigger_type: "manual",
        node_states: { n1: { status: "failed", nodeType: "generate-image", error: "boom" } },
        error_message: "1 node failed",
      },
      mcpWorkflow: { id: "wf-1" },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))
    expect(out.resumeHint).toContain(`run_workflow({ workflow_id: "wf-1", continue_from_execution_id: "exec1", from_failed: true })`)
  })

  it("no resumeHint for a failed run of a workflow run_workflow does not reach (outside the mcp project)", async () => {
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        workflow_id: "wf-elsewhere",
        trigger_type: "manual",
        node_states: { n1: { status: "failed", nodeType: "generate-image", error: "boom" } },
        error_message: "1 node failed",
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))
    expect(out.status).toBe("failed")
    expect(out.resumeHint).toBeUndefined()
  })

  it("attacker: a node_states jobId naming another user's job yields no facts of it", async () => {
    // node_states was client-writable before 474, so a jobId in it is a
    // pointer: the batch read is the caller's own jobs only.
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        node_states: { n1: { status: "failed", nodeType: "generate-image", jobId: "job-planted" } },
        error_message: "Execution failed",
      },
      jobsBatch: [
        {
          id: "job-planted",
          user_id: "victim",
          error_message: "victim's private error",
          input_data: { provider: "victim-provider" },
          credits_actual: 99,
        },
      ],
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))

    // The caller's own jobs, and never a child job.
    expect(batchFilters).toEqual([{ user_id: "u1", parent_job_id: null, deleted_at: null }])
    expect(out.failures).toHaveLength(1)
    expect(out.failures[0].error).toBeNull()
    expect(out.failures[0].provider).toBeNull()
    expect(out.failures[0].creditsActual).toBeNull()
    expect(JSON.stringify(out)).not.toContain("victim")
  })

  it("falls back to single-job diagnosis when the id is a job id", async () => {
    mockSupabase({
      execution: null,
      jobSingle: {
        id: "job-x",
        status: "failed",
        error_message: "Invalid aspect ratio",
        input_data: { provider: "nano-banana" },
        credits_estimated: 1,
        credits_actual: null,
        job_type: "generate-image",
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "job-x" }))

    expect(out.kind).toBe("job")
    expect(out.failures).toHaveLength(1)
    expect(out.failures[0].class).toBe("validation")
    expect(out.failures[0].provider).toBe("nano-banana")
  })

  it("reads a job by id leaving child jobs out: a child reads as not found", async () => {
    mockSupabase({ execution: null, jobSingle: null })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const res = await callTool(server, "diagnose_run", { id: "22222222-2222-4222-8222-222222222222" })
    expect(singleFilters).toEqual([{ parent_job_id: null }, { deleted_at: null }])
    expect(res.isError).toBe(true)
  })

  it("replaces a trend run's failure text", async () => {
    mockSupabase({
      execution: null,
      jobSingle: {
        id: "job-trend", status: "failed", job_type: "cast-swap", user_id: "u1",
        error_message: "failed for the hidden role", input_data: { type: "cast-swap", trend: { slug: "t" } },
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "job-trend" }))
    expect(out.failures[0].error).toBe("This run didn't finish.")
    expect(JSON.stringify(out)).not.toContain("hidden role")
  })

  const VOICE_TOO_LONG =
    "Clip 2's voice runs 31.2 s, too long for one clip (the video model's longest clip is 30 s, and a clip runs a second past its voice), so the clip was not rendered. Shorten the lines in this clip and run UGC Clips again."

  it("a failed node's stable errorCode rides its failure, and a known code is classed by the code, not the wording", async () => {
    mockSupabase({
      execution: {
        id: "exec1",
        status: "failed",
        node_states: {
          // An all-or-nothing UGC Clip fan-out failed by one clip: no jobId of its own.
          clip: { status: "failed", nodeType: "ugc-clip", error: VOICE_TOO_LONG, errorCode: "clip_voice_too_long" },
          other: { status: "failed", nodeType: "generate-image", error: "429 Too Many Requests" },
        },
        error_message: "Execution failed",
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec1" }))
    const byNode = Object.fromEntries(out.failures.map((f: { nodeId: string }) => [f.nodeId, f]))
    expect(byNode.clip.errorCode).toBe("clip_voice_too_long")
    expect(byNode.clip.error).toBe(VOICE_TOO_LONG)
    expect(byNode.clip.class).toBe("validation")
    // The sentence alone would read as a provider error, which invites a pointless retry.
    expect(classifyFailure(VOICE_TOO_LONG).class).toBe("provider_error")
    // A failure with no code carries no errorCode key.
    expect("errorCode" in byNode.other).toBe(false)
    expect(byNode.other.class).toBe("rate_limited")
  })

  it("a deployment wallet's decline carries its reason and offer, read again by the shared rules", async () => {
    mockSupabase({
      execution: {
        id: "exec-wallet",
        status: "failed",
        node_states: {
          img: {
            status: "failed", nodeType: "generate-image", errorCode: "external_wallet_denied",
            error: "Credit reservation failed for generate-image: The shared wallet could not authorize this generation.",
            walletRefusal: { reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" },
          },
          // A stored value the rules do not keep (an unknown reason, an http link) is not served.
          vid: {
            status: "failed", nodeType: "image-to-video", errorCode: "external_wallet_denied", error: "declined",
            walletRefusal: { reason: "mystery", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" },
          },
          other: { status: "failed", nodeType: "generate-image", errorCode: "external_wallet_denied", error: "declined" },
        },
        error_message: "Execution failed",
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec-wallet" }))
    const byNode = Object.fromEntries(out.failures.map((f: { nodeId: string }) => [f.nodeId, f]))
    expect(byNode.img.walletRefusal).toEqual({ reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" })
    expect("walletRefusal" in byNode.vid).toBe(false)
    expect("walletRefusal" in byNode.other).toBe(false)
  })

  it.each([
    ["a reason and an offer", { kind: "credits", code: "external_wallet_denied", reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }, { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }],
    ["nothing", { kind: "credits", code: "external_wallet_denied" }, undefined],
    ["values the rules do not keep", { kind: "credits", code: "external_wallet_denied", reason: "toString", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" }, undefined],
  ])("a job diagnosed by its id whose step a deployment's wallet declined, saying %s", async (_what, error_hint, kept) => {
    const job = {
      id: "job-w",
      status: "failed",
      error_message: "Credit reservation failed for generate-image: The shared wallet could not authorize this generation.",
      input_data: {},
      credits_actual: null,
      job_type: "component",
    }
    mockSupabase({ execution: null, jobSingle: { ...job, error_hint } })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "job-w" }))
    expect(out.failures).toHaveLength(1)
    if (kept) {
      expect(out.failures[0].walletRefusal).toEqual(kept)
      expect(out.failures[0].errorCode).toBe("external_wallet_denied")
    } else {
      // Exactly as a job with no hint reads.
      mockSupabase({ execution: null, jobSingle: job })
      const plain = parse(await callTool(server, "diagnose_run", { id: "job-w" }))
      expect(out.failures).toEqual(plain.failures)
      expect("walletRefusal" in out.failures[0]).toBe(false)
      expect("errorCode" in out.failures[0]).toBe(false)
    }
  })

  it("a failed UGC Clip job's own clipError code is surfaced when diagnosed by its job id", async () => {
    mockSupabase({
      execution: null,
      jobSingle: {
        id: "job-c",
        status: "failed",
        error_message: VOICE_TOO_LONG,
        input_data: {},
        output_data: { ugcClip: { voice: { durationSec: 31.2 } }, clipError: { code: "clip_voice_too_long", clip: 2, voiceSec: 31.2, maxClipSec: 30 } },
        credits_actual: null,
        job_type: "ugc-clip",
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "job-c" }))
    expect(out.failures).toHaveLength(1)
    expect(out.failures[0].errorCode).toBe("clip_voice_too_long")
    expect(out.failures[0].class).toBe("validation")
  })

  it("returns isError when neither an execution nor a job is found", async () => {
    mockSupabase({ execution: null, jobSingle: null })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const result = await callTool(server, "diagnose_run", { id: "nope" })
    expect(result.isError).toBe(true)
  })

  it("reports no failures for a completed execution", async () => {
    mockSupabase({
      execution: {
        id: "exec-ok",
        status: "completed",
        node_states: {
          n1: { status: "completed", nodeType: "generate-image", jobId: "j1" },
        },
        error_message: null,
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec-ok" }))
    expect(out.status).toBe("completed")
    expect(out.outcome).toBe("succeeded")
    expect(out.failures).toHaveLength(0)
  })

  it("a completed run that skipped a node for want of input reads nothing_new, and names the reason on the node", async () => {
    mockSupabase({
      execution: {
        id: "exec-idle",
        status: "completed",
        node_states: {
          feed: { status: "completed", nodeType: "telegram-channel-feed" },
          llm: { status: "skipped", nodeType: "llm-chat", skipReason: "empty_input" },
          gated: { status: "skipped", nodeType: "generate-image" },
        },
        error_message: null,
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec-idle" }))
    expect(out.status).toBe("completed")
    expect(out.outcome).toBe("nothing_new")
    expect(out.failures).toHaveLength(0)
    const nodes = out.nodes as Array<{ nodeId: string; skipReason?: string }>
    expect(nodes.find((n) => n.nodeId === "llm")?.skipReason).toBe("empty_input")
    expect(nodes.find((n) => n.nodeId === "gated")?.skipReason).toBeUndefined()
  })

  it("lists EVERY node's dispatched job id — the only execution→job mapping surface (2026-08-03)", async () => {
    mockSupabase({
      execution: {
        id: "exec-map",
        status: "completed",
        node_states: {
          "gvp-a": { status: "completed", nodeType: "generate-video-pro", jobId: "job-a" },
          "gvp-b": { status: "completed", nodeType: "generate-video-pro", jobId: "job-b" },
          "txt": { status: "completed", nodeType: "text-prompt" },
        },
        error_message: null,
      },
    })
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    const out = parse(await callTool(server, "diagnose_run", { id: "exec-map" }))
    expect(out.nodes).toEqual([
      { nodeId: "gvp-a", nodeType: "generate-video-pro", status: "completed", jobId: "job-a" },
      { nodeId: "gvp-b", nodeType: "generate-video-pro", status: "completed", jobId: "job-b" },
      { nodeId: "txt", nodeType: "text-prompt", status: "completed", jobId: null },
    ])
  })
})

// A deployment that hides its provider details (HIDE_PROVIDER_DETAILS, lib/provider-details.ts):
// no failure names a provider, the provider's own words are withheld, and the model a job asked
// for is not served as its `provider`.
describe("diagnose_run — where the deployment hides its provider details", () => {
  const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
  beforeEach(() => {
    delete process.env.HIDE_PROVIDER_DETAILS
  })
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
    else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
  })

  /** A failed run of the caller's own workflow: one node with its job, one without. */
  function mockFailedRun(): void {
    mockSupabase({
      mcpWorkflow: { id: "wf-1", user_id: "u1" },
      execution: {
        id: "exec1",
        status: "failed",
        workflow_id: "wf-1",
        node_states: {
          n1: { status: "failed", nodeType: "image-to-video", jobId: "job-v", error: "node-level error" },
          n2: { status: "failed", nodeType: "generate-image", error: "fal.ai rejected the request", errorDetail: "fal.run said: bad size" },
        },
        error_message: "KIE task failed on 2 nodes",
      },
      jobsBatch: [
        {
          id: "job-v",
          status: "failed",
          error_message: "Replicate prediction failed: timeout",
          error_detail: "replicate.delivery returned 503",
          input_data: { provider: "runway-kie", prompt: "Replicate this look" },
          credits_actual: null,
        },
      ],
    })
  }

  async function diagnose(id: string) {
    const server = buildServer()
    registerDiagnose({ server, session: diagnoseSession(), fastify: Fastify() })
    return parse(await callTool(server, "diagnose_run", { id }))
  }

  it("unset: the run's error, each failure's provider, error and words are served as saved", async () => {
    mockFailedRun()
    const out = await diagnose("exec1")
    expect(out.executionError).toBe("KIE task failed on 2 nodes")
    const byNode = Object.fromEntries(out.failures.map((f: { nodeId: string }) => [f.nodeId, f]))
    expect(byNode.n1.provider).toBe("runway-kie")
    expect(byNode.n1.error).toBe("Replicate prediction failed: timeout")
    expect(byNode.n1.providerReason).toBe("replicate.delivery returned 503")
    expect(byNode.n1.class).toBe("timeout")
    expect(byNode.n2.error).toBe("fal.ai rejected the request")
    expect(byNode.n2.providerReason).toBe("fal.run said: bad size")
  })

  it("set: no provider named, no words, and no provider field; the class is read the same", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    mockFailedRun()
    const out = await diagnose("exec1")
    expect(out.executionError).toBe("The provider task failed on 2 nodes")
    const byNode = Object.fromEntries(out.failures.map((f: { nodeId: string }) => [f.nodeId, f]))
    expect(byNode.n1.provider).toBeNull()
    expect(byNode.n1.error).toBe("The provider prediction failed: timeout")
    expect(byNode.n1).not.toHaveProperty("providerReason")
    expect(byNode.n1.class).toBe("timeout")
    expect(byNode.n2.error).toBe("The provider rejected the request")
    expect(byNode.n2).not.toHaveProperty("providerReason")
    expect(JSON.stringify(out)).not.toMatch(/\b(?:kie|replicate|fal)\b/i)
  })

  it("set: a single failed job reads the same way", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    mockSupabase({
      execution: null,
      jobSingle: {
        id: "job-1",
        status: "failed",
        job_type: "image-to-video",
        user_id: "u1",
        error_message: "KIE task failed: timeout",
        error_detail: "replicate.delivery returned 503",
        input_data: { provider: "runway-kie" },
        credits_actual: null,
      },
    })
    const out = await diagnose("job-1")
    expect(out.failures).toHaveLength(1)
    expect(out.failures[0].provider).toBeNull()
    expect(out.failures[0].error).toBe("The provider task failed: timeout")
    expect(out.failures[0]).not.toHaveProperty("providerReason")
  })
})
