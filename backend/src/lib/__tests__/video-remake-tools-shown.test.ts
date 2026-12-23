import { describe, expect, it, vi } from "vitest"
import { parseVideoRemakeToolsShown, toolsShownOf, videoRemakeToolsShownSchema } from "../video-remake-tools-shown.js"

/** What Nodaro Tools shows of the Video Remake engines offered: Nodaro Wave alone until an admin saves otherwise. */
const ALL = {
  engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"],
  choices: ["nodaro-prism-flash", "nodaro-pulse-flash", "nodaro-wave-prime"],
} as const

describe("toolsShownOf", () => {
  it("shows Nodaro Wave alone, without its Prime choice, in an environment never saved", () => {
    for (const row of [null, undefined, { production: ["nodaro-prism"] } as never]) {
      expect(toolsShownOf(row, ALL, "staging")).toEqual({ engines: ["nodaro-wave"], choices: [] })
    }
  })

  it("shows an environment's saved ids, in the tables' order, a choice only beside its engine", () => {
    expect(toolsShownOf({ staging: ["nodaro-wave-prime", "nodaro-prism-flash", "nodaro-wave"] }, ALL, "staging")).toEqual({
      engines: ["nodaro-wave"],
      choices: ["nodaro-wave-prime"],
    })
  })

  it("leaves out what is not offered, and shows everything offered when nothing would be left", () => {
    expect(toolsShownOf({ staging: ["nodaro-wave", "nodaro-wave-prime"] }, { ...ALL, choices: [] }, "staging")).toEqual({ engines: ["nodaro-wave"], choices: [] })
    expect(toolsShownOf(null, { engines: ["nodaro-prism", "nodaro-pulse"], choices: [] }, "staging")).toBeNull()
  })

  it("filters nothing on a deployment with no environment name", () => {
    expect(toolsShownOf({ staging: ["nodaro-wave"] }, ALL, undefined)).toBeNull()
  })
})

describe("the row", () => {
  it("drops an unknown id and an environment left with none; anything but an object is never saved", () => {
    const warn = vi.fn()
    expect(parseVideoRemakeToolsShown({ staging: ["nodaro-wave", "x"], production: ["x"], old: "on" }, warn)).toEqual({ staging: ["nodaro-wave"] })
    expect(warn).toHaveBeenCalledTimes(3)
    for (const value of ["on", [], 3]) expect(parseVideoRemakeToolsShown(value, warn)).toBeNull()
    expect(parseVideoRemakeToolsShown(null, warn)).toBeNull()
  })

  it("is saved only with an engine per environment, and a choice only with its engine", () => {
    const ok = (value: unknown) => videoRemakeToolsShownSchema.safeParse(value).success
    expect(ok({ staging: ["nodaro-wave"], production: ["nodaro-wave", "nodaro-wave-prime"] })).toBe(true)
    expect(ok({ staging: [] })).toBe(false)
    expect(ok({ staging: ["nodaro-wave-prime"] })).toBe(false)
    expect(ok({ staging: ["nodaro-wave", "nodaro-prism-flash"] })).toBe(false)
    expect(ok({ staging: ["happywan"] })).toBe(false)
  })
})
