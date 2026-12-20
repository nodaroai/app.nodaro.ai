/**
 * PR9 (2026-09-03) — `error_hint` propagation through `pollJobToCompletion`.
 *
 * `video-worker.ts` writes `jobs.error_hint` (migration 376) on a FINAL
 * content-policy failure (`{ kind: "safety-block", class, retried,
 * suggestedProvider? }` — see `lib/safety-block.ts`). Nothing downstream of
 * the poll read it: `pollJobToCompletion` (node-executor.ts) threw a plain
 * `Error(errorMessage)` on a failed job, dropping the hint before it could
 * ride into `nodeStates[nodeId]` the way a mapped billing refusal's
 * `errorCode` already does (see `seedance2-ref-video-reserve.test.ts`'s
 * `video_too_long` precedent).
 *
 * Mirrors the mocking style of `video-analysis-orchestrated.test.ts`: only
 * the external boundaries (Supabase job lifecycle, CreditsService, BullMQ
 * queues) are mocked; payload-builder and the rest of node-executor stay
 * real, so this proves the ACTUAL throw site attaches `errorHint`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockCheckCredits, mockReserveCredits, mockVideoAdd, mockRenderAdd } = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockVideoAdd: vi.fn(),
  mockRenderAdd: vi.fn(),
}))

const JOB_ID = "job-eh-orch-1"
let jobRecord: Record<string, unknown> = {}

vi.mock("../../../lib/supabase.js", () => {
  const builder = {
    insert: () => ({ select: () => ({ single: async () => ({ data: { id: JOB_ID }, error: null }) }) }),
    update: () => ({ eq: async () => ({ error: null }) }),
    select: () => ({ eq: () => ({ single: async () => ({ data: jobRecord }) }) }),
  }
  return { supabase: { from: () => builder } }
})

vi.mock("../../../ee/billing/credits.js", () => ({
  CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits },
}))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: mockVideoAdd } }))
vi.mock("../../../lib/render-queue.js", () => ({ renderQueue: { add: mockRenderAdd } }))
vi.mock("../../../workers/shared.js", () => ({ refundJobCredits: vi.fn() }))
vi.mock("../../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }),
}))
vi.mock("../reference-sheet-stage-a.js", () => ({ ensureWorkflowSheetPanels: vi.fn() }))
// The content check's record of a job whose request it answered with other texts (lib/content-check-replaced.ts).
const replaced = vi.hoisted(() => ({ jobs: new Set<string>(), asked: [] as string[] }))
vi.mock("../../../lib/content-check-replaced.js", () => ({
  runCopyWithheld: async (id: string) => (replaced.asked.push(id), replaced.jobs.has(id)),
  jobsWithWordsWithheld: async (ids: Iterable<string>) => new Set([...ids].filter((id) => replaced.jobs.has(id))),
}))
// Video Analysis reads a post link's length before it reserves (the network
// lane in providers/video/social-post-video.ts). Here the post says no length,
// so the node takes the ceiling path it always took.
vi.mock("../../../providers/video/social-post-video.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/social-post-video.js")>()),
  probeSocialPostVideo: vi.fn(async () => ({ durationSec: null, title: null, isLive: false })),
}))

// A blocked result that kept its charge (decided 2026-12-09): what the run loader reads of its job, in order.
const charges = vi.hoisted(() => ({ figures: [] as Array<Record<string, unknown> | null>, reads: 0 }))
vi.mock("../../../lib/job-credit-status.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/job-credit-status.js")>()),
  runCreditsFor: vi.fn(async () => (charges.reads++, new Map())),
  runCreditsOf: vi.fn(() => charges.figures.shift() ?? null),
}))
vi.mock("../types.js", async (orig) => ({ ...(await orig<typeof import("../types.js")>()), JOB_POLL_INTERVAL_MS: 1 }))

import { executeNode } from "../node-executor.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../../lib/provider-words.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

function vaNode(): SimpleNode {
  return { id: "va", type: "video-analysis", data: { llmModel: "lite", youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" } }
}

function makeCtx(): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    cancelled: false,
    isAppRun: false,
    onJobCreated: vi.fn(),
  } as unknown as OrchestratorContext
}

describe("pollJobToCompletion — error_hint propagation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    replaced.jobs.clear()
    replaced.asked.length = 0
    mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
    mockReserveCredits.mockResolvedValue({ usageLogId: "usage-eh-1", creditsReserved: 3, watermark: false })
  })

  it("attaches errorHint to the thrown error when the failed job carries a safety-block hint", async () => {
    jobRecord = {
      status: "failed",
      output_data: null,
      error_message: "The provider's safety filter blocked this output.",
      error_hint: { kind: "safety-block", class: "safety", retried: true, suggestedProvider: "nano-banana-pro" },
      progress: 0,
    }

    const node = vaNode()
    let caught: unknown
    try {
      await executeNode(node, {}, [], [node], {}, makeCtx())
      throw new Error("expected executeNode to reject")
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toBe("The provider's safety filter blocked this output.")
    expect((caught as { errorHint?: unknown }).errorHint).toEqual({
      kind: "safety-block",
      class: "safety",
      retried: true,
      suggestedProvider: "nano-banana-pro",
    })
  })

  it("attaches errorDetail — the provider's own words (`jobs.error_detail`) — when the failed job carries them", async () => {
    const words = "task failed: [400] Request blocked: The uploaded image may contain protected or restricted IP content."
    jobRecord = {
      status: "failed",
      output_data: null,
      error_message: "The video model declined one of your pictures as possibly copyrighted. Try a different picture.",
      error_detail: words,
      progress: 0,
    }

    const node = vaNode()
    let caught: unknown
    try {
      await executeNode(node, {}, [], [node], {}, makeCtx())
      throw new Error("expected executeNode to reject")
    } catch (err) {
      caught = err
    }

    expect((caught as Error).message).toBe("The video model declined one of your pictures as possibly copyrighted. Try a different picture.")
    expect((caught as { errorDetail?: unknown }).errorDetail).toBe(words)
  })

  it("never copies the failure text of a job whose request the content check answered with other texts: a neutral sentence, no words", async () => {
    replaced.jobs.add(JOB_ID)
    jobRecord = {
      status: "failed",
      output_data: null,
      error_message: "Generation failed",
      error_detail: "provider said: the prompt 'an answered prompt' was refused",
      progress: 0,
    }

    const node = vaNode()
    const caught = await executeNode(node, {}, [], [node], {}, makeCtx()).then(() => null, (err: unknown) => err)

    expect((caught as Error).message).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
    expect(caught).not.toHaveProperty("errorDetail")
    expect(replaced.asked).toEqual([JOB_ID])
  })

  it("a credits hint a deployment's wallet decline wrote with its reason and offer reads as that refusal on the node", async () => {
    const refusal = { reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
    const hint = { kind: "credits", code: "external_wallet_denied", ...refusal }
    jobRecord = { status: "failed", output_data: null, error_message: "Step: The shared wallet could not authorize this generation.", error_hint: hint, progress: 0 }

    const node = vaNode()
    const caught = await executeNode(node, {}, [], [node], {}, makeCtx()).then(() => null, (err: unknown) => err) as Error & Record<string, unknown>

    expect(caught.message).toBe("Step: The shared wallet could not authorize this generation.")
    expect(caught.errorHint).toEqual(hint)
    expect(caught.errorCode).toBe("external_wallet_denied")
    expect(caught.walletRefusal).toEqual(refusal)
  })

  it.each([
    ["a wallet decline that said nothing", { kind: "credits", code: "external_wallet_denied" }],
    ["a credits refusal that is not the wallet's", { kind: "credits", code: "insufficient_credits", reason: "daily_cap" }],
    ["a hint of another kind", { kind: "input-refused", subject: "input_video", reason: "daily_cap", code: "external_wallet_denied" }],
  ])("%s carries no wallet refusal: the node fails exactly as before", async (_name, hint) => {
    jobRecord = { status: "failed", output_data: null, error_message: "The balance ran out.", error_hint: hint, progress: 0 }

    const node = vaNode()
    const caught = await executeNode(node, {}, [], [node], {}, makeCtx()).then(() => null, (err: unknown) => err) as Error & Record<string, unknown>

    expect(caught.errorHint).toEqual(hint)
    expect(caught).not.toHaveProperty("errorCode")
    expect(caught).not.toHaveProperty("walletRefusal")
  })

  it("leaves errorHint and errorDetail undefined for a failed job with no classified hint and no provider words", async () => {
    jobRecord = {
      status: "failed",
      output_data: null,
      error_message: "Provider timeout after 30s",
      error_detail: null,
      progress: 0,
    }

    const node = vaNode()
    let caught: unknown
    try {
      await executeNode(node, {}, [], [node], {}, makeCtx())
      throw new Error("expected executeNode to reject")
    } catch (err) {
      caught = err
    }

    expect((caught as Error).message).toBe("Provider timeout after 30s")
    expect((caught as { errorHint?: unknown }).errorHint).toBeUndefined()
    expect((caught as { errorDetail?: unknown }).errorDetail).toBeUndefined()
    // A failed job's sentence is asked about too (the record is read only once the database may hold an answered request).
    expect(replaced.asked).toEqual([JOB_ID])
  })
})

describe("pollJobToCompletion — a blocked result that kept its charge (decided 2026-12-09)", () => {
  const KEPT = "This result was blocked by our content rules. Credits for this run are not returned."
  const keptRecord = () => ({
    status: "failed",
    output_data: null,
    error_message: KEPT,
    error_hint: { kind: "policy-block", policyId: "content-check", reason: KEPT, hookPoint: "result", creditsKept: true },
    progress: 0,
  })
  const rejection = async (): Promise<Record<string, unknown>> => {
    const node = vaNode()
    try {
      await executeNode(node, {}, [], [node], {}, makeCtx())
    } catch (err) {
      return err as Record<string, unknown>
    }
    throw new Error("expected executeNode to reject")
  }

  beforeEach(() => {
    vi.clearAllMocks()
    charges.figures = []
    charges.reads = 0
    mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
    mockReserveCredits.mockResolvedValue({ usageLogId: "usage-eh-1", creditsReserved: 3, watermark: false })
  })

  it("the failed node carries what its job was charged, so the run's total counts it", async () => {
    jobRecord = keptRecord()
    charges.figures = [{ status: "committed", charged: 40, stepsCharged: 0, complete: true, stepsSettled: true }]
    const err = await rejection()
    expect(err.message).toBe(KEPT)
    expect(err.creditsUsed).toBe(40)
    expect(err.errorHint).toMatchObject({ kind: "policy-block", creditsKept: true })
  })

  it("its settle follows the failure by a moment: the poll waits for it, then counts it", async () => {
    jobRecord = keptRecord()
    charges.figures = [
      { status: "reserved", charged: null, complete: true, stepsSettled: true },
      { status: "committed", charged: 25, stepsCharged: 0, complete: true, stepsSettled: true },
    ]
    const err = await rejection()
    expect(charges.reads).toBe(2)
    expect(err.creditsUsed).toBe(25)
  })

  it("a refunded block counts nothing and reads nothing more", async () => {
    jobRecord = { ...keptRecord(), error_message: "This result was blocked by our content rules.", error_hint: { kind: "policy-block", policyId: "content-check", reason: "This result was blocked by our content rules.", hookPoint: "result" } }
    const err = await rejection()
    expect(err.creditsUsed).toBeUndefined()
    expect(charges.reads).toBe(0)
  })
})

