import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { tx } from "@/lib/i18n"
import { FailedScenes, failedScenesOf } from "../failed-scenes"

const rows = [
  { id: "c", entity_key: "scene_03", status: "failed", metadata: null },
  { id: "a", entity_key: "scene_01", status: "awaiting_approval", metadata: { scene_index: 1 } },
  { id: "b", entity_key: "scene_02", status: "failed", metadata: { scene_index: 2, plan_error: "invalid_plan" } },
]

describe("the scenes a film waits at", () => {
  it("are the failed ones, in the film's order", () => {
    expect(failedScenesOf(rows).map((s) => [s.id, s.number])).toEqual([["b", 2], ["c", 3]])
  })

  it("each say why and retry only themselves", () => {
    const onRetry = vi.fn()
    render(<FailedScenes scenes={failedScenesOf(rows)} busy={false} onRetry={onRetry} />)
    expect(screen.getByRole("alert")).toHaveTextContent(tx("pipe.scenePlanFailed", { n: 2 }))
    expect(screen.getByText(tx("pipe.scenePlanInvalid"))).toBeInTheDocument()
    expect(screen.getByText(tx("pipe.scenePlanFailedGeneric"))).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button")[0]!)
    expect(onRetry).toHaveBeenCalledExactlyOnceWith("b")
  })

  it("cannot be retried while an action runs", () => {
    render(<FailedScenes scenes={failedScenesOf(rows)} busy onRetry={vi.fn()} />)
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled()
  })
})
