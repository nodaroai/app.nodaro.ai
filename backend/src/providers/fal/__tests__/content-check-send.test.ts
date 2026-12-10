/**
 * The content check at fal's send (decided 2026-12-08): `runFalRequest`
 * submits the texts the check answers, in their own fields; a block stops it
 * before anything is submitted; an exempt send and a resumed request are never
 * checked. The run itself is stubbed. Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const fal = vi.hoisted(() => ({ submit: vi.fn(), status: vi.fn(), result: vi.fn() }))
const check = vi.hoisted(() => vi.fn())

vi.mock("@/lib/config.js", () => ({ config: { FAL_KEY: "test-fal-key" } }))
vi.mock("@fal-ai/client", () => ({ fal: { config: vi.fn(), queue: { submit: fal.submit, status: fal.status, result: fal.result } } }))
vi.mock("@/lib/reconcile/fire-on-task-created.js", () => ({ fireOnTaskCreated: vi.fn(async () => {}) }))
vi.mock("@/lib/content-check-run.js", () => ({
  contentCheckActive: async () => true,
  contentCheckRequestModes: async () => ({ mode: "record", kie: "off" }),
  checkSupplierRequest: check,
}))

import { clearContentChecker, registerContentChecker } from "../../../lib/content-check.js"
import { ContentCheckBlockedError } from "../../../lib/content-check-send.js"
import { __resetFalConfiguredForTests, runFalRequest } from "../client.js"

const EXTEND = { check: { texts: ["prompt"], videos: ["video_url"] } } as const

beforeEach(() => {
  __resetFalConfiguredForTests()
  fal.submit.mockReset()
  fal.submit.mockResolvedValue({ request_id: "req-1" })
  fal.status.mockReset()
  fal.status.mockResolvedValue({ status: "COMPLETED" })
  fal.result.mockReset()
  fal.result.mockResolvedValue({ data: { video: { url: "https://example.test/out.mp4" } }, requestId: "req-1" })
  check.mockReset()
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: async () => ({ verdict: "pass" }) as never })
})

afterEach(() => clearContentChecker())

describe("a fal request", () => {
  it("is submitted with the texts the check answers, in their own fields", async () => {
    check.mockResolvedValue({ decision: "pass", texts: ["a calm sea"], block: null, checkId: "row-1" })
    await runFalRequest({
      endpoint: "vendor/extend",
      input: { prompt: "a rough sea", video_url: "https://example.test/in.mp4", duration: 4 },
      label: "[fal:test]",
      pollIntervalMs: 0,
      contentCheck: EXTEND,
    })
    expect(fal.submit).toHaveBeenCalledWith("vendor/extend", { input: { prompt: "a calm sea", video_url: "https://example.test/in.mp4", duration: 4 } })
    expect(check.mock.calls[0]![0]).toMatchObject({
      supplier: "fal",
      items: [{ kind: "text", role: "prompt", text: "a rough sea" }, { kind: "video", role: "video_url", url: "https://example.test/in.mp4" }],
    })
  })

  it("names the routed job its options carry", async () => {
    check.mockResolvedValue({ decision: "pass", texts: ["x"], block: null, checkId: "row-1" })
    await runFalRequest({ endpoint: "e", input: { prompt: "x" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: EXTEND, reconcileOpts: { routeJob: { jobId: "job-7" } } as never }).catch(() => undefined)
    expect(check.mock.calls[0]![0]).toMatchObject({ jobId: "job-7" })
  })

  it("a block: nothing is submitted, and the caller gets the block itself", async () => {
    check.mockResolvedValue({ decision: "blocked", texts: [], block: { message: "Not allowed here.", reason: "content-check" }, checkId: "row-1" })
    const err = await runFalRequest({ endpoint: "e", input: { prompt: "x" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: EXTEND }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe("Not allowed here.")
    expect(fal.submit).not.toHaveBeenCalled()
  })

  it("an exempt send, and a resumed request (checked when it was submitted), are never checked", async () => {
    await runFalRequest({ endpoint: "e", input: { video_url: "https://example.test/in.mp4" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: { exempt: "draws a depth map, not a picture" } })
    await runFalRequest({ endpoint: "e", input: { prompt: "x" }, label: "[fal:test]", pollIntervalMs: 0, contentCheck: EXTEND, resumeRequestId: "req-old" })
    expect(check).not.toHaveBeenCalled()
  })
})
