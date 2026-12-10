/**
 * The result hook under enforce (decided 2026-12-09), through the real run and
 * mode table: a failing result fails the job through the job-policy gate's
 * own content-check block (withheld there, its charge kept or refunded), with the platform's
 * sentence for a result; a passing one completes; record never blocks. Only
 * the settings, the check's record, the gate and the rows read are stubbed.
 * The checker is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  settings: null as unknown,
  recorded: [] as Array<Record<string, unknown>>,
  stored: [] as unknown[],
  block: vi.fn(async (..._args: unknown[]) => "blocked"),
}))

vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({ content_check_settings: h.settings }) }))
vi.mock("@/lib/content-check-audit.js", () => ({
  recordContentCheck: async (row: Record<string, unknown>) => {
    h.recorded.push(row)
    return "00000000-0000-4000-8000-0000000000c8"
  },
}))
vi.mock("@/lib/content-check-sent-texts.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-sent-texts.js")>()),
  storeSentTexts: async (row: unknown) => {
    h.stored.push(row)
    return true
  },
}))
vi.mock("@/lib/job-policy-gate.js", () => ({ applyContentCheckResultBlock: h.block }))
// The job's request was checked: its row is there; no result row yet.
vi.mock("@/lib/supabase.js", () => {
  const filters: Array<[string, string]> = []
  const filter = {
    eq: (column: string, value: string) => (filters.push([column, value]), filter),
    in: () => filter,
    limit: async () => {
      const hook = [...filters].reverse().find(([column]) => column === "hook")?.[1]
      const rows = hook === "request" ? [{ hook: "request", supplier: "fal", model: "model-a", job_type: "generate-image", user_id: "00000000-0000-4000-8000-0000000000e5" }] : []
      return { data: rows, error: null }
    },
  }
  return { supabase: { from: () => ({ select: () => filter }) } }
})

import { CONTENT_CHECK_RESULT_MESSAGE, clearContentChecker, registerContentChecker } from "../content-check.js"
import { checkJobResult } from "../content-check-result.js"

const JOB = "00000000-0000-4000-8000-0000000000d4"
const fields = { status: "completed", output_data: { imageUrl: "https://example.test/out.png" } }

function answers(outcome: "pass" | "fail" | "skipped"): void {
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "continue", maxWaitMs: 60_000, check: async () => ({ outcome }) })
}

beforeEach(() => {
  h.settings = { request: "enforce", result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} }
  h.recorded = []
  h.stored = []
  h.block.mockClear()
})

afterEach(() => clearContentChecker())

describe("the result hook under enforce", () => {
  it("a failing result fails the job through the gate's block, with the result's sentence; it keeps no text", async () => {
    answers("fail")
    expect(await checkJobResult(JOB, fields)).toBe("blocked")
    expect(h.block).toHaveBeenCalledWith(
      JOB,
      fields,
      expect.objectContaining({ message: CONTENT_CHECK_RESULT_MESSAGE, mode: "enforce", severe: false, fromCheckError: false }),
      { checkId: "00000000-0000-4000-8000-0000000000c8" },
    )
    expect(h.recorded.at(-1)).toMatchObject({ hook: "result", mode: "enforce", decision: "blocked", severe: false })
    expect(h.stored).toEqual([])
  })

  it("a passing or skipped result completes", async () => {
    for (const outcome of ["pass", "skipped"] as const) {
      clearContentChecker()
      answers(outcome)
      expect(await checkJobResult(JOB, fields)).toBe("continue")
    }
    expect(h.block).not.toHaveBeenCalled()
  })

  it("under record, the same failing result completes, recorded as a block that would have happened", async () => {
    h.settings = { ...(h.settings as object), result: "record" }
    answers("fail")
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(h.block).not.toHaveBeenCalled()
    expect(h.recorded.at(-1)).toMatchObject({ hook: "result", mode: "record", decision: "would_block" })
  })
})
