import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { withLeftOutChoices, type LeftOutChoices } from "@nodaro/render-rules"
import type { WorkflowNode } from "@/types/nodes"
import { LeftOutChoicesNotice } from "../left-out-choices-notice"

const NODES = [{ id: "gv", type: "custom-video", position: { x: 0, y: 0 }, data: {} }] as unknown as WorkflowNode[]

const leftOut = (n: number): LeftOutChoices => ({
  fields: [{ nodeId: "gv", field: "duration", values: Array.from({ length: n + 1 }, (_, i) => i), model: false }],
  choices: Array.from({ length: n }, (_, i) => ({ values: [i], reason: i === 0 ? "size_or_length" : "other", identifier: "m" })),
})

describe("the publish dialog's left-out choices", () => {
  it("says which choices were left out and why", () => {
    render(<LeftOutChoicesNotice snapshotSettings={withLeftOutChoices({}, leftOut(1))} nodes={NODES} />)
    expect(screen.getByText("Some choices were left out")).toBeTruthy()
    expect(screen.getByText("duration: 0 — this length or size isn't offered on this model")).toBeTruthy()
  })

  it("shows five and counts the rest", () => {
    render(<LeftOutChoicesNotice snapshotSettings={withLeftOutChoices({}, leftOut(7))} nodes={NODES} />)
    expect(screen.getAllByRole("listitem")).toHaveLength(5)
    expect(screen.getByText("…and 2 more")).toBeTruthy()
  })

  it("says nothing when the publish left nothing out", () => {
    const { container } = render(<LeftOutChoicesNotice snapshotSettings={{ presentationSettings: {} }} nodes={NODES} />)
    expect(container.textContent).toBe("")
  })
})
