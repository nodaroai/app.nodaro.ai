/**
 * The egress's network rule (decided 2026-12-10: send again only when it is
 * safe), on real sockets:
 * - a request that provably never left (no connection) is sent again, twice
 *   at most, then fails with a readable, retryable error;
 * - a call that starts paid work and may have reached the provider is sent
 *   ONCE, and its error carries the `mayHaveStartedWork` mark (never
 *   `deterministic`: the worker decides from the job's state whether it ends
 *   now, `workers/ambiguous-send.ts`);
 * - a call that starts nothing paid (a read, a delete, a POST that says so)
 *   is never marked; a caller's abort and a read's own timeout reach the
 *   caller as themselves; a success is untouched;
 * - our own time limits (`providerDeadline`) end a request as a timeout, never
 *   as a cancellation, and re-sends of a request that never left fit inside
 *   them.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import http from "node:http"
import net from "node:net"
import type { AddressInfo } from "node:net"

vi.mock("../../lib/sleep.js", () => ({ sleep: vi.fn(async () => undefined) }))

import {
  PROVIDER_READ_DROPPED_MESSAGE,
  providerDeadline,
  PROVIDER_SEND_DROPPED_MESSAGE,
  PROVIDER_UNREACHABLE_MESSAGE,
  ProviderTransportError,
  egressSdkFetch,
  isProviderTransportError,
  providerFetch,
  readProviderAnswer,
  type EgressCall,
} from "../egress.js"
import { readProviderBytes, readProviderJson, readProviderJsonOrUndefined } from "../transport-error.js"
import { isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { mayHaveStartedProviderWork } from "../../lib/network-errors.js"
import { runFailureClassOf } from "../../lib/run-failure-class.js"
import { userFacingMessage } from "../../lib/user-facing-error.js"
import { beginWorkerDrain, isDrainAbortError, _resetWorkerDrainForTests } from "../../lib/worker-drain.js"

const call = (over: Partial<EgressCall> = {}): EgressCall => ({
  provider: "kie",
  operation: "jobs.createTask",
  modelKey: null,
  body: { prompt: "x" },
  dimensions: {},
  ...over,
})

async function closedPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((r) => server.close(() => r()))
  return port
}

/** Counts the requests it reads, and drops each connection without an answer. */
async function dropsEveryRequest(): Promise<{ base: string; requests: () => number; close: () => Promise<void> }> {
  let requests = 0
  const server = net.createServer((socket) => {
    socket.once("data", () => {
      requests++
      socket.destroy()
    })
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  return { base: `http://127.0.0.1:${port}`, requests: () => requests, close: () => new Promise<void>((r) => server.close(() => r())) }
}

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p
  } catch (err) {
    return err
  }
  throw new Error("expected a rejection")
}

afterEach(() => {
  _resetWorkerDrainForTests()
  vi.restoreAllMocks()
})

describe("a request that never left is sent again", () => {
  it("re-sends a create that could not connect twice, then fails it readable and retryable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const port = await closedPort()
    const err = await rejectionOf(providerFetch(call(), `http://127.0.0.1:${port}/api/v1/jobs/createTask`, { method: "POST", body: "{}" }))
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(err).toBeInstanceOf(ProviderTransportError)
    const pte = err as ProviderTransportError
    expect(pte.neverDelivered).toBe(true)
    expect(pte.createsWork).toBe(true)
    expect(pte.message).toBe(PROVIDER_UNREACHABLE_MESSAGE)
    expect(pte.transportDetails).toMatch(/ECONNREFUSED/)
    // What may be stored names no host, address or code.
    expect(pte.summary).toBe("network failure before connecting")
    // Nothing reached the provider: the job's own retry may send it again.
    expect(isDeterministicJobError(err)).toBe(false)
    expect(mayHaveStartedProviderWork(err)).toBe(false)
    expect(userFacingMessage(err, "fallback")).toBe(PROVIDER_UNREACHABLE_MESSAGE)
  })

  it("answers with the provider's response once a re-send connects", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(refused).mockResolvedValueOnce(new Response('{"code":200}', { status: 200 }))
    const res = await providerFetch(call(), "http://provider.test/api/v1/jobs/createTask", { method: "POST", body: "{}" })
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it("does not re-send a body that can only be read once", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(refused)
    const stream = new ReadableStream({ start: (c) => c.close() })
    const err = await rejectionOf(providerFetch(call(), "http://provider.test/upload", { method: "POST", body: stream, duplex: "half" } as RequestInit))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(err).toBeInstanceOf(ProviderTransportError)
  })

  it("a dying worker hands a create back instead of re-sending it (nothing was sent)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const port = await closedPort()
    beginWorkerDrain()
    const err = await rejectionOf(providerFetch(call(), `http://127.0.0.1:${port}/x`, { method: "POST", body: "{}" }))
    expect(isDrainAbortError(err)).toBe(true)
  })
})

describe("a call that starts work and may have reached the provider is sent once", () => {
  it("a create whose connection dropped after the request is sent ONCE and is final for the job", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const err = await rejectionOf(providerFetch(call(), `${srv.base}/api/v1/jobs/createTask`, { method: "POST", body: "{}" }))
      expect(srv.requests()).toBe(1)
      expect(err).toBeInstanceOf(ProviderTransportError)
      const pte = err as ProviderTransportError
      expect(pte.neverDelivered).toBe(false)
      expect(pte.message).toBe(PROVIDER_SEND_DROPPED_MESSAGE)
      // The worker reads this mark (and the job's state) to end the job now.
      expect(mayHaveStartedProviderWork(err)).toBe(true)
      expect(isDeterministicJobError(err)).toBe(false)
      expect(runFailureClassOf(err)).toBe("in-provider")
      expect(userFacingMessage(err, "fallback")).toBe(PROVIDER_SEND_DROPPED_MESSAGE)
      // The vendor's words and the host never reach the message.
      expect(pte.message).not.toMatch(/fetch failed|127\.0\.0\.1|kie|other side closed/i)
    } finally {
      await srv.close()
    }
  })

  it("a create that timed out after it may have been sent is final too", async () => {
    const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError")
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.spyOn(globalThis, "fetch").mockRejectedValue(timeout)
    const err = await rejectionOf(providerFetch(call(), "http://provider.test/x", { method: "POST", body: "{}" }))
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect((err as ProviderTransportError).timedOut).toBe(true)
    expect(mayHaveStartedProviderWork(err)).toBe(true)
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("an answer cut while it arrives is typed and final (the task may exist)", async () => {
    const terminated = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })
    const res = new Response("{}")
    vi.spyOn(res, "text").mockRejectedValue(terminated)
    const err = await rejectionOf(readProviderAnswer({ provider: "kie", operation: "jobs.createTask" }, res))
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect(mayHaveStartedProviderWork(err)).toBe(true)
  })

  it("a read's answer cut while it arrives is a drop, not a send that may have started work", async () => {
    const terminated = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })
    const res = new Response("{}")
    vi.spyOn(res, "text").mockRejectedValue(terminated)
    const err = await rejectionOf(readProviderAnswer({ provider: "heygen", operation: "status" }, res, false))
    expect(err).toBeInstanceOf(ProviderTransportError)
    expect(mayHaveStartedProviderWork(err)).toBe(false)
  })

  it("a body read of an egress answer is typed by its send's own rule, on a real cut connection", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    // Answers with a declared length, sends part of the body, then closes the connection.
    const server = net.createServer((socket) => {
      socket.once("data", () => {
        socket.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{\"partial\":")
        setTimeout(() => socket.destroy(), 20)
      })
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const { port } = server.address() as AddressInfo
    try {
      const create = await providerFetch(call(), `http://127.0.0.1:${port}/create`, { method: "POST", body: "{}" })
      const createCut = await rejectionOf(readProviderBytes(create))
      expect(createCut).toBeInstanceOf(ProviderTransportError)
      expect(mayHaveStartedProviderWork(createCut)).toBe(true)

      const read = await providerFetch(call({ operation: "jobs.recordInfo" }), `http://127.0.0.1:${port}/status`, {})
      const readCut = await rejectionOf(readProviderJson(read))
      expect(readCut).toBeInstanceOf(ProviderTransportError)
      expect(mayHaveStartedProviderWork(readCut)).toBe(false)

      const malformed = await rejectionOf(readProviderJson(new Response("{not json")))
      expect(malformed).toBeInstanceOf(SyntaxError)
      await expect(readProviderJsonOrUndefined(new Response("{not json"))).resolves.toBeUndefined()

      // An answer that did not come through the egress, read with no origin, keeps its own error.
      const foreign = new Response("{}")
      const terminated = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })
      vi.spyOn(foreign, "arrayBuffer").mockRejectedValue(terminated)
      expect(await rejectionOf(readProviderBytes(foreign))).toBe(terminated)
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  })

  it("an SDK that retries a thrown error never sends the same create twice", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const sdkFetch = egressSdkFetch("replicate", { createsWork: () => true })
      const init: RequestInit = { method: "POST", body: "{}" }
      const first = await rejectionOf(sdkFetch(`${srv.base}/v1/predictions`, init))
      // The SDK's retry loop calls again with the same init.
      const second = await rejectionOf(sdkFetch(`${srv.base}/v1/predictions`, init))
      expect(srv.requests()).toBe(1)
      expect(second).toBe(first)
      expect(mayHaveStartedProviderWork(second)).toBe(true)
      // The SDK is handed no cause chain: no network code for its retry rule to find.
      expect((second as Error).cause).toBeUndefined()
    } finally {
      await srv.close()
    }
  })
})

describe("a read", () => {
  it("a status read that dropped is typed but never final", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const err = await rejectionOf(providerFetch(call({ operation: "jobs.recordInfo" }), `${srv.base}/api/v1/jobs/recordInfo?taskId=t`, {}))
      expect(srv.requests()).toBe(1)
      expect(err).toBeInstanceOf(ProviderTransportError)
      expect((err as ProviderTransportError).createsWork).toBe(false)
      expect((err as ProviderTransportError).message).toBe(PROVIDER_READ_DROPPED_MESSAGE)
      expect(isDeterministicJobError(err)).toBe(false)
      expect(mayHaveStartedProviderWork(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("the Veo 1080p request is a GET, so it is a read even though it carries a billing model", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const err = await rejectionOf(
        providerFetch(call({ operation: "veo.get1080p", modelKey: "veo3.1" }), `${srv.base}/api/v1/veo/get-1080p-video?taskId=t&index=0`, {}),
      )
      expect(mayHaveStartedProviderWork(err)).toBe(false)
      expect((err as ProviderTransportError).createsWork).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("a read's own timeout and a caller's abort reach the caller as themselves", async () => {
    const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError")
    const abort = new DOMException("This operation was aborted", "AbortError")
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(timeout).mockRejectedValueOnce(abort)
    expect(await rejectionOf(providerFetch(call({ operation: "jobs.recordInfo" }), "http://provider.test/x", {}))).toBe(timeout)
    expect(await rejectionOf(providerFetch(call(), "http://provider.test/x", { method: "POST", body: "{}" }))).toBe(abort)
  })

  it("an answer of any status is returned untouched", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(500)
      res.end("busy")
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const { port } = server.address() as AddressInfo
    try {
      const res = await providerFetch(call(), `http://127.0.0.1:${port}/x`, { method: "POST", body: "{}" })
      expect(res.status).toBe(500)
      await expect(res.text()).resolves.toBe("busy")
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  })
})

describe("the mark is read structurally", () => {
  it("finds a ProviderTransportError on a wrapper's cause chain; the wrapper's own sentence stands", () => {
    const pte = new ProviderTransportError({ provider: "kie", operation: "x" }, new TypeError("fetch failed"), { createsWork: true })
    const wrapped = new Error("Generation failed", { cause: pte })
    expect(isProviderTransportError(wrapped)).toBe(true)
    expect(mayHaveStartedProviderWork(wrapped)).toBe(true)
    expect(isDeterministicJobError(wrapped)).toBe(false)
    expect(userFacingMessage(wrapped, "fallback")).toBe("Generation failed")
  })

  it("a wrapper with no words of its own shows the network sentence", () => {
    const pte = new ProviderTransportError({ provider: "kie", operation: "x" }, new TypeError("fetch failed"), { createsWork: true })
    expect(userFacingMessage(new Error("fetch failed", { cause: pte }), "fallback")).toBe(PROVIDER_SEND_DROPPED_MESSAGE)
    expect(userFacingMessage(new Error("", { cause: pte }), "fallback")).toBe(PROVIDER_SEND_DROPPED_MESSAGE)
  })
})

describe("finality follows paid work, not the method", () => {
  it("a POST that says it starts nothing paid keeps its retries when it drops", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const err = await rejectionOf(
        providerFetch(call({ provider: "nodaro", operation: "nodaro.upload", startsPaidWork: false }), `${srv.base}/v1/upload`, { method: "POST", body: "x" }),
      )
      expect(err).toBeInstanceOf(ProviderTransportError)
      expect((err as ProviderTransportError).createsWork).toBe(false)
      expect(mayHaveStartedProviderWork(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("a DELETE starts nothing: it is never marked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const err = await rejectionOf(providerFetch(call({ operation: "voices.delete" }), `${srv.base}/v1/voices/v`, { method: "DELETE" }))
      expect(mayHaveStartedProviderWork(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("an SDK's call outside its paid-work rule keeps the cause chain the SDK retries on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const sdkFetch = egressSdkFetch("replicate", { startsPaidWork: (method, url) => method === "POST" && url.endsWith("/v1/predictions") })
      const init: RequestInit = { method: "POST", body: "{}" }
      const first = await rejectionOf(sdkFetch(`${srv.base}/v1/predictions/p/cancel`, init))
      expect(mayHaveStartedProviderWork(first)).toBe(false)
      expect((first as Error).cause).toBeDefined()
      // Sent again with the same init: a cancel is not answered from the first failure.
      await rejectionOf(sdkFetch(`${srv.base}/v1/predictions/p/cancel`, init))
      expect(srv.requests()).toBe(2)
    } finally {
      await srv.close()
    }
  })
})

/** Accepts each connection and never answers it. */
async function neverAnswers(): Promise<{ base: string; close: () => Promise<void> }> {
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on("error", () => undefined)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => {
      for (const s of sockets) s.destroy()
      return new Promise<void>((r) => server.close(() => r()))
    },
  }
}

describe("our own time limits", () => {
  it("a create past its providerDeadline is a timeout that may have started work, not a cancellation", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await neverAnswers()
    try {
      const deadline = providerDeadline(150)
      const err = await rejectionOf(providerFetch(call(), `${srv.base}/x`, { method: "POST", body: "{}", signal: deadline.signal }))
      expect(deadline.timedOut()).toBe(true)
      expect(err).toBeInstanceOf(ProviderTransportError)
      expect((err as ProviderTransportError).timedOut).toBe(true)
      expect(mayHaveStartedProviderWork(err)).toBe(true)
    } finally {
      await srv.close()
    }
  })

  it("AbortSignal.timeout gives the same answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const srv = await neverAnswers()
    try {
      const err = await rejectionOf(providerFetch(call(), `${srv.base}/x`, { method: "POST", body: "{}", signal: AbortSignal.timeout(150) }))
      expect((err as ProviderTransportError).timedOut).toBe(true)
      expect(mayHaveStartedProviderWork(err)).toBe(true)
    } finally {
      await srv.close()
    }
  })

  it("a caller's own cancellation through the deadline's outer signal reaches the caller as itself", async () => {
    const srv = await neverAnswers()
    try {
      const caller = new AbortController()
      const deadline = providerDeadline(60_000, caller.signal)
      const pending = rejectionOf(providerFetch(call(), `${srv.base}/x`, { method: "POST", body: "{}", signal: deadline.signal }))
      setTimeout(() => caller.abort(), 50)
      const err = await pending
      deadline.clear()
      expect(deadline.timedOut()).toBe(false)
      expect(err).not.toBeInstanceOf(ProviderTransportError)
      expect((err as Error).name).toBe("AbortError")
      expect(mayHaveStartedProviderWork(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("a bare controller.abort() is a cancellation: never typed as a timeout", async () => {
    const srv = await neverAnswers()
    try {
      const controller = new AbortController()
      const pending = rejectionOf(providerFetch(call(), `${srv.base}/x`, { method: "POST", body: "{}", signal: controller.signal }))
      setTimeout(() => controller.abort(), 50)
      const err = await pending
      expect(err).not.toBeInstanceOf(ProviderTransportError)
      expect((err as Error).name).toBe("AbortError")
    } finally {
      await srv.close()
    }
  })

  it("a request that never connected is not re-sent past what its time limit leaves room for", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const port = await closedPort()
    const deadline = providerDeadline(5_000)
    const err = await rejectionOf(providerFetch(call(), `http://127.0.0.1:${port}/x`, { method: "POST", body: "{}", signal: deadline.signal }))
    deadline.clear()
    // One connect, no re-send that the limit could cut in the middle.
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect((err as ProviderTransportError).neverDelivered).toBe(true)
    expect((err as ProviderTransportError).timedOut).toBe(false)
    expect(mayHaveStartedProviderWork(err)).toBe(false)
  })

  it("with room left, a request that never connected is still re-sent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const port = await closedPort()
    const deadline = providerDeadline(60_000)
    const err = await rejectionOf(providerFetch(call(), `http://127.0.0.1:${port}/x`, { method: "POST", body: "{}", signal: deadline.signal }))
    deadline.clear()
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect((err as ProviderTransportError).neverDelivered).toBe(true)
  })
})
