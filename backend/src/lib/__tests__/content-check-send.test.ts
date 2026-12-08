/**
 * The content check at a supplier's send (`lib/content-check-send.ts`,
 * decided 2026-12-08): inert with no checker or an exempt send, the items it
 * builds from what is really sent, the texts it answers going back in their
 * own fields, the job it names, and a block that stops the send as a final,
 * refunded error. The run itself is stubbed: its own tests are
 * `content-check-run.test.ts`. Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({
  active: vi.fn(async (_hook: string, _supplier?: string) => true),
  check: vi.fn(),
}))
const db = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, reads: 0, status: "processing" }))

vi.mock("@/lib/content-check-run.js", () => ({ contentCheckActive: run.active, checkSupplierRequest: run.check }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            db.reads++
            return { data: db.row, error: null }
          },
          // The job's own state, read by the cancellation check.
          single: async () => ({ data: { status: db.status, stop_requested_at: null }, error: null }),
        }),
      }),
    }),
  },
}))

import { clearContentChecker, registerContentChecker } from "../content-check.js"
import { ContentCheckBlockedError, checkSupplierSend, isContentCheckBlocked, routedContentCheckBlock, sendCheckItems, sendJobIdOf } from "../content-check-send.js"
import { runWithJobCancellation } from "../job-cancellation.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { jobBlockHintOf } from "../safety-block.js"

const JOB = "00000000-0000-4000-8000-0000000000a1"
const USER = "00000000-0000-4000-8000-0000000000b2"

const pass = (texts: string[]) => ({ decision: "pass", texts, block: null, checkId: "row-1" })

function useChecker() {
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: async () => ({ verdict: "pass" }) as never })
}

beforeEach(() => {
  run.active.mockReset()
  run.active.mockResolvedValue(true)
  run.check.mockReset()
  db.row = null
  db.reads = 0
  db.status = "processing"
})

afterEach(() => clearContentChecker())

describe("inert unless a checker is registered and the send is checked", () => {
  it("with no checker: the same input, no run and no read", async () => {
    const input = { prompt: "a quiet lake" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
    expect(run.active).not.toHaveBeenCalled()
    expect(db.reads).toBe(0)
  })

  it("an exempt send: the same input, even with a checker", async () => {
    useChecker()
    const input = { audio: "https://example.test/a.mp3" }
    expect(await checkSupplierSend("replicate", input, { exempt: "makes no picture" }, { jobId: JOB })).toBe(input)
    expect(run.active).not.toHaveBeenCalled()
  })

  it("the request hook or the supplier off: the same input, nothing read", async () => {
    useChecker()
    run.active.mockResolvedValue(false)
    const input = { prompt: "a quiet lake" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
    expect(run.active).toHaveBeenCalledWith("request", "fal")
    expect(run.check).not.toHaveBeenCalled()
    expect(db.reads).toBe(0)
  })

  it("a send with nothing to look at is not checked", async () => {
    useChecker()
    const input = { prompt: "  ", image: "not-an-address" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"], images: ["image"] } }, { jobId: JOB })).toBe(input)
    expect(run.check).not.toHaveBeenCalled()
  })
})

describe("the items a send declares", () => {
  it("texts, pictures and videos by field, each address once, never an undeclared field", () => {
    const { items, slots } = sendCheckItems(
      {
        prompt: "a red kite",
        negative_prompt: "",
        image: "https://example.test/start.png",
        refs: ["https://example.test/r1.png", "https://example.test/start.png", 7],
        video: "https://example.test/clip.mp4",
        mask: "https://example.test/mask.png",
        audio: "https://example.test/voice.mp3",
      },
      { texts: ["prompt", "negative_prompt"], images: ["image", "refs"], videos: ["video"] },
    )
    expect(items).toEqual([
      { kind: "text", role: "prompt", text: "a red kite" },
      { kind: "image", role: "image", url: "https://example.test/start.png" },
      { kind: "image", role: "refs", url: "https://example.test/r1.png" },
      { kind: "video", role: "video", url: "https://example.test/clip.mp4" },
    ])
    expect(slots).toEqual([{ key: "prompt" }])
  })
})

describe("a checked send", () => {
  it("sends the texts the check answers, in their own fields, and keeps every other field", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["a calm kite", "no blur"]))
    const input = { prompt: "a red kite", negative_prompt: "blur", image: "https://example.test/f.png", seed: 4 }
    const sent = await checkSupplierSend("replicate", input, { check: { texts: ["prompt", "negative_prompt"], images: ["image"] }, model: "model-x" }, { jobId: JOB, model: "owner/slug" })
    expect(sent).toEqual({ prompt: "a calm kite", negative_prompt: "no blur", image: "https://example.test/f.png", seed: 4 })
    expect(input.prompt).toBe("a red kite")
    expect(run.check).toHaveBeenCalledWith(expect.objectContaining({ supplier: "replicate", jobId: JOB, model: "model-x" }))
  })

  it("the same texts back: the same input object", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["a red kite"]))
    const input = { prompt: "a red kite" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
  })

  it("names the running job's owner from its context, and reads the row only for what the context lacks", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.row = { user_id: "someone-else", job_type: "image-to-video" }
    await runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }))
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: JOB, userId: USER, jobType: "image-to-video" }))
    db.reads = 0
    await runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobType: "lip-sync" }))
    expect(db.reads).toBe(0)
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ userId: USER, jobType: "lip-sync" }))
  })

  it("a job cancelled while its request was checked is not sent", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.status = "cancelled"
    await expect(
      runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } })),
    ).rejects.toMatchObject({ name: "JobCancelledError" })
  })

  it("outside a job's context, the owner comes from the named job's row", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.row = { user_id: USER, job_type: "edit-image" }
    await checkSupplierSend("alternate-route", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobId: JOB })
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: JOB, userId: USER, jobType: "edit-image" }))
  })

  it("a block stops the send: final, refunded, a policy-block hint with the block's sentence", async () => {
    useChecker()
    run.check.mockResolvedValue({ decision: "blocked", texts: ["x"], block: { message: "Not allowed here.", reason: "content-check" }, checkId: "row-2" })
    const err = await checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobId: JOB }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe("Not allowed here.")
    expect(isDeterministicJobError(err)).toBe(true)
    expect(isContentCheckBlocked(new Error("wrapped", { cause: err }))).toBe(true)
    expect(jobBlockHintOf(err)).toEqual({ kind: "policy-block", policyId: "content-check", reason: "Not allowed here.", hookPoint: "request" })
  })
})

describe("the start sites' helpers", () => {
  it("the job a provider send names: a routed video's, else a routed image's", () => {
    expect(sendJobIdOf(undefined)).toBeNull()
    expect(sendJobIdOf({ routeJob: { jobId: "v" } } as never)).toBe("v")
    expect(sendJobIdOf({ imageRouteJob: { jobId: "i" } } as never)).toBe("i")
  })

  it("a routed run's block keeps its sentence and is marked as the run's end", () => {
    const err = routedContentCheckBlock(new ContentCheckBlockedError("Not allowed here."))
    expect(err.message).toBe("Not allowed here.")
    expect(err.routedFailure).toBe(true)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(isContentCheckBlocked(err)).toBe(true)
  })
})
