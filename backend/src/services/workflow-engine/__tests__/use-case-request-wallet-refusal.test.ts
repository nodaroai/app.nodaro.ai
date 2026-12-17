import { describe, it, expect, vi, beforeEach } from "vitest"
import type { OrchestratorContext } from "../types.js"

/**
 * A use-case node's route refused by a deployment's external wallet: the
 * thrown error keeps the route's code, and beside it the wallet's reason and
 * offer, which the worker copies into the node state. A refusal without them
 * is thrown exactly as before.
 */
const h = vi.hoisted(() => ({ loopbackFetch: vi.fn() }))
vi.mock("../loopback-fetch.js", () => ({ loopbackFetch: h.loopbackFetch }))

const { askRoute } = await import("../use-case-request.js")

const ctx = { userId: "u1", executionId: "exec-1", billingContext: { payer: "personal" } } as unknown as OrchestratorContext
const request = { path: "/v1/tighten-episode", label: "Tighten Episode", body: { mode: "run" } }
const MESSAGE = "The shared wallet could not authorize this generation."

function answer(status: number, body: unknown) {
  h.loopbackFetch.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body })
}

beforeEach(() => vi.clearAllMocks())

describe("askRoute — a deployment wallet's decline", () => {
  it("throws the route's code with the wallet's reason and offer", async () => {
    answer(402, { error: { code: "external_wallet_denied", message: MESSAGE, reason: "insufficient_funds", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } })
    const err = (await askRoute(request, "key-1", ctx).catch((e: unknown) => e)) as Error & { errorCode?: string; walletRefusal?: unknown }
    expect(err.message).toBe(MESSAGE)
    expect(err.errorCode).toBe("external_wallet_denied")
    expect(err.walletRefusal).toEqual({ reason: "insufficient_funds", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" })
  })

  it("keeps only what the shared rules keep", async () => {
    answer(402, { error: { code: "external_wallet_denied", message: MESSAGE, reason: "not_in_plan", offer: "upgrade", actionUrl: "javascript:alert(1)" } })
    const err = (await askRoute(request, "key-2", ctx).catch((e: unknown) => e)) as Error & { walletRefusal?: unknown }
    expect(err.walletRefusal).toEqual({ reason: "not_in_plan" })
  })

  it("a decline without them, or another code's fields, is thrown as before", async () => {
    answer(402, { error: { code: "external_wallet_denied", message: MESSAGE } })
    const plain = (await askRoute(request, "key-3", ctx).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(plain.errorCode).toBe("external_wallet_denied")
    expect("walletRefusal" in plain).toBe(false)
    answer(402, { error: { code: "insufficient_credits", message: "Insufficient credits", reason: "daily_cap" } })
    const other = (await askRoute(request, "key-4", ctx).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(other.errorCode).toBe("insufficient_credits")
    expect("walletRefusal" in other).toBe(false)
  })
})
