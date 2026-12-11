// @test-reads-none the failure writer and the serializer it pins are called in memory, over a local socket
/**
 * A provider network failure never tells a job's owner where the provider is
 * (decided 2026-12-10). `jobs.error_detail` and `jobs.error_message` are both
 * returned to the owner (routes/jobs.ts `PUBLIC_JOB_KEYS`), while the failure
 * itself carries the provider, the call, the address and the codes of its
 * cause chain (`ProviderTransportError.transportDetails`). Pinned here, on a
 * real dropped connection: the worker's failure write — the message it shows
 * (`userFacingMessage`), the detail it stores (`providerDetailOf`) and the
 * failure writer's backstop for raw words (`markJobFailed`) — read through the
 * public job serializer, names no host, address, port, provider or code.
 */
import net from "node:net"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vitest"

const { updateMock, fromMock } = vi.hoisted(() => {
  const selectMock = vi.fn(async () => ({ data: [{ id: "job-1", user_id: "u1" }], error: null }))
  const inMock = vi.fn(() => ({ select: selectMock }))
  const eqMock = vi.fn(() => ({ in: inMock }))
  const updateMock = vi.fn((_row: Record<string, unknown>) => ({ eq: eqMock }))
  const fromMock = vi.fn(() => ({ update: updateMock }))
  return { updateMock, fromMock }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: fromMock } }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: {}, tryRemoveFromQueue: vi.fn(), redis: {} }))
vi.mock("@/lib/concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => undefined) }))

const { providerFetch, sendFailureDetailOf } = await import("../providers/egress.js").then(async (egress) => ({
  ...egress,
  sendFailureDetailOf: (await import("../providers/transport-error.js")).sendFailureDetailOf,
}))
const { readProviderBytes } = await import("../providers/transport-error.js")
const { userFacingMessage } = await import("../lib/user-facing-error.js")
const { providerDetailOf } = await import("../lib/provider-error-detail.js")
const { markJobFailed } = await import("../lib/job-failure.js")
const { sanitizeJobForPublic } = await import("../routes/jobs.js")

/** Reads the request, then drops the connection: the request may have reached the far end. */
async function dropsEveryRequest(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer((socket) => socket.once("data", () => socket.destroy()))
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const { port } = server.address() as AddressInfo
  return { port, close: () => new Promise<void>((r) => server.close(() => r())) }
}

/** What the worker writes for `err`, as the owner reads it back. */
async function publicFailureOf(err: unknown): Promise<string> {
  updateMock.mockClear()
  await markJobFailed("job-1", {
    error_message: userFacingMessage(err, err instanceof Error ? err.message : String(err)),
    error_detail: providerDetailOf(err),
  })
  const written = updateMock.mock.calls[0]![0]
  const row = { id: "job-1", status: "failed", progress: 0, user_id: "u1", job_type: "text-to-audio", input_data: {}, output_data: null, created_at: "2026-12-10T10:00:00Z", ...written }
  return JSON.stringify(sanitizeJobForPublic(row as never, false))
}

describe("a provider network failure, as the job's owner reads it", () => {
  it("names no host, address, port, provider or code — the bare failure, a wrapper's detail, the raw words", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const srv = await dropsEveryRequest()
    try {
      const failure = await providerFetch(
        { provider: "acmevendor", operation: "acme.createTask", modelKey: null, body: {}, dimensions: {} },
        `http://127.0.0.1:${srv.port}/v1/create`,
        { method: "POST", body: "{}" },
      ).then(
        () => {
          throw new Error("expected a failure")
        },
        (e: unknown) => e,
      )
      // The operator's detail does carry them: that is what must stay server-side.
      expect((failure as { transportDetails: string }).transportDetails).toMatch(/acmevendor/)

      const wrapped = Object.assign(new Error("Sound effect generation failed.", { cause: failure }), {
        internalDetails: `[sound-generation] request failed: ${sendFailureDetailOf(failure)}`,
      })
      const raw = Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error(`connect ECONNREFUSED 127.0.0.1:${srv.port}`), { code: "ECONNREFUSED", syscall: "connect", address: "127.0.0.1", port: srv.port }),
      })

      // A body cut while it arrives (an answered create whose audio never came whole).
      const cutAnswer = new Response("partial")
      vi.spyOn(cutAnswer, "arrayBuffer").mockRejectedValue(
        Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error(`other side closed - local: 127.0.0.1:${srv.port}`), { code: "UND_ERR_SOCKET" }) }),
      )
      const cut = await readProviderBytes(cutAnswer, { call: { provider: "acmevendor", operation: "acme.createTask" }, createsWork: true }).then(
        () => {
          throw new Error("expected a failure")
        },
        (e: unknown) => e,
      )
      const cutWrapped = Object.assign(new Error("Sound effect generation failed.", { cause: cut }), {
        internalDetails: `[sound-generation] answer cut: ${sendFailureDetailOf(cut)}`,
      })

      for (const err of [failure, wrapped, raw, cut, cutWrapped]) {
        const out = await publicFailureOf(err)
        expect(out).toContain('"status":"failed"')
        for (const secret of ["127.0.0.1", String(srv.port), "acmevendor", "acme.createTask", "ECONN", "UND_ERR", "other side closed", "fetch failed"]) {
          expect(out, `${secret} reached the owner`).not.toContain(secret)
        }
      }
    } finally {
      await srv.close()
    }
  })
})
