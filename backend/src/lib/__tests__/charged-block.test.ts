import { describe, it, expect, vi } from "vitest"

/**
 * The kept-charge mark (lib/charged-block.ts, migration 940): the settlement
 * inputs it keeps replay the completion's own commit exactly (the review
 * approve's mapping, `heldCommitArgs`), a caller's columns never carry it, a
 * deliberate refund always wins over it, and a database without it reads as
 * "not kept".
 */
const db = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as { code?: string; message: string } | null } }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => db.answer }), in: async () => db.answer }) }) },
}))

import { chargedBlockMark, chargedBlockReplayOf, jobKeepsCharge, keepsCharge, keptHoldOf, readChargedBlock, readKeptHolds, withoutChargedBlockMark } from "../charged-block.js"
import { HELD_COMMIT_REPLAY_KEYS, addonRefundArgs, heldCommitArgs, type HeldCommitReplay } from "../job-policy.js"

/** The completions a kept charge must settle like (approve's replay cases). */
const COMPLETIONS: Record<string, HeldCommitReplay> = {
  "a fixed price": { metered: undefined, extraNonProviderCredits: undefined, meteredCost: null },
  "a metered provider cost": { metered: true, meteredCost: 0.42, extraNonProviderCredits: 0 },
  "a hold collected above": { metered: true, meteredCost: 1.25, collectOverHold: true },
  "a failed loop trim's add-on off": { metered: false, meteredCost: 0.3, extraNonProviderCredits: 4, loopTrimAddonRefundCredits: 4 },
  "an undelivered voice's add-on off": { metered: false, meteredCost: 0.3, extraNonProviderCredits: 0, voicedAudioAddonRefundCredits: 40 },
  "a set that stored fewer pictures": { metered: undefined, meteredCost: 0.2, meteredBaseCredits: 18, extraNonProviderCredits: 2 },
}

describe("the kept settlement inputs replay the completion's own commit", () => {
  it.each(Object.entries(COMPLETIONS))("%s: the same commitJobCredits arguments, stored and read back", (_name, commit) => {
    const kept = chargedBlockReplayOf(commit)
    const stored = JSON.parse(JSON.stringify(kept)) as HeldCommitReplay
    for (const fallback of [null, 0.42]) {
      expect(heldCommitArgs(kept, fallback)).toEqual(heldCommitArgs(commit, fallback))
      expect(heldCommitArgs(stored, fallback)).toEqual(heldCommitArgs(commit, fallback))
    }
    expect(kept.loopTrimAddonRefundCredits).toBe(commit.loopTrimAddonRefundCredits)
    expect(kept.voicedAudioAddonRefundCredits).toBe(commit.voicedAudioAddonRefundCredits)
    for (const run of [null, "exec-1"]) expect(addonRefundArgs(stored, run)).toEqual(addonRefundArgs(commit, run))
  })

  it("keeps the replay keys only", () => {
    const kept = chargedBlockReplayOf({ metered: true, meteredCost: 0.1, provider: "x", output_data: { a: 1 } } as unknown as HeldCommitReplay)
    expect(Object.keys(kept).every((k) => (HELD_COMMIT_REPLAY_KEYS as readonly string[]).includes(k))).toBe(true)
    expect(kept).toEqual({ metered: true, meteredCost: 0.1 })
  })

  it("the mark is the flag, those inputs, and the hold it is kept on", () => {
    expect(chargedBlockMark({ metered: true, meteredCost: 0.1 }, "log-1")).toEqual({ billing_charged_block: true, charged_block_replay: { metered: true, meteredCost: 0.1, keptHoldId: "log-1" } })
    expect(chargedBlockMark(undefined, "log-1")).toEqual({ billing_charged_block: true, charged_block_replay: { keptHoldId: "log-1" } })
  })

  it("the kept hold is read back apart from the replay, which carries the replay keys only", async () => {
    db.answer = { data: { status: "failed", billing_charged_block: true, charged_block_replay: { metered: true, keptHoldId: "log-1" }, billing_force_refund: false, usage_log_id: "log-1" }, error: null }
    const row = await readChargedBlock("job-1")
    expect(row).toMatchObject({ keptHoldId: "log-1", replay: { metered: true } })
    expect(row!.replay).not.toHaveProperty("keptHoldId")
    expect(keptHoldOf(row!)).toBe("log-1")
    // A mark written without it: the job's own reservation.
    expect(keptHoldOf({ keptHoldId: null, usageLogId: "log-2" })).toBe("log-2")
  })

  it("the admin list reads each marked job's kept hold, none for an unmarked job, none on a database without the mark", async () => {
    db.answer = {
      data: [
        { id: "job-1", billing_charged_block: true, charged_block_replay: { keptHoldId: "log-1" }, usage_log_id: "log-9" },
        { id: "job-2", billing_charged_block: true, charged_block_replay: {}, usage_log_id: "log-2" },
        { id: "job-3", billing_charged_block: false, charged_block_replay: null, usage_log_id: "log-3" },
      ],
      error: null,
    }
    expect([...(await readKeptHolds(["job-1", "job-2", "job-3"])).entries()]).toEqual([["job-1", "log-1"], ["job-2", "log-2"]])
    db.answer = { data: null, error: { code: "42703", message: "column jobs.billing_charged_block does not exist" } }
    expect((await readKeptHolds(["job-1"])).size).toBe(0)
    db.answer = { data: null, error: { code: "57014", message: "statement timeout" } }
    await expect(readKeptHolds(["job-1"])).rejects.toThrow(/statement timeout/)
  })
})

describe("a caller's columns never carry the mark", () => {
  it("the same object when it holds none (the usual case: nothing allocated)", () => {
    const fields = { output_data: { imageUrl: "x" }, provider_cost: 0.2 }
    expect(withoutChargedBlockMark(fields)).toBe(fields)
  })

  it("stripped when it does", () => {
    expect(withoutChargedBlockMark({ output_data: null, billing_charged_block: true, charged_block_replay: {} })).toEqual({ output_data: null })
  })
})

describe("whether a row keeps its charge", () => {
  it("only a failed, marked row no deliberate refund overrides", () => {
    expect(keepsCharge({ status: "failed", billing_charged_block: true, billing_force_refund: false })).toBe(true)
    expect(keepsCharge({ status: "failed", billing_charged_block: true, billing_force_refund: true })).toBe(false)
    expect(keepsCharge({ status: "failed", billing_charged_block: false })).toBe(false)
    expect(keepsCharge({ status: "completed", billing_charged_block: true })).toBe(false)
    expect(keepsCharge({ status: "cancelled", billing_charged_block: true })).toBe(false)
    expect(keepsCharge(null)).toBe(false)
  })

  it("a database without the mark yet answers not kept; any other read error throws (the caller comes back)", async () => {
    db.answer = { data: null, error: { code: "42703", message: "column jobs.billing_charged_block does not exist" } }
    expect(await jobKeepsCharge("job-1")).toBe(false)
    db.answer = { data: null, error: { code: "PGRST204", message: "Could not find the 'billing_charged_block' column" } }
    expect(await jobKeepsCharge("job-1")).toBe(false)
    db.answer = { data: null, error: { code: "57014", message: "statement timeout" } }
    await expect(jobKeepsCharge("job-1")).rejects.toThrow(/statement timeout/)
    db.answer = { data: { status: "failed", billing_charged_block: true, billing_force_refund: false }, error: null }
    expect(await jobKeepsCharge("job-1")).toBe(true)
  })
})
