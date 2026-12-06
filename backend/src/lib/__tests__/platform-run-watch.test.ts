import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { maybeSingle, select, eq, from } = vi.hoisted(() => {
  const maybeSingle = vi.fn()
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { maybeSingle, select, eq, from }
})
vi.mock("../supabase.js", () => ({ supabase: { from } }))

import { setPluginServices } from "../private-plugins/services-registry.js"
import type { PluginPlatformRunFailedReport } from "../private-plugins/types.js"
import {
  PLATFORM_RUN_REPORT_TIMEOUT_MS,
  PLATFORM_RUN_WATCH_KEY,
  payerTagOf,
  platformRunWatch,
  platformRunWatchOf,
  reportPlatformRunFailure,
  watchKeyOfAnswer,
  __resetReportedForTests,
} from "../platform-run-watch.js"
import { redactPrivateJobData } from "../public-job-data.js"

const ENV_BEFORE = process.env.RUNTIME_ENV

function watched(jobId: string, over: Partial<Parameters<typeof platformRunWatch>[1]> = {}) {
  return { [PLATFORM_RUN_WATCH_KEY]: platformRunWatch(jobId, { kind: "video", model: "model-a", key: "k-1", service: "image-to-video", baseCredits: 40, ...over }) }
}

function listen() {
  const platformRunFailed = vi.fn<(r: PluginPlatformRunFailedReport) => void>()
  setPluginServices({ alternateRoutes: { platformRunFailed } as never })
  return platformRunFailed
}

beforeEach(() => {
  process.env.RUNTIME_ENV = "staging"
  from.mockClear(); select.mockClear(); eq.mockClear(); maybeSingle.mockReset()
  __resetReportedForTests()
})
afterEach(() => {
  if (ENV_BEFORE === undefined) delete process.env.RUNTIME_ENV
  else process.env.RUNTIME_ENV = ENV_BEFORE
  setPluginServices({})
})

describe("the watch answer", () => {
  it.each([
    [{ default: true, watch: { key: "k" } }, "k"],
    [{ default: true, watch: { key: "x".repeat(200) } }, "x".repeat(200)],
    [{ default: true, watch: { key: "" } }, undefined],
    [{ default: true, watch: { key: "x".repeat(201) } }, undefined],
    [{ default: true, watch: { key: 7 } }, undefined],
    [{ default: true }, undefined],
    [{ default: "yes", watch: { key: "k" } }, undefined],
    [{ routeId: "r", watch: { key: "k" } }, undefined],
    [null, undefined],
  ])("%j reads as key %j", (answer, key) => {
    expect(watchKeyOfAnswer(answer)).toBe(key)
  })
})

describe("the payer tag", () => {
  it("is the same for one payer, different for two, and never holds the id", () => {
    const a = payerTagOf("0b9d6c2e-1111-4a4a-9c9c-1234567890ab")
    expect(payerTagOf("0b9d6c2e-1111-4a4a-9c9c-1234567890ab")).toBe(a)
    expect(payerTagOf("0b9d6c2e-2222-4a4a-9c9c-1234567890ab")).not.toBe(a)
    expect(a).not.toContain("0b9d6c2e")
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })
})

describe("the signed record", () => {
  it("verifies for its own job, in any environment, and keeps every field", () => {
    const input = watched("job-1", { kind: "image", service: undefined })
    const w = platformRunWatchOf(input, "job-1")
    expect(w).toMatchObject({ kind: "image", model: "model-a", key: "k-1", env: "staging", baseCredits: 40 })
    expect(w?.service).toBeUndefined()
  })

  it("is no record on another job (a copy), when edited, or when malformed", () => {
    const input = watched("job-1")
    expect(platformRunWatchOf(input, "job-2")).toBeUndefined()
    const edited = { [PLATFORM_RUN_WATCH_KEY]: { ...(input[PLATFORM_RUN_WATCH_KEY] as object), key: "other" } }
    expect(platformRunWatchOf(edited, "job-1")).toBeUndefined()
    expect(platformRunWatchOf({ [PLATFORM_RUN_WATCH_KEY]: "x" }, "job-1")).toBeUndefined()
    expect(platformRunWatchOf(null, "job-1")).toBeUndefined()
  })

  it("carries the payer only as an opaque tag, which a report passes on", async () => {
    const heard = listen()
    const input = watched("job-1", { payerId: "user-123" })
    const w = platformRunWatchOf(input, "job-1")
    expect(w?.payer).toBe(payerTagOf("user-123"))
    await reportPlatformRunFailure({ jobId: "job-1", inputData: input, failureClass: "provider", stage: "run" })
    expect(heard.mock.calls[0]![0].payer).toBe(payerTagOf("user-123"))
    const edited = { [PLATFORM_RUN_WATCH_KEY]: { ...(input[PLATFORM_RUN_WATCH_KEY] as object), payer: payerTagOf("user-456") } }
    expect(platformRunWatchOf(edited, "job-1")).toBeUndefined()
  })

  it("is never returned by a job read (a server-only key)", () => {
    const row = { id: "job-1", input_data: { prompt: "p", ...watched("job-1") } }
    expect(redactPrivateJobData(row).input_data).toEqual({ prompt: "p" })
  })
})

describe("reportPlatformRunFailure", () => {
  it("reports a provider failure of a watched job of this environment, once", async () => {
    const heard = listen()
    const input = watched("job-1")
    await reportPlatformRunFailure({ jobId: "job-1", inputData: input, failureClass: "provider", stage: "run" })
    await reportPlatformRunFailure({ jobId: "job-1", inputData: input, failureClass: "provider", stage: "run" })
    expect(heard).toHaveBeenCalledTimes(1)
    const report = heard.mock.calls[0]![0]
    expect(report).toEqual({ jobId: "job-1", kind: "video", model: "model-a", key: "k-1", env: "staging", stage: "run", at: expect.any(String) })
    expect(from).not.toHaveBeenCalled()
  })

  it.each(["content", "request", "payer", "stopped", "after-delivery", "in-provider", "unknown"] as const)("never reports a %s failure", async (cls) => {
    const heard = listen()
    await reportPlatformRunFailure({ jobId: "job-1", inputData: watched("job-1"), failureClass: cls, stage: "run" })
    expect(heard).not.toHaveBeenCalled()
  })

  it("never reports a job another environment admitted", async () => {
    const heard = listen()
    const input = watched("job-1")
    process.env.RUNTIME_ENV = "production"
    await reportPlatformRunFailure({ jobId: "job-1", inputData: input, failureClass: "provider", stage: "run" })
    expect(heard).not.toHaveBeenCalled()
  })

  it("never reports a job with no record, nor with a record signed for another job", async () => {
    const heard = listen()
    await reportPlatformRunFailure({ jobId: "job-1", inputData: { prompt: "p" }, failureClass: "provider", stage: "run" })
    await reportPlatformRunFailure({ jobId: "job-2", inputData: watched("job-1"), failureClass: "provider", stage: "run" })
    expect(heard).not.toHaveBeenCalled()
  })

  it("reads the record itself when the caller has none, and resolves the stage only for a report", async () => {
    const heard = listen()
    maybeSingle.mockResolvedValue({ data: { watch: watched("job-1")[PLATFORM_RUN_WATCH_KEY] }, error: null })
    const stage = vi.fn(async () => "timeout" as const)
    await reportPlatformRunFailure({ jobId: "job-1", failureClass: "provider", stage })
    expect(from).toHaveBeenCalledWith("jobs")
    expect(stage).toHaveBeenCalledTimes(1)
    expect(heard.mock.calls[0]![0].stage).toBe("timeout")
  })

  it("does nothing at all, reads included, when no route service listens", async () => {
    setPluginServices({})
    const stage = vi.fn(async () => "run" as const)
    await reportPlatformRunFailure({ jobId: "job-1", failureClass: "provider", stage })
    await reportPlatformRunFailure({ jobId: "job-1", inputData: watched("job-1"), failureClass: "provider", stage })
    expect(from).not.toHaveBeenCalled()
    expect(stage).not.toHaveBeenCalled()
  })

  it("reads nothing for a failure that is not the provider's", async () => {
    listen()
    await reportPlatformRunFailure({ jobId: "job-1", failureClass: "request", stage: "run" })
    expect(from).not.toHaveBeenCalled()
  })

  it("swallows a service that throws or never answers, within its limit", async () => {
    vi.useFakeTimers()
    try {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      setPluginServices({ alternateRoutes: { platformRunFailed: () => { throw new Error("down") } } as never })
      await expect(reportPlatformRunFailure({ jobId: "job-1", inputData: watched("job-1"), failureClass: "provider", stage: "run" })).resolves.toBeUndefined()
      setPluginServices({ alternateRoutes: { platformRunFailed: () => new Promise(() => undefined) } as never })
      const pending = reportPlatformRunFailure({ jobId: "job-2", inputData: watched("job-2"), failureClass: "provider", stage: "run" })
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(pending).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(2)
      warn.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("holds up its caller no longer than its limit when a read of the job never returns", async () => {
    vi.useFakeTimers()
    try {
      const heard = listen()
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      maybeSingle.mockReturnValue(new Promise(() => undefined))
      let done = false
      const pending = reportPlatformRunFailure({ jobId: "job-1", failureClass: "provider", stage: "run" }).then(() => { done = true })
      await vi.advanceTimersByTimeAsync(PLATFORM_RUN_REPORT_TIMEOUT_MS - 1)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await pending
      expect(done).toBe(true)
      expect(heard).not.toHaveBeenCalled()
      warn.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("holds up its caller no longer than its limit when the stage's read never returns, and never reports late", async () => {
    vi.useFakeTimers()
    try {
      const heard = listen()
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      let release: (s: "run") => void = () => undefined
      const stage = () => new Promise<"run">((resolve) => { release = resolve })
      const pending = reportPlatformRunFailure({ jobId: "job-1", inputData: watched("job-1"), failureClass: "provider", stage })
      await vi.advanceTimersByTimeAsync(PLATFORM_RUN_REPORT_TIMEOUT_MS)
      await expect(pending).resolves.toBeUndefined()
      release("run")
      await vi.advanceTimersByTimeAsync(0)
      expect(heard).not.toHaveBeenCalled()
      warn.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("swallows a failed read", async () => {
    const heard = listen()
    maybeSingle.mockRejectedValue(new Error("db down"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    await expect(reportPlatformRunFailure({ jobId: "job-1", failureClass: "provider", stage: "run" })).resolves.toBeUndefined()
    expect(heard).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
