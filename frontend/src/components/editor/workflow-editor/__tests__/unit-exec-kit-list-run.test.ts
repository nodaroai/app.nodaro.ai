import { describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@/types/nodes"
import { createUnitExecKit, type UnitExecKitDeps } from "../unit-exec-kit"

const step = (id: string, data: object = {}) => ({ id, type: "sub-workflow", position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode
const running = (id: string) => ({ __listRunning: true, __currentRunId: id })

function listRunId(id: string, own: object, nodes: readonly WorkflowNode[]) {
  const deps = { node: step(id), ctx: {}, inputs: {}, getNodeData: () => own, getNodes: () => nodes, poll: vi.fn(), pollJson: vi.fn(), setUserPromptTemplate: vi.fn(), updateNodeData: vi.fn() }
  return createUnitExecKit(deps as unknown as UnitExecKitDeps).listRunId()
}

describe("the list run a unit's run is one item of", () => {
  it("is the node's own while it runs over a list, and none after", () => {
    expect(listRunId("n", running("list-run"), [])).toBe("list-run")
    expect(listRunId("n", { __listRunning: false, __currentRunId: "list-run" }, [])).toBeUndefined()
  })

  it("is that of the nested-workflow step it is inside of", () => {
    const nodes = [step("outer", running("outer-run")), step("other")]
    expect(listRunId("__sub_outer_cal", {}, nodes)).toBe("outer-run")
    expect(listRunId("__sub_other_cal", {}, nodes)).toBeUndefined()
    expect(listRunId("cal", {}, nodes)).toBeUndefined()
  })
})
