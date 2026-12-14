/**
 * `markJobFailed` is THE way anything marks a job failed (spec
 * 2026-09-03-job-policy-hook-design §9, D10/D11).
 *
 * What these cases protect:
 *  - the returned boolean IS the refund gate. Every migrated writer refunds
 *    only when WE flipped the row; a helper that returned `true` on a 0-row CAS
 *    would refund a job another writer already settled.
 *  - `pending_review` is NOT in the default CAS set: no sweep may fail a job a
 *    human is reviewing. The reject path is the one caller that says so, with
 *    an explicit `from`.
 *  - the 500-char slice moves here so it cannot be forgotten (reconcile/kie.ts
 *    used to do it by hand).
 */
import { LLM_BILLING_LEDGER_COLUMN } from "../llm-metered-schema-probe.js"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { selectMock, inMock, eqMock, updateMock, fromMock, readInputMock } = vi.hoisted(() => {
  const selectMock = vi.fn<(...a: unknown[]) => unknown>().mockResolvedValue({ data: [{ id: "j1" }], error: null })
  const inMock = vi.fn<(...a: unknown[]) => unknown>(() => ({ select: selectMock }))
  const eqMock = vi.fn<(...a: unknown[]) => unknown>(() => ({ in: inMock }))
  const updateMock = vi.fn<(a: Record<string, unknown>) => unknown>(() => ({ eq: eqMock }))
  // The read of the job's request (`select("input_data").eq("id", …).maybeSingle()`), made only when the text names a link that is not ours.
  const readInputMock = vi.fn<(...a: unknown[]) => unknown>().mockResolvedValue({ data: { input_data: {} }, error: null })
  const fromMock = vi.fn<(...a: unknown[]) => unknown>(() => ({
    update: updateMock,
    select: () => ({ eq: () => ({ maybeSingle: readInputMock }) }),
  }))
  return { selectMock, inMock, eqMock, updateMock, fromMock, readInputMock }
})

vi.mock("../supabase.js", () => ({ supabase: { from: fromMock } }))
// Concurrency lanes: a failed job leaves its line (its own behaviour: concurrency-lanes/__tests__/withdraw.test.ts).
const lanes = vi.hoisted(() => ({ withdrawFromLane: vi.fn(async (_jobId: string) => {}) }))
vi.mock("../concurrency-lanes/withdraw.js", () => lanes)

import { markJobFailed, markJobFailedDetailed, FAILABLE_STATUSES } from "../job-failure.js"
import { PROGRAM_FAILURE_MESSAGE } from "../network-errors.js"
import { adminOnlyDetail, isAdminOnlyDetail } from "../admin-only-detail.js"
import { redactProviderDetail } from "../provider-error-detail.js"

describe("markJobFailed", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1" }], error: null })
    readInputMock.mockResolvedValue({ data: { input_data: {} }, error: null })
  })

  it("writes the terminal shape and CASes on the live statuses", async () => {
    const ok = await markJobFailed("j1", { error_message: "boom" })
    expect(ok).toBe(true)
    expect(fromMock).toHaveBeenCalledWith("jobs")
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.status).toBe("failed")
    expect(arg.error_message).toBe("boom")
    expect(typeof arg.completed_at).toBe("string")
    expect(eqMock).toHaveBeenCalledWith("id", "j1")
    expect(inMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
  })

  it("never fails a job that is parked for review by default", () => {
    expect(FAILABLE_STATUSES).not.toContain("pending_review")
    // and the widening that comes with consolidation is deliberate (D11/Q14):
    expect(FAILABLE_STATUSES).toContain("queued")
  })

  it("honours an explicit `from` — the reject path's only lever", async () => {
    await markJobFailed("j2", { error_message: "rejected", from: ["pending_review"] })
    expect(inMock).toHaveBeenCalledWith("status", ["pending_review"])
  })

  it("markJobFailedDetailed tells a DB ERROR apart from a 0-row CAS", async () => {
    // The boolean collapses the two, and the result gate's block arm then files
    // a `policy-decision-lost-race` report for a statement timeout — a race an
    // operator would chase that never happened (F-review H2).
    selectMock.mockResolvedValueOnce({ data: [{ id: "j9" }], error: null })
    expect(await markJobFailedDetailed("j9", { error_message: "x" })).toBe("flipped")
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    expect(await markJobFailedDetailed("j9", { error_message: "x" })).toBe("missed")
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "canceling statement due to statement timeout" } })
    expect(await markJobFailedDetailed("j9", { error_message: "x" })).toBe("error")
  })

  it("markJobFailed stays the boolean wrapper its 16 callers read as the refund gate", async () => {
    selectMock.mockResolvedValueOnce({ data: [{ id: "j9" }], error: null })
    expect(await markJobFailed("j9", { error_message: "x" })).toBe(true)
    // Both non-flipped outcomes answer false: no caller may refund on either.
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    expect(await markJobFailed("j9", { error_message: "x" })).toBe(false)
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "nope" } })
    expect(await markJobFailed("j9", { error_message: "x" })).toBe(false)
  })

  it("returns false when the CAS matched no row (another writer won)", async () => {
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    expect(await markJobFailed("j3", { error_message: "x" })).toBe(false)
  })

  it("returns false (never throws) on a DB error", async () => {
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "nope" } })
    expect(await markJobFailed("j4", { error_message: "x" })).toBe(false)
  })

  it("pins the flip to the call stamp and finalize claim the caller read, when it gives them (null: none)", async () => {
    const pins = (): { calls: Array<[string, string, unknown]>; chain: Record<string, unknown> } => {
      const calls: Array<[string, string, unknown]> = []
      const chain: Record<string, unknown> = {
        eq: (c: string, v: unknown) => { calls.push(["eq", c, v]); return chain },
        is: (c: string, v: unknown) => { calls.push(["is", c, v]); return chain },
        select: selectMock,
      }
      return { calls, chain }
    }
    const a = pins()
    inMock.mockImplementationOnce(() => a.chain)
    await markJobFailed("j10", { error_message: "x", whileTaskIdIs: "t1", whileStampsAre: { providerCallStartedAt: "2026-12-10T10:00:00.000Z", finalizeClaimedAt: null } })
    expect(a.calls).toEqual([["eq", "provider_task_id", "t1"], ["eq", "provider_call_started_at", "2026-12-10T10:00:00.000Z"], ["is", "finalize_claimed_at", null]])

    const b = pins()
    inMock.mockImplementationOnce(() => b.chain)
    await markJobFailed("j11", { error_message: "x", whileStampsAre: { providerCallStartedAt: null, finalizeClaimedAt: "2026-12-10T09:00:00.000Z" } })
    expect(b.calls).toEqual([["is", "provider_call_started_at", null], ["eq", "finalize_claimed_at", "2026-12-10T09:00:00.000Z"]])
  })

  it("pins the flip to a row that records no billed call, when asked (the complement of what the metered sweep reads as billed)", async () => {
    const calls: Array<[string, string]> = []
    const chain: Record<string, unknown> = {
      eq: () => chain,
      is: () => chain,
      or: (expr: string) => { calls.push(["or", expr]); return chain },
      select: selectMock,
    }
    inMock.mockImplementationOnce(() => chain)
    await markJobFailed("j12", { error_message: "x", whileNothingBilled: true })
    // One or-filter (nested ands), the form other queries already send — never two on one query.
    expect(calls).toEqual([["or", `and(provider_cost.is.null,${LLM_BILLING_LEDGER_COLUMN}.is.null),and(provider_cost.is.null,${LLM_BILLING_LEDGER_COLUMN}->>calls.is.null),and(provider_cost.is.null,${LLM_BILLING_LEDGER_COLUMN}->>calls.eq.0),and(provider_cost.lte.0,${LLM_BILLING_LEDGER_COLUMN}.is.null),and(provider_cost.lte.0,${LLM_BILLING_LEDGER_COLUMN}->>calls.is.null),and(provider_cost.lte.0,${LLM_BILLING_LEDGER_COLUMN}->>calls.eq.0)`]])
    // Without it, no such filter.
    const plain: string[] = []
    const chain2: Record<string, unknown> = { eq: () => chain2, is: () => chain2, or: (e: string) => { plain.push(e); return chain2 }, select: selectMock }
    inMock.mockImplementationOnce(() => chain2)
    await markJobFailed("j13", { error_message: "x" })
    expect(plain).toEqual([])
  })

  it("slices error_message to 500 chars", async () => {
    await markJobFailed("j5", { error_message: "a".repeat(900) })
    expect(String(updateMock.mock.calls[0]![0].error_message)).toHaveLength(500)
  })

  // Decided 2026-12-10: the owner reads the failure's text, and a download
  // error names the provider's or the route's own (often signed) link.
  describe("a link that is not this install's own", () => {
    const SIGNED = "https://files.route.example.com/d/3df86be0?expires=1799505199&key_id=k1&sig=abc"
    beforeEach(() => {
      vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
      vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
    })
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it("is replaced in error_message and error_detail; the words and our own links stay", async () => {
      await markJobFailed("j7", {
        error_message: `Failed to download: ${SIGNED} (403)`,
        error_detail: `upstream said: see ${SIGNED}. Our copy https://cdn.example.com/videos/a.mp4 is fine.`,
      })
      const arg = updateMock.mock.calls[0]![0]
      expect(arg.error_message).toBe("Failed to download: [link] (403)")
      expect(arg.error_detail).toBe("upstream said: see [link]. Our copy https://cdn.example.com/videos/a.mp4 is fine.")
      expect(JSON.stringify(arg)).not.toContain("route.example.com")
    })

    it("is replaced before the 500-character cut (a cut link is never left half-shown)", async () => {
      await markJobFailed("j8", { error_message: `${"a".repeat(480)} ${SIGNED}` })
      const msg = String(updateMock.mock.calls[0]![0].error_message)
      expect(msg).toBe(`${"a".repeat(480)} [link]`)
    })

    it("a page on this install's own site stays (a top-up or docs link a message points to)", async () => {
      vi.stubEnv("PUBLIC_URL", "https://app.example.com")
      await markJobFailed("j10", { error_message: "Not enough credits: top up at https://app.example.com/billing." })
      expect(updateMock.mock.calls[0]![0].error_message).toBe("Not enough credits: top up at https://app.example.com/billing.")
    })

    it("text with no link is written exactly as given, and the job's request is not read", async () => {
      await markJobFailed("j9", { error_message: "The provider refused the prompt.", error_detail: null })
      const arg = updateMock.mock.calls[0]![0]
      expect(arg.error_message).toBe("The provider refused the prompt.")
      expect(arg.error_detail).toBeNull()
      expect(readInputMock).not.toHaveBeenCalled()
    })

    // Decided 2026-12-11: the owner can tell which of their inputs failed.
    describe("a link the job's own request carried", () => {
      const INPUT = "https://files.example.org/me/clip.mp4?token=t0p&exp=1"
      const INPUT_SHOWN = "https://files.example.org/me/clip.mp4"

      it("stays readable, without its query", async () => {
        readInputMock.mockResolvedValueOnce({ data: { input_data: { videoUrl: INPUT } }, error: null })
        await markJobFailed("j11", { error_message: `Failed to download: ${INPUT} (403)`, error_detail: `GET ${INPUT} returned 403` })
        const arg = updateMock.mock.calls[0]![0]
        expect(arg.error_message).toBe(`Failed to download: ${INPUT_SHOWN} (403)`)
        expect(arg.error_detail).toBe(`GET ${INPUT_SHOWN} returned 403`)
        expect(JSON.stringify(arg)).not.toContain("t0p")
      })

      it("is found by its host and path when the text already names it without its query", async () => {
        readInputMock.mockResolvedValueOnce({ data: { input_data: { refs: [{ url: INPUT }] } }, error: null })
        await markJobFailed("j12", { error_message: `Failed to download: ${INPUT_SHOWN} (404)` })
        expect(updateMock.mock.calls[0]![0].error_message).toBe(`Failed to download: ${INPUT_SHOWN} (404)`)
      })

      it("beside another service's link in one message: the input is shown, the other replaced", async () => {
        readInputMock.mockResolvedValueOnce({ data: { input_data: { videoUrl: INPUT } }, error: null })
        await markJobFailed("j13", { error_message: `Could not join ${INPUT} with ${SIGNED}.` })
        expect(updateMock.mock.calls[0]![0].error_message).toBe(`Could not join ${INPUT_SHOWN} with [link].`)
      })

      it("only outside a `__` key: a link the platform noted on the job is not the person's", async () => {
        readInputMock.mockResolvedValueOnce({ data: { input_data: { __videoRoute: { resultUrl: SIGNED } } }, error: null })
        await markJobFailed("j14", { error_message: `Failed to download: ${SIGNED} (403)` })
        expect(updateMock.mock.calls[0]![0].error_message).toBe("Failed to download: [link] (403)")
      })

      it("is cut at 500 characters after it is shortened", async () => {
        readInputMock.mockResolvedValueOnce({ data: { input_data: { videoUrl: INPUT } }, error: null })
        const head = "a".repeat(470)
        await markJobFailed("j15", { error_message: `${head} ${INPUT} ${SIGNED}` })
        const msg = String(updateMock.mock.calls[0]![0].error_message)
        expect(msg).toBe(`${head} ${INPUT_SHOWN} [link]`.slice(0, 500))
        expect(msg).toHaveLength(500)
        expect(msg).not.toContain("t0p")
      })

      it("a request that cannot be read withholds every such link", async () => {
        readInputMock.mockRejectedValueOnce(new Error("connection reset"))
        const ok = await markJobFailed("j16", { error_message: `Failed to download: ${INPUT} (403)` })
        expect(ok).toBe(true)
        expect(updateMock.mock.calls[0]![0].error_message).toBe("Failed to download: [link] (403)")
      })
    })
  })

  it("writes error_detail when given (null included — the honest answer)", async () => {
    await markJobFailed("j6", { error_message: "x", error_detail: null })
    expect(updateMock.mock.calls[0]![0]).toHaveProperty("error_detail", null)
  })

  it("omits error_detail entirely when the caller did not pass one", async () => {
    await markJobFailed("j7", { error_message: "x" })
    expect(updateMock.mock.calls[0]![0]).not.toHaveProperty("error_detail")
  })

  it("carries the error_hint and the caller's extra columns onto the failed row", async () => {
    await markJobFailed("j8", {
      error_message: "blocked",
      error_hint: { kind: "policy-block", policyId: "p", reason: "no", hookPoint: "result" },
      extra: { provider: "kie", provider_cost: 0.4 },
      reconcile_attempts: 3,
      reconcile_last_error: "reconcile_no_recovery",
    })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_hint).toEqual({ kind: "policy-block", policyId: "p", reason: "no", hookPoint: "result" })
    expect(arg.provider).toBe("kie")
    expect(arg.provider_cost).toBe(0.4)
    expect(arg.reconcile_attempts).toBe(3)
    expect(arg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  // Concurrency lanes: a job that fails while it waits (the queue timeout, a
  // sweep, a refused admission) must leave its line, or it blocks the head.
  it("a failed write withdraws the waiter — only when this write flipped the row", async () => {
    selectMock.mockResolvedValueOnce({ data: [{ id: "j-wait" }], error: null })
    expect(await markJobFailed("j-wait", { error_message: "Waited too long" })).toBe(true)
    await vi.waitFor(() => expect(lanes.withdrawFromLane).toHaveBeenCalledWith("j-wait"))

    lanes.withdrawFromLane.mockClear()
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    await markJobFailed("j-lost", { error_message: "x" })
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "nope" } })
    await markJobFailed("j-error", { error_message: "x" })
    await new Promise((r) => setTimeout(r, 10))
    expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
  })

  it("a withdraw that rejects never fails the failure write", async () => {
    lanes.withdrawFromLane.mockRejectedValueOnce(new Error("redis down"))
    selectMock.mockResolvedValueOnce({ data: [{ id: "j-x" }], error: null })
    await expect(markJobFailedDetailed("j-x", { error_message: "x" })).resolves.toBe("flipped")
    await new Promise((r) => setTimeout(r, 10))
  })
})

// Provider network failures (decided 2026-12-10): a raw transport word never
// reaches the person, whichever writer failed the job.
describe("markJobFailed — raw network words never reach error_message", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1" }], error: null })
    readInputMock.mockResolvedValue({ data: { input_data: {} }, error: null })
  })

  it.each(["fetch failed", "TypeError: fetch failed", "terminated", "read ECONNRESET", "other side closed", "The operation was aborted due to timeout"])(
    "%s is written as a sentence; the raw words are kept for an operator in the log, never in error_detail",
    async (raw) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      await markJobFailed("j-net", { error_message: raw })
      const arg = updateMock.mock.calls[0]![0]
      expect(arg.error_message).not.toBe(raw)
      expect(String(arg.error_message)).not.toMatch(/fetch failed|terminated|ECONNRESET|other side closed|aborted due to timeout/i)
      expect(String(arg.error_message)).toMatch(/try again/)
      // `error_detail` is returned to the job's owner: raw network words can name a host or an address.
      expect(arg).not.toHaveProperty("error_detail")
      expect(warn.mock.calls.some((c) => String(c[0]).includes("j-net") && String(c[0]).includes(raw))).toBe(true)
      warn.mockRestore()
    },
  )

  it("a caller's own error_detail is kept as it gave it, and the raw words still reach the log", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    await markJobFailed("j-net2", { error_message: "fetch failed", error_detail: "network failure" })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_detail).toBe("network failure")
    expect(warn.mock.calls.some((c) => String(c[0]).includes("j-net2") && String(c[0]).includes("fetch failed"))).toBe(true)
    warn.mockRestore()
  })

  it("any other message is written as it is, with no detail added", async () => {
    await markJobFailed("j-other", { error_message: "Your prompt was refused." })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_message).toBe("Your prompt was refused.")
    expect(arg).not.toHaveProperty("error_detail")
  })
})

// The engine's own error text ("Cannot read properties of undefined …") never
// reaches the person: they read one plain sentence. The raw text is kept for
// admins in `error_detail`, marked so the job's owner never reads it.
describe("markJobFailed — the engine's own error text never reaches error_message", () => {
  const raw = "Cannot read properties of undefined (reading 'videoUrl')"

  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1" }], error: null })
    readInputMock.mockResolvedValue({ data: { input_data: {} }, error: null })
  })

  it.each([raw, `Node execution failed: n1: ${raw}`])("%s is written as the sentence; the raw text is kept for admins only", async (message) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    await markJobFailed("j-prog", { error_message: message })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_message).toBe(PROGRAM_FAILURE_MESSAGE)
    expect(arg.error_detail).toBe(adminOnlyDetail(redactProviderDetail(message)))
    expect(isAdminOnlyDetail(arg.error_detail)).toBe(true)
    expect(String(arg.error_detail)).toContain(raw)
    warn.mockRestore()
  })

  it("a caller's null (no detail of its own) is the same: the raw text is kept for admins", async () => {
    await markJobFailed("j-prog-null", { error_message: raw, error_detail: null })
    expect(updateMock.mock.calls[0]![0].error_detail).toBe(adminOnlyDetail(raw))
  })

  it("a caller's own detail always wins", async () => {
    await markJobFailed("j-prog-own", { error_message: raw, error_detail: "decode step: frame 12" })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_message).toBe(PROGRAM_FAILURE_MESSAGE)
    expect(arg.error_detail).toBe("decode step: frame 12")
  })

  it("a message that already is the sentence is written as it is, with no detail added", async () => {
    await markJobFailed("j-prog-plain", { error_message: PROGRAM_FAILURE_MESSAGE })
    const arg = updateMock.mock.calls[0]![0]
    expect(arg.error_message).toBe(PROGRAM_FAILURE_MESSAGE)
    expect(arg).not.toHaveProperty("error_detail")
  })
})
