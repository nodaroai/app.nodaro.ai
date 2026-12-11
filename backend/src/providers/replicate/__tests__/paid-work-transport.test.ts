import { afterEach, describe, expect, it, vi } from "vitest"
import Replicate from "replicate"

vi.mock("@/lib/config.js", () => ({ config: { REPLICATE_API_TOKEN: "test-token", NODE_ENV: "test" } }))

import { replicateSdkFetch, startsReplicatePaidWork } from "../client.js"
import { mayHaveStartedProviderWork } from "../../../lib/network-errors.js"

// Decided 2026-12-10: which of the Replicate SDK's calls start paid work —
// a prediction or a training — and so are sent once when their connection
// drops after they may have left. The SDK re-sends EVERY thrown error with
// the same `init`; every other POST (a cancel, a file upload) keeps that.
describe("which Replicate calls start paid work", () => {
  const api = "https://api.replicate.com/v1"

  it("predictions and trainings do", () => {
    expect(startsReplicatePaidWork("POST", `${api}/predictions`)).toBe(true)
    expect(startsReplicatePaidWork("POST", `${api}/models/owner/name/predictions`)).toBe(true)
    expect(startsReplicatePaidWork("POST", `${api}/deployments/owner/name/predictions`)).toBe(true)
    expect(startsReplicatePaidWork("POST", `${api}/models/ostris/flux-dev-lora-trainer/versions/abc123/trainings`)).toBe(true)
  })

  it("a cancel, a file upload and every read do not", () => {
    expect(startsReplicatePaidWork("POST", `${api}/predictions/p1/cancel`)).toBe(false)
    expect(startsReplicatePaidWork("POST", `${api}/trainings/t1/cancel`)).toBe(false)
    expect(startsReplicatePaidWork("POST", `${api}/files`)).toBe(false)
    expect(startsReplicatePaidWork("GET", `${api}/predictions/p1`)).toBe(false)
    expect(startsReplicatePaidWork("GET", `${api}/models/o/n/versions/v/trainings`)).toBe(false)
  })
})

describe("the Replicate SDK over the egress", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const dropped = () =>
    Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }) })

  function client(fetchMock: ReturnType<typeof vi.fn>): Replicate {
    vi.stubGlobal("fetch", fetchMock)
    return new Replicate({ auth: "test-token", fetch: replicateSdkFetch() as typeof fetch })
  }

  it("sends a training whose connection dropped after it left ONCE, through the SDK's retries", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchMock = vi.fn(async () => {
      throw dropped()
    })
    const err = await client(fetchMock)
      .trainings.create("ostris", "flux-dev-lora-trainer", "abc123", { destination: "me/model", input: {} })
      .catch((e: unknown) => e)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mayHaveStartedProviderWork(err)).toBe(true)
  })

  it("a cancel that dropped keeps the SDK's retries (it starts nothing paid)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchMock = vi.fn(async () => {
      throw dropped()
    })
    const err = await client(fetchMock).predictions.cancel("p1").catch((e: unknown) => e)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1)
    expect(mayHaveStartedProviderWork(err)).toBe(false)
  })
})
