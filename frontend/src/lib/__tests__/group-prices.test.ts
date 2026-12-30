import { describe, expect, it } from "vitest"
import { creditsOfRuns, shapesOf, type RunGroup } from "@nodaro/render-rules"

const group = (of: Partial<RunGroup>): RunGroup => ({ runs: 1, row: 0, empty: new Set(), start: undefined, settings: {}, ...of })

describe("the runs of a node are added up group by group", () => {
  const byStart = ({ start }: RunGroup) => (start === "text" ? 130 : 60)

  it("each group at the price of its own runs", () => {
    expect(creditsOfRuns([group({ runs: 3, start: "frame" }), group({ start: "text" })], "kling", byStart)).toBe(310)
    expect(creditsOfRuns([], "kling", byStart)).toBe(0)
  })

  it("the runs that cannot be told apart at the dearest, a group no run is known to be in included", () => {
    const rest = group({ runs: 4, row: undefined, start: "frame", rest: { settings: {} } })
    expect(creditsOfRuns([group({ runs: 2, start: "frame" }), rest], "kling", byStart)).toBe(360)
    expect(creditsOfRuns([group({ runs: 0, start: "text" }), rest], "kling", byStart)).toBe(520)
  })
})

describe("a setting that a list fills in", () => {
  const byLength = ({ settings }: RunGroup) => Number(settings.duration ?? 5) * 10

  it("is each group's own; the runs past the most groups cost the dearest of the values there are", () => {
    const groups = [group({ runs: 2, settings: { duration: "10" } }), group({})]
    expect(creditsOfRuns(groups, "kling", byLength)).toBe(250)
    expect(creditsOfRuns([...groups, group({ runs: 3, row: undefined, rest: { settings: { duration: ["", "10", "15"] } } })], "kling", byLength)).toBe(700)
  })

  it("counts at the dearest its model takes, or at the node's own, while only the run knows it", () => {
    const shapes = shapesOf(group({ settings: { duration: undefined } }), "kling").map(({ settings }) => settings.duration)
    expect(shapes).toContain(undefined)
    expect(shapes.length).toBeGreaterThan(1)
    expect(shapesOf(group({ settings: { duration: undefined } }), undefined)).toHaveLength(1)
  })

  it("a group without one is priced as it is", () => {
    const one = group({})
    expect(shapesOf(one, "kling")).toEqual([one])
    expect(shapesOf(one, "kling")[0]).toBe(one)
  })
})
