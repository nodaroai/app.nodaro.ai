/**
 * The recovery's copy of a failed job onto its run's node states
 * (lib/reconcile/node-states.ts) is a stored copy everyone who reads the run
 * sees (an app run's view included): a failed job whose request the content
 * check answered with other texts (or whose record cannot be read) leaves the
 * neutral sentence, decided when it is written, by either path the recovery
 * finds the job (lib/provider-words-readers.ts `jobsFailureTextFor`). With the
 * database's mark unset nothing asks the record and the job's own sentence is
 * copied, as before. The record's reader and the mark are stubbed; the read
 * point runs for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ jobs: [] as Row[] }))

vi.mock("../../supabase.js", () => {
  function builder(table: string) {
    const filters: Array<(r: Row) => boolean> = []
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return chain },
      in: (col: string, v: unknown[]) => { filters.push((r) => v.includes(r[col])); return chain },
      then: (resolve: (v: { data: Row[] }) => unknown) => {
        if (table !== "jobs") throw new Error(`unexpected table ${table}`)
        return Promise.resolve({
          data: db.jobs.filter((r) => filters.every((f) => f(r))).map((r) => ({ ...r, node_id: (r.input_data as Row | undefined)?.node_id })),
        }).then(resolve)
      },
    }
    return chain
  }
  return { supabase: { from: (table: string) => builder(table) } }
})

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts).
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { reconcileNodeStatesFromJobs } from "../node-states.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../provider-words.js"

const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"
const failedJob = (id: string, nodeId: string): Row => ({
  id, user_id: "owner-1", workflow_execution_id: "exec-1", status: "failed", error_message: SENTENCE, output_data: null, input_data: { node_id: nodeId },
})

beforeEach(() => {
  db.jobs = [failedJob("j1", "n1"), failedJob("j2", "n2")]
  check.marked = false
  check.unreadable = false
  check.unknown = false
  check.hang = false
  check.answered.clear()
  check.reads.length = 0
})

/** The two nodes' errors once recovered: n1 by its state's job id, n2 by the run's job scan. */
async function recovered(): Promise<{ n1: unknown; n2: unknown }> {
  const { next } = await reconcileNodeStatesFromJobs({ n1: { status: "running", jobId: "j1" }, n2: { status: "pending" } }, "exec-1", "owner-1")
  expect(next.n1.status).toBe("failed")
  expect(next.n2.status).toBe("failed")
  return { n1: next.n1.error, n2: next.n2.error }
}

describe("reconcileNodeStatesFromJobs — a failed job's sentence copied onto its node", () => {
  it("a job whose request the content check answered: the neutral sentence by either path, the other job its own; one read per path", async () => {
    check.marked = true
    check.answered.add("j1")
    check.answered.add("j2")
    expect(await recovered()).toEqual({ n1: ANSWERED_REQUEST_FAILURE_MESSAGE, n2: ANSWERED_REQUEST_FAILURE_MESSAGE })
    expect(check.reads).toEqual([["j1"], ["j1", "j2"]])
    check.answered.delete("j2")
    expect(await recovered()).toEqual({ n1: ANSWERED_REQUEST_FAILURE_MESSAGE, n2: SENTENCE })
  })

  it("the mark known set and the record unreadable: no copy of either job's sentence", async () => {
    check.marked = true
    check.unknown = true
    expect(await recovered()).toEqual({ n1: ANSWERED_REQUEST_FAILURE_MESSAGE, n2: ANSWERED_REQUEST_FAILURE_MESSAGE })
  })

  it("a process that never read the mark (settings unreadable), with the record unreadable too: each job's own sentence is copied", async () => {
    check.unreadable = true
    check.unknown = true
    check.answered.add("j1")
    expect(await recovered()).toEqual({ n1: SENTENCE, n2: SENTENCE })
    expect(check.reads).toEqual([["j1"], ["j1", "j2"]])
  })

  it("the database's mark unset: each job's own sentence, and nothing asks the record", async () => {
    check.answered.add("j1")
    expect(await recovered()).toEqual({ n1: SENTENCE, n2: SENTENCE })
    expect(check.reads).toEqual([])
  })
})
