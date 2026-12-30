/** The first comment in the worker: saved when its post goes out, sent once, charged where the network charges. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { UnrecoverableError } from "bullmq"

type Row = Record<string, unknown>
let rows: Row[] = []
const updates: Row[] = []
let updateError: { message: string } | null = null
let filters: unknown[][] = []
let taken = true
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from(table: string) {
      let patching = false
      const b: Record<string, unknown> = {}
      return Object.assign(b, {
        select: () => b,
        eq: (...filter: unknown[]) => { filters.push(filter); return b },
        // Each read gives the next state of the row; the last one stays.
        single: async () => ({ data: rows.length > 1 ? rows.shift() : (rows[0] ?? null) }),
        update: (patch: Row) => {
          patching = true
          if (table === "scheduled_posts") updates.push(patch)
          return b
        },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: patching && taken ? [{ id: "sp-1" }] : [], error: patching ? updateError : null }).then(resolve),
      })
    },
  },
}))
vi.mock("../../lib/queue.js", () => ({ redis: {} }))
vi.mock("../../lib/config.js", () => ({ hasCredits: () => true, config: {} }))
const reserve = vi.hoisted(() => vi.fn())
vi.mock("../../ee/services/credits.js", () => ({ CreditsService: { reserveCredits: reserve } }))
vi.mock("../../lib/access-blocks.js", () => ({ isUserBlocked: async (id: string) => { if (id === "down") throw new Error("database down"); return id === "blocked" } }))
vi.mock("../../services/social/connection-lock.js", () => ({
  acquireConnectionLock: async () => "lock", keepConnectionLock: () => () => {}, releaseConnectionLock: async () => {},
}))
const insertJob = vi.hoisted(() => vi.fn())
vi.mock("../../lib/insert-job.js", () => ({ insertInternalJob: insertJob }))
const money = vi.hoisted(() => ({ commit: vi.fn(), refund: vi.fn() }))
vi.mock("../shared.js", () => ({
  commitJobCredits: money.commit, refundJobCredits: money.refund,
  isFinalJobAttempt: (job: { attemptsMade: number }) => job.attemptsMade + 1 >= 3,
}))
const holds = vi.hoisted(() => ({ refund: vi.fn(), commit: vi.fn() }))
vi.mock("../../lib/credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: holds.refund, commitReservedCreditsForJob: holds.commit }))
const execute = vi.hoisted(() => vi.fn())
vi.mock("../../services/social/execute-publish.js", async (original) => ({
  ...(await original<typeof import("../../services/social/execute-publish.js")>()), executePublish: execute,
}))
const save = vi.hoisted(() => vi.fn())
vi.mock("../../services/social/first-comment.js", async (original) => ({
  ...(await original<typeof import("../../services/social/first-comment.js")>()), saveFirstComment: save,
}))

import { UnknownOutcomeError } from "../../services/social/execute-publish.js"
import { NotPublishedError } from "../../services/social/providers/types.js"
import { processScheduledPost } from "../social-publish-worker.js"

const job = (attemptsMade = 0) => ({ data: { scheduledPostId: "sp-1" }, attemptsMade, opts: { attempts: 3 } }) as never
const row = (over: Row = {}): Row => ({
  id: "sp-1", user_id: "u1", connection_id: "c1", platform: "x", action: "post-tweet", media: [], status: "publishing", attempts: 0, job_id: null,
  payload: { caption: "hi", firstComment: "more", firstCommentDelayMinutes: 30 }, ...over,
})
const comment = (over: Row = {}): Row =>
  row({ action: "first-comment", payload: { commentText: "more", targetPostId: "99", parentPostUrl: "https://x.com/i/status/99" }, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  updates.length = 0
  updateError = null
  filters = []
  taken = true
  reserve.mockResolvedValue({ usageLogId: "log-1" })
  insertJob.mockResolvedValue({ data: { id: "job-1" }, error: null })
  execute.mockResolvedValue({ connectionId: "c1", platformPostId: "99", platformPostUrl: "https://x.com/i/status/99" })
  save.mockResolvedValue(null)
})

describe("a post with a first comment", () => {
  it("saves the comment once the post is out, from that moment", async () => {
    rows = [row()]
    const before = Date.now()
    await processScheduledPost(job())
    expect(updates.at(-1)).toMatchObject({ status: "published", last_error: null })
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      userId: "u1", connectionId: "c1", platform: "x", parentId: "sp-1", parentPostId: "sp-1", platformPostId: "99", text: "more", delayMinutes: 30,
    }))
    expect((save.mock.calls[0]![0] as { publishedAt: Date }).publishedAt.getTime()).toBeGreaterThanOrEqual(before)
    expect(execute.mock.calls[0]![0].request).not.toHaveProperty("firstComment")
  })

  it("stays published, and says so, when the comment could not be saved", async () => {
    rows = [row()]
    save.mockResolvedValue("no comment")
    execute.mockResolvedValue({ connectionId: "c1", platformPostId: "99", warning: "Note." })
    await processScheduledPost(job())
    expect(updates.at(-1)).toMatchObject({ last_error: "Note. no comment" })
    expect(updates.map((u) => u.status)).not.toContain("error")
    expect(money.commit).toHaveBeenCalledWith("log-1", "job-1")
  })

  it("saves it on the next run when the first was cut off right after publishing, and posts nothing", async () => {
    rows = [row({ status: "published", platform_post_id: "99", updated_at: "2027-01-10T10:00:00Z" })]
    await processScheduledPost(job())
    expect(execute).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ platformPostId: "99", publishedAt: new Date("2027-01-10T10:00:00Z") }))
  })

  it("does not publish a post another run published while this one waited for the account", async () => {
    rows = [row(), row({ status: "published" })]
    await processScheduledPost(job())
    expect(execute).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})

describe("a run that was cut off, and changes made while a post waits", () => {
  it("never sends a marked post again, and gives back what the cut-off run held", async () => {
    rows = [row({ platform_post_id: "sending", job_id: "job-0" })]
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(execute).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(holds.refund).toHaveBeenCalledExactlyOnceWith("job-0")
    expect(updates.at(-1)).toMatchObject({ status: "error", last_error: expect.stringMatching(/MAY have been published/) })
  })

  it("gives back the cut-off run's hold before it holds its own", async () => {
    rows = [row({ job_id: "job-0" })]
    await processScheduledPost(job())
    expect(holds.refund.mock.invocationCallOrder[0]!).toBeLessThan(reserve.mock.invocationCallOrder[0]!)
    expect(execute).toHaveBeenCalledOnce()
  })

  it("closes the job and takes the hold of a post that is already out", async () => {
    rows = [row({ status: "published", platform_post_id: "99", job_id: "job-0", payload: { caption: "hi" } })]
    await processScheduledPost(job())
    expect(execute).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(holds.commit).toHaveBeenCalledExactlyOnceWith("job-0")
  })

  it("keeps the mark of a cut-off run when something else fails first", async () => {
    rows = [row({ platform_post_id: "sending", user_id: "down" })]
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(updates.at(-1)).toMatchObject({ status: "error", last_error: expect.stringMatching(/MAY have been published/) })
  })

  it.each([[0, "publishing"], [2, "error"]])("a video already out keeps its id through a failure (attempt %i leaves it %s)", async (attempt, status) => {
    rows = [row({ platform: "youtube", platform_post_id: "vid", job_id: "job-0", user_id: "down" })]
    await expect(processScheduledPost(job(attempt))).rejects.toThrow("database down")
    expect(updates.at(-1)).toMatchObject({ status, platform_post_id: "vid" })
    expect(holds.refund).toHaveBeenCalledTimes(status === "error" ? 1 : 0)
  })

  it("follows a video already out on the first run's hold, and forgets it only when the network says nothing was posted", async () => {
    rows = [row({ platform: "youtube", platform_post_id: "vid", job_id: "job-0" })]
    await processScheduledPost(job())
    expect(execute.mock.calls[0]![0].extraMetadata).toMatchObject({ submittedPostId: "vid" })
    expect(reserve).not.toHaveBeenCalled()
    expect(holds.refund).not.toHaveBeenCalled()
    expect(holds.commit).toHaveBeenCalledExactlyOnceWith("job-0")
    execute.mockRejectedValue(new NotPublishedError("busy"))
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(NotPublishedError)
    expect(updates.at(-1)).toMatchObject({ status: "queued", platform_post_id: null })
  })

  it("takes the row only as it was read", async () => {
    rows = [row({ status: "queued", updated_at: "2027-01-10T10:00:00Z" })]
    await processScheduledPost(job(1))
    expect(filters).toContainEqual(["updated_at", "2027-01-10T10:00:00Z"])
  })

  it("sends nothing and charges nothing when it was cancelled after it was read", async () => {
    rows = [comment({ status: "queued" })]
    taken = false
    await processScheduledPost(job(1))
    expect(execute).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
  })

  it("leaves a post moved to a later time for that time", async () => {
    rows = [row({ status: "queued", scheduled_at: new Date(Date.now() + 3_600_000).toISOString() })]
    await processScheduledPost(job(1))
    expect(execute).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})

describe("the first comment itself", () => {
  it("goes under its post, is charged on X, and saves no comment of its own", async () => {
    rows = [comment()]
    execute.mockResolvedValue({ connectionId: "c1", platformPostId: "100" })
    await processScheduledPost(job())
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ commentOn: "99", request: expect.objectContaining({ action: "first-comment", caption: "more" }) }))
    expect(reserve).toHaveBeenCalledOnce()
    expect(money.commit).toHaveBeenCalledWith("log-1", "job-1")
    expect(save).not.toHaveBeenCalled()
    expect(updates.at(-1)).toMatchObject({ status: "published", platform_post_id: "100", platform_post_url: "https://x.com/i/status/99" })
  })

  it("reserves nothing on LinkedIn, and still passes the job gate", async () => {
    rows = [comment({ platform: "linkedin" })]
    await processScheduledPost(job())
    expect(reserve).not.toHaveBeenCalled()
    expect(insertJob).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledOnce()
  })

  it("is not sent for a blocked person", async () => {
    rows = [comment({ user_id: "blocked" })]
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(execute).not.toHaveBeenCalled()
  })

  it("is marked right before it is sent, and not sent when it cannot be marked", async () => {
    rows = [comment()]
    await processScheduledPost(job())
    const { onSending } = execute.mock.calls[0]![0].extraMetadata as { onSending: () => Promise<void> }
    await onSending()
    expect(updates.at(-1)).toMatchObject({ platform_post_id: "sending" })
    updateError = { message: "down" }
    await expect(onSending()).rejects.toThrow(/could not record/)
  })

  it("is never sent again by a run that finds it marked", async () => {
    rows = [comment({ platform_post_id: "sending", job_id: "job-0" })]
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(execute).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(updates.at(-1)).toMatchObject({ status: "error", last_error: expect.stringMatching(/MAY have been added/) })
    expect(holds.refund).toHaveBeenCalledExactlyOnceWith("job-0")
  })

  it("is refunded and not retried after an unknown outcome, and tried again when nothing was sent", async () => {
    rows = [comment()]
    execute.mockRejectedValue(new UnknownOutcomeError("MAY"))
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(UnrecoverableError)
    expect(money.refund).toHaveBeenCalledTimes(1)
    execute.mockRejectedValue(new NotPublishedError("busy"))
    await expect(processScheduledPost(job())).rejects.toBeInstanceOf(NotPublishedError)
    expect(updates.at(-1)).toMatchObject({ status: "queued", platform_post_id: null })
    expect(money.refund).toHaveBeenCalledTimes(2)
  })
})
