import { describe, it, expect, vi, beforeEach } from "vitest"
import { DelayedError, UnrecoverableError } from "bullmq"

// ---- mocks ------------------------------------------------------------------
let scheduledRow: Record<string, unknown> | null = null
const rowUpdates: Array<Record<string, unknown>> = []
const jobUpdates: Array<Record<string, unknown>> = []
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from(table: string) {
      const b: Record<string, unknown> = {}
      let patching = false
      Object.assign(b, {
        select: () => b,
        eq: () => b,
        single: () =>
          Promise.resolve(
            table === "scheduled_posts" ? { data: scheduledRow } : { data: { id: "job-1" } },
          ),
        insert: () => b,
        update: (patch: Record<string, unknown>) => {
          patching = true
          if (table === "scheduled_posts") rowUpdates.push(patch)
          if (table === "jobs") jobUpdates.push(patch)
          return b
        },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: patching ? [{ id: "taken" }] : [], error: null }).then(resolve),
      })
      return b
    },
  },
}))

let lockAvailable = true
const releaseMock = vi.fn()
const stopKeepingMock = vi.fn()
vi.mock("../../services/social/connection-lock.js", () => ({
  acquireConnectionLock: async () => (lockAvailable ? "lock-token" : null),
  keepConnectionLock: () => stopKeepingMock,
  releaseConnectionLock: (...args: unknown[]) => releaseMock(...args),
}))

const executeMock = vi.fn()
vi.mock("../../services/social/execute-publish.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../services/social/execute-publish.js")>()
  return {
    NotConnectedError: orig.NotConnectedError,
    UnknownOutcomeError: orig.UnknownOutcomeError,
    executePublish: (...args: unknown[]) => executeMock(...args),
  }
})

vi.mock("../../services/social/media-refs.js", () => ({
  resolveMediaRefs: (refs: Array<{ type: string; r2Key: string }>) =>
    refs.map((r) => ({ type: r.type, url: `https://cdn.test/${r.r2Key}` })),
}))

const commitMock = vi.fn()
const refundMock = vi.fn()
vi.mock("../shared.js", () => ({
  commitJobCredits: (...args: unknown[]) => commitMock(...args),
  refundJobCredits: (...args: unknown[]) => refundMock(...args),
  isFinalJobAttempt: (job: { attemptsMade: number; opts?: { attempts?: number } }) =>
    job.attemptsMade + 1 >= (job.opts?.attempts ?? 1),
}))

vi.mock("../../lib/config.js", () => ({
  hasCredits: () => false, // keep the ee reserve path out of unit tests
  config: {},
}))

// Who is blocked (lib/access-blocks.ts), per test.
const blockedUsers = new Set<string>()
vi.mock("../../lib/access-blocks.js", () => ({
  isUserBlocked: async (id: string | null | undefined) => (id ? blockedUsers.has(id) : false),
}))

// The job-creation funnel. Explicit here (rather than left to the supabase
// mock) because the REQUEST GATE lives inside it: a registered policy answers
// `{ data: null, error: { blocked } }`, and this worker used to drop that error
// on the floor and publish anyway.
const insertInternalJobMock = vi.fn(async () => ({ data: { id: "job-1" }, error: null }) as {
  data: { id: string } | null
  error: { message: string; blocked?: { code: "job_blocked"; policyId: string; message: string } } | null
})
vi.mock("../../lib/insert-job.js", () => ({
  insertInternalJob: (...args: unknown[]) => insertInternalJobMock(...(args as [])),
}))

import { processScheduledPost } from "../social-publish-worker.js"
import { UnknownOutcomeError } from "../../services/social/execute-publish.js"
import { BadBodyError, NotPublishedError } from "../../services/social/providers/types.js"

function fakeJob(attemptsMade = 0) {
  return {
    data: { scheduledPostId: "sp-1" },
    attemptsMade,
    opts: { attempts: 3 },
    moveToDelayed: vi.fn(async () => {}),
  } as unknown as Parameters<typeof processScheduledPost>[0]
}

function baseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "sp-1",
    user_id: "u1",
    connection_id: "c1",
    platform: "prov",
    action: "post-image",
    payload: { caption: "hi" },
    media: [{ type: "photo", r2Key: "images/a.png" }],
    status: "queued",
    attempts: 0,
    job_id: null,
    ...overrides,
  }
}

beforeEach(() => {
  scheduledRow = null
  rowUpdates.length = 0
  jobUpdates.length = 0
  lockAvailable = true
  releaseMock.mockClear()
  executeMock.mockReset()
  commitMock.mockClear()
  refundMock.mockClear()
  insertInternalJobMock.mockClear()
  insertInternalJobMock.mockResolvedValue({ data: { id: "job-1" }, error: null })
  blockedUsers.clear()
})

describe("processScheduledPost", () => {
  it("drops silently when the row is gone or no longer publishable", async () => {
    scheduledRow = null
    await processScheduledPost(fakeJob())
    scheduledRow = baseRow({ status: "canceled" })
    await processScheduledPost(fakeJob())
    expect(executeMock).not.toHaveBeenCalled()
    expect(rowUpdates).toHaveLength(0)
  })

  it("never publishes a post whose account was disconnected (the default account must not get it)", async () => {
    scheduledRow = baseRow({ status: "publishing", connection_id: null })
    await expect(processScheduledPost(fakeJob())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(executeMock).not.toHaveBeenCalled()
    expect(rowUpdates[0]).toMatchObject({ status: "error", last_error: "account_disconnected" })
  })

  it("delays (no attempt consumed) when the connection lock is busy", async () => {
    scheduledRow = baseRow()
    lockAvailable = false
    const job = fakeJob()
    await expect(processScheduledPost(job, "tok")).rejects.toBeInstanceOf(DelayedError)
    expect((job as unknown as { moveToDelayed: ReturnType<typeof vi.fn> }).moveToDelayed).toHaveBeenCalled()
    expect(executeMock).not.toHaveBeenCalled()
  })

  it("publishes: resolves media refs, marks published, commits credits, releases lock", async () => {
    scheduledRow = baseRow()
    executeMock.mockResolvedValue({ connectionId: "c1", platformPostId: "pp", platformPostUrl: "https://x/pp" })

    await processScheduledPost(fakeJob())

    const req = (executeMock.mock.calls[0]![0] as { request: Record<string, unknown> }).request
    expect(req.mediaUrl).toBe("https://cdn.test/images/a.png")
    expect(rowUpdates.some((u) => u.status === "publishing")).toBe(true)
    expect(rowUpdates.some((u) => u.status === "published" && u.platform_post_id === "pp")).toBe(true)
    expect(commitMock).toHaveBeenCalled()
    expect(releaseMock).toHaveBeenCalledWith("c1", "lock-token")
  })

  it("hands on what the person declared about the video", async () => {
    const said = { aiGenerated: false, paidPromotion: true, madeForKids: true, categoryId: "27", thumbnailUrl: "https://cdn.test/t.png" }
    scheduledRow = baseRow({ payload: { caption: "hi", ...said } })
    executeMock.mockResolvedValue({ connectionId: "c1", platformPostId: "pp", platformPostUrl: "https://x/pp" })

    await processScheduledPost(fakeJob())

    expect(executeMock).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining(said) }))
  })

  it("keeps a warning on the published post, where the person reads it", async () => {
    scheduledRow = baseRow()
    executeMock.mockResolvedValue({ connectionId: "c1", platformPostId: "pp", warning: "no thumbnail" })
    await processScheduledPost(fakeJob())
    expect(rowUpdates.at(-1)).toMatchObject({ status: "published", last_error: "no thumbnail" })
    expect(jobUpdates.at(-1)).toMatchObject({ status: "completed", output_data: { warning: "no thumbnail" } })
  })

  it("stops renewing the connection lock, published or not", async () => {
    stopKeepingMock.mockClear()
    scheduledRow = baseRow()
    executeMock.mockResolvedValueOnce({ connectionId: "c1" }).mockRejectedValueOnce(new BadBodyError("no"))
    await processScheduledPost(fakeJob())
    await expect(processScheduledPost(fakeJob())).rejects.toThrow("no")
    expect(stopKeepingMock).toHaveBeenCalledTimes(2)
  })

  it("names its job to the executor, so a resized photo is stored in that job's scratch folder", async () => {
    scheduledRow = baseRow()
    executeMock.mockResolvedValue({ connectionId: "c1", platformPostId: "pp", platformPostUrl: "https://x/pp" })

    await processScheduledPost(fakeJob())

    expect(executeMock).toHaveBeenCalledWith(expect.objectContaining({ jobId: "job-1" }))
  })

  it("BadBody -> row error, refund, UnrecoverableError (no BullMQ retry)", async () => {
    scheduledRow = baseRow()
    executeMock.mockRejectedValue(new BadBodyError("caption too long"))

    await expect(processScheduledPost(fakeJob())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(rowUpdates.some((u) => u.status === "error" && u.last_error === "caption too long")).toBe(true)
    expect(refundMock).toHaveBeenCalled()
    expect(releaseMock).toHaveBeenCalled()
  })

  it("UnknownOutcome -> row error 'may have published', refund, NO retry", async () => {
    scheduledRow = baseRow()
    executeMock.mockRejectedValue(new UnknownOutcomeError("Publish outcome unknown — the post MAY have been published: timeout"))

    await expect(processScheduledPost(fakeJob())).rejects.toBeInstanceOf(UnrecoverableError)
    const errUpdate = rowUpdates.find((u) => u.status === "error")
    expect(String(errUpdate?.last_error)).toContain("MAY have been published")
  })

  it("NotPublished (proven non-publish, e.g. Instagram 9007) -> refund, row queued, BullMQ retries", async () => {
    // GUARD: NotPublishedError must stay OUT of the worker's `definitive` set.
    // Its whole point is that the publisher PROVED nothing was posted, so a
    // blind retry is duplicate-free and worth attempting. Someone "tidying" it
    // into the definitive list re-breaks the Instagram 9007 fix.
    scheduledRow = baseRow()
    const notPublished = new NotPublishedError("Instagram publish failed: media still not ready (code 9007)")
    executeMock.mockRejectedValue(notPublished)

    // Rethrown AS-IS — not wrapped in UnrecoverableError — so BullMQ backs off
    // and retries.
    await expect(processScheduledPost(fakeJob(0))).rejects.toBe(notPublished)
    expect(rowUpdates.some((u) => u.status === "queued")).toBe(true)
    expect(rowUpdates.some((u) => u.status === "error")).toBe(false)
    expect(refundMock).toHaveBeenCalled()
  })

  it("generic pre-call failure -> refund attempt, row back to queued, rethrow for backoff", async () => {
    scheduledRow = baseRow()
    const boom = new Error("db hiccup")
    executeMock.mockRejectedValue(boom)

    await expect(processScheduledPost(fakeJob(0))).rejects.toBe(boom)
    expect(rowUpdates.some((u) => u.status === "queued" && u.last_error === "db hiccup")).toBe(true)
    expect(refundMock).toHaveBeenCalled()
  })

  it("generic failure on the FINAL attempt -> row error (not queued)", async () => {
    scheduledRow = baseRow()
    executeMock.mockRejectedValue(new Error("still down"))

    await expect(processScheduledPost(fakeJob(2))).rejects.toThrow("still down")
    expect(rowUpdates.some((u) => u.status === "error")).toBe(true)
    expect(rowUpdates.some((u) => u.status === "queued")).toBe(false)
  })
})
// ---------------------------------------------------------------------------
// The job row is not optional bookkeeping — it is the billing record AND the
// request gate's only seat in this lane.
//
// `ensureJobRow` used to be `const { data } = await insertInternalJob(...)`,
// returning null on any failure, and `processScheduledPost` published anyway
// under `if (jobId)`. That is an UNBILLED publish today (a pre-existing hole)
// and a bypassed content block tomorrow: the platform would refuse to create
// the job and then post the content to the user's connected account regardless.
// ---------------------------------------------------------------------------
describe("processScheduledPost — the job row gates the publish", () => {
  it("a request-gate block never reaches the provider: no publish, row errored, no BullMQ retry", async () => {
    scheduledRow = baseRow()
    insertInternalJobMock.mockResolvedValue({
      data: null,
      error: {
        message: "This request is not allowed on this deployment",
        blocked: { code: "job_blocked", policyId: "sai-moderation", message: "Blocked by content policy" },
      },
    })

    await expect(processScheduledPost(fakeJob())).rejects.toBeInstanceOf(UnrecoverableError)

    expect(executeMock).not.toHaveBeenCalled()
    // A block is definitive — re-running would be blocked identically, so the
    // row goes to `error` on the FIRST attempt rather than back to `queued`.
    expect(rowUpdates.at(-1)).toMatchObject({ status: "error" })
    expect(String(rowUpdates.at(-1)!.last_error)).toContain("Blocked by content policy")
  })

  it("a plain insert failure also stops the publish (unbilled publishes are not a fallback)", async () => {
    scheduledRow = baseRow()
    insertInternalJobMock.mockResolvedValue({ data: null, error: { message: "jobs insert failed" } })

    await expect(processScheduledPost(fakeJob())).rejects.toThrow(/jobs insert failed/)

    expect(executeMock).not.toHaveBeenCalled()
  })

  it("a blocked account publishes nothing: refused for good, before any job row or provider call", async () => {
    blockedUsers.add("u1")
    scheduledRow = baseRow()

    await expect(processScheduledPost(fakeJob())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(executeMock).not.toHaveBeenCalled()
    expect(insertInternalJobMock).not.toHaveBeenCalled()
    // One write — straight to error; it never went to "publishing".
    expect(rowUpdates).toHaveLength(1)
    expect(rowUpdates[0]).toMatchObject({ status: "error", last_error: "This account is blocked." })
    expect(releaseMock).toHaveBeenCalledWith("c1", "lock-token")
  })

  it("…and on a retry too, where the job row already exists (no insert gate) and no credits are reserved", async () => {
    blockedUsers.add("u1")
    scheduledRow = baseRow({ job_id: "job-existing", status: "publishing", attempts: 1 })

    await expect(processScheduledPost(fakeJob(1))).rejects.toBeInstanceOf(UnrecoverableError)
    expect(executeMock).not.toHaveBeenCalled()
    expect(rowUpdates.some((u) => u.status === "error" && u.last_error === "This account is blocked.")).toBe(true)
  })

  it("an existing job_id short-circuits: no second row, publish proceeds", async () => {
    scheduledRow = baseRow({ job_id: "job-existing" })
    executeMock.mockResolvedValue({ platformPostId: "p1", platformPostUrl: "https://x/p1" })

    await processScheduledPost(fakeJob())

    expect(insertInternalJobMock).not.toHaveBeenCalled()
    expect(executeMock).toHaveBeenCalled()
  })

  it("follows a post a cut-off run already sent, and saves the id of a new one", async () => {
    executeMock.mockResolvedValue({ connectionId: "c1", platformPostId: "p1" })
    scheduledRow = baseRow({ status: "publishing", platform_post_id: "pub-1", job_id: "job-1" })
    await processScheduledPost(fakeJob())
    expect(executeMock.mock.calls[0]![0].extraMetadata.submittedPostId).toBe("pub-1")

    scheduledRow = baseRow({ platform_post_id: "old" }) // queued again: a new post, not a cut-off one
    await processScheduledPost(fakeJob())
    const { submittedPostId, onSubmitted } = executeMock.mock.calls[1]![0].extraMetadata
    expect(submittedPostId).toBeUndefined()
    await onSubmitted("pub-2")
    expect(rowUpdates.at(-1)).toMatchObject({ platform_post_id: "pub-2" })
  })
})

