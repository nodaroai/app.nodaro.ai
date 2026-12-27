/**
 * The synchronous POST /v1/social/publish settles its credit hold. It used to
 * mark the job completed and never commit, so every successful publish left
 * its `usage_logs` row `reserved` forever. The scheduled worker
 * (social-publish-worker.ts) always committed. Pinned here: a published post
 * commits exactly its own hold; a failed publish refunds it and never commits;
 * a commit failure after the post is out neither fails the request nor refunds.
 *
 * And what a failed publish leaves of its request's Idempotency-Key: given back
 * where nothing was posted, kept where the post may be out. The two requests
 * under one key are in social-publish-repeat.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      insert: () => ({ select: () => ({ single: async () => ({ data: { id: "job-1" }, error: null }) }) }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
    }),
  },
}))

vi.mock("../../middleware/credit-guard.js", () => ({
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn(async () => ({ usageLogId: "usage-1" })),
}))

vi.mock("../../lib/job-failure.js", () => ({ markJobFailed: vi.fn(async () => {}) }))

const { executePublish } = vi.hoisted(() => ({ executePublish: vi.fn() }))
vi.mock("../../services/social/execute-publish.js", () => ({
  executePublish,
  NotConnectedError: class NotConnectedError extends Error {},
  UnknownOutcomeError: class UnknownOutcomeError extends Error {},
}))

const { commitCredits, refundCredits } = vi.hoisted(() => ({ commitCredits: vi.fn(), refundCredits: vi.fn() }))
vi.mock("../../ee/billing/credits.js", () => ({ CreditsService: { commitCredits, refundCredits } }))

import { socialPublishRoutes } from "../social-publish.js"
import { markJobFailed } from "../../lib/job-failure.js"
import { NotConnectedError, UnknownOutcomeError } from "../../services/social/execute-publish.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../../services/social/providers/types.js"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = "00000000-0000-4000-8000-000000000001"
  })
  await app.register(socialPublishRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const publish = () =>
  app.inject({
    method: "POST",
    url: "/v1/social/publish",
    payload: { platform: "telegram", action: "post-text", caption: "hi", chatId: "123" },
  })

describe("POST /v1/social/publish settles its credit hold", () => {
  it("commits exactly its own hold once the post is published", async () => {
    executePublish.mockResolvedValue({ platformPostId: "p1", platformPostUrl: "https://t.me/p1" })

    const res = await publish()

    expect(res.statusCode).toBe(200)
    expect(commitCredits).toHaveBeenCalledTimes(1)
    expect(commitCredits).toHaveBeenCalledWith("usage-1")
    expect(refundCredits).not.toHaveBeenCalled()
  })

  it("refunds and never commits when the publish fails", async () => {
    executePublish.mockRejectedValue(new Error("boom"))

    const res = await publish()

    expect(res.statusCode).toBe(500)
    expect(refundCredits).toHaveBeenCalledWith("usage-1")
    expect(commitCredits).not.toHaveBeenCalled()
  })

  it("a commit failure after the post is out still answers 200 and does not refund", async () => {
    executePublish.mockResolvedValue({ platformPostId: "p1", platformPostUrl: "https://t.me/p1" })
    commitCredits.mockRejectedValueOnce(new Error("rpc down"))

    const res = await publish()

    expect(res.statusCode).toBe(200)
    expect(refundCredits).not.toHaveBeenCalled()
  })
})

describe("POST /v1/social/publish hands on what the person declared", () => {
  it("for a YouTube upload", async () => {
    executePublish.mockResolvedValue({ platformPostId: "p1", platformPostUrl: "https://youtu.be/p1" })
    const said = { aiGenerated: false, madeForKids: true, categoryId: "27" }

    await app.inject({
      method: "POST",
      url: "/v1/social/publish",
      payload: { platform: "youtube", action: "upload-video", mediaUrl: "https://media.example.com/a.mp4", ...said },
    })

    expect(executePublish).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining(said) }))
  })
})

describe("POST /v1/social/publish names its job to the executor", () => {
  it("passes the job's id, so a resized photo is stored in that job's scratch folder", async () => {
    executePublish.mockResolvedValue({ platformPostId: "p1", platformPostUrl: "https://t.me/p1" })

    await publish()

    expect(executePublish).toHaveBeenCalledWith(expect.objectContaining({ jobId: "job-1" }))
  })
})

describe("POST /v1/social/publish: the request's Idempotency-Key after a failure", () => {
  const failureWrite = () => vi.mocked(markJobFailed).mock.calls.map(([, input]) => input.extra)

  it.each([
    ["the publisher stopped before the post", new NotPublishedError("The video was still processing"), 503, "publish_retryable"],
    ["no account is connected", new NotConnectedError("No telegram account connected"), 400, "not_connected"],
    ["the network refused the sign-in", new RefreshTokenError("Reconnect the account"), 400, "token_expired"],
  ])("nothing was posted (%s): the failed job gives the key back in the same write", async (_why, err, status, code) => {
    executePublish.mockRejectedValue(err)

    const res = await publish()

    expect(res.statusCode).toBe(status)
    expect(res.json().error.code).toBe(code)
    expect(failureWrite()).toEqual([{ output_data: { error: err.message }, idempotency_key: null }])
  })

  it.each([
    ["the call to the network was under way", new UnknownOutcomeError("the post MAY have been published"), 500],
    ["the network answered with an error, which it can do after storing the post", new BadBodyError("Internal error"), 400],
    ["anything else went wrong", new Error("boom"), 500],
  ])("the post may be out (%s): the failed job keeps the key", async (_why, err, status) => {
    executePublish.mockRejectedValue(err)

    const res = await publish()

    expect(res.statusCode).toBe(status)
    expect(res.json().error.code).toBe("publish_failed")
    expect(failureWrite()).toEqual([{ output_data: { error: err.message } }])
  })
})
