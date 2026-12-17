/**
 * What a deployment's external wallet said about a pipeline step it declined
 * (`GET /v1/pipelines/:id` → `walletRefusal`): the newest settled job of the
 * pipeline, when the wallet declined it and said why or offered a step.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

type Answer = { data: unknown; error: unknown }
const calls: Array<{ readonly op: string; readonly args: readonly unknown[] }> = []
let answer: Answer | (() => never) = { data: [], error: null }

vi.mock("../supabase.js", () => {
  const chain = {
    select: (...args: unknown[]) => { calls.push({ op: "select", args }); return chain },
    eq: (...args: unknown[]) => { calls.push({ op: "eq", args }); return chain },
    is: (...args: unknown[]) => { calls.push({ op: "is", args }); return chain },
    in: (...args: unknown[]) => { calls.push({ op: "in", args }); return chain },
    order: (...args: unknown[]) => { calls.push({ op: "order", args }); return chain },
    limit: async (...args: unknown[]) => {
      calls.push({ op: "limit", args })
      return typeof answer === "function" ? answer() : answer
    },
  }
  return { supabase: { from: (table: string) => { calls.push({ op: "from", args: [table] }); return chain } } }
})

import { PIPELINE_STATUSES_WITH_WALLET_REFUSAL, pipelineWalletRefusal } from "../pipeline-wallet-refusal.js"

const declined = (fields: Record<string, unknown>) => ({ status: "failed", error_hint: { kind: "credits", code: "external_wallet_denied", ...fields } })

beforeEach(() => {
  calls.length = 0
  answer = { data: [], error: null }
  vi.stubEnv("DEPLOYMENT_WALLET_URL", "https://wallet.example/api")
  vi.stubEnv("DEPLOYMENT_WALLET_TOKEN", "test-token")
  vi.stubEnv("DEPLOYMENT_WALLET_SSO_PROVIDER", "example-sso")
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("pipelineWalletRefusal", () => {
  it("names what the wallet said when the pipeline's newest settled job is one it declined", async () => {
    answer = { data: [declined({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" })], error: null }

    expect(await pipelineWalletRefusal("p1", "u1")).toEqual({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" })
    // The owner's jobs of this pipeline outside the Trash, settled ones only, newest first.
    expect(calls).toEqual([
      { op: "from", args: ["jobs"] },
      { op: "select", args: ["status, error_hint"] },
      { op: "eq", args: ["pipeline_id", "p1"] },
      { op: "eq", args: ["user_id", "u1"] },
      { op: "is", args: ["deleted_at", null] },
      { op: "in", args: ["status", ["completed", "failed"]] },
      { op: "order", args: ["completed_at", { ascending: false, nullsFirst: false }] },
      { op: "limit", args: [1] },
    ])
  })

  it("a later step that went through, or failed for another reason, names nothing", async () => {
    answer = { data: [{ status: "completed", error_hint: null }], error: null }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
    answer = { data: [{ status: "failed", error_hint: { kind: "credits", code: "insufficient_credits" } }], error: null }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
    answer = { data: [], error: null }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
  })

  it("a stored refusal is read again by the shared rules: a decline that said nothing, or an unsafe link, offers nothing", async () => {
    answer = { data: [declined({})], error: null }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
    answer = { data: [declined({ reason: "daily_cap", offer: "upgrade", actionUrl: "javascript:alert(1)" })], error: null }
    expect(await pipelineWalletRefusal("p1", "u1")).toEqual({ reason: "daily_cap" })
  })

  it("never throws: a failed read names nothing", async () => {
    answer = { data: null, error: { message: "boom" } }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
    answer = () => { throw new Error("socket hang up") }
    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
  })

  it("where no external wallet is configured, makes no read at all", async () => {
    vi.unstubAllEnvs()
    vi.stubEnv("DEPLOYMENT_WALLET_URL", "")
    vi.stubEnv("DEPLOYMENT_WALLET_TOKEN", "")
    vi.stubEnv("DEPLOYMENT_WALLET_SSO_PROVIDER", "")
    answer = { data: [declined({ reason: "daily_cap" })], error: null }

    expect(await pipelineWalletRefusal("p1", "u1")).toBeUndefined()
    expect(calls).toEqual([])
  })

  it("is read for a pipeline under way or failed, never for one that finished or was stopped", () => {
    expect([...PIPELINE_STATUSES_WITH_WALLET_REFUSAL].sort()).toEqual(["awaiting_approval", "failed", "running"])
  })
})
