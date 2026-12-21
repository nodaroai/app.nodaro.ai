import { beforeEach, describe, expect, it, vi } from "vitest"

const kie = vi.hoisted(() => ({
  calls: [] as Array<{ model: string; input: Record<string, unknown>; maxAttempts?: number; reconcile?: Record<string, unknown> }>,
  impl: (async () => ({ resultJson: { resultUrls: ["https://kie.example/hd.mp4"] }, taskId: "task-final" })) as () => Promise<unknown>,
}))
vi.mock("../client.js", async (orig) => {
  const actual = await orig<typeof import("../client.js")>()
  return {
    ...actual,
    runKieTask: async (model: string, input: Record<string, unknown>, _send?: unknown, maxAttempts?: number, _progress?: unknown, reconcile?: Record<string, unknown>) => {
      kie.calls.push({ model, input, ...(maxAttempts !== undefined ? { maxAttempts } : {}), ...(reconcile?.dimensions ? { reconcile: { dimensions: reconcile.dimensions } } : {}) })
      return kie.impl()
    },
  }
})

import { KieError } from "../client.js"
import {
  SEEDANCE_DRAFT_FINALIZE_KIE_MODEL,
  SEEDANCE_DRAFT_UNAVAILABLE_MESSAGE,
  buildSeedanceDraftFinalizeInput,
  isSeedanceDraftUnavailableError,
  runSeedanceDraftFinalize,
  seedanceDraftFinalizePollAttempts,
} from "../seedance-draft.js"
import { longRenderPollAttempts } from "../long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO } from "../poll-delay.js"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { seedanceDraftFinalizeCostUsd } from "../seedance-cost.js"

beforeEach(() => {
  kie.calls = []
  kie.impl = async () => ({ resultJson: { resultUrls: ["https://kie.example/hd.mp4"] }, taskId: "task-final" })
  delete process.env.KIE_SEEDANCE_25_OUTPUT_FORMAT
})

describe("Seedance draft finalize — KIE wire", () => {
  it("names the draft and nothing creative; 1080p; output_format is always sent", () => {
    expect(buildSeedanceDraftFinalizeInput("task-draft")).toEqual({
      draft_task_id: "task-draft",
      resolution: "1080p",
      output_format: "mp4",
    })
  })

  it("runs the draft model and returns the 1080p clip", async () => {
    const r = await runSeedanceDraftFinalize("task-draft")
    expect(kie.calls).toEqual([{ model: SEEDANCE_DRAFT_FINALIZE_KIE_MODEL, input: buildSeedanceDraftFinalizeInput("task-draft"), reconcile: { dimensions: { resolution: "1080p" } } }])
    expect(SEEDANCE_DRAFT_FINALIZE_KIE_MODEL).toBe("bytedance/seedance-2-5-draft")
    expect(r).toMatchObject({ url: "https://kie.example/hd.mp4", kieTaskId: "task-final" })
  })
})

describe("Seedance draft finalize — the 4K finish (decided 2026-12-19)", () => {
  it("names 4k on the wire; nothing else changes", () => {
    expect(buildSeedanceDraftFinalizeInput("task-draft", { resolution: "4k" })).toEqual({
      draft_task_id: "task-draft",
      resolution: "4k",
      output_format: "mp4",
    })
  })

  it("waits as a 4K Seedance 2.5 render of the take's length; 1080p keeps the default wait", () => {
    expect(seedanceDraftFinalizePollAttempts("1080p", 30)).toBeUndefined()
    const at4s = seedanceDraftFinalizePollAttempts("4k", 4)!
    expect(at4s).toBe(longRenderPollAttempts("seedance-2-5", { resolution: "4k", duration: 4 }, MAX_POLL_ATTEMPTS_VIDEO))
    expect(at4s).toBeGreaterThanOrEqual(MAX_POLL_ATTEMPTS_VIDEO)
    // A take of unknown length waits as the model's longest clip does.
    const unknown = seedanceDraftFinalizePollAttempts("4k")!
    expect(unknown).toBe(longRenderPollAttempts("seedance-2-5", { resolution: "4k", duration: 30 }, MAX_POLL_ATTEMPTS_VIDEO))
    expect(unknown).toBeGreaterThan(MAX_POLL_ATTEMPTS_VIDEO)
    expect(seedanceDraftFinalizePollAttempts("4k", 30)).toBe(unknown)
  })

  it("runs at 4K with the long wait, records the 4K rate's cost", async () => {
    const r = await runSeedanceDraftFinalize("task-draft", { resolution: "4k", renderSec: 12, billing: { billedSec: 12, hasRefVideo: false } })
    expect(kie.calls).toEqual([{
      model: SEEDANCE_DRAFT_FINALIZE_KIE_MODEL,
      input: buildSeedanceDraftFinalizeInput("task-draft", { resolution: "4k" }),
      maxAttempts: seedanceDraftFinalizePollAttempts("4k", 12),
      reconcile: { dimensions: { resolution: "4k" } },
    }])
    expect(r.cost).toBe(seedanceDraftFinalizeCostUsd(12, false, "4k"))
    expect(r.cost).toBeGreaterThan(seedanceDraftFinalizeCostUsd(12, false))
  })

  it("1080p named outright sends what an unnamed finish sends", async () => {
    await runSeedanceDraftFinalize("task-draft", { resolution: "1080p", renderSec: 12 })
    await runSeedanceDraftFinalize("task-draft")
    expect(kie.calls[0]).toEqual(kie.calls[1])
    expect(kie.calls[0]).not.toHaveProperty("maxAttempts")
  })
})

describe("Seedance draft finalize — a draft the alternate route made", () => {
  it("never sends the route's reference to this upstream, and fails deterministically", async () => {
    const err = await runSeedanceDraftFinalize("alt:route-task-1").catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toMatch(/another route/)
    expect(kie.calls).toEqual([])
  })
})

describe("Seedance draft finalize — the recorded provider cost", () => {
  it("returns what KIE bills for the seconds the finalize's charge bills, by whether the draft had a reference video", async () => {
    const ref = await runSeedanceDraftFinalize("task-draft", { billing: { billedSec: 12, hasRefVideo: true } })
    expect(ref.cost).toBe(seedanceDraftFinalizeCostUsd(12, true))
    const plain = await runSeedanceDraftFinalize("task-draft", { billing: { billedSec: 8, hasRefVideo: false } })
    expect(plain.cost).toBe(seedanceDraftFinalizeCostUsd(8, false))
    expect(ref.cost).not.toBe(plain.cost)
  })

  it("without billing there is no cost key at all", async () => {
    const r = await runSeedanceDraftFinalize("task-draft")
    expect(r).not.toHaveProperty("cost")
    expect(r).toEqual({ url: "https://kie.example/hd.mp4", kieTaskId: "task-final", providerMs: undefined })
  })

  it("the KIE request is the same in all three", async () => {
    await runSeedanceDraftFinalize("task-draft", { billing: { billedSec: 12, hasRefVideo: true } })
    await runSeedanceDraftFinalize("task-draft", { billing: { billedSec: 8, hasRefVideo: false } })
    await runSeedanceDraftFinalize("task-draft")
    const sent = { model: SEEDANCE_DRAFT_FINALIZE_KIE_MODEL, input: buildSeedanceDraftFinalizeInput("task-draft"), reconcile: { dimensions: { resolution: "1080p" } } }
    expect(kie.calls).toEqual([sent, sent, sent])
  })
})

describe("Seedance draft finalize — an expired / unknown draft", () => {
  const kieErr = (internal: string, upstream = false) => new KieError("Generation failed", internal, "Generation", upstream)

  it("a message naming the draft reference or an expiry fails deterministically with a clear message", async () => {
    for (const internal of [
      'createTask error (code 422): draft_task_id is invalid',
      'createTask error (code 400): the draft has expired',
      'createTask error (code 400): expired draft, please create a new one',
      'createTask error (code 404): Task not found',
      'createTask error (code 404): task id does not exist',
    ]) {
      kie.impl = async () => { throw kieErr(internal) }
      const err = await runSeedanceDraftFinalize("gone").catch((e: unknown) => e)
      expect(isDeterministicJobError(err), internal).toBe(true)
      expect((err as Error).message).toBe(SEEDANCE_DRAFT_UNAVAILABLE_MESSAGE)
    }
  })

  it("leaves every other failure on the normal path — generic text, a bare 'draft', network, content policy", async () => {
    for (const internal of [
      'createTask failed: 500 - {"code":500,"msg":"This field is required"}',
      "createTask failed: 500 - internal error while rendering the draft",
      "Resource not found",
      "fetch failed: ECONNRESET",
      "createTask failed: 401 - token expired",
      "createTask failed: 401 - API key has expired",
      "upload failed: the request signature expired",
    ]) {
      expect(isSeedanceDraftUnavailableError(kieErr(internal)), internal).toBe(false)
    }
    expect(isSeedanceDraftUnavailableError(new Error("draft_task_id expired"))).toBe(false)
    expect(isSeedanceDraftUnavailableError(new KieError("x", "draft_task_id expired", "Generation", true, true))).toBe(false)
    kie.impl = async () => { throw kieErr("createTask failed: 500 - internal error") }
    const err = await runSeedanceDraftFinalize("t").catch((e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(false)
  })
})
