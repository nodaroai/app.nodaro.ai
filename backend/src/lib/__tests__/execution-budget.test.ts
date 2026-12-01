// Podcast Track 0.11 — the clocks that wait on an execution from OUTSIDE its
// orchestrator (the stale sweeps, the component route, a parent's component
// node) must see the same budget excess the orchestrator grew its own cap by.
// They rebuild it from rows through the SAME per-job budget function
// (`declaredJobBudgetMs` over `jobs.job_type` + `input_data`), and read it only
// once their base limit is spent — so an unbudgeted run costs no extra query
// and times out exactly as before.
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Edl, EdlSegment } from "@nodaro/shared/edl"

const db = vi.hoisted(() => ({
  /** jobs rows by execution id (the budget scan). */
  childJobs: new Map<string, Array<Record<string, unknown>>>(),
  /** node_states by execution id. */
  nodeStates: new Map<string, Record<string, unknown>>(),
  /** jobs rows by id (the component-wrapper lookup). */
  jobsById: new Map<string, Record<string, unknown>>(),
  queries: [] as string[],
  failJobs: false,
  /** workflow_executions.status by id (default "running"). */
  execStatus: new Map<string, string>(),
  /** The workflow_executions read answers an error. */
  failExec: false,
  /** workflow_executions.user_id by id (default "owner"). */
  execOwner: new Map<string, string>(),
}))

vi.mock("../supabase.js", () => {
  function builder(table: string) {
    const filters: Record<string, unknown> = {}
    let columns = ""
    const b: Record<string, unknown> = {}
    b.select = (c: string) => { columns = c; return b }
    b.eq = (col: string, v: unknown) => { filters[`eq:${col}`] = v; return b }
    b.in = (col: string, v: unknown) => { filters[`in:${col}`] = v; return b }
    const resolve = () => {
      db.queries.push(`${table}:${columns}`)
      // A `user_id` filter is APPLIED (a row with none is "owner"'s), so a read
      // that leaves it out sees another user's rows and the test catches it.
      const ownerOk = (owner: unknown) => filters["eq:user_id"] === undefined || (owner ?? "owner") === filters["eq:user_id"]
      if (table === "workflow_executions") {
        const id = filters["eq:id"] as string
        if (db.failExec) return { data: null, error: { message: "db down" } }
        return {
          data: db.nodeStates.has(id) && ownerOk(db.execOwner.get(id))
            ? { node_states: db.nodeStates.get(id), status: db.execStatus.get(id) ?? "running" }
            : null,
          error: null,
        }
      }
      if (db.failJobs) throw new Error("db down")
      if (filters["eq:workflow_execution_id"] !== undefined) {
        const names = filters["in:job_type"] as string[]
        const rows = (db.childJobs.get(filters["eq:workflow_execution_id"] as string) ?? [])
          .filter((r) => names.includes(r.job_type as string))
          .filter((r) => ownerOk(r.user_id))
        return { data: rows, error: null }
      }
      const ids = filters["in:id"] as string[]
      const rows = ids.map((id) => db.jobsById.get(id)).filter((r): r is Record<string, unknown> => !!r)
        .filter((r) => (filters["in:provider"] as unknown[] | undefined)?.includes(r.provider) ?? r.provider === filters["eq:provider"])
        .filter((r) => ownerOk(r.user_id))
      return { data: rows, error: null }
    }
    b.maybeSingle = async () => resolve()
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
      try { return Promise.resolve(resolve()).then(res, rej) } catch (e) { return Promise.reject(e).then(res, rej) }
    }
    return b
  }
  return { supabase: { from: (t: string) => builder(t) } }
})

import { BudgetedDeadline, executionBudgetExcessMs, executionMayDispatchBudgetedJob } from "../execution-budget.js"
import { budgetExcessMs, declaredJobBudgetMs } from "../job-budget.js"
import { ROUTED_WAIT_BUDGET_MS } from "../routed-wait.js"

const MIN = 60_000

function edlOf(minutes: number): Edl {
  const segments: EdlSegment[] = Array.from({ length: minutes }, (_, i) => ({
    id: `s${i}`, inMs: i * MIN, outMs: (i + 1) * MIN, video: "A",
  })) as EdlSegment[]
  return { version: 1, clock: "master", sources: [{ id: "A", url: "https://f.test/a.mp4", kind: "video" }], segments } as unknown as Edl
}
const applyEdlRow = (minutes: number, output: "video" | "audio" = "video") => ({
  job_type: "apply-edl",
  input_data: { edl: edlOf(minutes), output, quality: "final", type: "apply-edl", node_id: "n" },
})
const excessOf = (row: ReturnType<typeof applyEdlRow>) => budgetExcessMs(declaredJobBudgetMs("apply-edl", row.input_data))

beforeEach(() => {
  db.childJobs.clear(); db.nodeStates.clear(); db.jobsById.clear(); db.queries.length = 0; db.failJobs = false
  db.execStatus.clear(); db.failExec = false; db.execOwner.clear()
})

describe("executionBudgetExcessMs", () => {
  it("sums the excess of the execution's budgeted child jobs — through the same per-job budget", async () => {
    const long = applyEdlRow(180)
    const alsoLong = applyEdlRow(150, "audio")
    const short = applyEdlRow(2, "audio") // one source, audio only: its budget (~86 min) fits inside 90
    db.childJobs.set("exec-1", [long, alsoLong, short, { job_type: "generate-image", input_data: {} }])
    db.nodeStates.set("exec-1", {})
    const total = await executionBudgetExcessMs("exec-1", "owner")
    expect(excessOf(long)).toBeGreaterThan(0)
    expect(excessOf(alsoLong)).toBeGreaterThan(0)
    expect(excessOf(short)).toBe(0)
    expect(total).toBe(excessOf(long) + excessOf(alsoLong))
  })

  it("adds the routed wait of each routed plain-generation run (lib/routed-wait.ts), and of no other run", async () => {
    const routed = (job_type: string, routed_wait: unknown, provider_kind = "alternate-route") => ({ job_type, provider_kind, routed_wait, input_data: {} })
    db.childJobs.set("exec-1", [
      routed("image-to-video", true),
      routed("text-to-video", true),
      routed("image-to-video", null), // on the route, not routed by the policy
      routed("text-to-video", true, "kie-standard"), // not held by a route
    ])
    db.nodeStates.set("exec-1", {})
    expect(await executionBudgetExcessMs("exec-1", "owner")).toBe(2 * budgetExcessMs(ROUTED_WAIT_BUDGET_MS))
    // Another user's rows never stretch the clock.
    db.childJobs.set("exec-1", [{ ...routed("image-to-video", true), user_id: "attacker" }])
    expect(await executionBudgetExcessMs("exec-1", "owner")).toBe(0)
  })

  it("is 0 for an execution that dispatched nothing budgeted", async () => {
    db.childJobs.set("exec-1", [{ job_type: "generate-image", input_data: {} }])
    db.nodeStates.set("exec-1", { a: { status: "running", jobId: "j-a" } })
    db.jobsById.set("j-a", { provider: "kie", input_data: {} })
    expect(await executionBudgetExcessMs("exec-1", "owner")).toBe(0)
  })

  it("adds a component node's INNER execution, recursively (the wrapper's _executionId)", async () => {
    const inner = applyEdlRow(200)
    const deep = applyEdlRow(160)
    db.childJobs.set("outer", [])
    db.nodeStates.set("outer", { comp: { status: "running", jobId: "wrap-1" } })
    db.jobsById.set("wrap-1", { provider: "component", input_data: { _executionId: "inner" } })
    db.childJobs.set("inner", [inner])
    db.nodeStates.set("inner", { comp2: { status: "running", jobIds: ["wrap-2"] } })
    db.jobsById.set("wrap-2", { provider: "component", input_data: { _executionId: "deep" } })
    db.childJobs.set("deep", [deep])
    db.nodeStates.set("deep", {})
    expect(await executionBudgetExcessMs("outer", "owner")).toBe(excessOf(inner) + excessOf(deep))
  })

  it("a use-case wrapper's inner run's budget excess counts like a component's", async () => {
    const inner = applyEdlRow(180)
    db.childJobs.set("outer", [])
    db.nodeStates.set("outer", { tighten: { status: "running", jobId: "uc-wrap" } })
    db.jobsById.set("uc-wrap", { provider: "use-case", input_data: { _executionId: "uc-inner" } })
    db.childJobs.set("uc-inner", [inner])
    db.nodeStates.set("uc-inner", {})
    expect(excessOf(inner)).toBeGreaterThan(0)
    expect(await executionBudgetExcessMs("outer", "owner")).toBe(excessOf(inner))
    // …and a job of any other provider is never followed.
    db.jobsById.set("uc-wrap", { provider: "kie", input_data: { _executionId: "uc-inner" } })
    expect(await executionBudgetExcessMs("outer", "owner")).toBe(0)
  })

  it("uses the caller's node_states when given (no row read) and survives a cycle", async () => {
    db.childJobs.set("a", [applyEdlRow(180)])
    db.jobsById.set("w", { provider: "component", input_data: { _executionId: "a" } })
    const got = await executionBudgetExcessMs("a", "owner", { x: { jobId: "w" } })
    expect(got).toBe(excessOf(applyEdlRow(180)))
    expect(db.queries.some((q) => q.startsWith("workflow_executions"))).toBe(false)
  })

  it("attacker: budgeted jobs another user pointed at this execution do not stretch its clock", async () => {
    // Before 474 a browser could insert its own `jobs` row naming any
    // execution — with an EDL long enough to keep a dead run waiting for hours.
    db.childJobs.set("exec-1", [{ ...applyEdlRow(600), user_id: "attacker" }])
    db.nodeStates.set("exec-1", {})
    expect(await executionBudgetExcessMs("exec-1", "owner")).toBe(0)
  })

  it("attacker: a wrapper id in node_states, or a wrapper's inner run, that is someone else's counts for nothing", async () => {
    // node_states is the run owner's to write, and a wrapper's `_executionId`
    // is a pointer: neither may lead this read into another user's run.
    db.childJobs.set("outer", [])
    db.nodeStates.set("outer", { a: { status: "running", jobId: "their-wrap" }, b: { status: "running", jobId: "my-wrap" } })
    db.jobsById.set("their-wrap", { provider: "component", user_id: "victim", input_data: { _executionId: "their-inner" } })
    db.jobsById.set("my-wrap", { provider: "component", input_data: { _executionId: "victim-run" } })
    db.childJobs.set("their-inner", [{ ...applyEdlRow(200), user_id: "victim" }])
    db.nodeStates.set("their-inner", {})
    db.execOwner.set("their-inner", "victim")
    db.childJobs.set("victim-run", [{ ...applyEdlRow(300), user_id: "victim" }])
    db.nodeStates.set("victim-run", { cut: { status: "pending", nodeType: "apply-edl" } })
    db.execOwner.set("victim-run", "victim")
    expect(await executionBudgetExcessMs("outer", "owner")).toBe(0)
    expect(await executionMayDispatchBudgetedJob("outer", "owner")).toBe(false)
    expect(await executionMayDispatchBudgetedJob("victim-run", "owner")).toBe(false)
  })

  it("a failed read counts as 0 — the caller stays on its default limit", async () => {
    db.failJobs = true
    db.nodeStates.set("exec-1", {})
    expect(await executionBudgetExcessMs("exec-1", "owner")).toBe(0)
  })
})

// The other half of the answer an outside clock needs: a long render the run
// has NOT dispatched yet has no job row, so the excess cannot see it. A clock
// that asks at minute 30 while the run is still transcribing must not read
// "nothing budgeted" and give up on a render that starts at minute 40.
describe("executionMayDispatchBudgetedJob — a long render the run has not reached yet", () => {
  it("a budgeted node that has not settled, in a running execution → true (pending or dispatched)", async () => {
    db.nodeStates.set("e", { t: { status: "running", nodeType: "transcribe" }, cut: { status: "pending", nodeType: "apply-edl" } })
    expect(await executionMayDispatchBudgetedJob("e", "owner")).toBe(true)
    db.nodeStates.set("e", { cut: { status: "running", nodeType: "apply-edl", jobId: "j" } })
    expect(await executionMayDispatchBudgetedJob("e", "owner")).toBe(true)
  })

  it("every budgeted node settled (completed / failed / skipped) → false", async () => {
    for (const status of ["completed", "failed", "skipped"]) {
      db.nodeStates.set("e", { t: { status: "running", nodeType: "transcribe" }, cut: { status, nodeType: "apply-edl" } })
      expect(await executionMayDispatchBudgetedJob("e", "owner"), status).toBe(false)
    }
  })

  it("nothing budgeted in the run → false", async () => {
    db.nodeStates.set("e", { a: { status: "pending", nodeType: "generate-image" }, b: { status: "running", nodeType: "llm-chat" } })
    expect(await executionMayDispatchBudgetedJob("e", "owner")).toBe(false)
  })

  it("an execution that is over dispatches nothing, whatever its node states say → false", async () => {
    for (const status of ["completed", "failed", "cancelled", "timed_out", "stopping", "discarded"]) {
      db.nodeStates.set("e", { cut: { status: "pending", nodeType: "apply-edl" } })
      db.execStatus.set("e", status)
      expect(await executionMayDispatchBudgetedJob("e", "owner"), status).toBe(false)
    }
  })

  it("not picked up yet (pending, no node states) → true: unknown is the upper bound", async () => {
    db.nodeStates.set("e", null as unknown as Record<string, unknown>)
    db.execStatus.set("e", "pending")
    expect(await executionMayDispatchBudgetedJob("e", "owner")).toBe(true)
  })

  it("no execution row → false; a failed read → true (unknown)", async () => {
    expect(await executionMayDispatchBudgetedJob("missing", "owner")).toBe(false)
    db.failExec = true
    expect(await executionMayDispatchBudgetedJob("e", "owner")).toBe(true)
  })

  it("follows an UNSETTLED component node into its inner execution, recursively", async () => {
    db.nodeStates.set("outer", { comp: { status: "running", nodeType: "Tighten", jobId: "wrap-1" } })
    db.jobsById.set("wrap-1", { provider: "component", input_data: { _executionId: "inner" } })
    db.nodeStates.set("inner", { comp2: { status: "running", nodeType: "Cut", jobIds: ["wrap-2"] } })
    db.jobsById.set("wrap-2", { provider: "component", input_data: { _executionId: "deep" } })
    db.nodeStates.set("deep", { cut: { status: "pending", nodeType: "apply-edl" } })
    expect(await executionMayDispatchBudgetedJob("outer", "owner")).toBe(true)
    // …and not into a settled one (it dispatches nothing more).
    db.nodeStates.set("outer", { comp: { status: "completed", nodeType: "Tighten", jobId: "wrap-1" } })
    expect(await executionMayDispatchBudgetedJob("outer", "owner")).toBe(false)
  })

  it("follows an UNSETTLED use-case node into its inner run", async () => {
    db.nodeStates.set("outer", { tighten: { status: "running", nodeType: "tighten-episode", jobId: "uc-wrap" } })
    db.jobsById.set("uc-wrap", { provider: "use-case", input_data: { _executionId: "uc-inner" } })
    db.nodeStates.set("uc-inner", { render: { status: "pending", nodeType: "apply-edl" } })
    expect(await executionMayDispatchBudgetedJob("outer", "owner")).toBe(true)
  })

  it("survives a cycle", async () => {
    db.nodeStates.set("a", { c: { status: "running", nodeType: "X", jobId: "w" } })
    db.jobsById.set("w", { provider: "component", input_data: { _executionId: "a" } })
    expect(await executionMayDispatchBudgetedJob("a", "owner")).toBe(false)
  })
})

describe("BudgetedDeadline — base + an excess looked up only once the base is spent", () => {
  it("nothing budgeted: reached EXACTLY at the base (the `elapsed < LIMIT` loop it replaces), one lookup", async () => {
    const read = vi.fn(async () => 0)
    const d = new BudgetedDeadline(90 * MIN, read)
    expect(await d.reached(0)).toBe(false)
    expect(await d.reached(90 * MIN - 1)).toBe(false)
    expect(read).not.toHaveBeenCalled()
    expect(await d.reached(90 * MIN)).toBe(true)
    expect(read).toHaveBeenCalledTimes(1)
    expect(d.limitMs).toBe(90 * MIN)
  })

  it("a found excess extends the limit, and is re-read only when the grown limit is reached", async () => {
    let excess = 60 * MIN
    const read = vi.fn(async () => excess)
    const d = new BudgetedDeadline(90 * MIN, read)
    expect(await d.reached(90 * MIN)).toBe(false)
    expect(d.limitMs).toBe(150 * MIN)
    expect(await d.reached(149 * MIN)).toBe(false)
    expect(read).toHaveBeenCalledTimes(1)
    excess = 100 * MIN // the run dispatched another long render meanwhile
    expect(await d.reached(150 * MIN)).toBe(false)
    expect(d.limitMs).toBe(190 * MIN)
    expect(await d.reached(190 * MIN)).toBe(true)
  })

  it("never shrinks, and a failed lookup keeps what is known", async () => {
    let n = 0
    const d = new BudgetedDeadline(10, async () => {
      n++
      if (n === 1) return 50
      if (n === 2) return 5
      throw new Error("db down")
    })
    expect(await d.reached(10)).toBe(false) // → 60
    expect(await d.reached(60)).toBe(true) // lookup says 5: kept at 50
    expect(d.excessMs).toBe(50)
    expect(await d.reached(60)).toBe(true) // lookup throws: kept at 50
    expect(d.excessMs).toBe(50)
  })
})
