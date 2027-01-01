import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { CallLLMRefusalError, CallLLMTruncatedError, CallLLMValidationError } from "../llms/call-llm.js"
import { retryFailedScenePlan, scenePlanErrorCode } from "../scene-plan-retry.js"

type Row = { id: string; pipeline_id: string; entity_type: string; status: string; metadata: Record<string, unknown> | null }
let row: Row

/** One `pipeline_entities` row behind the filters the retry uses. */
function db(): SupabaseClient {
  const query = (patch?: Partial<Row>) => {
    const filters: Array<[string, unknown]> = []
    const hit = () => filters.every(([col, value]) => row[col as keyof Row] === value)
    const run = () => {
      if (!hit()) return { data: [], error: null }
      if (patch) Object.assign(row, patch)
      return { data: [{ id: row.id }], error: null }
    }
    const chain = {
      select: () => chain,
      eq: (col: string, value: unknown) => (filters.push([col, value]), chain),
      maybeSingle: async () => ({ data: hit() ? { ...row } : null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    }
    return chain
  }
  return { from: () => ({ select: () => query(), update: (patch: Partial<Row>) => query(patch) }) } as unknown as SupabaseClient
}

beforeEach(() => {
  row = { id: "e1", pipeline_id: "p1", entity_type: "scene", status: "failed", metadata: { scene_index: 2, plan_error: "invalid_plan" } }
})

describe("retryFailedScenePlan", () => {
  it("puts the scene back in line without its old reason, and starts one drive", async () => {
    const start = vi.fn(async () => undefined)
    expect(await retryFailedScenePlan(db(), "p1", "e1", start)).toEqual({ ok: true })
    expect(row).toMatchObject({ status: "pending", metadata: { scene_index: 2 } })
    expect(row.metadata).not.toHaveProperty("plan_error")
    expect(await retryFailedScenePlan(db(), "p1", "e1", start)).toMatchObject({ ok: false, code: "entity_not_failed" })
    expect(start).toHaveBeenCalledTimes(1)
  })

  it("leaves the scene failed, with its reason, when the drive cannot be queued", async () => {
    await expect(retryFailedScenePlan(db(), "p1", "e1", async () => { throw new Error("redis down") })).rejects.toThrow("redis down")
    expect(row).toMatchObject({ status: "failed", metadata: { plan_error: "invalid_plan" } })
  })

  it("refuses an entity of another film, one that is no scene, and a scene that did not fail", async () => {
    const start = vi.fn(async () => undefined)
    expect(await retryFailedScenePlan(db(), "other", "e1", start)).toMatchObject({ status: 404 })
    row.entity_type = "character"
    expect(await retryFailedScenePlan(db(), "p1", "e1", start)).toMatchObject({ status: 409, code: "entity_not_scene" })
    row = { ...row, entity_type: "scene", status: "approved" }
    expect(await retryFailedScenePlan(db(), "p1", "e1", start)).toMatchObject({ status: 409, code: "entity_not_failed" })
    expect(start).not.toHaveBeenCalled()
  })
})

it("names why a plan failed", () => {
  expect(scenePlanErrorCode(new CallLLMValidationError("x"))).toBe("invalid_plan")
  expect(scenePlanErrorCode(new CallLLMTruncatedError("shot_list", 10))).toBe("invalid_plan")
  expect(scenePlanErrorCode(Object.create(CallLLMRefusalError.prototype))).toBe("refused")
  expect(scenePlanErrorCode(new Error("network"))).toBe("failed")
})
