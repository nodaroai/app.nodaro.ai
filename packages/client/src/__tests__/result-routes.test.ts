/**
 * A repeat of a call that answers with its result: the server took the
 * request twice, or its caller sent it again under its key, and answers with
 * the job the first copy started. The client core reads that job and resolves
 * to its result, as the first copy's answer would have been. That the list,
 * and each route's shape, are the routes' own is held on the platform's side
 * (`backend/src/__tests__/sdk-idempotent-routes.test.ts` and
 * `backend/src/__tests__/sdk-result-routes.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { idempotencyKeyOf, JobFailedError, JobHeldError, JobTimeoutError } from "../index.js"
import { RESULT_READ_WAIT_MS, RESULT_ROUTES } from "../result-routes.js"
import { SLOW_ROUTE_TIMEOUT_MS } from "../route-time-limits.js"
import { pathOf, recording, refused, type Answer } from "./helpers/recording-client.js"

const DEDUPED: Answer = { body: { jobId: "job-1", deduped: true } }

/** A read of the job (`GET /v1/jobs/:id/status`). */
const job = (status: string, more: Record<string, unknown> = {}): Answer => ({ body: { data: { id: "job-1", status, ...more } } })

/** A server that answers every POST as a repeat, and the job's reads with `reads` in turn (the last one from there on). */
function repeated(...reads: Answer[]) {
  let read = 0
  return recording((req) => (req.method === "POST" ? DEDUPED : reads[Math.min(read++, reads.length - 1)]!))
}

const paths = (sent: ReadonlyArray<{ method: string; path: string }>) => sent.map((r) => `${r.method} ${r.path}`)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a repeat of a call that answers with its result", () => {
  it("resolves to the result once the job has it, from the one request sent", async () => {
    const { client, sent } = repeated(job("processing"), job("processing", { output_data: {} }), job("completed", { output_data: { generatedText: "Hello" } }))
    const run = client.nodes.run("llm-chat", { prompt: "Say hello" })
    await vi.advanceTimersByTimeAsync(RESULT_READ_WAIT_MS * 2)
    await expect(run).resolves.toEqual({ jobId: "job-1", generatedText: "Hello", deduped: true })
    expect(paths(sent)).toEqual(["POST /v1/llm-chat/generate", ...Array<string>(3).fill("GET /v1/jobs/job-1/status")])
    expect(sent[0]!.key).toMatch(/^sdk-/)
  })

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["POST /v1/describe-to-picker", { json: { pose: "sitting" } }, { pickerJson: { pose: "sitting" } }],
    ["POST /v1/llm/structured", { output: { a: 1 }, inputTokens: 12, outputTokens: 3 }, { output: { a: 1 }, usage: { inputTokens: 12, outputTokens: 3 } }],
    ["POST /v1/social/publish", { platformPostId: "p1", platformPostUrl: "https://t.me/c/1" }, { success: true, platformPostId: "p1", platformPostUrl: "https://t.me/c/1" }],
    ["POST /v1/telegram-channel/fetch", { json: [{ id: 1 }], listResults: ["one"], count: 1 }, { posts: [{ id: 1 }], count: 1 }],
    ["POST /v1/text-to-picker", { json: { mood: "calm" } }, { pickerJson: { mood: "calm" } }],
    ["POST /v1/image-critic", { score: 8, approved: true }, { score: 8, approved: true }],
  ])("%s: in the shape the route answers in", async (route, output, answer) => {
    const { client } = repeated(job("completed", { output_data: output }))
    await expect(client.request("POST", pathOf(route), { body: {} })).resolves.toEqual({ ...answer, jobId: "job-1", deduped: true })
  })

  it("every route on the list is read this way", async () => {
    for (const route of Object.keys(RESULT_ROUTES)) {
      const { client, sent } = repeated(job("completed", { output_data: { found: 1 } }))
      await expect(client.request("POST", pathOf(route), { body: {} }), route).resolves.toMatchObject({ jobId: "job-1", deduped: true })
      expect(paths(sent), route).toEqual([`POST ${pathOf(route)}`, "GET /v1/jobs/job-1/status"])
    }
  })

  it("a social post sent twice answers with the post that is out", async () => {
    const { client } = repeated(job("completed", { output_data: { platformPostId: "p1", platformPostUrl: "https://x.com/i/1" } }))
    await expect(client.nodes.run("x-post", { action: "post-text", caption: "Hi" })).resolves.toMatchObject({ success: true, platformPostUrl: "https://x.com/i/1" })
  })

  it("a result on a job that is still open counts, and a finished job with none answers with its id alone", async () => {
    const open = repeated(job("processing", { output_data: { generatedText: "Hello" } }))
    await expect(open.client.nodes.run("llm-chat", {})).resolves.toMatchObject({ generatedText: "Hello" })
    const empty = repeated(job("completed", { output_data: null }))
    await expect(empty.client.nodes.run("llm-chat", {})).resolves.toEqual({ jobId: "job-1", deduped: true })
  })

  it.each([
    ["failed", { error_message: "The model refused the picture" }, "The model refused the picture", "failed"],
    // The failure a route keeps in place of a result, before the job itself ends.
    ["processing", { output_data: { error: "The page could not be read" } }, "The page could not be read", "failed"],
    ["cancelled", {}, "The job of this request was cancelled", "cancelled"],
  ])("a %s job (%j) rejects as that job's failure, under the call's key", async (status, more, message, jobStatus) => {
    const { client, sent } = repeated(job(status, more))
    const err = await client.nodes.run("image-critic", {}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JobFailedError)
    expect(err).toMatchObject({ message, jobId: "job-1", jobStatus })
    expect(idempotencyKeyOf(err)).toBe(sent[0]!.key)
  })

  it("a job held for review rejects at once, naming it", async () => {
    const { client } = repeated(job("pending_review"))
    const err = await client.nodes.run("image-critic", {}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JobHeldError)
    expect(err).toMatchObject({ jobId: "job-1" })
  })

  it("the call's one time limit holds the wait: the error names the job and carries the key", async () => {
    const { client, sent } = repeated(job("processing"))
    const run = client.nodes.run("llm-chat", {}).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(SLOW_ROUTE_TIMEOUT_MS + RESULT_READ_WAIT_MS)
    const err = await run
    expect(err).toBeInstanceOf(JobTimeoutError)
    expect(err).toMatchObject({ jobId: "job-1", timeoutMs: SLOW_ROUTE_TIMEOUT_MS })
    expect(idempotencyKeyOf(err)).toBe(sent[0]!.key)
    // A read that hangs is cut by the same limit, and says the same.
    const hanging = recording((req) => (req.method === "POST" ? DEDUPED : new Promise<Answer>(() => {})))
    const cut = hanging.client.request("POST", "/v1/llm-chat/generate", { body: {}, timeoutMs: 5_000 }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await cut).toBeInstanceOf(JobTimeoutError)
  })

  it("the caller's abort ends the wait with their reason", async () => {
    const { client, sent } = repeated(job("processing"))
    const ac = new AbortController()
    const run = client.request("POST", "/v1/llm-chat/generate", { body: {}, signal: ac.signal }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(RESULT_READ_WAIT_MS / 2)
    const reason = new Error("stopped")
    ac.abort(reason)
    expect(await run).toBe(reason)
    await vi.advanceTimersByTimeAsync(RESULT_READ_WAIT_MS * 3)
    expect(sent).toHaveLength(2)
  })

  it("under the caller's own key too; a job it may not read is that refusal, with the key", async () => {
    const own = { body: {}, headers: { "Idempotency-Key": "mine-0001" } }
    await expect(repeated(job("completed", { output_data: { generatedText: "Hello" } })).client.request("POST", "/v1/llm-chat/generate", own)).resolves.toMatchObject({ generatedText: "Hello" })
    const err = await repeated(refused(403, "insufficient_scope")).client.request("POST", "/v1/llm-chat/generate", own).catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 403, code: "insufficient_scope" })
    expect(idempotencyKeyOf(err)).toBe("mine-0001")
  })
})

describe("an answer that is the call's own", () => {
  it.each<[string, Record<string, unknown>]>([
    // These requests are queued: one is answered with its job's id, and so is its repeat.
    ["POST /v1/motion-graphics/generate", { engine: "lottie" }],
    ["POST /v1/web-scrape", { respondAsync: true }],
    ["POST /v1/meta-ads-scrape", { respondAsync: true }],
    ["POST /v1/generate-image", {}],
  ])("%s %j: a repeat is the job's id, and no job is read", async (route, body) => {
    const { client, sent } = repeated()
    await expect(client.request("POST", pathOf(route), { body })).resolves.toEqual({ jobId: "job-1", deduped: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.key).toMatch(/^sdk-/)
  })

  it("a first answer, and one that already has the result, are left as they came", async () => {
    for (const body of [{ jobId: "job-1", generatedText: "Hello" }, { jobId: "job-1", generatedText: "Hello", deduped: true }, { deduped: true }]) {
      const { client, sent } = recording(() => ({ body }))
      await expect(client.nodes.run("llm-chat", {})).resolves.toEqual(body)
      expect(sent).toHaveLength(1)
    }
  })
})
