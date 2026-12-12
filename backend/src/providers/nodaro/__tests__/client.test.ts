import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * The relay client's two money-adjacent contracts (spec §8.1, §8.2, §13.3):
 *
 *   1. the far end's per-job `credits` / `credit_status` survive the poll loop
 *      — they are already in its PUBLIC_JOB_KEYS, so the near end only has to
 *      stop dropping them — and a body without `credits` yields `undefined`
 *      that the relay-cost helper turns into NULL, never 0;
 *   2. `cloudError`'s 402 fallback names the DEPLOYMENT'S OPERATOR as the
 *      fixer. On a deployment-payer instance the caller holds no account of
 *      their own, so "top up your connected account" told them to do something
 *      they cannot do. The far end's own message still wins when it sends one.
 */

const mockFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>()
vi.mock("../../../lib/nodaro-connect.js", () => ({
  nodaroCloudFetch: (...a: unknown[]) => mockFetch(...(a as [string, RequestInit?])),
  getNodaroCredential: vi.fn(),
  nodaroCloudBase: () => "https://cloud.test",
}))

const { waitForCloudJob, createCloudJob, NodaroCloudError } = await import("../client.js")
/** What nodaroCloudFetch throws when this install's connection could not be read (its mark, as lib/nodaro-connect.ts sets it). */
class NodaroConnectionUnreadableError extends Error {
  readonly connectionUnreadable = true as const
}

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

beforeEach(() => {
  mockFetch.mockReset()
})

describe("waitForCloudJob — the cost passthrough", () => {
  it("carries the far end's `credits` and `credit_status` off the terminal poll", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse(200, {
        data: {
          id: "cloud-9",
          status: "completed",
          progress: 100,
          output_data: { imageUrl: "https://c/x.png" },
          credits: 24,
          credit_status: "committed",
        },
      }),
    )
    const job = await waitForCloudJob("cloud-9")
    expect(job.credits).toBe(24)
    expect(job.credit_status).toBe("committed")
  })

  it("leaves `credits` unset — not 0 — when the far end's body has none", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse(200, { data: { id: "cloud-9", status: "completed", output_data: {} } }),
    )
    const job = await waitForCloudJob("cloud-9")
    expect(job.credits ?? null).toBeNull()
    expect(job.credits).not.toBe(0)
  })
})

describe("createCloudJob — which creates carry the may-have-started-work mark", () => {
  it("a create is sent as one that starts paid work, unless it carries an idempotency key (a repeat is answered with the same job)", async () => {
    const calls: unknown[][] = []
    mockFetch.mockImplementation(async (...args: unknown[]) => {
      calls.push(args)
      return jsonResponse(200, { jobId: "cloud-1" })
    })
    await createCloudJob("/v1/generate-image", {})
    await createCloudJob("/v1/scrape", {}, { idempotencyKey: "relay:job-1" })
    expect(calls[0]![2]).toEqual({ startsPaidWork: true })
    expect(calls[1]![2]).toEqual({ startsPaidWork: false })
  })
})

describe("waitForCloudJob — a dropped poll read", () => {
  it("is missed and read again (providers/poll-read.ts), never ending the wait", async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(console, "warn").mockImplementation(() => undefined)
      mockFetch
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce(jsonResponse(200, { data: { id: "cloud-9", status: "completed", output_data: {} } }))
      const waiting = waitForCloudJob("cloud-9")
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(waiting).resolves.toMatchObject({ status: "completed" })
      expect(mockFetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})

// Each poll reads this install's connection before it is sent. A read of it
// that failed is a missed poll on the 5xx allowance (decided 2026-12-11), so one
// short database blip never ends a long relay render as "not connected".
describe("waitForCloudJob — this install's connection could not be read", () => {
  const completed = () => jsonResponse(200, { data: { id: "cloud-9", status: "completed", output_data: {} } })

  it("is a missed poll: the wait reads again", async () => {
    vi.useFakeTimers()
    try {
      mockFetch.mockRejectedValueOnce(new NodaroConnectionUnreadableError()).mockResolvedValueOnce(completed())
      const waiting = waitForCloudJob("cloud-9")
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(waiting).resolves.toMatchObject({ status: "completed" })
      expect(mockFetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("more than five in a row end the wait, on the same allowance as a 5xx", async () => {
    vi.useFakeTimers()
    try {
      mockFetch.mockRejectedValue(new NodaroConnectionUnreadableError())
      const waiting = waitForCloudJob("cloud-9").catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(60_000)
      const err = await waiting
      expect(err).toBeInstanceOf(NodaroCloudError)
      expect((err as Error).message).toMatch(/polling job cloud-9 failed repeatedly/)
      expect(mockFetch).toHaveBeenCalledTimes(6)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a good read in between starts the count again", async () => {
    vi.useFakeTimers()
    try {
      const unreadable = () => new NodaroConnectionUnreadableError()
      const running = () => jsonResponse(200, { data: { id: "cloud-9", status: "running" } })
      for (let i = 0; i < 5; i++) mockFetch.mockRejectedValueOnce(unreadable())
      mockFetch.mockResolvedValueOnce(running())
      for (let i = 0; i < 5; i++) mockFetch.mockRejectedValueOnce(unreadable())
      mockFetch.mockResolvedValueOnce(completed())
      const waiting = waitForCloudJob("cloud-9")
      await vi.advanceTimersByTimeAsync(120_000)
      await expect(waiting).resolves.toMatchObject({ status: "completed" })
      expect(mockFetch).toHaveBeenCalledTimes(12)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a connection that is not there fails at once", async () => {
    mockFetch.mockRejectedValueOnce(new Error("nodaro.ai is not connected"))
    await expect(waitForCloudJob("cloud-9")).rejects.toThrow("nodaro.ai is not connected")
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe("cloudError — the 402 fallback", () => {
  it("names the deployment's operator, not an account the caller does not hold", async () => {
    mockFetch.mockResolvedValue(jsonResponse(402, {}))
    await expect(createCloudJob("/v1/generate-image", { prompt: "x" })).rejects.toMatchObject({
      name: "NodaroCloudError",
      statusCode: 402,
      message: expect.stringMatching(/operator of this deployment/i),
    })
    await expect(createCloudJob("/v1/generate-image", { prompt: "x" })).rejects.not.toMatchObject({
      message: expect.stringMatching(/your connected account/i),
    })
  })

  it("still prefers the far end's own message when it sends one", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse(402, { error: { code: "instance_cap_reached", message: "Monthly cap reached for this instance." } }),
    )
    await expect(createCloudJob("/v1/generate-image", { prompt: "x" })).rejects.toMatchObject({
      code: "instance_cap_reached",
      message: expect.stringContaining("Monthly cap reached for this instance."),
    })
  })
})

describe("createCloudJob — the idempotency key", () => {
  it("sends Idempotency-Key when given one, and answers the job the cloud names (a repeat answers the first job: { jobId, deduped })", async () => {
    mockFetch.mockResolvedValue(jsonResponse(200, { jobId: "cloud-first", deduped: true }))
    await expect(createCloudJob("/v1/web-scrape", { actor: "rss" }, { idempotencyKey: "job-1" })).resolves.toBe("cloud-first")
    expect(mockFetch.mock.calls[0]![1]).toMatchObject({ method: "POST", headers: { "Idempotency-Key": "job-1" } })
  })

  it("sends no such header without one", async () => {
    mockFetch.mockResolvedValue(jsonResponse(200, { jobId: "cloud-9" }))
    await createCloudJob("/v1/generate-image", { prompt: "x" })
    expect(mockFetch.mock.calls[0]![1]).not.toHaveProperty("headers")
  })
})
