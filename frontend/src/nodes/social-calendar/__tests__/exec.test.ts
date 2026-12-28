import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@/types/nodes"
import type { UnitExecKit } from "../../exec-kit"

const m = vi.hoisted(() => ({ toastError: vi.fn(), api: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ socialCalendarApi: m.api }))

import { executor } from "../exec"

const DATA = { label: "Calendar", fieldMappings: {}, accounts: [{ id: "a", name: "A", platform: "youtube", when: "usual" }], prompt: "own", timeZone: "Old/Zone" }
const node = (data: object = {}) => ({ id: "n1", type: "social-calendar", position: { x: 0, y: 0 }, data: { ...DATA, ...data } }) as unknown as WorkflowNode
const kit = (over: object = {}) => ({
  inputs: { unitInputs: { videos: [{ id: "v", url: "https://m.test/v.mp4", kind: "video" }] } },
  runJsonNode: vi.fn(async (start: () => Promise<unknown>) => { await start() }),
  nodeRunError: vi.fn((key: string) => key),
  setUserPromptTemplate: vi.fn(),
  updateNodeData: vi.fn(),
  nodeData: () => undefined,
  listRunId: () => undefined,
  ...over,
}) as unknown as UnitExecKit

beforeEach(() => {
  m.toastError.mockReset()
  m.api.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("calendar executor", () => {
  it("sends the run with the clock of where the person is now, and keeps it for runs on the server", async () => {
    const k = kit()
    await executor.execute(node(), k)
    expect(k.updateNodeData).toHaveBeenCalledWith({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    expect(m.api).toHaveBeenCalledWith({
      mode: "wait",
      accounts: [{ id: "a", when: "usual" }],
      videos: ["https://m.test/v.mp4"],
      text: "own",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      runId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
  })

  it("the items of one list run share its id; separate runs do not", async () => {
    await executor.execute(node(), kit({ listRunId: () => "list-run" }))
    await executor.execute(node(), kit())
    const ids = m.api.mock.calls.map(([body]) => body.runId)
    expect(ids[0]).toBe("list-run")
    expect(ids[1]).toMatch(/^[0-9a-f-]{36}$/)
  })

  it("refuses a run with no account before any request, and says so", async () => {
    await expect(executor.execute(node({ accounts: [] }), kit())).rejects.toThrow("socialCalendar.needAccount")
    expect(m.toastError).toHaveBeenCalledWith("socialCalendar.needAccount")
    expect(m.api).not.toHaveBeenCalled()
  })
})
