import { afterEach, describe, expect, it, vi } from "vitest"
import { createFalClient } from "@fal-ai/client"

vi.mock("@/lib/config.js", () => ({ config: { FAL_KEY: "test-fal-key" } }))

import { createsFalRun } from "../client.js"
import { ProviderTransportError, egressSdkFetch } from "../../egress.js"
import { mayHaveStartedProviderWork } from "../../../lib/network-errors.js"

// Decided 2026-12-10: the fal SDK sends a request again after a network
// failure it finds on the `cause` chain, and builds a NEW `init` for every
// try, so the egress cannot answer the second try from the first one's. A
// submit that may have reached fal therefore reaches the SDK with no cause
// chain at all, and is sent once. Against the SDK itself, not a stand-in.
describe("the fal SDK over the egress", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("sends a submit whose connection dropped after it left ONCE, though the SDK retries network failures", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const reset = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }) })
    const inits: unknown[] = []
    const fetchMock = vi.fn(async (_url: unknown, init?: unknown) => {
      inits.push(init)
      throw reset
    })
    vi.stubGlobal("fetch", fetchMock)
    const sdk = createFalClient({ credentials: "test-fal-key", fetch: egressSdkFetch("fal", { createsWork: createsFalRun }) as typeof fetch })

    const err = await sdk.queue.submit("fal-ai/some-model", { input: { prompt: "x" } }).catch((e: unknown) => e)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect(mayHaveStartedProviderWork(err)).toBe(true)
    expect((err as Error).cause).toBeUndefined()
  })

  it("the SDK would send such a failure again: its retry rule reads the cause chain (the case the detached error closes)", async () => {
    // The same SDK, handed the egress's failure WITH its chain: it tries again.
    const reset = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }) })
    const inner = vi.fn(async () => {
      throw new ProviderTransportError({ provider: "fal", operation: "submit" }, reset, { createsWork: true })
    })
    vi.useFakeTimers()
    try {
      const sdk = createFalClient({ credentials: "test-fal-key", fetch: inner as never })
      const pending = sdk.queue.submit("fal-ai/some-model", { input: { prompt: "x" } }).catch((e: unknown) => e)
      await vi.runAllTimersAsync()
      await pending
    } finally {
      vi.useRealTimers()
    }
    expect(inner.mock.calls.length).toBeGreaterThan(1)
  })
})
