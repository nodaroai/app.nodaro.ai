/**
 * The shared network-failure classifier, held to what Node's fetch (undici)
 * really throws: each case below makes the failure happen on a real socket
 * rather than building the error by hand, so a change in undici's shapes fails
 * here first.
 */
import { describe, expect, it } from "vitest"
import http from "node:http"
import net from "node:net"
import type { AddressInfo } from "node:net"
import {
  NETWORK_FAILURE_MESSAGE,
  NETWORK_TIMEOUT_MESSAGE,
  describeFetchError,
  isFetchFailure,
  isFetchRejection,
  isNeverDeliveredTransportError,
  isTimeoutError,
  isTransportError,
  readableFailureText,
  transportCodeOf,
} from "../network-errors.js"

/** A port nothing listens on: bound once, then closed. */
async function closedPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((r) => server.close(() => r()))
  return port
}

/** A server that reads the request, then drops the connection without answering. */
async function dropAfterRequest(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = net.createServer((socket) => {
    socket.once("data", () => socket.destroy())
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) }
}

/** A server that sends the headers and part of a body, then drops the connection. */
async function cutMidBody(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json", "content-length": "1000" })
    res.write('{"partial":')
    setTimeout(() => res.socket?.destroy(), 20)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) }
}

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p
  } catch (err) {
    return err
  }
  throw new Error("expected a rejection")
}

describe("a request that never left (no connection made)", () => {
  it("connection refused at an address is never delivered", async () => {
    const port = await closedPort()
    const err = await rejectionOf(fetch(`http://127.0.0.1:${port}/x`, { method: "POST", body: "{}" }))
    expect(isFetchRejection(err)).toBe(true)
    expect(isTransportError(err)).toBe(true)
    expect(isFetchFailure(err)).toBe(true)
    expect(isNeverDeliveredTransportError(err)).toBe(true)
    expect(transportCodeOf(err)).toBe("ECONNREFUSED")
    expect(describeFetchError(err)).toMatch(/^fetch failed \(ECONNREFUSED/)
  })

  it("connection refused at a host name (every address tried, an AggregateError when there are several) is never delivered", async () => {
    const port = await closedPort()
    const err = await rejectionOf(fetch(`http://localhost:${port}/x`, { method: "POST", body: "{}" }))
    expect(isTransportError(err)).toBe(true)
    expect(isNeverDeliveredTransportError(err)).toBe(true)
    expect(transportCodeOf(err)).toBe("ECONNREFUSED")
  })

  it("a name that does not resolve (a getaddrinfo failure) is never delivered", () => {
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.example.invalid"), { code: "ENOTFOUND", syscall: "getaddrinfo" })
    const err = Object.assign(new TypeError("fetch failed"), { cause })
    expect(isNeverDeliveredTransportError(err)).toBe(true)
  })

  it("a connect that timed out is never delivered, whatever its code", () => {
    const cause = Object.assign(new Error("connect ETIMEDOUT 10.0.0.1:443"), { code: "ETIMEDOUT", syscall: "connect" })
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause }))).toBe(true)
  })

  it("an AggregateError is never delivered only when every address it tried was", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED ::1:80"), { code: "ECONNREFUSED" })
    const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" })
    const allRefused = Object.assign(new AggregateError([refused, refused]), { code: "ECONNREFUSED" })
    const oneReset = Object.assign(new AggregateError([refused, reset]), { code: "ECONNREFUSED" })
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause: allRefused }))).toBe(true)
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause: oneReset }))).toBe(false)
  })
})

describe("a route lost, a TLS handshake: the phase decides", () => {
  it.each(["EHOSTUNREACH", "ENETUNREACH", "ENETDOWN"])("%s on the connect is never delivered", (code) => {
    const cause = Object.assign(new Error(`connect ${code} 10.0.0.1:443`), { code, syscall: "connect" })
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause }))).toBe(true)
  })

  it.each(["EHOSTUNREACH", "ENETUNREACH", "ENETDOWN"])("%s on a read or a write of an open connection may have been delivered", (code) => {
    for (const syscall of ["read", "write", undefined]) {
      const cause = Object.assign(new Error(`${syscall ?? ""} ${code}`), { code, ...(syscall ? { syscall } : {}) })
      const err = Object.assign(new TypeError("fetch failed"), { cause })
      expect(isTransportError(err)).toBe(true)
      expect(isNeverDeliveredTransportError(err)).toBe(false)
    }
  })

  it("a TLS socket closed before its handshake finished is never delivered (a real socket)", async () => {
    // Reads the client's hello, then drops: the request is never written.
    const server = net.createServer((socket) => socket.once("data", () => socket.destroy()))
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const { port } = server.address() as AddressInfo
    try {
      const err = await rejectionOf(fetch(`https://127.0.0.1:${port}/x`, { method: "POST", body: "{}" }))
      expect(transportCodeOf(err)).toBe("ECONNRESET")
      expect(isNeverDeliveredTransportError(err)).toBe(true)
    } finally {
      await new Promise<void>((r) => server.close(() => r()))
    }
  })

  it("a certificate refused in the handshake is never delivered", () => {
    const cause = Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" })
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause }))).toBe(true)
  })

  it("a reset on an open connection — a stale keep-alive socket included — may have been delivered", () => {
    const cause = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" })
    expect(isNeverDeliveredTransportError(Object.assign(new TypeError("fetch failed"), { cause }))).toBe(false)
  })
})

describe("a request that may have reached the far end", () => {
  it("a connection dropped after the request was read is a network failure, NOT never-delivered", async () => {
    const srv = await dropAfterRequest()
    try {
      const err = await rejectionOf(fetch(`${srv.base}/x`, { method: "POST", body: "{}" }))
      expect(isFetchRejection(err)).toBe(true)
      expect(isTransportError(err)).toBe(true)
      expect(isNeverDeliveredTransportError(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it("a body cut after the answer started is undici's `terminated`: a network failure that was delivered", async () => {
    const srv = await cutMidBody()
    try {
      const res = await fetch(`${srv.base}/x`)
      const err = await rejectionOf(res.text())
      expect(isFetchRejection(err)).toBe(false)
      expect(isFetchFailure(err)).toBe(true)
      expect(isTransportError(err)).toBe(true)
      expect(isNeverDeliveredTransportError(err)).toBe(false)
    } finally {
      await srv.close()
    }
  })

  it.each(["UND_ERR_SOCKET", "ECONNRESET", "UND_ERR_HEADERS_TIMEOUT", "EPIPE"])("%s is a network failure that may have been delivered", (code) => {
    const err = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code }) })
    expect(isTransportError(err)).toBe(true)
    expect(isNeverDeliveredTransportError(err)).toBe(false)
  })
})

describe("what is not a network failure", () => {
  it("an answer, a caller's abort and a request's own timeout are not network failures", async () => {
    expect(isTransportError(new Error("createTask failed: 422 - bad input"))).toBe(false)
    const abort = new DOMException("This operation was aborted", "AbortError")
    expect(isTransportError(abort)).toBe(false)
    // A server that takes the request and never answers: the request's own timeout ends it.
    const silent = net.createServer(() => undefined)
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r))
    const { port } = silent.address() as AddressInfo
    try {
      const timeout = await rejectionOf(fetch(`http://127.0.0.1:${port}/x`, { signal: AbortSignal.timeout(50) }))
      expect(isTimeoutError(timeout)).toBe(true)
      expect(isTransportError(timeout)).toBe(false)
      expect(isTimeoutError(abort)).toBe(false)
    } finally {
      silent.close()
      await new Promise<void>((r) => setTimeout(r, 10))
    }
  })

  it("isFetchFailure reads only fetch's own shapes, never a message that mentions the network", () => {
    expect(isFetchFailure(new Error("Suno task failed: network error"))).toBe(false)
    expect(isFetchFailure(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))).toBe(false)
    expect(isFetchFailure(new TypeError("fetch failed"))).toBe(true)
    expect(isFetchFailure(new Error("wrapped", { cause: new TypeError("terminated") }))).toBe(true)
  })
})

describe("readableFailureText — raw network words never reach a person", () => {
  it.each([
    "fetch failed",
    "TypeError: fetch failed",
    "terminated",
    "Upload failed: terminated",
    "read ECONNRESET",
    "connect ECONNREFUSED 127.0.0.1:443",
    "getaddrinfo ENOTFOUND api.kie.ai",
    "other side closed",
    "socket hang up",
    "UND_ERR_SOCKET",
    "fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)",
    "fetch failed (other side closed)",
    "[sound-generation] request failed: fetch failed",
    "request to https://api.example failed, reason: socket hang up",
    "Suno task failed: network error.",
  ])("%s reads as a sentence", (raw) => {
    expect(readableFailureText(raw)).toBe(NETWORK_FAILURE_MESSAGE)
  })

  it("a timeout's own words read as the timeout sentence", () => {
    expect(readableFailureText("The operation was aborted due to timeout")).toBe(NETWORK_TIMEOUT_MESSAGE)
  })

  it("any other text is left as it is", () => {
    for (const text of [
      "Your prompt was refused by the model's safety filter.",
      "Determined",
      "write EPIPE",
      "Generation failed: 500",
      // Our own sentences that use the same words for something else.
      "Gemini media fetch failed (404) for image: https://cdn.example/a.png",
      "RSS fetch failed: HTTP 503",
      "copyToTemplatePreview: source fetch failed (404)",
      "result fetch failed",
      "Instagram publish: network error (boom). The post was NOT published — retrying is safe.",
      "[524] generate task timeout.",
      "Download timeout: no answer within 120 s",
      "The render was terminated by the operator and will not resume",
    ]) {
      expect(readableFailureText(text)).toBe(text)
    }
  })
})
