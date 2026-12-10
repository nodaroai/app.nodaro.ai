/**
 * The poll loops' network rule: keep polling through short drops, give up
 * after MAX_CONSECUTIVE_POLL_DROPS in a row, and never take a read's own error
 * for a drop.
 */
import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("../../lib/sleep.js", () => ({ sleep: vi.fn(async () => undefined) }))
vi.mock("@/lib/config.js", () => ({
  config: { KIE_API_KEY: "test-key", KIE_API_BASE_URL: "https://api.kie.ai", NODE_ENV: "test" },
}))

import { MAX_CONSECUTIVE_POLL_DROPS, POLL_MISSED, pollDrops, pollRead, pollReadText } from "../poll-read.js"
import { ProviderTransportError } from "../egress.js"
import { isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { pollKieTask } from "../kie/client.js"

const CALL = { provider: "kie", operation: "jobs.recordInfo" }

/** What fetch throws when the line drops before an answer. */
const dropped = (): TypeError =>
  Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

describe("pollRead", () => {
  it("misses a dropped read and gives up only past the cap of drops in a row", async () => {
    const drops = pollDrops()
    for (let i = 0; i < MAX_CONSECUTIVE_POLL_DROPS; i++) {
      await expect(pollRead(drops, CALL, async () => { throw dropped() })).resolves.toBe(POLL_MISSED)
    }
    const err = await pollRead(drops, CALL, async () => { throw dropped() }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect((err as ProviderTransportError).createsWork).toBe(false)
    // A read that gave up is never final for the job: the run may still be going.
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("any answer starts the count again", async () => {
    const drops = pollDrops()
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < MAX_CONSECUTIVE_POLL_DROPS; i++) {
        await expect(pollRead(drops, CALL, async () => { throw dropped() })).resolves.toBe(POLL_MISSED)
      }
      await expect(pollRead(drops, CALL, async () => "answered")).resolves.toBe("answered")
    }
  })

  it("a read's own timeout is missed and never counts toward the cap", async () => {
    const drops = pollDrops()
    const onTimeout = vi.fn()
    for (let i = 0; i < MAX_CONSECUTIVE_POLL_DROPS * 3; i++) {
      await expect(
        pollRead(drops, CALL, async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError") }, onTimeout),
      ).resolves.toBe(POLL_MISSED)
    }
    expect(onTimeout).toHaveBeenCalledTimes(MAX_CONSECUTIVE_POLL_DROPS * 3)
    expect(drops.inARow).toBe(0)
  })

  it("a body cut mid-read is a drop", async () => {
    const drops = pollDrops()
    await expect(pollRead(drops, CALL, async () => { throw new TypeError("terminated") })).resolves.toBe(POLL_MISSED)
    expect(drops.inARow).toBe(1)
  })

  it("an error the read throws itself is thrown as it is, whatever its words", async () => {
    const own = new Error("Suno task failed: network error")
    await expect(pollRead(pollDrops(), CALL, async () => { throw own })).rejects.toBe(own)
    const abort = new DOMException("This operation was aborted", "AbortError")
    await expect(pollRead(pollDrops(), CALL, async () => { throw abort })).rejects.toBe(abort)
  })

  it("pollReadText reads the body of an ok answer and not of an error answer", async () => {
    const drops = pollDrops()
    await expect(pollReadText(drops, CALL, async () => new Response('{"a":1}', { status: 200 }))).resolves.toEqual({ ok: true, status: 200, text: '{"a":1}' })
    await expect(pollReadText(drops, CALL, async () => new Response("busy", { status: 503 }))).resolves.toEqual({ ok: false, status: 503, text: "" })
  })
})

describe("a real poll loop rides out a dropped line", () => {
  it("pollKieTask keeps polling through drops and finishes when the provider answers", async () => {
    const success = {
      code: 200,
      data: { state: "success", resultJson: JSON.stringify({ resultUrls: ["https://cdn.test/out.png"] }) },
    }
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(dropped())
      .mockRejectedValueOnce(dropped())
      .mockRejectedValueOnce(dropped())
      .mockResolvedValueOnce(new Response(JSON.stringify(success), { status: 200 }))
    const out = await pollKieTask("task-1", 20)
    expect(out.resultJson.resultUrls).toEqual(["https://cdn.test/out.png"])
    expect(fetchSpy).toHaveBeenCalledTimes(4)
  })

  it("pollKieTask gives up after the cap of drops in a row with a readable, retryable error", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw dropped() })
    const err = await pollKieTask("task-2", 100).catch((e: unknown) => e)
    expect(fetchSpy).toHaveBeenCalledTimes(MAX_CONSECUTIVE_POLL_DROPS + 1)
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect((err as Error).message).not.toMatch(/fetch failed|other side closed/i)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("the cap is the loop's only new bound: its own attempt count still ends it first when lower", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => { throw dropped() })
    const err = await pollKieTask("task-3", 4).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(ProviderTransportError)
    expect(String((err as Error).message)).toMatch(/timed out|attempts/i)
  })
})
