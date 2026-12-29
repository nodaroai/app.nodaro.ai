/**
 * The RESULT-gate applier (spec §5.4-§5.6, D19-D24).
 *
 * The registry decides; this module ACTS — and every one of these cases is a
 * way acting can go wrong:
 *  - re-applying a reused verdict files a spurious lost-race report on every
 *    BullMQ stall re-pick of a blocked job (D24);
 *  - writing the audit row AFTER the action loses the record on a crash in
 *    between, and the retry then re-asks (and re-pays for) the same check;
 *  - a 0-row CAS means a cancel won: money must not move and nothing may be
 *    deleted;
 *  - deleting "every URL in output_data" destroys the user's own inputs, which
 *    output_data routinely echoes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const db = vi.hoisted(() => {
  const jobRow = {
    value: {
      id: "job-1",
      job_type: "generate-image",
      user_id: "u1",
      workflow_execution_id: null,
      pipeline_id: null,
      parent_job_id: null,
      provider: "kie",
      started_at: new Date(Date.now() - 5_000).toISOString(),
      status: "processing",
      output_data: null,
    } as Record<string, unknown> | null,
  }
  // A PostgREST failure resolves as `{data:null, error}` — it does not throw
  // (the client is built without `throwOnError`). `once` models the blip that
  // the retry clears.
  const jobRowError = { value: null as { code?: string; message: string } | null, once: false }
  const jobRowReads = { count: 0 }
  const heldUpdateRows = { value: [{ id: "job-1" }] as unknown[] }
  const heldUpdateError = { value: null as { message: string } | null }
  const updateArgs: Record<string, unknown>[] = []
  const inArgs: unknown[][] = []
  // `credits_used` is the real column (001:180); `credits` is the JOB's field.
  const reservedLogs = { value: [{ id: "log-1", credits_used: 12 }] as unknown[] }

  const from = vi.fn((table: string) => {
    if (table === "usage_logs") {
      return {
        select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: reservedLogs.value, error: null }) }) }),
      }
    }
    // jobs
    const updateResult = () =>
      Promise.resolve(
        heldUpdateError.value ? { data: null, error: heldUpdateError.value } : { data: heldUpdateRows.value, error: null },
      )
    return {
      select: () => ({
        eq: () => ({
          single: () => {
            jobRowReads.count += 1
            const error = jobRowError.value
            if (error && jobRowError.once) jobRowError.value = null
            return Promise.resolve(error ? { data: null, error } : { data: jobRow.value, error: null })
          },
        }),
      }),
      update: (arg: Record<string, unknown>) => {
        updateArgs.push(arg)
        return {
          eq: () => ({
            in: (_c: string, statuses: unknown[]) => {
              inArgs.push(statuses)
              return { select: updateResult }
            },
            eq: () => ({ select: updateResult }),
          }),
        }
      },
    }
  })
  return { from, jobRow, jobRowError, jobRowReads, heldUpdateRows, heldUpdateError, updateArgs, inArgs, reservedLogs }
})

const identity = vi.hoisted(() => ({ getUserById: vi.fn() }))
vi.mock("../supabase.js", () => ({ supabase: { from: db.from, auth: { admin: identity } } }))
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("../config.js", () => ({
  config: { R2_PUBLIC_URL: "https://cdn.example.com" },
  hasAdmin: () => true,
  hasCredits: () => edition.credits,
}))
// A result the content check blocks may keep its charge (lib/content-check-charge.ts, its own tests there).
const charge = vi.hoisted(() => ({
  planKeptCharge: vi.fn(async (..._args: unknown[]) => null as { replay: Record<string, unknown>; holdId: string } | null),
  keepBlockedCharge: vi.fn(async (..._args: unknown[]) => "kept"),
}))
vi.mock("../content-check-charge.js", () => charge)

const storage = vi.hoisted(() => ({
  r2KeyFromOurUrl: (url: string) =>
    url.startsWith("https://cdn.example.com/") ? url.slice("https://cdn.example.com/".length) : null,
  batchDeleteFromR2: vi.fn(async (keys: string[]) => ({ deleted: keys.length, errors: 0 })),
  deleteFromR2: vi.fn(async () => undefined),
  getR2ObjectSize: vi.fn(async () => 2048),
  storageChargeOf: vi.fn(async () => ({ bytes: 2048, uncounted: false })),
}))
vi.mock("../storage.js", () => storage)
const fileValidation = vi.hoisted(() => ({ updateStorageUsage: vi.fn(async () => {}) }))
vi.mock("../../utils/file-validation.js", () => fileValidation)

const failure = vi.hoisted(() => ({
  markJobFailed: vi.fn(async (_jobId: string, _input: Record<string, unknown>) => true),
  markJobFailedDetailed: vi.fn(
    async (_jobId: string, _input: Record<string, unknown>) => "flipped" as "flipped" | "missed" | "error",
  ),
}))
vi.mock("../job-failure.js", () => failure)

const credits = vi.hoisted(() => ({
  refundReservedCreditsForJob: vi.fn(async () => 1),
  commitReservedCreditsForJob: vi.fn(async () => undefined),
}))
vi.mock("../credits-job-lifecycle.js", () => credits)

const audit = vi.hoisted(() => ({
  recordJobPolicyDecision: vi.fn(async (_input: Record<string, unknown>) => "decision-1"),
  setDecisionApplied: vi.fn(async (_id: string | null, _applied: boolean) => undefined),
  findReusableDecision: vi.fn(async () => null as unknown),
  hashGateSubject: vi.fn(() => "hash-1"),
  REUSABLE_VERDICTS: ["allow", "flag", "block", "hold"] as const,
}))
vi.mock("../job-policy-audit.js", () => audit)

const reports = vi.hoisted(() => ({ insertAppReport: vi.fn(async (_r: Record<string, unknown>) => true) }))
vi.mock("../app-reports.js", () => reports)
// 554 / R57: a withdrawn job's metered side holds — the open ones settled after the flip, the charged
// ones refunded (a deliberate platform refund).
const sideHolds = vi.hoisted(() => ({ settleSideHoldsAfterFlip: vi.fn(async (_ids: readonly string[]) => {}), refundSettledSideHolds: vi.fn(async (_id: string) => {}) }))
vi.mock("../llm-side-hold.js", () => sideHolds)
// R61: a metered LLM job's charge settled before the gate spoke — the platform reverses it (and its
// settled side holds) whenever it refuses the job after the fact. Its own behaviour:
// llm-platform-refund.test.ts.
const platformRefund = vi.hoisted(() => ({ refundSettledLlmCharges: vi.fn(async (_id: string) => 0) }))
vi.mock("../llm-platform-refund.js", () => platformRefund)
// A content-check blocked result's files (lib/content-check-hold.ts, its own tests there): the real module,
// its two steps spied on so a test can stand in for them.
const hold = vi.hoisted(() => ({ begin: vi.fn(), finish: vi.fn(), purge: vi.fn() }))
vi.mock("../content-check-hold.js", async (orig) => {
  const real = await orig<typeof import("../content-check-hold.js")>()
  hold.begin.mockImplementation(real.beginBlockedResultFiles)
  hold.finish.mockImplementation(real.finishBlockedResultFiles)
  hold.purge.mockImplementation(real.purgeBlockedResultAddresses)
  return { ...real, beginBlockedResultFiles: hold.begin, finishBlockedResultFiles: hold.finish, purgeBlockedResultAddresses: hold.purge }
})

import { applyContentCheckResultBlock, applyResultGate, rejectHeldJobRow, withdrawHeldJob } from "../job-policy-gate.js"
import {
  registerJobPolicy,
  clearJobPolicies,
  DEFAULT_RESULT_BLOCK_MESSAGE,
  type JobResultContext,
} from "../job-policy.js"
import { extractJobOutputs, ownedHeldObjects, isOwnedObjectKey, mediaKindOf, MAX_HELD_OBJECTS, deleteOwnedObjects } from "../job-policy-outputs.js"
import { config } from "../config.js"

const OUT = { imageUrl: "https://cdn.example.com/images/job-1.png" }

it("passes the stored request payload to the result policy", async () => {
  db.jobRow.value = { ...db.jobRow.value, input_data: { prompt: "requested scene" } }
  let captured: JobResultContext | undefined
  registerJobPolicy({ id: "context", checkResult: (ctx) => { captured = ctx; return { verdict: "allow" } } })
  await applyResultGate("job-1", { output_data: OUT }, "finalize")
  expect(captured?.inputData).toEqual({ prompt: "requested scene" })
})

it("resolves only trusted requester identity and only when a policy asks", async () => {
  identity.getUserById.mockResolvedValue({ data: { user: { app_metadata: { sso: "idp", sso_subject: "trusted" }, user_metadata: { sso_subject: "spoofed" } } }, error: null })
  let captured: JobResultContext | undefined
  registerJobPolicy({ id: "context", checkResult: (ctx) => { captured = ctx; return { verdict: "allow" } } })
  await applyResultGate("job-1", { output_data: OUT }, "finalize")
  expect(identity.getUserById).not.toHaveBeenCalled()
  await expect(captured!.requesterIdentity!()).resolves.toEqual({ provider: "idp", subject: "trusted" })
  expect(identity.getUserById).toHaveBeenCalledWith("u1")
})

it("an unavailable identity lookup fails closed when the policy requires it", async () => {
  identity.getUserById.mockResolvedValue({ data: { user: null }, error: { message: "unavailable" } })
  registerJobPolicy({ id: "context", checkResult: async (ctx) => { await ctx.requesterIdentity!(); return { verdict: "allow" } } })
  expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("held")
})

const LIVE_ROW = {
  id: "job-1",
  job_type: "generate-image",
  user_id: "u1",
  workflow_execution_id: null,
  pipeline_id: null,
  parent_job_id: null,
  provider: "kie",
  started_at: new Date(Date.now() - 5_000).toISOString(),
  status: "processing",
  output_data: null,
} as Record<string, unknown>

beforeEach(() => {
  clearJobPolicies()
  vi.clearAllMocks()
  db.updateArgs.length = 0
  db.inArgs.length = 0
  db.jobRow.value = { ...LIVE_ROW }
  db.jobRowError.value = null
  db.jobRowError.once = false
  db.jobRowReads.count = 0
  db.heldUpdateRows.value = [{ id: "job-1" }]
  db.heldUpdateError.value = null
  audit.findReusableDecision.mockResolvedValue(null)
  failure.markJobFailed.mockResolvedValue(true)
  failure.markJobFailedDetailed.mockResolvedValue("flipped")
  platformRefund.refundSettledLlmCharges.mockResolvedValue(0)
})
afterEach(() => clearJobPolicies())

describe("the idempotency key (D24)", () => {
  // The completion funnel stamps an image's pixel size before the gate, and the
  // size depends on timing (a store-time note, or a read under a deadline). So
  // the funnel names the lane's own output as the key, while the policy and the
  // parked payload get the stamped one: two attempts at one job, one whose size
  // read failed, must find the same stored verdict.
  it("is the subject the caller names; the policy still sees the output as given", async () => {
    let seen: JobResultContext | undefined
    registerJobPolicy({ id: "p", checkResult: (ctx) => { seen = ctx; return { verdict: "allow" } } })
    const stamped = { ...OUT, width: 1024, height: 768 }
    await applyResultGate("job-1", { output_data: stamped }, "finalize", undefined, { hashSubject: OUT })
    expect(audit.hashGateSubject).toHaveBeenCalledWith(OUT)
    expect(audit.hashGateSubject).not.toHaveBeenCalledWith(stamped)
    expect(seen?.outputData).toEqual(stamped)
  })

  it("without one, it is the output as given — every caller's key, unchanged", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(audit.hashGateSubject).toHaveBeenCalledWith(OUT)
  })
})

describe("the fast path", () => {
  it("with no result policy registered it allows without reading the row", async () => {
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(db.from).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })
})

describe("verdict → action", () => {
  it("allow proceeds to the caller's own CAS and records the decision", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(audit.recordJobPolicyDecision).toHaveBeenCalledTimes(1)
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({
      jobId: "job-1", hookPoint: "result", verdict: "allow", policyId: "*",
    })
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
  })

  it("flag publishes and is invisible on the row (D30)", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "flag", reason: "nsfw=0.4", labels: ["suggestive"] }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({ verdict: "flag", labels: ["suggestive"] })
    expect(db.updateArgs).toEqual([])
  })

  it("block fails the job, refunds by job id, deletes the owned object, and keeps the cost columns", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit", userMessage: "Blocked" }) })
    const outcome = await applyResultGate(
      "job-1",
      { output_data: OUT, provider: "kie", provider_cost: 0.4, display_cost: 12 },
      "finalize",
    )
    expect(outcome).toBe("blocked")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("Blocked")
    expect(arg.error_hint).toEqual({ kind: "policy-block", policyId: "p", reason: "Blocked", hookPoint: "result" })
    expect(arg.extra).toMatchObject({ provider: "kie", provider_cost: 0.4, display_cost: 12 })
    // NULLED, not merely omitted: markJobFailed writes only the keys it is
    // handed, so a stripped key leaves whatever the row already had (F4/D19).
    expect(arg.extra).toHaveProperty("output_data", null)
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    // The deleted object's bytes go back to the owner's storage, once.
    expect(fileValidation.updateStorageUsage).toHaveBeenCalledTimes(1)
    expect(fileValidation.updateStorageUsage).toHaveBeenCalledWith("u1", -2048)
  })

  it("R61: a registered policy's block of a METERED job also reverses its settled charge (after the reservation refund, behind the CAS)", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit", userMessage: "Blocked" }) })
    expect(await applyResultGate("job-1", { output_data: OUT, credits_actual: 24 }, "finalize")).toBe("blocked")
    expect(platformRefund.refundSettledLlmCharges).toHaveBeenCalledTimes(1)
    expect(platformRefund.refundSettledLlmCharges).toHaveBeenCalledWith("job-1")
    expect(platformRefund.refundSettledLlmCharges.mock.invocationCallOrder[0]).toBeGreaterThan(failure.markJobFailedDetailed.mock.invocationCallOrder[0]!)
    expect(platformRefund.refundSettledLlmCharges.mock.invocationCallOrder[0]).toBeGreaterThan(credits.refundReservedCreditsForJob.mock.invocationCallOrder[0]!)
  })

  it("R61: a platform refund that THROWS never stops the block — the output is still deleted and the decision marked applied", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    platformRefund.refundSettledLlmCharges.mockRejectedValueOnce(new Error("rpc down"))
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit", userMessage: "Blocked" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-1", true)
  })

  it("R61: an allow (or a flag) never reverses anything", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
  })

  it("block that flipped no row moves no money, deletes nothing, and files exactly one report", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("missed")
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-1", false)
    expect(reports.insertAppReport).toHaveBeenCalledTimes(1)
    expect(reports.insertAppReport.mock.calls[0]![0]).toMatchObject({ kind: "policy-decision-lost-race" })
  })

  it("block whose UPDATE ERRORED is not filed as a lost race — nothing won, the row is still live", async () => {
    // The mirror of the hold arm below. A statement timeout is not a cancel:
    // reporting one as "a terminal writer won" sends an operator chasing a race
    // that never happened, and records `applied=false` for a verdict that has
    // simply not run yet.
    failure.markJobFailedDetailed.mockResolvedValue("error")
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    // Money and objects stay behind the CAS, exactly as on the lost-race arm.
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    // The row is still live, so the next completion attempt re-applies this
    // same stored verdict — which only works while `applied` stays unset.
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("hold parks the row: output withheld, credits untouched, object kept", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "needs eyes" }) })
    const outcome = await applyResultGate(
      "job-1",
      { output_data: OUT, provider: "kie", provider_cost: 0.4 },
      "finalize",
      { metered: true, extraNonProviderCredits: 3 },
    )
    expect(outcome).toBe("held")
    const held = db.updateArgs[0]!
    expect(held.status).toBe("pending_review")
    expect(held.progress).toBe(100)
    expect(held).toHaveProperty("output_data", null)
    expect(held).not.toHaveProperty("completed_at")
    expect(held.held_output_data).toEqual(OUT)
    expect(held.held_objects).toEqual([{ key: "images/job-1.png", kind: "image", index: 0 }])
    expect(typeof held.held_at).toBe("string")
    // Q2: the metered replay rides INSIDE the jsonb — neither is a jobs column.
    expect(held.held_completion_fields).toMatchObject({
      provider: "kie", provider_cost: 0.4, metered: true, extraNonProviderCredits: 3,
    })
    expect(held).not.toHaveProperty("metered")
    expect(db.inArgs[0]).toEqual(["pending", "queued", "processing"])
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(credits.commitReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("a 3D model result reaches the policy as a 3D model, and a hold withholds its file like any held media", async () => {
    const MODEL = { modelArchiveUrl: "https://cdn.example.com/models/job-1.zip", modelFormat: "obj", modelFileName: "model-obj.zip", modelBytes: 9 }
    const seen: Array<{ mediaKind: string; outputs: number }> = []
    registerJobPolicy({
      id: "p",
      // A policy that cannot open a model decides by its kind: here, a person looks first.
      checkResult: (ctx) => {
        seen.push({ mediaKind: ctx.mediaKind, outputs: ctx.outputs.length })
        return ctx.mediaKind === "model3d" ? { verdict: "hold", reason: "a 3D model is reviewed by a person" } : { verdict: "allow" }
      },
    })
    const outcome = await applyResultGate("job-1", { output_data: MODEL, provider: "kie" }, "finalize")
    expect(seen).toEqual([{ mediaKind: "model3d", outputs: 1 }])
    expect(outcome).toBe("held")
    const held = db.updateArgs[0]!
    expect(held.status).toBe("pending_review")
    // The owner's row names no link while it is held: the output is parked beside it.
    expect(held).toHaveProperty("output_data", null)
    expect(held.held_output_data).toEqual(MODEL)
    expect(held.held_objects).toEqual([{ key: "models/job-1.zip", kind: "model3d", index: 0 }])
  })

  it("a block of a 3D model result deletes its file", async () => {
    registerJobPolicy({ id: "p", checkResult: (ctx) => (ctx.mediaKind === "model3d" ? { verdict: "block", reason: "no 3D models here" } : { verdict: "allow" }) })
    const outcome = await applyResultGate("job-1", { output_data: { modelUrl: "https://cdn.example.com/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb" }, provider: "kie" }, "finalize")
    expect(outcome).toBe("blocked")
    expect(storage.batchDeleteFromR2.mock.calls.flat(2)).toContain("models/job-1.glb")
  })

  it("hold announces itself once on the surface an operator already watches (Q16)", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "needs eyes" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(reports.insertAppReport.mock.calls.map((c) => (c[0] as { kind: string }).kind)).toContain(
      "policy-hold-pending",
    )
  })
})

describe("holdEligible is the platform's call, not the policy's (D8)", () => {
  const seen: JobResultContext[] = []
  beforeEach(() => {
    seen.length = 0
    registerJobPolicy({ id: "p", checkResult: (i) => { seen.push(i); return { verdict: "allow" } } })
  })

  it("true for a finalize-funnel standalone job", async () => {
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(seen[0]!.holdEligible).toBe(true)
    expect(seen[0]!.funnel).toBe("finalize")
    expect(seen[0]!.mediaKind).toBe("image")
    expect(seen[0]!.creditsReserved).toBe(12)
  })

  it("false for a DIRECT caller — its post-ok tail is not replayable", async () => {
    await applyResultGate("job-1", { output_data: OUT }, "direct")
    expect(seen[0]!.holdEligible).toBe(false)
  })

  for (const [label, patch] of [
    ["an orchestrated child", { workflow_execution_id: "we-1" }],
    ["a pipeline child", { pipeline_id: "p-1" }],
    ["a variant/director child", { parent_job_id: "parent-1" }],
    ["the director's own job", { job_type: "video-director" }],
  ] as const) {
    it(`false for ${label}`, async () => {
      db.jobRow.value = { ...(db.jobRow.value as Record<string, unknown>), ...patch }
      await applyResultGate("job-1", { output_data: OUT }, "finalize")
      db.jobRow.value = {
        id: "job-1", job_type: "generate-image", user_id: "u1", workflow_execution_id: null,
        pipeline_id: null, parent_job_id: null, provider: "kie",
        started_at: new Date().toISOString(), status: "processing",
      }
      expect(seen[0]!.holdEligible).toBe(false)
    })
  }
})

/**
 * D24 says the POLICY is asked once per `(job_id, hook_point, payload_hash)` —
 * it does NOT say the verdict is applied at most once.
 *
 * Returning a stored `block`/`hold` blindly was the branch's sharpest defect
 * (F1/F2/F3): the audit row is written BEFORE the CAS, so a crash in that
 * window — or a CAS that errored — leaves a row still `processing` with its
 * credits reserved and a decision nobody ever applied. Every later completion
 * attempt (BullMQ stall re-pick, inline reconcile, the reconcile cron, all of
 * which re-derive the SAME output_data) then found the stored verdict and did
 * nothing, forever: never failed, never parked, never refunded, invisible to
 * the review queue and to the TTL sweep.
 *
 * So the rule is now: a reused verdict is re-APPLIED (never re-ASKED) when the
 * row says it never landed, and returned untouched otherwise.
 */
describe("idempotency (D24) — the policy is asked once, the verdict is applied until it lands", () => {
  // `reason` is MACHINE text and `userMessage` is the sentence the first
  // application actually put on the user's canvas. They are DIFFERENT strings on
  // purpose: every assertion below that reads `error_message` is therefore also
  // an assertion that the re-apply did not reach for the machine column.
  const REUSED_BLOCK = {
    id: "decision-9", verdict: "block", reason: "nsfw_score=0.98 label=explicit",
    userMessage: "This image could not be published", policyId: "p", applied: true, holdDowngraded: false,
  }
  const REUSED_HOLD = { id: "decision-9", verdict: "hold", reason: "needs eyes", userMessage: null, policyId: "p", applied: null, holdDowngraded: false }

  it("a stored verdict never re-asks the policy — no second paid moderation call, no second audit row", async () => {
    audit.findReusableDecision.mockResolvedValue(REUSED_BLOCK)
    const check = vi.fn(() => ({ verdict: "allow" }) as const)
    registerJobPolicy({ id: "p", checkResult: check })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(check).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })

  it("a stored block on a TERMINAL row is returned exactly as before — no CAS, no money, no lost-race noise", async () => {
    db.jobRow.value = { ...LIVE_ROW, status: "failed" }
    audit.findReusableDecision.mockResolvedValue(REUSED_BLOCK)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a stored block on a STILL-LIVE row is re-applied through the same idempotent path", async () => {
    audit.findReusableDecision.mockResolvedValue(REUSED_BLOCK)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(1)
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("This image could not be published")
    expect(arg.extra).toHaveProperty("output_data", null)
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    // The record already exists; only its `applied` flag was a lie.
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-9", true)
  })

  it("a stored hold on a STILL-LIVE row parks the row and announces itself", async () => {
    audit.findReusableDecision.mockResolvedValue(REUSED_HOLD)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize", { metered: true })).toBe("held")
    const held = db.updateArgs[0]!
    expect(held.status).toBe("pending_review")
    expect(held.held_output_data).toEqual(OUT)
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-9", true)
    expect(reports.insertAppReport.mock.calls.map((c) => (c[0] as { kind: string }).kind)).toContain(
      "policy-hold-pending",
    )
  })

  it("a stored hold on an ALREADY-PARKED row is returned untouched — no second park", async () => {
    db.jobRow.value = { ...LIVE_ROW, status: "pending_review" }
    audit.findReusableDecision.mockResolvedValue(REUSED_HOLD)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("held")
    expect(db.updateArgs).toEqual([])
    expect(reports.insertAppReport).not.toHaveBeenCalled()
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
  })

  it("a re-applied PLATFORM block speaks the platform's sentence, never the machine reason (D13)", async () => {
    audit.findReusableDecision.mockResolvedValue({
      id: "decision-9", verdict: "block", reason: "policy-unavailable", policyId: "platform", applied: null, holdDowngraded: false,
    })
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("Generation could not be verified")
    expect(arg.error_hint.reason).toBe("Generation could not be verified")
  })

  it("a re-applied DOWNGRADED hold speaks the platform's sentence too — its reason is machine text", async () => {
    audit.findReusableDecision.mockResolvedValue({
      id: "decision-9", verdict: "block", reason: "nsfw_score=0.98 label=explicit", policyId: "p", applied: null, holdDowngraded: true,
    })
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("This result was blocked by content policy")
  })

  it("a re-applied block speaks the STORED user-safe sentence, never the machine reason (D13)", async () => {
    audit.findReusableDecision.mockResolvedValue({
      id: "decision-9", verdict: "block", reason: "nsfw_score=0.98 label=explicit",
      userMessage: "This image could not be published", policyId: "p", applied: null, holdDowngraded: false,
    })
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("This image could not be published")
    expect(arg.error_hint.reason).toBe("This image could not be published")
    // Both columns reach the owner's canvas verbatim (error_message and
    // error_hint are on PUBLIC_JOB_KEYS), so the scores must be in NEITHER.
    expect(arg.error_message).not.toContain("nsfw_score")
    expect(arg.error_hint.reason).not.toContain("nsfw_score")
  })

  it("a re-applied block from a row written BEFORE user_message speaks the PLATFORM's sentence, not the machine reason", async () => {
    // Migration 380 added the column; a decision recorded before it carries a
    // machine `reason` and nothing else. The fallback must be platform-owned —
    // falling back to `reason` is precisely the leak D13 forbids.
    audit.findReusableDecision.mockResolvedValue({
      id: "decision-9", verdict: "block", reason: "nsfw_score=0.98 label=explicit",
      userMessage: null, policyId: "p", applied: null, holdDowngraded: false,
    })
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("This result was blocked by content policy")
    expect(arg.error_hint.reason).toBe("This result was blocked by content policy")
    expect(arg.error_message).not.toContain("nsfw_score")
    expect(arg.error_hint.reason).not.toContain("nsfw_score")
  })

  it("a FRESH block records the very sentence it showed, so the re-apply can reproduce it", async () => {
    // The other half: without this write, the re-apply above has nothing to
    // prefer and every stored block degrades to the generic platform sentence.
    registerJobPolicy({
      id: "p",
      checkResult: () => ({ verdict: "block", reason: "nsfw_score=0.98 label=explicit", userMessage: "This image could not be published" }),
    })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    const recorded = audit.recordJobPolicyDecision.mock.calls[0]![0] as Record<string, any>
    const shown = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(recorded.reason).toBe("nsfw_score=0.98 label=explicit")
    expect(recorded.userMessage).toBe("This image could not be published")
    expect(recorded.userMessage).toBe(shown.error_message)
  })

  it("a FRESH block with NO userMessage shows the PLATFORM's sentence, never the machine reason (D13)", async () => {
    // The re-apply path was fixed for this (migration 380); the FRESH path is
    // the other half. `error_message` and `error_hint.reason` are both on
    // PUBLIC_JOB_KEYS, so whatever this resolves to lands on the owner's canvas
    // verbatim — a policy that omits `userMessage` must not thereby publish its
    // own classifier output.
    registerJobPolicy({
      id: "p",
      checkResult: () => ({ verdict: "block", reason: "nsfw_score=0.98 label=explicit" }),
    })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    const shown = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(shown.error_message).toBe(DEFAULT_RESULT_BLOCK_MESSAGE)
    expect(shown.error_hint.reason).toBe(DEFAULT_RESULT_BLOCK_MESSAGE)
    expect(shown.error_message).not.toContain("nsfw_score")
    expect(shown.error_hint.reason).not.toContain("nsfw_score")
    // The audit row keeps the machine reason AND records the sentence actually
    // shown, so a re-apply reproduces the same platform words.
    const recorded = audit.recordJobPolicyDecision.mock.calls[0]![0] as Record<string, any>
    expect(recorded.reason).toBe("nsfw_score=0.98 label=explicit")
    expect(recorded.userMessage).toBe(DEFAULT_RESULT_BLOCK_MESSAGE)
  })

  it("a FRESH hold records NO user message — a park shows the owner nothing to reproduce", async () => {
    // A hold carries no `userMessage` at all, so the gate's local resolves to
    // the generic block sentence — and writing THAT into `user_message` would
    // claim the owner was shown something they never were.
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "nsfw_score=0.71 label=suggestive" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("held")
    const recorded = audit.recordJobPolicyDecision.mock.calls[0]![0] as Record<string, any>
    expect(recorded.verdict).toBe("hold")
    expect(recorded.reason).toBe("nsfw_score=0.71 label=suggestive")
    expect(recorded.userMessage ?? null).toBeNull()
  })

  it("an UNREADABLE row on the reuse path returns the stored verdict and writes nothing", async () => {
    db.jobRowError.value = { code: "500", message: "statement timeout" }
    audit.findReusableDecision.mockResolvedValue(REUSED_BLOCK)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })

  it("a re-applied hold whose UPDATE errored keeps the verdict unapplied — it re-applies next tick", async () => {
    db.heldUpdateError.value = { message: "canceling statement due to statement timeout" }
    audit.findReusableDecision.mockResolvedValue(REUSED_HOLD)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("held")
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a re-applied block that loses the CAS marks the EXISTING decision, not a fresh one", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("missed")
    audit.findReusableDecision.mockResolvedValue(REUSED_BLOCK)
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-9", false)
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("a stored allow falls through to the caller's CAS without reading the row", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    audit.findReusableDecision.mockResolvedValueOnce({
      id: "decision-2", verdict: "allow", reason: null, policyId: "*", applied: null, holdDowngraded: false,
    })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(db.jobRowReads.count).toBe(0)
  })
})

describe("the audit row is written BEFORE the action", () => {
  it("so a crash between the verdict and the CAS still leaves the record", async () => {
    const order: string[] = []
    audit.recordJobPolicyDecision.mockImplementation(async () => { order.push("audit"); return "decision-1" })
    failure.markJobFailedDetailed.mockImplementation(async () => { order.push("act"); return "flipped" as const })
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(order).toEqual(["audit", "act"])
  })
})

/**
 * `applied` is the flag the admin decisions tab and every future consumer read
 * as "this verdict actually took effect". Writing `true` at INSERT time — i.e.
 * BEFORE the CAS — makes it a claim about the future: a crash in that window
 * leaves a row asserting a hold that never happened. It is written only once
 * the CAS has returned a row.
 */
describe("`applied` records what happened, not what was about to", () => {
  it("the pre-action audit row leaves `applied` unset and flips it only after the CAS lands", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({ verdict: "block", applied: null })
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-1", true)
  })

  it("a hold that parked flips it too", async () => {
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "needs eyes" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({ verdict: "hold", applied: null })
    expect(audit.setDecisionApplied).toHaveBeenCalledWith("decision-1", true)
  })

  it("a hold whose UPDATE ERRORED is not filed as a lost race — nothing won, the write never ran", async () => {
    db.heldUpdateError.value = { message: "canceling statement due to statement timeout" }
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "needs eyes" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("held")
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })
})

/**
 * D20 on the one input the gate cannot do without.
 *
 * `.single()` answers `{data:null, error}` for BOTH "no such row" (PGRST116)
 * and "the read failed" (a 500 from a statement timeout, a 502 from a
 * restarting PostgREST, a 401 on a bad key). Collapsing the two into "not
 * found → allow" fails OPEN: the caller's completion CAS is a SEPARATE request
 * that succeeds against the still-`processing` row, so a single failed GET
 * publishes unmoderated output on the one deployment that must not.
 */
describe("an unreadable row fails CLOSED (D20)", () => {
  it("a CONFIRMED missing row (PGRST116) still answers allow — the caller's own CAS reports the truth", async () => {
    db.jobRowError.value = { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }
    const check = vi.fn(() => ({ verdict: "block", reason: "explicit" }) as const)
    registerJobPolicy({ id: "p", checkResult: check })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(check).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
  })

  it("a null row with no error is the same confirmed miss", async () => {
    db.jobRow.value = null
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
  })

  it("a READ FAILURE blocks in the platform's name and wording, refunds and deletes", async () => {
    db.jobRowError.value = { code: "500", message: "canceling statement due to statement timeout" }
    const check = vi.fn(() => ({ verdict: "allow" }) as const)
    registerJobPolicy({ id: "p", checkResult: check })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    // No row means no `holdEligible` (four of D8's six conditions are columns),
    // and unknown eligibility is NOT eligible — so the fail-closed verdict is
    // `block`, never a hold that would park a workflow child forever.
    expect(audit.recordJobPolicyDecision).toHaveBeenCalledTimes(1)
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({
      jobId: "job-1", hookPoint: "result", policyId: "platform", verdict: "block", reason: "policy-unavailable",
    })
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("Generation could not be verified")
    expect(arg.error_hint).toEqual({
      kind: "policy-block", policyId: "platform", reason: "Generation could not be verified", hookPoint: "result",
    })
    expect(arg.extra).toHaveProperty("output_data", null)
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    // The policy was never asked: there is no context to ask it with.
    expect(check).not.toHaveBeenCalled()
  })

  it("retries the read once before failing closed — a 502 blip must not cost a user their generation", async () => {
    db.jobRowError.value = { code: "502", message: "bad gateway" }
    db.jobRowError.once = true
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "allow" }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("allow")
    expect(db.jobRowReads.count).toBe(2)
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
  })
})

/**
 * D19's security boundary is a NULL `output_data`, and the branch relied on the
 * column being UNWRITTEN at completion time. It is not: `tk.jobs.updateJobCheckpoint`
 * read-merges into `jobs.output_data` mid-run, and generate-video-pro persists
 * `pro.segments[].r2Url` and a rolling `pro.currentFinal.url` there. Stripping
 * the key from the failure UPDATE leaves every one of those on the failed row,
 * where GET /v1/jobs/:id hands them straight back to the owner.
 */
describe("a blocked row keeps no output residue (F4/D19)", () => {
  const RESIDUE = { pro: { segments: [{ r2Url: "https://cdn.example.com/videos/job-1-seg1.mp4" }] } }

  it("block NULLS output_data and MOVES the pre-written checkpoint into held_output_data", async () => {
    db.jobRow.value = { ...LIVE_ROW, output_data: RESIDUE }
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    await applyResultGate("job-1", { output_data: OUT, provider: "kie" }, "finalize")
    const extra = (failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>).extra as Record<string, unknown>
    expect(extra.output_data).toBeNull()
    // `held_*` is on neither key list, in none of the five selects and outside
    // 347's grant — forensics without owner visibility.
    expect(extra.held_output_data).toEqual(RESIDUE)
    expect(extra.provider).toBe("kie")
  })

  it("hold nulls it too — approve republishes from held_output_data, so nothing is lost", async () => {
    db.jobRow.value = { ...LIVE_ROW, output_data: RESIDUE }
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "hold", reason: "needs eyes" }) })
    await applyResultGate("job-1", { output_data: OUT }, "finalize")
    expect(db.updateArgs[0]!).toHaveProperty("output_data", null)
    expect(db.updateArgs[0]!.held_output_data).toEqual(OUT)
  })
})

describe("a block deletes the WHOLE owned family (F4)", () => {
  it("deletes every owned object, past the withholding cap, and the row's own residue too", async () => {
    const segments: Record<string, unknown> = {}
    for (let i = 1; i <= 25; i++) segments[`seg${i}`] = `https://cdn.example.com/videos/job-1-seg${i}.mp4`
    // What a mid-run `updateJobCheckpoint` already wrote onto the ROW — the
    // completion fields need not repeat it, and it is exactly the residue D19
    // moves off the owner-readable column.
    db.jobRow.value = { ...LIVE_ROW, output_data: { pro: { currentFinal: { url: "https://cdn.example.com/videos/job-1-seg1r.mp4" } } } }
    registerJobPolicy({ id: "p", checkResult: () => ({ verdict: "block", reason: "explicit" }) })
    expect(await applyResultGate("job-1", { output_data: segments }, "finalize")).toBe("blocked")
    const keys = storage.batchDeleteFromR2.mock.calls[0]![0] as string[]
    expect(keys).toHaveLength(26)
    expect(keys).toContain("videos/job-1-seg25.mp4")
    expect(keys).toContain("videos/job-1-seg1r.mp4")
  })
})

describe("extractJobOutputs — two extractions, and why they differ (§5.4)", () => {
  const echoed = {
    imageUrl: "https://cdn.example.com/images/job-1.png",
    maskUrl: "https://cdn.example.com/images/job-1-v1.png",
    sourceUrl: "https://someone-else.example.com/photo.jpg",
    panelUrls: ["https://cdn.example.com/images/other-job.png"],
    nested: { thumbnailUrl: "https://cdn.example.com/thumbnails/job-1.png" },
    notAUrl: "just text",
  }

  it("the POLICY sees every http(s) URL, ours or not — an empty list would fail open", () => {
    const outs = extractJobOutputs(echoed)
    expect(outs.map((o) => o.url)).toEqual([
      "https://cdn.example.com/images/job-1.png",
      "https://cdn.example.com/images/job-1-v1.png",
      "https://someone-else.example.com/photo.jpg",
      "https://cdn.example.com/images/other-job.png",
      "https://cdn.example.com/thumbnails/job-1.png",
    ])
    expect(outs.find((o) => o.url.includes("someone-else"))!.key).toBeNull()
    expect(outs.find((o) => o.role === "thumbnail")).toBeTruthy()
    expect(outs.find((o) => o.role === "mask")).toBeTruthy()
  })

  it("DELETION sees only this job's own key family — another job's asset is refused", () => {
    const held = ownedHeldObjects("job-1", extractJobOutputs(echoed))
    expect(held.map((h) => h.key)).toEqual([
      "images/job-1.png",
      "images/job-1-v1.png",
      "thumbnails/job-1.png",
    ])
    expect(held.map((h) => h.index)).toEqual([0, 1, 2])
  })

  it("ownership is by key stem, so a new deliverable prefix inherits the rule", () => {
    expect(isOwnedObjectKey("job-1", "reference-sheets/job-1.png")).toBe(true)
    expect(isOwnedObjectKey("job-1", "lottie/job-1.json")).toBe(true)
    expect(isOwnedObjectKey("job-1", "videos/job-1-v3.mp4")).toBe(true)
    expect(isOwnedObjectKey("job-1", "images/job-2.png")).toBe(false)
    expect(isOwnedObjectKey("job-1", "images/job-10.png")).toBe(false)
  })

  it("the family is the `<jobId>-` STEM PREFIX — a plugin's segment keys are ours too (F4)", () => {
    // generate-video-pro checkpoints `videos/<jobId>-seg1.mp4` and a rolling
    // stitched final mid-run, and every engine stem is built off the CURRENT
    // job's id (`${ctx.jobId}-seg${i}`, `-lastframe`, `-anchor-start`,
    // `-lipsync-ref-v3`, `-video-audio`). A family that admitted only `<jobId>`
    // and `<jobId>-v<i>` neither withheld nor deleted any of them.
    expect(isOwnedObjectKey("job-1", "videos/job-1-seg1.mp4")).toBe(true)
    expect(isOwnedObjectKey("job-1", "videos/job-1-seg10-lastframe.png")).toBe(true)
    expect(isOwnedObjectKey("job-1", "audios/job-1-video-audio.mp3")).toBe(true)
    expect(isOwnedObjectKey("job-1", "videos/job-1-v3.mp4")).toBe(true)
    // A CONTINUATION's parent-owned objects stay excluded: every stem is built
    // from the running job's own id, so `<parentJobId>-segN` is the parent's
    // deliverable and a child's block must not delete it.
    expect(isOwnedObjectKey("child-1", "videos/parent-1-seg2.mp4")).toBe(false)
    // The digit pin the prefix must not swallow.
    expect(isOwnedObjectKey("job-1", "images/job-10.png")).toBe(false)
    expect(isOwnedObjectKey("job-1", "images/job-1extra.png")).toBe(false)
  })

  it("WITHHOLDING is capped for the review UI; DELETION is not (nothing is silently skipped)", () => {
    // A 10-segment checkpoint carries far more owned refs than the preview cap:
    // `held_objects` is what a human pages through (and what the review route
    // indexes into from client input), so it stays bounded — but a block that
    // deleted only the first 17 would leave the tail live at guessable public
    // keys forever.
    const many: Record<string, unknown> = {}
    for (let i = 1; i <= 40; i++) many[`seg${i}`] = `https://cdn.example.com/videos/job-1-seg${i}.mp4`
    const outs = extractJobOutputs(many)
    expect(ownedHeldObjects("job-1", outs)).toHaveLength(MAX_HELD_OBJECTS)
    expect(ownedHeldObjects("job-1", outs, Number.POSITIVE_INFINITY)).toHaveLength(40)
  })

  /**
   * THE RELAYED HOLD (F6). Under the shared-bucket passthrough the output key
   * of a relayed job is the FAR end's — its stem is `relay_job_id`, not the
   * near job id — so the key-family fence dropped every one of them and
   * `held_objects` was written EMPTY. The review queue then 404s on every
   * index and the human has to approve or reject media they cannot see.
   *
   * The fix widens the accepted STEM, bounded by a server-written column, and
   * does NOT exempt relayed rows from the fence: deletion still asks the near
   * job only, so invariant 9 holds with no second guard.
   */
  it("a relayed job's far-end output IS withheld, keyed on the far stem", () => {
    const relayed = { imageUrl: "https://cdn.example.com/images/cloud-9.png" }
    const outs = extractJobOutputs(relayed)

    // Without the relay stem the fence drops it — the bug.
    expect(ownedHeldObjects("job-1", outs)).toEqual([])

    const held = ownedHeldObjects("job-1", outs, MAX_HELD_OBJECTS, "cloud-9")
    expect(held.map((h) => h.key)).toEqual(["images/cloud-9.png"])
    // Variants of the far job ride along on the same `${stem}-` rule.
    expect(
      ownedHeldObjects(
        "job-1",
        extractJobOutputs({ a: "https://cdn.example.com/images/cloud-9-v1.png" }),
        MAX_HELD_OBJECTS,
        "cloud-9",
      ).map((h) => h.key),
    ).toEqual(["images/cloud-9-v1.png"])
    // And a third party's key is still refused.
    expect(
      ownedHeldObjects(
        "job-1",
        extractJobOutputs({ a: "https://cdn.example.com/images/someone-else.png" }),
        MAX_HELD_OBJECTS,
        "cloud-9",
      ),
    ).toEqual([])
  })

  it("DELETION of that same held_objects array still deletes nothing (invariant 9)", async () => {
    const held = ownedHeldObjects(
      "job-1",
      extractJobOutputs({ imageUrl: "https://cdn.example.com/images/cloud-9.png" }),
      MAX_HELD_OBJECTS,
      "cloud-9",
    )
    expect(held).toHaveLength(1)
    // deleteOwnedObjects re-filters by the NEAR job id, so a far-stem entry is
    // dropped there — no import of the S3 client is even reached.
    await expect(deleteOwnedObjects("job-1", held)).resolves.toBe(0)
  })

  it("mediaKind travels with the outputs so a policy can fail closed on an empty list", () => {
    expect(mediaKindOf({ videoUrl: "x" })).toBe("video")
    expect(mediaKindOf({ audioUrl: "x" })).toBe("audio")
    expect(mediaKindOf({ imageUrl: "x" })).toBe("image")
    expect(mediaKindOf({ text: "x" })).toBe("other")
  })

  it("a 3D model result is its own kind, never `other`: a policy is told what it is deciding on", () => {
    expect(mediaKindOf({ modelUrl: "x", modelFormat: "glb", modelFileName: "model.glb" })).toBe("model3d")
    expect(mediaKindOf({ modelArchiveUrl: "x", modelFormat: "obj", modelFileName: "model-obj.zip" })).toBe("model3d")
    // The model fields decide, whatever else the output names beside them.
    expect(mediaKindOf({ modelUrl: "x", thumbnailImageUrl: "y" })).toBe("model3d")
    // Only a model's own two link fields count: a setting that merely mentions a model does not.
    expect(mediaKindOf({ imageUrl: "x", model: "some-model", modelFormat: "glb" })).toBe("image")
    for (const output of [
      { modelUrl: "https://cdn.example.com/models/job-1.glb" },
      { modelUrl: "https://cdn.example.com/models/job-1.usdz" },
      { modelUrl: "https://cdn.example.com/models/job-1.3mf" },
      { modelUrl: "https://cdn.example.com/models/job-1.stl" },
      { modelArchiveUrl: "https://cdn.example.com/models/job-1.zip" },
    ]) {
      const [held] = ownedHeldObjects("job-1", extractJobOutputs(output))
      expect(held, JSON.stringify(output)).toMatchObject({ kind: "model3d", index: 0 })
    }
    // A ZIP outside the model folder is not called a model.
    expect(ownedHeldObjects("job-1", extractJobOutputs({ bundleUrl: "https://cdn.example.com/exports/job-1.zip" }))[0]).toMatchObject({ kind: "other" })
  })
})

/**
 * The shared "this held job will not be published" primitives.
 *
 * Reject, the TTL expiry and the owner's own cancel are the same three writes
 * with different words, so they are ONE code path — and these are its only
 * direct tests: `job-policy-review.test.ts` and `hold-expiry.test.ts` both mock
 * this module away.
 *
 * The first assertion is the one that matters. `held_completion_fields` mixes
 * real jobs columns with the NON-column settlement inputs (`metered`,
 * `meteredCost`, `extraNonProviderCredits`). Spreading it whole onto the failure
 * UPDATE makes PostgREST refuse the write, `markJobFailed` return false, and the
 * reject answer "lost_race" — leaving the job parked forever with its credits
 * reserved, on every single reject.
 */
describe("rejectHeldJobRow", () => {
  const HELD = {
    id: "job-1",
    status: "pending_review",
    user_id: "u1",
    held_completion_fields: {
      provider: "kie", provider_cost: 0.4, display_cost: 12,
      metered: true, meteredCost: 0.4, extraNonProviderCredits: 3,
    },
    held_objects: [{ key: "videos/job-1.mp4", kind: "video", index: 0 }],
  }
  const INPUT = {
    userMessage: "Rejected by a reviewer",
    machineReason: "reviewer: nudity",
    policyId: "review",
    hookPoint: "review" as const,
    verdict: "reject" as const,
    resolverUserId: "admin-1",
    resolverEmail: "admin@example.com",
  }

  beforeEach(() => { db.jobRow.value = { ...HELD } })

  it("a parked row an administrator restricted (migration 581) is not rejected: its bytes are evidence", async () => {
    db.jobRow.value = { ...HELD, restricted_at: "2026-11-01T00:00:00Z" }
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: false, reason: "restricted" })
    expect(failure.markJobFailed).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })

  it("replays only the REAL columns — never the settlement keys, which are not columns", async () => {
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: true, refunded: 1 })
    const extra = (failure.markJobFailed.mock.calls[0]![1] as Record<string, any>).extra as Record<string, unknown>
    expect(extra).toMatchObject({ provider: "kie", provider_cost: 0.4, display_cost: 12 })
    for (const k of ["metered", "meteredCost", "extraNonProviderCredits"]) {
      expect(extra).not.toHaveProperty(k)
    }
    expect(extra).toMatchObject({
      // Symmetry with the block path: a rejected row publishes nothing either.
      output_data: null,
      held_output_data: null,
      held_completion_fields: null,
      held_objects: null,
    })
  })

  it("is the ONLY writer allowed to fail a parked row, and says so explicitly", async () => {
    await rejectHeldJobRow("job-1", INPUT)
    const arg = failure.markJobFailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.from).toEqual(["pending_review"])
    expect(arg.error_message).toBe("Rejected by a reviewer")
    // PolicyBlockHint admits only request|result: a reviewer's rejection is a
    // decision about a RESULT.
    expect(arg.error_hint).toEqual({
      kind: "policy-block", policyId: "review", reason: "Rejected by a reviewer", hookPoint: "result",
    })
  })

  it("R61: `refunded` counts the platform's reversal of a metered job's settled charge (a reservation already committed refunds 0 itself)", async () => {
    credits.refundReservedCreditsForJob.mockResolvedValueOnce(0)
    platformRefund.refundSettledLlmCharges.mockResolvedValueOnce(1)
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: true, refunded: 1 })
  })

  it("R61: a platform refund that THROWS never stops the reject — the object is deleted and the decision recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    platformRefund.refundSettledLlmCharges.mockRejectedValueOnce(new Error("rpc down"))
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: true, refunded: 1 })
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["videos/job-1.mp4"])
    expect(audit.recordJobPolicyDecision).toHaveBeenCalled()
  })

  it("refunds, deletes the owned object and records the resolver — only after the CAS won", async () => {
    await rejectHeldJobRow("job-1", INPUT)
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    // R61: a metered job's charge settled before it was parked is reversed with it.
    expect(platformRefund.refundSettledLlmCharges).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["videos/job-1.mp4"])
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({
      jobId: "job-1", hookPoint: "review", verdict: "reject", policyId: "review",
      reason: "reviewer: nudity", resolverUserId: "admin-1", resolverEmail: "admin@example.com",
    })
  })

  it("a lost CAS moves no money and deletes nothing", async () => {
    failure.markJobFailed.mockResolvedValueOnce(false)
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: false, reason: "lost_race" })
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })

  it("refuses a row that is not parked, and a row that is gone", async () => {
    db.jobRow.value = { ...HELD, status: "completed" }
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: false, reason: "not_held" })
    db.jobRow.value = null
    expect(await rejectHeldJobRow("job-1", INPUT)).toEqual({ ok: false, reason: "not_found" })
    expect(failure.markJobFailed).not.toHaveBeenCalled()
  })
})

describe("withdrawHeldJob — the owner's own cancel wins (D17)", () => {
  const HELD = {
    id: "job-1",
    status: "pending_review",
    user_id: "u1",
    held_objects: [{ key: "videos/job-1.mp4", kind: "video", index: 0 }],
  }
  beforeEach(() => { db.jobRow.value = { ...HELD } })

  it("cancels (not fails) the row, refunds, deletes and records `withdrawn`", async () => {
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: true, refunded: 1 })
    const cas = db.updateArgs[0]!
    expect(cas.status).toBe("cancelled")
    expect(cas.held_output_data).toBeNull()
    expect(cas.held_objects).toBeNull()
    expect(db.inArgs[0]).toEqual(["pending_review"])
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["videos/job-1.mp4"])
    expect(audit.recordJobPolicyDecision.mock.calls[0]![0]).toMatchObject({
      hookPoint: "review", verdict: "withdrawn", policyId: "review",
    })
    // A cancel is not a failure: markJobFailed must not be involved at all.
    expect(failure.markJobFailed).not.toHaveBeenCalled()
    // R57: its side holds go with it — the open ones settled, the charged ones refunded (as when the
    // reading sat inside the reservation refunded above).
    expect(sideHolds.settleSideHoldsAfterFlip).toHaveBeenCalledWith(["job-1"])
    // R57 / R61: and what was already charged — the job's own settled metered charge and its side
    // holds — is reversed by the platform refund (after the open ones settled).
    expect(platformRefund.refundSettledLlmCharges).toHaveBeenCalledWith("job-1")
    expect(platformRefund.refundSettledLlmCharges.mock.invocationCallOrder[0]).toBeGreaterThan(sideHolds.settleSideHoldsAfterFlip.mock.invocationCallOrder[0]!)
  })

  it("R61: `refunded` counts the reversal; a reversal that THROWS never stops the withdraw", async () => {
    credits.refundReservedCreditsForJob.mockResolvedValueOnce(0)
    platformRefund.refundSettledLlmCharges.mockResolvedValueOnce(2)
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: true, refunded: 2 })
    vi.spyOn(console, "error").mockImplementation(() => {})
    db.jobRow.value = { ...HELD }
    db.heldUpdateRows.value = [{ id: "job-1" }]
    platformRefund.refundSettledLlmCharges.mockRejectedValueOnce(new Error("rpc down"))
    sideHolds.settleSideHoldsAfterFlip.mockRejectedValueOnce(new Error("boom"))
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: true, refunded: 1 })
    expect(audit.recordJobPolicyDecision).toHaveBeenCalledTimes(2)
  })

  it("a parked row an administrator restricted (migration 581) is left as it is: no cancel, no money, no delete", async () => {
    db.jobRow.value = { ...HELD, restricted_at: "2026-11-01T00:00:00Z" }
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: false, reason: "restricted" })
    expect(db.updateArgs).toEqual([])
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
  })

  it("a lost CAS moves no money and deletes nothing", async () => {
    db.heldUpdateRows.value = []
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: false, reason: "lost_race" })
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("refuses a row that is not parked", async () => {
    db.jobRow.value = { ...HELD, status: "completed" }
    expect(await withdrawHeldJob("job-1")).toEqual({ ok: false, reason: "not_held" })
    expect(db.updateArgs).toEqual([])
  })
})

/** A content check's result block under `record` (a severe answer): refunded, as every block was before 940. */
const BLOCK = { message: "Not allowed here.", mode: "record", severe: true, fromCheckError: false } as const

describe("the content check's result block (lib/content-check-result.ts)", () => {
  it("fails the job with the check's sentence, refunds it, deletes what it stored, and records no policy decision", async () => {
    const outcome = await applyContentCheckResultBlock("job-1", { output_data: OUT, provider_cost: 0.4 }, BLOCK)
    expect(outcome).toBe("blocked")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("Not allowed here.")
    expect(arg.error_hint).toEqual({ kind: "policy-block", policyId: "content-check", reason: "Not allowed here.", hookPoint: "result" })
    expect(arg.extra).toMatchObject({ provider_cost: 0.4, output_data: null })
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    expect(audit.recordJobPolicyDecision).not.toHaveBeenCalled()
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
  })

  it("a cancel that won the row: no refund, nothing deleted, reported under the check's own name, never as a policy decision", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, BLOCK)).toBe("blocked")
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(reports.insertAppReport.mock.calls.map((c) => c[0])).toEqual([expect.objectContaining({ node: "content-check", kind: "content-check-result-lost-race", jobId: "job-1" })])
    expect(audit.setDecisionApplied).not.toHaveBeenCalled()
    expect(warn.mock.calls.flat().join(" ")).toMatch(/\[content-check\] job job-1/)
    warn.mockRestore()
  })

  it("a database error on the block's write is tried once more, and a landed second try blocks as usual", async () => {
    failure.markJobFailedDetailed.mockResolvedValueOnce("error").mockResolvedValueOnce("flipped")
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, BLOCK)).toBe("blocked")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(2)
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
  })

  it("a database error twice: the completion goes on unblocked, with an alert naming the job (never a silent block)", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("error")
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, BLOCK)).toBe("allow")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(2)
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(" ")).toMatch(/\[ALERT\] \[content-check\] job job-1/)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it("a row confirmed absent: nothing to block", async () => {
    db.jobRow.value = null
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, BLOCK)).toBe("allow")
    expect(failure.markJobFailedDetailed).not.toHaveBeenCalled()
  })
})

describe("a content check's result block that keeps its charge (decided 2026-12-09)", () => {
  const KEPT = "This result was blocked by our content rules. Credits for this run are not returned."
  const ENFORCE = { message: "This result was blocked by our content rules.", mode: "enforce", severe: false, fromCheckError: false } as const
  const REPLAY = { metered: true, meteredCost: 0.4 }
  // The completion funnel's own step-5 settle, handed in (lib/finalized-settle.ts).
  const SETTLE = vi.fn(async () => {})
  const CTX = { funnel: "finalize", commitReplay: REPLAY, checkId: "check-1", settle: SETTLE } as const
  const touched = (table: string) => db.from.mock.calls.some((c) => c[0] === table)

  beforeEach(() => {
    edition.credits = true
    charge.planKeptCharge.mockReset().mockResolvedValue({ replay: REPLAY, holdId: "log-kept" })
    charge.keepBlockedCharge.mockReset().mockResolvedValue("kept")
  })

  it("fails the job with the kept sentence, its hint and the mark in ONE compare-and-set, settles after it, refunds nothing and deletes the files", async () => {
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT, provider_cost: 0.4 }, ENFORCE, CTX)).toBe("blocked")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(1)
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe(KEPT)
    expect(arg.error_hint).toEqual({ kind: "policy-block", policyId: "content-check", reason: KEPT, hookPoint: "result", creditsKept: true })
    expect(arg.extra).toMatchObject({ provider_cost: 0.4, output_data: null, billing_charged_block: true })
    // The completion's inputs, and the one hold the charge is kept on.
    expect(arg.extra.charged_block_replay).toEqual({ ...REPLAY, keptHoldId: "log-kept" })
    expect(charge.planKeptCharge).toHaveBeenCalledWith("job-1", expect.objectContaining({ id: "job-1" }), CTX)
    expect(charge.keepBlockedCharge).toHaveBeenCalledWith("job-1", "check-1", { settle: SETTLE })
    // The settle follows the flip, never precedes it; the files go before the settle (a slow or crashed
    // settle never leaves a blocked result at its public keys).
    expect(charge.keepBlockedCharge.mock.invocationCallOrder[0]!).toBeGreaterThan(failure.markJobFailedDetailed.mock.invocationCallOrder[0]!)
    expect(storage.batchDeleteFromR2.mock.invocationCallOrder[0]!).toBeLessThan(charge.keepBlockedCharge.mock.invocationCallOrder[0]!)
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
  })

  it("a severe answer keeps the charge too", async () => {
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, { ...ENFORCE, severe: true }, CTX)).toBe("blocked")
    expect((failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>).extra).toMatchObject({ billing_charged_block: true })
    expect(charge.keepBlockedCharge).toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
  })

  it("the mark's write fails (a database without its columns yet): written again without it, the plain sentence and the refund — never delivered", async () => {
    failure.markJobFailedDetailed.mockResolvedValueOnce("error").mockResolvedValueOnce("flipped")
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(2)
    const plain = failure.markJobFailedDetailed.mock.calls[1]![1] as Record<string, any>
    expect(plain.error_message).toBe("This result was blocked by our content rules.")
    expect(plain.error_hint).toEqual({ kind: "policy-block", policyId: "content-check", reason: "This result was blocked by our content rules.", hookPoint: "result" })
    expect(plain.extra).not.toHaveProperty("billing_charged_block")
    expect(plain.extra).not.toHaveProperty("charged_block_replay")
    expect(charge.keepBlockedCharge).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalled()
  })

  it("the marked write and both plain writes fail: the completion goes on with an alert, as before, and no money moves", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("error")
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("allow")
    expect(failure.markJobFailedDetailed).toHaveBeenCalledTimes(3)
    expect(charge.keepBlockedCharge).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(" ")).toMatch(/\[ALERT\] \[content-check\] job job-1/)
    error.mockRestore()
  })

  it("a marked compare-and-set that matched nothing (a cancel won) moves no money: no settle, no refund, reported", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(charge.keepBlockedCharge).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(platformRefund.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-result-lost-race" }))
    warn.mockRestore()
  })

  it("a marked write that errored but landed (its answer lost) is this block's own: files deleted, the charge kept, no lost-race report", async () => {
    failure.markJobFailedDetailed
      .mockImplementationOnce(async () => {
        db.jobRow.value = { ...LIVE_ROW, status: "failed", error_hint: { kind: "policy-block", policyId: "content-check", reason: KEPT, hookPoint: "result", creditsKept: true } }
        return "error"
      })
      .mockResolvedValueOnce("missed")
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    expect(charge.keepBlockedCharge).toHaveBeenCalledWith("job-1", "check-1", { settle: SETTLE })
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a plain write that errored but landed is this block's own too: refunded and deleted, no lost-race report", async () => {
    charge.planKeptCharge.mockResolvedValue(null)
    failure.markJobFailedDetailed
      .mockImplementationOnce(async () => {
        db.jobRow.value = { ...LIVE_ROW, status: "failed", error_hint: { kind: "policy-block", policyId: "content-check", reason: "This result was blocked by our content rules.", hookPoint: "result" } }
        return "error"
      })
      .mockResolvedValueOnce("missed")
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalled()
    expect(charge.keepBlockedCharge).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("after an errored write, a row another writer ended (a cancel) is still a lost race: no money, no delete, reported", async () => {
    failure.markJobFailedDetailed
      .mockImplementationOnce(async () => {
        db.jobRow.value = { ...LIVE_ROW, status: "cancelled" }
        return "error"
      })
      .mockResolvedValueOnce("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(charge.keepBlockedCharge).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-result-lost-race" }))
    warn.mockRestore()
  })

  it("no completion figures to keep it with: refunded, the plain sentence, and recorded as not kept", async () => {
    charge.planKeptCharge.mockResolvedValue(null)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, { checkId: "check-1", settle: SETTLE })).toBe("blocked")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.error_message).toBe("This result was blocked by our content rules.")
    expect(arg.extra).not.toHaveProperty("billing_charged_block")
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(touched("content_checks")).toBe(true)
    expect(db.updateArgs).toContainEqual({ charge_kept: false })
  })

  it.each([
    ["a check that could not answer", { ...ENFORCE, fromCheckError: true }, CTX, true],
    ["a block in record (a severe answer)", { ...ENFORCE, mode: "record", severe: true }, CTX, false],
    ["no record of the check", ENFORCE, { ...CTX, checkId: null }, false],
    ["no settle handed in by the funnel", ENFORCE, { ...CTX, settle: undefined }, true],
  ] as const)("%s: refunded as before, and the charge is never planned", async (_name, block, ctx, recorded) => {
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, block, ctx)).toBe("blocked")
    expect(charge.planKeptCharge).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(touched("content_checks")).toBe(recorded)
  })

  it("a deployment without credits: refunded as before, nothing planned and nothing new written", async () => {
    edition.credits = false
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(charge.planKeptCharge).not.toHaveBeenCalled()
    expect(touched("content_checks")).toBe(false)
  })

  it("a caller's own columns never carry the mark, kept or not", async () => {
    charge.planKeptCharge.mockResolvedValue(null)
    const forged = { output_data: OUT, billing_charged_block: true, charged_block_replay: { metered: true } }
    expect(await applyContentCheckResultBlock("job-1", forged, ENFORCE, CTX)).toBe("blocked")
    const arg = failure.markJobFailedDetailed.mock.calls[0]![1] as Record<string, any>
    expect(arg.extra).not.toHaveProperty("billing_charged_block")
    expect(arg.extra).not.toHaveProperty("charged_block_replay")
  })
})


describe("a content check's result block that holds the files for review (decided 2026-12-09)", () => {
  const ENFORCE = { message: "This result was blocked by our content rules.", mode: "enforce", severe: false, fromCheckError: false } as const
  const REPLAY = { metered: true, meteredCost: 0.4 }
  const SETTLE = vi.fn(async () => {})
  const CTX = { funnel: "finalize", commitReplay: REPLAY, checkId: "check-1", settle: SETTLE } as const
  const settings = config as unknown as { CONTENT_CHECK_HOLD_FILES?: string; STORAGE_DELETES?: string }
  const inputs = () => failure.markJobFailedDetailed.mock.calls.map((c) => c[1] as Record<string, unknown>)
  const FAILED_ROW = { server_output: { stored: { "videos/job-1-master.mov": 9 } } }
  const HOLD = { kind: "hold", input: {}, record: {}, extraOutputs: [] }
  const FINISHED = { outcome: { status: "held", planned: 1, held: 1 }, purgeKeys: ["images/job-1.png"] }
  const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0]!

  beforeEach(() => {
    edition.credits = true
    settings.CONTENT_CHECK_HOLD_FILES = "on"
    delete settings.STORAGE_DELETES
    charge.planKeptCharge.mockReset().mockResolvedValue({ replay: REPLAY, holdId: "log-kept" })
    charge.keepBlockedCharge.mockReset().mockResolvedValue("kept")
    // A holding failure hands back the row it failed, as the funnel does.
    failure.markJobFailedDetailed.mockImplementation(async (_id: string, input: Record<string, unknown>) => {
      ;(input.keepStoredObjects as ((row: unknown) => void) | undefined)?.(FAILED_ROW)
      return "flipped"
    })
  })
  afterEach(() => {
    delete settings.CONTENT_CHECK_HOLD_FILES
    delete settings.STORAGE_DELETES
  })

  it("switched off: no key on the failure, nothing held or read, the files deleted at once, then the settle, then the edge asked last", async () => {
    delete settings.CONTENT_CHECK_HOLD_FILES
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(order(charge.keepBlockedCharge)).toBeLessThan(order(hold.purge))
    expect(hold.purge).toHaveBeenCalledWith("job-1", ["images/job-1.png"])
    expect(inputs()).toHaveLength(1)
    expect(inputs()[0]).not.toHaveProperty("keepStoredObjects")
    expect(hold.begin).toHaveBeenCalledWith(expect.objectContaining({ jobId: "job-1", checkId: null, keptStoredObjects: false, failedRow: null }))
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    // No hold record read or written.
    expect(db.updateArgs.some((u) => "held_state" in u)).toBe(false)
    settings.CONTENT_CHECK_HOLD_FILES = "off"
    charge.planKeptCharge.mockResolvedValue(null)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, { ...ENFORCE, mode: "record", severe: true }, CTX)).toBe("blocked")
    expect(inputs()[1]).not.toHaveProperty("keepStoredObjects")
    expect(db.from.mock.calls.some((c) => c[0] === "content_checks")).toBe(false)
    // A refunded block: the refund first, the edge purge last.
    expect(credits.refundReservedCreditsForJob.mock.invocationCallOrder[0]!).toBeLessThan(hold.purge.mock.invocationCallOrder[1]!)
  })

  it("on, a kept charge: the hold's record right after the failure, then the files, then the settle", async () => {
    hold.begin.mockResolvedValueOnce(HOLD)
    hold.finish.mockResolvedValueOnce(FINISHED)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(typeof inputs()[0]!.keepStoredObjects).toBe("function")
    // The stored keys come from the failure's own row.
    expect(hold.begin).toHaveBeenCalledWith({ jobId: "job-1", checkId: "check-1", keptStoredObjects: true, failedRow: FAILED_ROW, outputDatas: [OUT, null], set: null })
    expect(hold.finish).toHaveBeenCalledWith(HOLD)
    expect(order(failure.markJobFailedDetailed)).toBeLessThan(order(hold.begin))
    expect(order(hold.begin)).toBeLessThan(order(hold.finish))
    expect(order(hold.finish)).toBeLessThan(order(charge.keepBlockedCharge))
    // The edge purge last, after the settle, with the files the finish handled.
    expect(hold.purge).toHaveBeenCalledWith("job-1", ["images/job-1.png"])
    expect(order(charge.keepBlockedCharge)).toBeLessThan(order(hold.purge))
    expect(credits.refundReservedCreditsForJob).not.toHaveBeenCalled()
    // The hold runs the deleters itself: the gate deletes nothing on its own.
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("on, a refunded block: the hold's record right after the failure and before the refunds, the files after them", async () => {
    charge.planKeptCharge.mockResolvedValue(null)
    db.jobRow.value = { ...LIVE_ROW, input_data: { setHoldCreditId: "kling-image-4:x3" } }
    hold.begin.mockResolvedValueOnce(HOLD)
    hold.finish.mockResolvedValueOnce(FINISHED)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(hold.begin).toHaveBeenCalledWith(expect.objectContaining({ keptStoredObjects: true, set: { setCount: 3 } }))
    expect(order(failure.markJobFailedDetailed)).toBeLessThan(order(hold.begin))
    expect(order(hold.begin)).toBeLessThan(order(credits.refundReservedCreditsForJob))
    expect(order(credits.refundReservedCreditsForJob)).toBeLessThan(order(hold.finish))
    // The edge purge last, after the refund is recorded.
    expect(order(hold.finish)).toBeLessThan(order(hold.purge))
    const recorded = db.from.mock.calls.findIndex((c) => c[0] === "content_checks")
    expect(recorded).toBeGreaterThan(-1)
    expect(db.from.mock.invocationCallOrder[recorded]!).toBeLessThan(order(hold.purge))
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("every write of the block carries it: a retry never discards the files before the copy", async () => {
    failure.markJobFailedDetailed.mockResolvedValueOnce("error").mockResolvedValueOnce("error")
    hold.begin.mockResolvedValueOnce(HOLD)
    hold.finish.mockResolvedValueOnce(FINISHED)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(inputs()).toHaveLength(3)
    for (const input of inputs()) expect(typeof input.keepStoredObjects).toBe("function")
    expect(hold.begin).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["a block the checker marked severe", { ...ENFORCE, severe: true }, CTX, {}],
    ["no record of the check", ENFORCE, { ...CTX, checkId: null }, {}],
    ["a deployment that deletes nothing", ENFORCE, CTX, { STORAGE_DELETES: "skip" }],
  ] as const)("%s: never held, the files deleted at once as before", async (_name, block, ctx, extra) => {
    Object.assign(settings, extra)
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, block, ctx)).toBe("blocked")
    expect(inputs()[0]).not.toHaveProperty("keepStoredObjects")
    expect(hold.begin).toHaveBeenCalledWith(expect.objectContaining({ checkId: null, keptStoredObjects: false }))
    expect(db.updateArgs.some((u) => "held_state" in u)).toBe(false)
  })

  it("a cancel that won the row: nothing held, nothing deleted", async () => {
    failure.markJobFailedDetailed.mockResolvedValue("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, CTX)).toBe("blocked")
    expect(hold.begin).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("a policy's own block never holds, whatever the switch says", async () => {
    registerJobPolicy({ id: "strict", checkResult: () => ({ verdict: "block", reason: "r", userMessage: "Refused." }) })
    expect(await applyResultGate("job-1", { output_data: OUT }, "finalize")).toBe("blocked")
    expect(inputs()[0]).not.toHaveProperty("keepStoredObjects")
    expect(hold.begin).not.toHaveBeenCalled()
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
  })
})
