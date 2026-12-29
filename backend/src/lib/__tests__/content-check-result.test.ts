/**
 * The content check's result hook (`lib/content-check-result.ts`, decided
 * 2026-12-08): inert with no checker (no query), off with the hook off, run
 * only for a job whose request was checked in this install, on the pictures or
 * the video the job stored, and a block that fails the job through the
 * job-policy gate's own block. The run itself is stubbed. Every fixture is
 * invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({ active: vi.fn(), check: vi.fn(), checkedHere: vi.fn() }))
const gate = vi.hoisted(() => ({ block: vi.fn() }))
const db = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  error: null as { message: string } | null,
  filters: [] as Array<[string, string]>,
  /** The suppliers the current read keeps (its `.in("supplier", …)`), cleared once it is answered. */
  suppliers: null as string[] | null,
  reads: 0,
}))

vi.mock("@/lib/content-check-run.js", () => ({ contentCheckActive: run.active, runContentCheck: run.check, requestCheckedHere: run.checkedHere }))
vi.mock("@/lib/job-policy-gate.js", () => ({ applyContentCheckResultBlock: gate.block }))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))
vi.mock("@/lib/supabase.js", () => {
  const filter = {
    eq: (column: string, value: string) => (db.filters.push([column, value]), filter),
    in: (column: string, values: readonly string[]) => (db.filters.push([column, values.join(",")]), (db.suppliers = [...values]), filter),
    limit: async () => {
      db.reads++
      // The hook this read filtered on is the newest ["hook", …] filter.
      const hook = [...db.filters].reverse().find(([column]) => column === "hook")?.[1]
      const suppliers = db.suppliers
      db.suppliers = null
      const rows = db.rows.filter((r) => (r.hook ?? "request") === hook && (!suppliers || suppliers.includes(String(r.supplier))))
      return { data: db.error ? null : rows, error: db.error }
    },
  }
  return { supabase: { from: () => ({ select: () => filter }) } }
})

import { clearContentChecker, registerContentChecker } from "../content-check.js"
import { checkJobResult, resultCheckItems, resultIsModel3d } from "../content-check-result.js"

const JOB = "00000000-0000-4000-8000-0000000000d4"
const USER = "00000000-0000-4000-8000-0000000000e5"
const fields = { status: "completed", output_data: { imageUrl: "https://example.test/out.png" } }
const requestRow = { hook: "request", supplier: "replicate", model: "model-x", job_type: "generate-image", user_id: USER }

beforeEach(() => {
  run.active.mockReset()
  run.active.mockResolvedValue(true)
  run.check.mockReset()
  run.check.mockResolvedValue({ decision: "pass", texts: [], block: null, checkId: "row-1" })
  run.checkedHere.mockReset()
  run.checkedHere.mockReturnValue(false)
  gate.block.mockReset()
  gate.block.mockResolvedValue("blocked")
  db.rows = [requestRow]
  db.error = null
  db.filters = []
  db.reads = 0
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: async () => ({ verdict: "pass" }) as never })
})

afterEach(() => clearContentChecker())

describe("inert unless a checker is registered and the result hook is on", () => {
  it("with no checker: the completion goes on, nothing read, nothing run", async () => {
    clearContentChecker()
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.active).not.toHaveBeenCalled()
    expect(db.reads).toBe(0)
  })

  it("the result hook off: nothing read", async () => {
    run.active.mockResolvedValue(false)
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.active).toHaveBeenCalledWith("result")
    expect(db.reads).toBe(0)
  })

  it("a result with no picture or video (a sound, a text): nothing read", async () => {
    expect(await checkJobResult(JOB, { output_data: { audioUrl: "https://example.test/a.mp3", text: "x" } })).toBe("continue")
    expect(db.reads).toBe(0)
  })
})

describe("a 3D model result (the check opens pictures and video, never a model)", () => {
  const model = { status: "completed", output_data: { modelUrl: "https://example.test/models/j.glb", modelFormat: "glb", modelFileName: "model.glb" } }
  const packaged = { status: "completed", output_data: { modelArchiveUrl: "https://example.test/models/j.zip", modelFormat: "obj", modelFileName: "model-obj.zip" } }

  it("is named as one, and is not an item the checker is handed", () => {
    expect(resultIsModel3d(model.output_data)).toBe(true)
    expect(resultIsModel3d(packaged.output_data)).toBe(true)
    expect(resultIsModel3d(fields.output_data)).toBe(false)
    expect(resultIsModel3d({ model: "model-x", modelFormat: "glb" })).toBe(false)
    expect(resultCheckItems(model.output_data)).toEqual([])
  })

  it("of a job whose request was checked: the checker is not run on it, it is said in the log with the job, and the completion goes on to the result policy, which is told it is a 3D model", async () => {
    db.rows = [requestRow]
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    for (const result of [model, packaged]) expect(await checkJobResult(JOB, result)).toBe("continue")
    expect(run.check).not.toHaveBeenCalled()
    expect(gate.block).not.toHaveBeenCalled()
    expect(logged.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringMatching(new RegExp(`job ${JOB}: .*3D model.*not checked.*result policy`)),
      expect.stringMatching(new RegExp(`job ${JOB}: .*3D model.*not checked.*result policy`)),
    ])
    logged.mockRestore()
  })

  it("of a job whose request no checked supplier saw (the default provider's included): nothing is said", async () => {
    db.rows = [{ ...requestRow, supplier: "kie" }]
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await checkJobResult(JOB, model)).toBe("continue")
    expect(logged).not.toHaveBeenCalled()
    expect(run.check).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  it("a model result with a picture beside it: the picture is checked as any picture is", async () => {
    db.rows = [requestRow]
    await checkJobResult(JOB, { output_data: { ...model.output_data, imageUrl: "https://example.test/preview.png" } })
    expect(run.check).toHaveBeenCalledTimes(1)
    expect(run.check.mock.calls[0]![0].items).toEqual([{ kind: "image", role: "imageUrl", url: "https://example.test/preview.png" }])
  })
})

describe("only a job whose request was checked", () => {
  it("reads this job's request row, then its result rows, in this install", async () => {
    await checkJobResult(JOB, fields)
    expect(db.filters).toEqual([
      ["job_id", JOB], ["hook", "request"], ["runtime_env", "env-a"], ["supplier", "alternate-route,fal,replicate"],
      ["job_id", JOB], ["hook", "result"], ["runtime_env", "env-a"],
    ])
  })

  // The default provider's request check (decided 2026-12-10) is never what stands for the job's request.
  it("a request check of the default provider (kie) is never read: its result is not checked, blocked, kept or refunded", async () => {
    db.rows = [{ hook: "request", supplier: "kie", model: "model-k", job_type: "generate-image", user_id: USER }]
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.check).not.toHaveBeenCalled()
    expect(gate.block).not.toHaveBeenCalled()
  })

  it("a job with a default provider's request check beside another supplier's is checked under the other's", async () => {
    db.rows = [{ hook: "request", supplier: "kie", model: "model-k", job_type: "generate-image", user_id: USER }, requestRow]
    await checkJobResult(JOB, fields)
    expect(run.check).toHaveBeenCalledWith(expect.objectContaining({ hook: "result", supplier: "replicate", model: "model-x" }))
  })

  it("a result whose check already answered is not checked again", async () => {
    db.rows = [requestRow, { hook: "result", decision: "would_block", check_error: null }]
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.check).not.toHaveBeenCalled()
  })

  it.each([
    ["blocked", { hook: "result", decision: "blocked", check_error: null }],
    ["could not answer", { hook: "result", decision: "skipped", check_error: "timed_out" }],
  ])("a result whose earlier check %s is checked again", async (_name, earlier) => {
    db.rows = [requestRow, earlier]
    run.check.mockResolvedValue({ decision: "blocked", texts: [], block: { message: "refused" }, checkId: "row-2" })
    expect(await checkJobResult(JOB, fields)).toBe("blocked")
    expect(run.check).toHaveBeenCalledTimes(1)
  })

  it("no request row: the result is not looked at", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    db.rows = []
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.check).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it("no request row for a job whose request this process checked: logged with the job, the result not looked at", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    db.rows = []
    run.checkedHere.mockReturnValue(true)
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.checkedHere).toHaveBeenCalledWith(JOB)
    expect(run.check).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(" ")).toMatch(new RegExp(`job ${JOB}: its request was checked in this process`))
    error.mockRestore()
  })

  it("a lookup that fails: the completion goes on, logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    db.error = { message: "connection reset" }
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.check).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("checks the result under the request's supplier, model, type and owner", async () => {
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(run.check).toHaveBeenCalledWith({
      hook: "result",
      jobId: JOB,
      supplier: "replicate",
      model: "model-x",
      jobType: "generate-image",
      userId: USER,
      items: [{ kind: "image", role: "imageUrl", url: "https://example.test/out.png" }],
    })
  })
})

describe("what the check answers", () => {
  it.each(["pass", "would_block", "would_rewrite", "skipped"])("%s: the completion goes on", async (decision) => {
    run.check.mockResolvedValue({ decision, texts: [], block: null, checkId: "row-1" })
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    expect(gate.block).not.toHaveBeenCalled()
  })

  it("a block: the job fails through the gate's own block, with the block, the check's record and what the completion knew", async () => {
    const block = { message: "Not allowed here.", reason: "content-check", mode: "enforce", severe: false, fromCheckError: false }
    run.check.mockResolvedValue({ decision: "blocked", texts: [], block, checkId: "row-1" })
    expect(await checkJobResult(JOB, fields)).toBe("blocked")
    expect(gate.block).toHaveBeenCalledWith(JOB, fields, block, { checkId: "row-1" })
    const replay = { metered: true, meteredCost: 0.4 }
    const settle = async () => {}
    expect(await checkJobResult(JOB, fields, { funnel: "finalize", commitReplay: replay, settle })).toBe("blocked")
    expect(gate.block).toHaveBeenLastCalledWith(JOB, fields, block, { funnel: "finalize", commitReplay: replay, settle, checkId: "row-1" })
  })

  it("a block on a row that is gone: the completion's own write decides", async () => {
    run.check.mockResolvedValue({ decision: "blocked", texts: [], block: { message: "Not allowed here.", reason: "content-check" }, checkId: "row-1" })
    gate.block.mockResolvedValue("allow")
    expect(await checkJobResult(JOB, fields)).toBe("continue")
  })

  it("a failure of its own never stops the completion", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    run.check.mockRejectedValue(new Error("boom"))
    expect(await checkJobResult(JOB, fields)).toBe("continue")
    error.mockRestore()
  })
})

describe("the items a result shows", () => {
  it("the video, never its thumbnail", () => {
    expect(resultCheckItems({ videoUrl: "https://example.test/v.mp4", thumbnailUrl: "https://example.test/t.jpg" })).toEqual([
      { kind: "video", role: "videoUrl", url: "https://example.test/v.mp4" },
    ])
  })

  it("every picture of a set, each once; else the one picture", () => {
    expect(resultCheckItems({ imageUrl: "https://example.test/1.png", imageUrls: ["https://example.test/1.png", "https://example.test/2.png", "https://example.test/1.png"] })).toEqual([
      { kind: "image", role: "imageUrls.0", url: "https://example.test/1.png" },
      { kind: "image", role: "imageUrls.1", url: "https://example.test/2.png" },
    ])
    expect(resultCheckItems({ imageUrl: "https://example.test/1.png" })).toEqual([{ kind: "image", role: "imageUrl", url: "https://example.test/1.png" }])
    expect(resultCheckItems(null)).toEqual([])
  })
})
