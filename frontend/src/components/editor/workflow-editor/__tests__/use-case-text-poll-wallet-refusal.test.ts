/**
 * A use-case text run whose job failed because a deployment's external wallet
 * declined a step of it (the wrapper job's credits hint): the error the poll
 * ends with says the job's own sentence, the one a node keeps, and carries the
 * hint, where the node's toast reads the wallet's reason and its offer. A
 * decline that gives no reason, and any other failure, end exactly as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/api", () => ({ cancelJob: vi.fn().mockResolvedValue({}) }))

import { pollUseCaseTextJob } from "../use-case-text-poll"
import { tx } from "@/lib/i18n"
import { walletOfferToastOptions } from "@/lib/wallet-refusal-copy"

const ctx = {
  isWorkflowStale: () => false,
  trackInterval: (i: ReturnType<typeof setInterval>) => i,
  untrackInterval: (i: ReturnType<typeof setInterval>) => clearInterval(i),
}
const SENTENCE = "The shared wallet could not authorize this generation."

async function failedWith(job: Record<string, unknown>): Promise<unknown> {
  const deps = { status: async () => ({ status: "failed", error_message: SENTENCE, ...job }), gaveUp: () => null, stale: () => new Error("stale"), onProgress: () => {} }
  const settled = pollUseCaseTextJob("j1", "n1", ctx, deps, { longRunMs: 60_000, onLongRun: () => {} }).then(() => undefined, (e: unknown) => e)
  await vi.advanceTimersByTimeAsync(5_000)
  return settled
}

describe("pollUseCaseTextJob — a job a deployment's wallet declined a step of", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("ends with the job's sentence, the hint kept for the toast's reason and offer", async () => {
    const hint = { kind: "credits", code: "external_wallet_denied", reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example/plans" }
    const err = await failedWith({ error_hint: hint })
    expect(err).toMatchObject({ message: SENTENCE, errorHint: hint })
    expect(walletOfferToastOptions(err)).toMatchObject({ description: tx("apiErr.reason.walletNotInPlan"), action: { label: tx("apiErr.walletOffer.upgrade") } })
  })

  it.each([
    ["a decline that gives no reason", { error_hint: { kind: "credits", code: "external_wallet_denied", offer: "upgrade", actionUrl: "https://wallet.example/plans" } }],
    ["a decline that says nothing", { error_hint: { kind: "credits", code: "external_wallet_denied" } }],
    ["any other failure", {}],
  ])("%s ends with the job's own sentence, as before", async (_what, job) => {
    const err = await failedWith(job)
    expect((err as Error).message).toBe(SENTENCE)
  })
})
