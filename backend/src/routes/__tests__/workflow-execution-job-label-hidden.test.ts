/**
 * A standalone job listed as a run (`jobToExecutionSummary`,
 * routes/workflow-execution.ts) on a deployment that hides its provider
 * details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): a job whose
 * input names no node type is never labelled with the column that names what
 * served it; a wrapper's marker ("use-case") still is, being no provider. With
 * the variable unset, every label is what it was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/app-settings-version.js", () => ({
  appSettingsVersion: async () => null,
  appSettingsChangedSince: async () => false,
  forgetAppSettingsVersion: () => {},
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  hasOrganizations: () => false,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/orchestration-queue.js", () => ({ orchestrationQueue: { add: vi.fn() } }))
vi.mock("@/lib/queue.js", () => ({
  videoQueue: { add: vi.fn(), getJob: vi.fn().mockResolvedValue(null), remove: vi.fn() },
  renderQueue: { add: vi.fn() },
  redis: {},
  tryRemoveFromQueue: vi.fn(),
}))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => null }))
vi.mock("@/ee/billing/credits.js", () => ({ unpricedMeteredLlmOfRun: () => null, CreditsService: { refundCredits: vi.fn() } }))
vi.mock("@/ee/routes/credits.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

import { jobToExecutionSummary } from "../workflow-execution.js"

const job = (provider: string | null, inputData: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  status: "completed",
  provider,
  input_data: inputData,
  credits: 10,
  started_at: "2026-10-06T10:00:01Z",
  completed_at: "2026-10-06T10:00:20Z",
})

/** The one node state's label of a job listed as a run. */
function labelOf(row: Record<string, unknown>, isAdmin = false): unknown {
  const states = jobToExecutionSummary(row, isAdmin).nodeStates as Record<string, { nodeType: unknown }>
  return Object.values(states)[0]!.nodeType
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("jobToExecutionSummary — a job's label", () => {
  it("unset: the node type, else the provider column, else unknown", () => {
    expect(labelOf(job("kie", { type: "generate-image" }))).toBe("generate-image")
    expect(labelOf(job("kie"))).toBe("kie")
    expect(labelOf(job("use-case"))).toBe("use-case")
    expect(labelOf(job("component", { componentName: "Hero shot" }))).toBe("Hero shot")
    expect(labelOf(job(null))).toBe("unknown")
  })

  it.each([
    ["the owner", false],
    ["an admin", true],
  ])("hidden: %s never reads the serving provider as a job's label", (_who, isAdmin) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(labelOf(job("kie"), isAdmin)).toBe("unknown")
    expect(labelOf(job("replicate"), isAdmin)).toBe("unknown")
    expect(labelOf(job("kie", { type: "generate-image" }), isAdmin)).toBe("generate-image")
  })

  it("hidden: a wrapper's marker is no provider, and stays a label", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(labelOf(job("use-case"))).toBe("use-case")
    expect(labelOf(job("component", { componentName: "Hero shot" }))).toBe("Hero shot")
  })

  it("hidden: the rest of the summary is as it was", () => {
    const unset = jobToExecutionSummary(job("kie", { type: "generate-image" }))
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(JSON.stringify(jobToExecutionSummary(job("kie", { type: "generate-image" })))).toBe(JSON.stringify(unset))
  })
})
