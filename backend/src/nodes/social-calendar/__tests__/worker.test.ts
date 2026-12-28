import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Job } from "bullmq"

const m = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, run: vi.fn(), withdraw: vi.fn(), save: vi.fn(), done: vi.fn(), commit: vi.fn() }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const answer = async () => ({ data: m.rows[table] ?? null, error: null })
      const q = { select: () => q, eq: () => q, single: answer, maybeSingle: answer }
      return q
    },
  },
}))
vi.mock("@/services/social/calendar-run.js", () => ({ runSocialCalendar: m.run, withdrawSocialCalendar: m.withdraw }))
vi.mock("@/workers/shared.js", () => ({ shouldSaveJobResult: m.save, markJobCompleted: m.done, commitJobCredits: m.commit }))

import { worker } from "../worker.js"

const ctx = { jobId: "job-1", jobUserId: "me", usageLogId: "ul-1" } as Parameters<typeof worker>[1]
const start = (more: object = {}) => worker({ data: { jobId: "job-1", mode: "wait", accounts: [], videos: [], text: "t", ...more } } as unknown as Job, ctx)
const RESULT = { version: 1, posts: [], skipped: [] }

beforeEach(() => {
  m.rows = {}
  m.run.mockReset().mockResolvedValue(RESULT)
  m.save.mockReset().mockResolvedValue(true)
  m.done.mockReset().mockResolvedValue(true)
  m.commit.mockReset()
  m.withdraw.mockReset()
})

describe("social-calendar worker", () => {
  it("a run from the editor: its step and workflow are on the job", async () => {
    m.rows.jobs = { user_id: "me", workflow_id: "wf", node_id: "node", workflow_execution_id: null, created_at: "job-time", input_data: {} }
    await start({ runId: "run-1" })
    expect(m.run.mock.calls[0]![1]).toEqual({ jobId: "job-1", userId: "me", workflowId: "wf", nodeId: "node", runId: "run-1", runAt: "job-time" })
    expect(m.done).toHaveBeenCalledWith("job-1", { output_data: { posts: RESULT } })
    expect(m.commit).toHaveBeenCalledWith("ul-1", "job-1")
  })

  it("a run on the server: the step is in the job's input and the workflow on the run", async () => {
    m.rows.jobs = { user_id: "me", workflow_id: null, node_id: null, workflow_execution_id: "exec", created_at: "job-time", input_data: { node_id: "node", subWorkflowScope: [] } }
    m.rows.workflow_executions = { workflow_id: "wf", created_at: "run-time" }
    await start()
    expect(m.run.mock.calls[0]![1]).toEqual({ jobId: "job-1", userId: "me", workflowId: "wf", nodeId: "node", runId: "exec", runAt: "run-time" })
  })

  it("a step inside nested workflows is named as the editor names it, whichever item entered it", async () => {
    m.rows.workflow_executions = { workflow_id: "wf", created_at: "run-time" }
    const named = async (scope: string[]) => {
      m.rows.jobs = { user_id: "me", workflow_id: null, node_id: null, workflow_execution_id: "exec", created_at: "job-time", input_data: { node_id: "node", subWorkflowScope: scope } }
      await start()
      return m.run.mock.calls.at(-1)![1].nodeId
    }
    expect(await named(["outer"])).toBe("__sub_outer_node")
    expect(await named(["outer-3"])).toBe("__sub_outer_node")
    m.rows.workflows = { nodes: [{ id: "clip-1" }] }
    expect(await named(["clip-1"])).toBe("__sub_clip-1_node")
    expect(await named(["outer", "inner-2"])).toBe("__sub___sub_outer_inner-2_node")
    expect(await named(["outer", "inner"])).toBe("__sub___sub_outer_inner_node")
  })

  it("a stopped job puts nothing on the calendar", async () => {
    m.rows.jobs = { user_id: "me", workflow_id: "wf", node_id: "node", workflow_execution_id: null, created_at: "job-time", input_data: {} }
    m.save.mockResolvedValue(false)
    await start()
    expect(m.run).not.toHaveBeenCalled()
  })

  it("a job stopped while saving takes its posts back; one already finished keeps them", async () => {
    m.rows.jobs = { user_id: "me", workflow_id: "wf", node_id: "node", workflow_execution_id: null, created_at: "job-time", input_data: {} }
    m.done.mockResolvedValue(false)
    m.save.mockResolvedValueOnce(true).mockResolvedValueOnce(true)
    await start()
    expect(m.withdraw).not.toHaveBeenCalled()
    m.save.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await start()
    expect(m.withdraw).toHaveBeenCalledWith("job-1", "me")
    expect(m.commit).not.toHaveBeenCalled()
  })
})
