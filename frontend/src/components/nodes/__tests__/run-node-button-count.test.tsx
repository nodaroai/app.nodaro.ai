/**
 * The price on a Run button is one run's times the runs one press makes, and it
 * follows whatever decides those: a row of the List behind the node, the mode of
 * a wire, a result of a step further up, straight or through a Teleport pair.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen } from "@testing-library/react"

vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("../node-settings-button", () => ({ NodeSettingsButton: () => null }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { RunNodeButton } from "../run-node-button"

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as WorkflowNode
const list = (...rows: string[]) => node("list", "list", { columns: [{ id: "c1", handleId: "c1", name: "Words", type: "text" }], rows: rows.map((row) => [row]) })
const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, outputMode?: string) =>
  ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle, ...(outputMode && { data: { outputMode } }) }) as WorkflowEdge
const canvas = (nodes: WorkflowNode[], edges: WorkflowEdge[]) => act(() => useWorkflowStore.setState({ nodes, edges }))
const button = () => screen.getByRole("button").textContent
const image = node("image", "generate-image")

describe("the price on a Run button follows the runs one press makes", () => {
  beforeEach(() => canvas([list("a", "b"), image], [wire("list", "c1", "image", "prompt")]))

  it("changes with the rows of the List behind it, and with the mode of the wire", () => {
    render(<RunNodeButton nodeId="image" credits={10} isRunning={false} onRun={() => {}} />)
    expect(button()).toBe("Run(20 CR)")
    canvas([list("a", "b", "", "d"), image], [wire("list", "c1", "image", "prompt")])
    expect(button()).toBe("Run(30 CR)")
    canvas([list("a", "b", "", "d"), image], [wire("list", "c1", "image", "prompt", "last")])
    expect(button()).toBe("Run(10 CR)")
  })

  it("counts what a wire carries through a Teleport pair", () => {
    canvas(
      [list("a", "b", "c"), node("send", "teleport-send", { channel: "a" }), node("receive", "teleport-receive", { channel: "a" }), image],
      [wire("list", "c1", "send", "in"), wire("send", "out", "receive", "in"), wire("receive", "out", "image", "prompt")],
    )
    render(<RunNodeButton nodeId="image" credits={10} isRunning={false} onRun={() => {}} />)
    expect(button()).toBe("Run(30 CR)")
  })
})
