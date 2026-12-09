/**
 * Enforce at every send family (decided 2026-12-09), through the real check:
 * the send helper, the run, the mode table. For fal's submit and Replicate's
 * three creates (the alternate route's sends, through its own claim and take:
 * content-check-default-send.test.ts):
 *
 * - a pass with replacement texts puts the replaced text on the wire, in its
 *   own field, while the caller's input (what the job stores) is not changed
 *   and nothing writes to the job's row;
 * - a fail is refused before anything is sent, as the final, refunded block
 *   a severe answer gives (same error, same sentence).
 *
 * Only the settings row, the check's record and the store of the sent texts
 * are stubbed, and the suppliers' SDKs. The checker is invented.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

const JOB = "00000000-0000-4000-8000-0000000000e1"
const USER = "00000000-0000-4000-8000-0000000000e2"

const h = vi.hoisted(() => ({
  settings: null as unknown,
  recorded: [] as Array<Record<string, unknown>>,
  stored: [] as unknown[],
  writes: [] as Array<{ table: string; op: string }>,
  fal: { submit: vi.fn(), status: vi.fn(), result: vi.fn() },
  sdk: { create: vi.fn(), wait: vi.fn(), run: vi.fn(), train: vi.fn() },
}))

vi.mock("@/lib/config.js", () => ({ config: { FAL_KEY: "test-fal-key", REPLICATE_API_TOKEN: "test-token" } }))
vi.mock("@fal-ai/client", () => ({ fal: { config: vi.fn(), queue: { submit: h.fal.submit, status: h.fal.status, result: h.fal.result } } }))
vi.mock("replicate", () => ({
  default: class {
    predictions = { create: h.sdk.create }
    trainings = { create: h.sdk.train }
    wait = h.sdk.wait
    run = h.sdk.run
  },
}))
vi.mock("@/lib/reconcile/fire-on-task-created.js", () => ({ fireOnTaskCreated: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({ content_check_settings: h.settings }) }))
vi.mock("@/lib/content-check-audit.js", () => ({
  recordContentCheck: async (row: Record<string, unknown>) => {
    h.recorded.push(row)
    return "00000000-0000-4000-8000-0000000000c9"
  },
}))
vi.mock("@/lib/content-check-sent-texts.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/content-check-sent-texts.js")>()),
  storeSentTexts: async (row: unknown) => {
    h.stored.push(row)
    return true
  },
}))
// The job's row: read for its owner and type, and for whether it was cancelled. Any write is recorded: none is expected.
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const write = (op: string) => () => {
        h.writes.push({ table, op })
        return { eq: async () => ({ data: null, error: null }) }
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { user_id: USER, job_type: "image-to-video" }, error: null }),
            single: async () => ({ data: { status: "processing", stop_requested_at: null }, error: null }),
          }),
        }),
        update: write("update"),
        insert: write("insert"),
        upsert: write("upsert"),
      }
    },
  },
}))

import { clearContentChecker, registerContentChecker, type ContentCheckAnswer, type ContentCheckRequest } from "../../lib/content-check.js"
import { ContentCheckBlockedError } from "../../lib/content-check-send.js"
import { runWithJobCancellation } from "../../lib/job-cancellation.js"
import { isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { jobBlockHintOf } from "../../lib/safety-block.js"
import { __resetFalConfiguredForTests, runFalRequest } from "../fal/client.js"
import { createReplicateTraining, runReplicateModel, runReplicatePrediction } from "../replicate/client.js"

const REFUSED = "This request isn't allowed under our content rules."
const CHECK_ID = "00000000-0000-4000-8000-0000000000c9"

/** The invented checker: "rough" fails; "storm" passes with "storm" replaced by "breeze"; anything else passes as it is. */
function useChecker(): void {
  registerContentChecker({
    id: "example-checker",
    settingFields: [],
    onFailure: "block",
    maxWaitMs: 60_000,
    check: async (request: ContentCheckRequest): Promise<ContentCheckAnswer> => {
      const texts = request.items.flatMap((i) => (i.kind === "text" ? [i.text] : []))
      if (texts.some((t) => t.includes("rough"))) return { outcome: "fail" }
      if (texts.some((t) => t.includes("storm"))) return { outcome: "pass", replacementTexts: texts.map((t) => (t.includes("storm") ? t.replaceAll("storm", "breeze") : undefined)) }
      return { outcome: "pass" }
    },
  })
}

const inJob = <T,>(fn: () => Promise<T>): Promise<T> => runWithJobCancellation(JOB, USER, fn)

/** The run recorded the rewrite and kept what was sent, under the check's record and the job. */
function expectRewriteKept(supplier: string, texts: unknown[]): void {
  expect(h.recorded.at(-1)).toMatchObject({ supplier, mode: "enforce", decision: "rewritten", textReplaced: true, hook: "request" })
  expect(h.stored).toEqual([{ checkId: CHECK_ID, jobId: JOB, texts }])
}

/** The block: the severe path's error, final and refunded, with the request's sentence; recorded, nothing kept. */
function expectRefused(err: unknown, supplier: string): void {
  expect(err).toBeInstanceOf(ContentCheckBlockedError)
  expect((err as Error).message).toBe(REFUSED)
  expect(isDeterministicJobError(err)).toBe(true)
  expect(jobBlockHintOf(err)).toMatchObject({ kind: "policy-block", policyId: "content-check", reason: REFUSED, hookPoint: "request" })
  expect(h.recorded.at(-1)).toMatchObject({ supplier, mode: "enforce", decision: "blocked", severe: false })
  expect(h.stored).toEqual([])
}

// The check loads what fits a replacement to its send (the model catalog among it) on its first
// rewrite: loaded once here, so no single case pays for it.
beforeAll(async () => {
  await import("../../lib/content-check-fit.js")
}, scaledTimeout(60_000))

beforeEach(() => {
  h.settings = { request: "enforce", result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} }
  h.recorded = []
  h.stored = []
  h.writes = []
  __resetFalConfiguredForTests()
  h.fal.submit.mockReset().mockResolvedValue({ request_id: "req-1" })
  h.fal.status.mockReset().mockResolvedValue({ status: "COMPLETED" })
  h.fal.result.mockReset().mockResolvedValue({ data: { video: { url: "https://example.test/out.mp4" } }, requestId: "req-1" })
  h.sdk.create.mockReset().mockResolvedValue({ id: "pred-1" })
  h.sdk.wait.mockReset().mockResolvedValue({ output: "https://example.test/out.png", metrics: {} })
  h.sdk.run.mockReset().mockResolvedValue("https://example.test/out.mp3")
  h.sdk.train.mockReset().mockResolvedValue({ id: "train-1" })
  useChecker()
})

afterEach(() => {
  clearContentChecker()
  // Nothing on any path here writes to a row: the job keeps the input its owner sent.
  expect(h.writes).toEqual([])
})

describe("fal: runFalRequest", () => {
  const CHECK = { check: { texts: ["prompt", "negative_prompt"], videos: ["video_url"] } } as const

  it("submits the replaced text in its own field; the caller's input is not changed", async () => {
    const input = { prompt: "a storm at sea", negative_prompt: "blur", video_url: "https://example.test/in.mp4", duration: 4 }
    const before = structuredClone(input)
    await inJob(() => runFalRequest({ endpoint: "vendor/extend", input, label: "[fal:test]", pollIntervalMs: 0, contentCheck: CHECK }))
    expect(h.fal.submit).toHaveBeenCalledWith("vendor/extend", { input: { ...before, prompt: "a breeze at sea" } })
    expect(input).toEqual(before)
    expectRewriteKept("fal", [
      { role: "prompt", text: "a breeze at sea", replaced: true, cut: false },
      { role: "negative_prompt", text: "blur", replaced: false, cut: false },
    ])
  })

  it("a fail: nothing is submitted, and the run ends as the severe block does", async () => {
    const err = await inJob(() => runFalRequest({ endpoint: "e", input: { prompt: "a rough sea" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: CHECK })).catch((e: unknown) => e)
    expect(h.fal.submit).not.toHaveBeenCalled()
    expectRefused(err, "fal")
  })

  it("a pass with nothing to replace submits the input as it came", async () => {
    const input = { prompt: "a calm sea" }
    await inJob(() => runFalRequest({ endpoint: "e", input, label: "[fal:test]", pollIntervalMs: 0, contentCheck: CHECK }))
    expect(h.fal.submit.mock.calls[0]![1].input).toBe(input)
    expect(h.recorded.at(-1)).toMatchObject({ decision: "pass" })
    expect(h.stored).toEqual([])
  })
})

describe("Replicate: the three creates", () => {
  it("a prediction is created with the replaced text; the caller's input is not changed", async () => {
    const input = { prompt: "a storm over hills", image: "https://example.test/f.png", seed: 3 }
    const before = structuredClone(input)
    await inJob(() => runReplicatePrediction({ model: "owner/model", input, label: "[replicate:test]", contentCheck: { check: { texts: ["prompt"], images: ["image"] } } }))
    expect(h.sdk.create).toHaveBeenCalledWith({ model: "owner/model", input: { ...before, prompt: "a breeze over hills" } })
    expect(input).toEqual(before)
    expectRewriteKept("replicate", [{ role: "prompt", text: "a breeze over hills", replaced: true, cut: false }])
  })

  it("a prediction that fails the check is never created", async () => {
    const err = await inJob(() => runReplicatePrediction({ version: "v1", input: { prompt: "a rough hill" }, label: "[replicate:test]", contentCheck: { check: { texts: ["prompt"] } } })).catch((e: unknown) => e)
    expect(h.sdk.create).not.toHaveBeenCalled()
    expectRefused(err, "replicate")
  })

  it("a model run sends the replaced text; a fail never runs it", async () => {
    const input = { prompt: "storm sounds" }
    await inJob(() => runReplicateModel("owner/model:abc", { input, contentCheck: { check: { texts: ["prompt"] } } }))
    expect(h.sdk.run).toHaveBeenCalledWith("owner/model:abc", { input: { prompt: "breeze sounds" } })
    expect(input).toEqual({ prompt: "storm sounds" })
    expectRewriteKept("replicate", [{ role: "prompt", text: "breeze sounds", replaced: true, cut: false }])
    h.stored = []
    const err = await inJob(() => runReplicateModel("owner/model:abc", { input: { prompt: "rough sounds" }, contentCheck: { check: { texts: ["prompt"] } } })).catch((e: unknown) => e)
    expect(h.sdk.run).toHaveBeenCalledTimes(1)
    expectRefused(err, "replicate")
  })

  it("a training whose send declares a checked text is created with the replaced text; a fail never creates it", async () => {
    const options = { destination: "acme/set" as const, input: { caption: "a storm", input_images: "https://example.test/set.zip" } }
    const before = structuredClone(options)
    await inJob(() => createReplicateTraining("owner", "trainer", "v1", options, { check: { texts: ["caption"] } }))
    expect(h.sdk.train).toHaveBeenCalledWith("owner", "trainer", "v1", { ...before, input: { ...before.input, caption: "a breeze" } })
    expect(options).toEqual(before)
    const err = await inJob(() => createReplicateTraining("owner", "trainer", "v1", { destination: "acme/set", input: { caption: "rough" } }, { check: { texts: ["caption"] } })).catch((e: unknown) => e)
    expect(h.sdk.train).toHaveBeenCalledTimes(1)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
  })
})

describe("record: the same answers change nothing that is sent", () => {
  beforeEach(() => {
    h.settings = { request: "record", result: "record", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} }
  })

  it("a replacement is recorded as one that would have been made; the original text is sent and nothing is kept", async () => {
    await inJob(() => runFalRequest({ endpoint: "e", input: { prompt: "a storm" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: { check: { texts: ["prompt"] } } }))
    expect(h.fal.submit.mock.calls[0]![1]).toEqual({ input: { prompt: "a storm" } })
    expect(h.recorded.at(-1)).toMatchObject({ mode: "record", decision: "would_rewrite", textReplaced: false })
    expect(h.stored).toEqual([])
  })

  it("a fail is recorded as a block that would have happened, and the request is sent", async () => {
    await inJob(() => runReplicateModel("owner/model:abc", { input: { prompt: "rough" }, contentCheck: { check: { texts: ["prompt"] } } }))
    expect(h.sdk.run).toHaveBeenCalledOnce()
    expect(h.recorded.at(-1)).toMatchObject({ mode: "record", decision: "would_block" })
  })
})
