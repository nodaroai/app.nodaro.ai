/**
 * The price on a Run button is one run's times the runs one press makes, and it
 * follows whatever decides those: a row of the List behind the node, the mode of
 * a wire, a result of a step further up, straight or through a Teleport pair.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, waitFor } from "@testing-library/react"

const asked = vi.hoisted((): string[][] => [])
// A clip costs ten credits a second.
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchBatchModelCreditCosts: vi.fn(async (ids: string[]) => {
    asked.push(ids)
    return { data: Object.fromEntries(ids.map((id) => [id, 10 * Number(/:(\d+)s/.exec(id)?.[1] ?? 0)])), missing: [] }
  }),
}))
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

describe("the price on a Run button where the runs do not all cost the same", () => {
  const PICTURE = "https://cdn.example/a.png"
  const table = (...rows: Array<readonly [picture: string, seconds: string]>) =>
    node("list", "list", { columns: [{ id: "p", handleId: "p", name: "Picture", type: "image-url" }, { id: "s", handleId: "s", name: "Seconds", type: "text" }], rows: rows.map((row) => [...row]) })
  const video = node("video", "generate-video", { provider: "kling-3.0", prompt: "a fox", duration: 5 })
  const wires = (outputMode?: string) => [wire("list", "p", "video", "startFrame", outputMode), { ...wire("list", "s", "video", "field-duration", outputMode), id: "seconds" }]
  const draw = (rows: Array<readonly [string, string]>, outputMode?: string) => canvas([table(...rows), video], wires(outputMode))

  it("is their sum, and follows a row that is added, a cell that is filled or emptied, and the mode of a wire", async () => {
    draw([[PICTURE, "5"], [PICTURE, "10"]])
    render(<RunNodeButton nodeId="video" credits={50} isRunning={false} onRun={() => {}} />)
    const shows = (credits: number) => waitFor(() => expect(button()).toBe(`Run(${credits} CR)`))
    await shows(50 + 100)
    draw([[PICTURE, "5"], [PICTURE, "10"], [PICTURE, "15"]])
    await shows(50 + 100 + 150)
    // A blank cell leaves the node's own five seconds.
    draw([[PICTURE, "5"], [PICTURE, ""], [PICTURE, "15"]])
    await shows(50 + 50 + 150)
    draw([[PICTURE, "5"], [PICTURE, "10"], ["", ""]])
    await shows(50 + 100)
    draw([[PICTURE, "5"], [PICTURE, "10"], [PICTURE, "15"]], "item")
    await shows(50)
  })

  it("asks no price where one stands for every run: that of the node, which its card has asked", () => {
    asked.length = 0
    canvas([list("a", "b", "c"), video], [wire("list", "c1", "video", "prompt")])
    render(<RunNodeButton nodeId="video" credits={50} isRunning={false} onRun={() => {}} />)
    expect(button()).toBe("Run(150 CR)")
    canvas([video], [])
    expect(button()).toBe("Run(50 CR)")
    expect(asked).toEqual([])
  })
})
