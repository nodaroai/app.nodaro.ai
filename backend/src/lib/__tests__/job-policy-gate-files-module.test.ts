/**
 * The content check's result block when its files module
 * (lib/content-check-hold.ts) cannot be loaded: today's plain delete runs (the
 * deleters a holding failure skipped included), the money moves as always,
 * and the failure is logged once per process. The block is never lost to it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => {
  const row = { id: "job-1", job_type: "generate-image", user_id: "u1", workflow_execution_id: null, pipeline_id: null, parent_job_id: null, provider: "fal", started_at: null, status: "processing", output_data: null }
  const from = vi.fn((_table: string) => ({
    select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: row, error: null }), eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) }),
    update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
  }))
  return { from }
})
vi.mock("../supabase.js", () => ({ supabase: { from: db.from } }))
const settings = vi.hoisted(() => ({ config: { R2_PUBLIC_URL: "https://cdn.example.com", CONTENT_CHECK_HOLD_FILES: "on" } as Record<string, unknown> }))
vi.mock("../config.js", () => ({ config: settings.config, hasAdmin: () => true, hasCredits: () => true }))
vi.mock("../content-check-charge.js", () => ({ planKeptCharge: vi.fn(async () => null), keepBlockedCharge: vi.fn(async () => "kept") }))
const storage = vi.hoisted(() => ({
  r2KeyFromOurUrl: (url: string) => (url.startsWith("https://cdn.example.com/") ? url.slice("https://cdn.example.com/".length) : null),
  batchDeleteFromR2: vi.fn(async (keys: string[]) => ({ deleted: keys.length, errors: 0, notDeleted: [], kept: [] })),
  deleteFromR2: vi.fn(async () => undefined),
  storageChargeOf: vi.fn(async () => ({ bytes: 10, uncounted: false })),
}))
vi.mock("../storage.js", () => storage)
vi.mock("../../utils/file-validation.js", () => ({ updateStorageUsage: vi.fn(async () => {}) }))
const failure = vi.hoisted(() => ({
  markJobFailed: vi.fn(async () => true),
  markJobFailedDetailed: vi.fn(async (_id: string, input: Record<string, unknown>) => {
    ;(input.keepStoredObjects as ((row: unknown) => void) | undefined)?.({ server_output: { stored: { "videos/job-1-master.mov": 9 } } })
    return "flipped" as const
  }),
}))
vi.mock("../job-failure.js", () => failure)
const credits = vi.hoisted(() => ({ refundReservedCreditsForJob: vi.fn(async () => 1) }))
vi.mock("../credits-job-lifecycle.js", () => credits)
vi.mock("../app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))
vi.mock("../llm-platform-refund.js", () => ({ refundSettledLlmCharges: vi.fn(async () => 0) }))
const stores = vi.hoisted(() => ({ discardStoredObjectsOfFailedJob: vi.fn(async () => true), readServerOutputChecked: vi.fn(async () => ({ ok: true, serverOutput: {} })) }))
vi.mock("../job-server-output.js", () => stores)
const sets = vi.hoisted(() => ({ discardEndedSetImages: vi.fn(async () => {}), setStoreLimit: () => 4, setJobOwner: vi.fn(async () => undefined), mayBeSetPictures: () => false }))
vi.mock("../image-set-storage.js", () => sets)
// The module itself cannot be loaded.
vi.mock("../content-check-hold.js", () => {
  throw new Error("the module failed to load")
})

import { applyContentCheckResultBlock } from "../job-policy-gate.js"

const OUT = { imageUrl: "https://cdn.example.com/images/job-1.png" }
const ENFORCE = { message: "Blocked.", mode: "enforce", severe: false, fromCheckError: false } as const

beforeEach(() => {
  vi.clearAllMocks()
})

describe("the files module cannot be loaded", () => {
  it("the block goes on: the files deleted as today (the skipped deleters with the failure's own row), the refund made, logged once", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, { checkId: "check-1" })).toBe("blocked")
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith("job-1", { server_output: { stored: { "videos/job-1-master.mov": 9 } } })
    expect(stores.readServerOutputChecked).not.toHaveBeenCalled()
    expect(sets.discardEndedSetImages).toHaveBeenCalledWith("job-1")
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, { checkId: "check-1" })).toBe("blocked")
    const alerts = error.mock.calls.flat().filter((line) => /files module could not be loaded/.test(String(line)))
    expect(alerts).toHaveLength(1)
    error.mockRestore()
  })

  it("a block that never held: only the output files, as today", async () => {
    settings.config.CONTENT_CHECK_HOLD_FILES = "off"
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await applyContentCheckResultBlock("job-1", { output_data: OUT }, ENFORCE, { checkId: "check-1" })).toBe("blocked")
    expect(storage.batchDeleteFromR2).toHaveBeenCalledWith(["images/job-1.png"])
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    expect(credits.refundReservedCreditsForJob).toHaveBeenCalledWith("job-1")
    settings.config.CONTENT_CHECK_HOLD_FILES = "on"
  })
})
