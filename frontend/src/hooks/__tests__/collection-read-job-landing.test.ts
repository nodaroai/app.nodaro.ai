import { describe, it, expect, vi } from "vitest"

/**
 * A Read Collection job stores its records and the digest format, never the
 * digest. The two job lanes a reload lands a job by — the persisted-run-state
 * sync of a node still running (syncNodeResultsFromDB) and the recovery of a
 * job that ended while the editor was closed (buildCompletedResultPatch) —
 * write this run's digest beside this run's records, never the previous run's.
 */

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/ee/hooks/queries/use-credits-queries", () => ({ prefetchModelCredits: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/api", () => ({
  getBatchJobStatus: vi.fn(),
  listWorkflowExecutions: vi.fn(),
  getCharacter: vi.fn(),
  getWorkflowAccess: () => Promise.reject(new Error("not mocked in this file")),
  isNotFoundError: () => false,
  getCurrentUserId: async () => "u1",
  getWorkflowDocument: vi.fn(),
}))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ from: vi.fn(), auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: Object.assign((selector: (s: Record<string, unknown>) => unknown) => selector({ nodes: [], edges: [] }), {
    getState: () => ({ nodes: [], edges: [] }),
    setState: vi.fn(),
    subscribe: vi.fn(),
    destroy: vi.fn(),
  }),
}))

import { collectionRecordsDigest } from "@nodaro/shared/nodes"
import { syncNodeResultsFromDB } from "../use-workflow-persistence"
import { buildCompletedResultPatch } from "@/lib/reconcile-completed-jobs"
import { getBatchJobStatus } from "@/lib/api"

const JOB = "22222222-2222-4222-8222-222222222222"
const records = [
  { id: "r1", title: "First", text: "Body", url: "https://a.test/1", createdAt: "2026-10-06T09:00:00.000Z" },
  { id: "r2", title: "Second", text: "More", url: null, createdAt: "2026-10-06T08:00:00.000Z" },
]
const outputData = { json: records, count: 2, since: "2026-10-04T09:00:00.000Z", usage: "all", collectionName: "News", textFormat: "full" }
const digest = collectionRecordsDigest(records, "full")

describe("a trimmed Read Collection job lands its own digest", () => {
  it("syncNodeResultsFromDB (a node a reload finds running, its job done)", async () => {
    vi.mocked(getBatchJobStatus).mockResolvedValueOnce([{ id: JOB, status: "completed", output_data: outputData }] as never)
    const nodes = [{
      id: "read", type: "collection-read", position: { x: 0, y: 0 },
      data: { label: "Read Collection", executionStatus: "running", currentJobId: JOB, textFormat: "headlines", generatedJson: [{ id: "old" }], generatedText: "- Old" },
    }] as unknown as Parameters<typeof syncNodeResultsFromDB>[0]
    const { nodes: [out] } = await syncNodeResultsFromDB(nodes)
    expect(out!.data).toMatchObject({ executionStatus: "completed", generatedJson: records, generatedText: digest })
  })

  it("buildCompletedResultPatch (a job that ended while the editor was closed)", () => {
    const patch = buildCompletedResultPatch("collection-read", outputData, JOB, "2026-11-30T10:00:00.000Z", { generatedJson: [{ id: "old" }], generatedText: "- Old" })
    expect(patch).toMatchObject({ generatedJson: records, generatedText: digest })
  })
})
