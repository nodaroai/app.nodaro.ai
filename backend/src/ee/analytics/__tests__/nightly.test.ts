import { describe, expect, it, vi } from "vitest"
import { runNightly, statusOf, type NightlyStep, type RunLog, type StepReport } from "../nightly.js"

function log() {
  const notes: StepReport[][] = []
  const finished: { status: string; steps: readonly StepReport[] }[] = []
  const out: RunLog = {
    start: async () => "run-1",
    note: async (_id, steps) => { notes.push([...steps]) },
    finish: async (_id, status, steps) => { finished.push({ status, steps }) },
  }
  return { log: out, notes, finished }
}

const step = (name: string, over: Partial<NightlyStep> = {}): NightlyStep => ({ name, run: async () => ({ detail: { rows: 1 } }), ...over })
const fails = (message: string) => ({ run: async () => { throw new Error(message) } })

describe("the nightly run", () => {
  it("runs its steps in order and writes each down as it ends", async () => {
    const { log: l, notes, finished } = log()
    const report = await runNightly([step("money"), step("models")], l, "schedule")
    expect(report).toMatchObject({ id: "run-1", status: "ok" })
    expect(notes.map((n) => n.map((r) => r.step))).toEqual([["money"], ["money", "models"]])
    expect(finished).toEqual([{ status: "ok", steps: report.steps }])
    expect(report.steps[0]).toMatchObject({ step: "money", status: "ok", detail: { rows: 1 } })
  })

  it("goes on after a step that failed, and skips the ones that need it", async () => {
    const { log: l } = log()
    const report = await runNightly([step("money", fails("no answer")), step("models", { needs: ["money"] }), step("visits")], l, "schedule")
    expect(report.status).toBe("partial")
    expect(report.steps.map((s) => [s.step, s.status, s.problem])).toEqual([
      ["money", "failed", "no answer"],
      ["models", "skipped", "waits for money"],
      ["visits", "ok", undefined],
    ])
  })

  it("does not count a step that is off as one that failed, and does not run it", async () => {
    const run = vi.fn()
    const { log: l } = log()
    const report = await runNightly([step("warehouse", { off: () => "there is no warehouse", run }), step("models")], l, "admin")
    expect(report.status).toBe("ok")
    expect(report.steps[0]).toMatchObject({ status: "skipped", problem: "there is no warehouse" })
    expect(run).not.toHaveBeenCalled()
  })

  it("skips a step that needs one that is off", async () => {
    const { log: l } = log()
    const report = await runNightly([step("a", { off: () => "off" }), step("b", { needs: ["a"] })], l, "admin")
    expect(report.steps[1]!.status).toBe("skipped")
  })

  it("counts a step that did its work badly as failed, with what it has to say", async () => {
    const { log: l } = log()
    const report = await runNightly([step("copy", { run: async () => ({ problem: "2 tables failed", detail: { ok: 14, failed: 2 } }) })], l, "schedule")
    expect(report.steps[0]).toMatchObject({ status: "failed", problem: "2 tables failed", detail: { ok: 14, failed: 2 } })
    expect(report.status).toBe("failed")
  })

  it("goes on when its log cannot be written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { log: l } = log()
    const report = await runNightly([step("a"), step("b")], { ...l, note: async () => { throw new Error("down") } }, "schedule")
    expect(report.steps).toHaveLength(2)
    warn.mockRestore()
  })

  it("keeps a problem short", async () => {
    const { log: l } = log()
    const report = await runNightly([step("a", fails("x".repeat(5_000)))], l, "schedule")
    expect(report.steps[0]!.problem).toHaveLength(500)
  })
})

describe("how a run went", () => {
  const r = (status: StepReport["status"]): StepReport => ({ step: "s", status, ms: 0 })
  it.each([
    [[r("ok"), r("skipped")], "ok"],
    [[r("ok"), r("failed")], "partial"],
    [[r("failed"), r("skipped")], "failed"],
    [[], "ok"],
  ])("%j is %s", (reports, status) => {
    expect(statusOf(reports as StepReport[])).toBe(status)
  })
})
