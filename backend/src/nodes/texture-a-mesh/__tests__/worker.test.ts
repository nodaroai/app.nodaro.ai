/**
 * The video-queue handler (worker.ts). The model the provider is sent is a
 * file on the deployment's own storage: the model's own address when it was
 * already stored, else a copy THIS JOB makes of the link, through the
 * outside-link lane, after the hold (decided 2026-12-28). A retried job finds
 * the copy an earlier attempt left in its own scratch folder and copies once;
 * the queue payload is never written. A link that cannot be used fails the job
 * for good with its sentence (the failure funnel refunds it in full); a full
 * download queue is waited out, not failed; a cancel or a deploy stops the
 * wait and the copy.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const m = vi.hoisted(() => ({
  run: vi.fn(),
  deliver: vi.fn(),
  onStorage: vi.fn(),
  ensure: vi.fn(async (url: string) => url),
  order: [] as string[],
  list: vi.fn(),
  cancelled: vi.fn(),
  drain: new AbortController(),
}))
vi.mock("@/lib/own-storage-url.js", () => ({ isOwnStoredFileUrl: (url: string) => url.startsWith("https://cdn.test/") }))
vi.mock("@/lib/storage.js", () => ({ listObjectsByPrefix: m.list, r2Url: (key: string) => `https://cdn.test/${key}` }))
vi.mock("@/lib/job-cancellation.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/job-cancellation.js")>("@/lib/job-cancellation.js")
  return { ...actual, throwIfJobCancelled: m.cancelled }
})
vi.mock("@/lib/worker-drain.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/worker-drain.js")>("@/lib/worker-drain.js")
  return { ...actual, workerDrainSignal: () => m.drain.signal }
})
vi.mock("@/lib/model3d-input.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/model3d-input.js")>("@/lib/model3d-input.js")
  return { ...actual, glbInputOnStorage: m.onStorage }
})
vi.mock("@/lib/reconcile/persistence.js", () => ({ makeOnTaskCreated: () => async () => {} }))
vi.mock("@/providers/kie/seed3d-image.js", () => ({ SEED3D_PHOTO_INPUT: {} }))
vi.mock("@/providers/kie/seed3d-texture.js", () => ({ runSeed3dTexture: m.run }))
vi.mock("@/providers/kie/video.js", () => ({ ensureImageForProvider: m.ensure }))
vi.mock("@/workers/shared.js", () => ({ setJobProgress: vi.fn(async () => {}), startProgressRamp: () => ({ stop: () => {} }) }))
vi.mock("../recover.js", () => ({ deliverTextureAMesh: m.deliver }))

import { MESH_TEXTURE_LINK_MAX_BYTES } from "@nodaro/render-rules"
import { isDeterministicJobError } from "@/lib/deterministic-job-error.js"
import { JobCancelledError } from "@/lib/job-cancellation.js"
import { LinkImportsDisabledError } from "@/lib/link-imports.js"
import { UploadBlockedError } from "@/lib/upload-policy.js"
import { DrainAbortError } from "@/lib/worker-drain.js"
import { Model3dInputNotGlbError, Model3dInputRestrictedError } from "@/lib/model3d-input.js"
import { OutsideInputBusyError, OutsideInputFailedError, OutsideInputTooLargeError, OutsideInputUnreadableError, OutsideInputWrongKindError } from "@/lib/outside-input-copy.js"
import { MESH_COPY_SLOT_WAIT_MS, worker } from "../worker.js"

const JOB = "11111111-1111-4111-8111-111111111111"
const LINK = "https://files.test/chair.glb"
const COPY = `https://cdn.test/tmp/provider-input/${JOB}/outside-input-a.glb`
const OWN = "https://cdn.test/models/job-0.glb"
const FRONT = "https://media.test/front.png"

function jobOf(data: Record<string, unknown>) {
  const job = { data, updateData: vi.fn(async (next: Record<string, unknown>) => { job.data = next; m.order.push("recorded") }) }
  return job
}
const handle = (job: ReturnType<typeof jobOf>) => worker(job as never, { jobId: JOB, jobUserId: "user-1" } as never)
const sentMesh = () => (m.run.mock.calls[0]![0] as { meshUrl: string }).meshUrl

beforeEach(() => {
  vi.clearAllMocks()
  m.order.length = 0
  m.drain = new AbortController()
  m.list.mockResolvedValue([])
  m.cancelled.mockResolvedValue(undefined)
  vi.spyOn(console, "log").mockImplementation(() => {})
  m.onStorage.mockImplementation(async (url: string) => { m.order.push("copy"); return url === OWN ? { url: OWN, bytes: 9, copied: false } : { url: COPY, bytes: 9, copied: true } })
  m.run.mockImplementation(async () => { m.order.push("sent"); return { taskId: "t-1", packageUrl: "https://provider.test/out/model.zip" } })
  m.deliver.mockResolvedValue({ ok: true })
})
afterEach(() => vi.useRealTimers())

describe("texture-a-mesh worker: the model it sends", () => {
  it("copies a linked model into this job's scratch folder and sends the copy, writing nothing to the queue payload", async () => {
    const job = jobOf({ meshUrl: LINK, frontImageUrl: FRONT })
    await handle(job)
    expect(m.list).toHaveBeenCalledWith(`tmp/provider-input/${JOB}/outside-input-`)
    expect(m.onStorage).toHaveBeenCalledWith(LINK, { userId: "user-1", maxBytes: MESH_TEXTURE_LINK_MAX_BYTES, jobId: JOB, signal: m.drain.signal })
    // The pickup may have rewritten the payload in memory (short-lived signed links): it is never saved back.
    expect(job.updateData).not.toHaveBeenCalled()
    expect(sentMesh()).toBe(COPY)
    expect(m.order).toEqual(["copy", "sent"])
  })

  it("a retried job finds the copy an earlier attempt left in its own scratch folder: one copy, never two", async () => {
    m.list.mockResolvedValue([`tmp/provider-input/${JOB}/outside-input-a.glb`])
    const job = jobOf({ meshUrl: LINK, frontImageUrl: FRONT })
    await handle(job)
    expect(m.onStorage).not.toHaveBeenCalled()
    expect(job.updateData).not.toHaveBeenCalled()
    expect(sentMesh()).toBe(COPY)
  })

  it("only a GLB copy in the folder counts: another scratch file there is not the model", async () => {
    m.list.mockResolvedValue([`tmp/provider-input/${JOB}/outside-input-b.png`])
    await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT }))
    expect(m.onStorage).toHaveBeenCalledTimes(1)
    expect(sentMesh()).toBe(COPY)
  })

  it("a copy's address handed in the payload is never believed", async () => {
    await handle(jobOf({ meshUrl: LINK, meshStoredUrl: "https://cdn.test/models/someone-elses.glb", frontImageUrl: FRONT }))
    expect(m.onStorage).toHaveBeenCalledTimes(1)
    expect(sentMesh()).toBe(COPY)
  })

  it("a model already on storage is judged (its name, its size) and sent under its own address, with nothing recorded", async () => {
    const job = jobOf({ meshUrl: OWN, frontImageUrl: FRONT })
    await handle(job)
    expect(m.onStorage).toHaveBeenCalledWith(OWN, expect.objectContaining({ jobId: JOB }))
    expect(m.list).not.toHaveBeenCalled()
    expect(job.updateData).not.toHaveBeenCalled()
    expect(sentMesh()).toBe(OWN)
  })

  it.each([
    ["a link that cannot be read", () => new OutsideInputUnreadableError(), /could not be read|cannot be read|not be downloaded/i],
    ["a file over the size limit", () => new OutsideInputTooLargeError(MESH_TEXTURE_LINK_MAX_BYTES), /larger than the 500 MB/],
    ["a file that is not a GLB by its first bytes", () => new OutsideInputWrongKindError("model"), /not a 3D model file \(GLB\)/],
    ["a GLB cut short", () => new Model3dInputNotGlbError(), /not a 3D model file \(GLB\)/],
    ["a deployment that fetches no outside link", () => new LinkImportsDisabledError(), /./],
    ["a restricted file", () => new Model3dInputRestrictedError(), /This content is not available\./],
    ["a file the deployment's upload policy refuses", () => new UploadBlockedError({ allow: false, reason: "This kind of file is not accepted here." } as never), /This kind of file is not accepted here\./],
  ])("%s fails the job for good with its sentence (refunded by the failure funnel), and nothing is sent", async (_name, make, sentence) => {
    const thrown = make()
    m.onStorage.mockRejectedValue(thrown)
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e) as Error
    expect(isDeterministicJobError(err)).toBe(true)
    expect(err.message).toBe(thrown.message)
    expect(err.message).toMatch(sentence)
    expect(err.message).not.toMatch(/https?:/)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("storage failing is not the file's fault: the error goes on as it is, for the queue to try again", async () => {
    const thrown = new OutsideInputFailedError()
    m.onStorage.mockRejectedValue(thrown)
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBe(thrown)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("every download slot taken: the job waits for one instead of failing", async () => {
    m.onStorage.mockRejectedValueOnce(new OutsideInputBusyError()).mockRejectedValueOnce(new OutsideInputBusyError())
    await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT }))
    expect(m.onStorage).toHaveBeenCalledTimes(3)
    expect(sentMesh()).toBe(COPY)
  })

  it("the slot wait is five minutes: with the copy, the polling and one resend a run stays inside its ceiling", () => {
    expect(MESH_COPY_SLOT_WAIT_MS).toBe(5 * 60_000)
  })

  it("a cancel during the slot wait stops at once, with no further ask and nothing sent", async () => {
    m.onStorage.mockRejectedValue(new OutsideInputBusyError())
    m.cancelled.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValue(new JobCancelledError(JOB))
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(JobCancelledError)
    expect(isDeterministicJobError(err)).toBe(false)
    expect(m.onStorage).toHaveBeenCalledTimes(1)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("a job cancelled before its copy downloads nothing", async () => {
    m.cancelled.mockRejectedValue(new JobCancelledError(JOB))
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(JobCancelledError)
    expect(m.onStorage).not.toHaveBeenCalled()
  })

  it("a job cancelled while its copy ran sends nothing", async () => {
    m.cancelled.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValue(new JobCancelledError(JOB))
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(JobCancelledError)
    expect(m.onStorage).toHaveBeenCalledTimes(1)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("a deploy hands the job back: the copy is given the drain signal, and its stop goes on unchanged for the queue", async () => {
    const drained = new DrainAbortError()
    m.onStorage.mockImplementation(async (_url: string, opts: { signal?: AbortSignal }) => {
      expect(opts.signal).toBe(m.drain.signal)
      m.drain.abort(drained)
      throw drained
    })
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBe(drained)
    expect(isDeterministicJobError(err)).toBe(false)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("a deploy during the slot wait stops the wait", async () => {
    m.onStorage.mockImplementation(async () => { m.drain.abort(new DrainAbortError()); throw new OutsideInputBusyError() })
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(DrainAbortError)
    expect(m.onStorage).toHaveBeenCalledTimes(1)
  })

  it("no slot within the wait the job allows: failed for good, with the sentence", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    m.onStorage.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + MESH_COPY_SLOT_WAIT_MS / 2 + 1)
      throw new OutsideInputBusyError()
    })
    const err = await handle(jobOf({ meshUrl: LINK, frontImageUrl: FRONT })).then(() => undefined, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(m.onStorage.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(m.run).not.toHaveBeenCalled()
  })

  it.each([
    ["no model", { frontImageUrl: FRONT }],
    ["no front photo", { meshUrl: OWN }],
    ["no caller", { meshUrl: LINK, frontImageUrl: FRONT, __noUser: true }],
  ])("%s fails the job for good, and nothing is sent", async (_name, data) => {
    const { __noUser, ...rest } = data as Record<string, unknown>
    const job = jobOf(rest)
    const err = await worker(job as never, { jobId: JOB, jobUserId: __noUser ? undefined : "user-1" } as never).then(() => undefined, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("delivers with the job's settings as they were held", async () => {
    await handle(jobOf({ meshUrl: OWN, frontImageUrl: FRONT, textureResolution: "8k", fileFormat: "obj", preserveUv: true }))
    expect(m.run.mock.calls[0]![0]).toMatchObject({ meshUrl: OWN, images: { front: FRONT }, resolution: "8k", format: "obj", preserveUv: true })
    expect(m.deliver).toHaveBeenCalledWith(expect.objectContaining({ jobId: JOB, claimant: "worker", settings: expect.objectContaining({ textureResolution: "8k", fileFormat: "obj" }) }))
  })
})
