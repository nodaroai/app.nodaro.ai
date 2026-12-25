/**
 * A publish that failed, sent again under the same Idempotency-Key: a script
 * that runs its command again, a call its caller repeats. Where nothing was
 * posted, the second one posts; answered with the failed job (200, `deduped`)
 * it would read as posted when nothing was. Where the post may be out, the
 * second one is answered with that job and posts nothing.
 *
 * The real guard, job insert and failure write, over a jobs table.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { memorySupabase, type MemoryDb } from "../../test/memory-tables.js"

const store = vi.hoisted(() => ({ from: vi.fn(), executePublish: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: store.from } }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config.js")>()),
  isCloud: () => false,
  hasCredits: () => false,
  hasAdmin: () => false,
}))
vi.mock("../../services/social/execute-publish.js", () => ({
  executePublish: store.executePublish,
  NotConnectedError: class NotConnectedError extends Error {},
  UnknownOutcomeError: class UnknownOutcomeError extends Error {},
}))

import { socialPublishRoutes } from "../social-publish.js"
import { UnknownOutcomeError } from "../../services/social/execute-publish.js"
import { BadBodyError, NotPublishedError } from "../../services/social/providers/types.js"

const POSTED = { platformPostId: "p1", platformPostUrl: "https://t.me/c/p1" }
let db: MemoryDb
let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  let made = 0
  db = {
    tables: { jobs: [] },
    unique: { jobs: ["idempotency_key"] },
    defaults: { jobs: () => ({ id: `job-${++made}`, created_at: new Date().toISOString() }) },
  }
  store.from.mockImplementation((name: string) => memorySupabase(db).from(name))
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = "00000000-0000-4000-8000-000000000001"
  })
  await app.register(socialPublishRoutes)
  await app.ready()
})

afterEach(() => app.close())

const publish = () =>
  app.inject({
    method: "POST",
    url: "/v1/social/publish",
    headers: { "idempotency-key": "release-post-0001" },
    payload: { platform: "telegram", action: "send-message", caption: "hi", chatId: "123" },
  })

describe("POST /v1/social/publish twice under one key", () => {
  it("nothing was posted (503 publish_retryable): the second one posts, and a third is answered with its job", async () => {
    store.executePublish.mockRejectedValueOnce(new NotPublishedError("The video was still processing")).mockResolvedValueOnce(POSTED)
    const first = await publish()
    expect(first.statusCode).toBe(503)
    expect(first.json().error.code).toBe("publish_retryable")

    const second = await publish()
    expect(second.statusCode).toBe(200)
    expect(second.json()).toEqual({ jobId: "job-2", success: true, ...POSTED })

    expect((await publish()).json()).toEqual({ jobId: "job-2", deduped: true })
    expect(store.executePublish).toHaveBeenCalledTimes(2)
    expect(db.tables.jobs!.map((j) => [j.id, j.status, j.idempotency_key ?? null])).toEqual([
      ["job-1", "failed", null],
      ["job-2", "completed", "release-post-0001"],
    ])
  })

  it("the post may be out (500): the second one is answered with the failed job, and nothing is posted again", async () => {
    store.executePublish.mockRejectedValueOnce(new UnknownOutcomeError("the post MAY have been published"))
    const first = await publish()
    expect(first.statusCode).toBe(500)

    const second = await publish()
    expect(second.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(store.executePublish).toHaveBeenCalledTimes(1)
    expect(db.tables.jobs).toEqual([expect.objectContaining({ id: "job-1", status: "failed", error_message: "the post MAY have been published" })])
  })

  it("the network answered with an error (400), which it can do after storing the post: nothing is posted again", async () => {
    store.executePublish.mockRejectedValueOnce(new BadBodyError("Internal error"))
    const first = await publish()
    expect(first.statusCode).toBe(400)
    expect(first.json().error.code).toBe("publish_failed")

    const second = await publish()
    expect(second.json()).toEqual({ jobId: "job-1", deduped: true })
    expect(store.executePublish).toHaveBeenCalledTimes(1)
  })
})
