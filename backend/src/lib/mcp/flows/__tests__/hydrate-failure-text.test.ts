/**
 * The copy of an assistant-started job's failure onto its conversation's
 * stored graph (lib/mcp/flows/hydrate.ts) is a stored copy everyone who opens
 * the conversation reads: a failed job whose request the content check
 * answered with other texts (or whose record cannot be read) leaves the
 * neutral sentence, decided when it is written (lib/provider-words-readers.ts
 * `jobsFailureTextFor`). With the database's mark unset nothing asks the
 * record and the job's own sentence is copied, as before. The record's reader
 * and the mark are stubbed; the read point runs for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const WORKFLOW = "00000000-0000-4000-8000-000000000020"
const JOB = "00000000-0000-4000-8000-0000000000a1"
const NODE = `mcp-${WORKFLOW}-n1`
const SENTENCE = "The provider refused the prompt 'a red fox at dawn'"

const db = vi.hoisted(() => ({ job: null as Record<string, unknown> | null, written: [] as unknown[] }))
vi.mock("../../../supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "jobs") throw new Error(`unexpected table ${table}`)
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: db.job, error: null }) }
      return chain
    },
  },
}))
vi.mock("../workflow-delta.js", () => ({
  applyFlowDelta: vi.fn(async (_id: string, _user: string, build: (flow: unknown) => unknown) => {
    const node = { id: NODE, type: "generate-image", data: { currentJobId: JOB } }
    db.written.push(build({ settings: { mcpConversation: true }, nodes: [node] }))
    return true
  }),
}))

// The content check's mark and its record (lib/content-check-mark.ts, lib/content-check-audit.ts).
const check = vi.hoisted(() => ({ marked: false, unreadable: false, unknown: false, hang: false, answered: new Set<string>(), reads: [] as string[][] }))
vi.mock("../../../content-check-mark.js", () => ({ replacementsMark: async () => (check.unreadable ? "unreadable" : check.marked ? "set" : "unset") }))
vi.mock("../../../content-check-audit.js", async (orig) => ({
  ...(await orig<typeof import("../../../content-check-audit.js")>()),
  jobsWithRequestTextReplaced: async (ids: readonly string[]) => (check.reads.push([...ids]), check.hang ? new Promise<null>(() => {}) : check.unknown ? null : new Set(ids.filter((id) => check.answered.has(id)))),
}))

import { hydrateFlowNodeForJob } from "../hydrate.js"
import { ANSWERED_REQUEST_FAILURE_MESSAGE } from "../../../provider-words.js"

beforeEach(() => {
  db.job = { id: JOB, user_id: "u1", node_id: NODE, source: "mcp", status: "failed", output_data: null, error_message: SENTENCE, completed_at: null }
  db.written.length = 0
  check.marked = false
  check.unreadable = false
  check.unknown = false
  check.hang = false
  check.answered.clear()
  check.reads.length = 0
})

/** The error message the node was written with. */
async function copied(): Promise<unknown> {
  await hydrateFlowNodeForJob(JOB)
  expect(db.written).toHaveLength(1)
  const delta = db.written[0] as { upsertNodes: Array<{ data: Record<string, unknown> }> }
  expect(delta.upsertNodes[0]!.data.executionStatus).toBe("failed")
  return delta.upsertNodes[0]!.data.errorMessage
}

describe("a failed assistant-started job's failure, copied onto its conversation's graph", () => {
  it("a job whose request the content check answered: the neutral sentence, decided with one read of the record", async () => {
    check.marked = true
    check.answered.add(JOB)
    expect(await copied()).toBe(ANSWERED_REQUEST_FAILURE_MESSAGE)
    expect(check.reads).toEqual([[JOB]])
  })

  it("a job the check never answered: its own sentence", async () => {
    check.marked = true
    expect(await copied()).toBe(SENTENCE)
  })

  it("the database's mark unset: its own sentence, and nothing asks the record", async () => {
    check.answered.add(JOB)
    expect(await copied()).toBe(SENTENCE)
    expect(check.reads).toEqual([])
  })
})
