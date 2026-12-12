// @vitest-environment node
/**
 * The provider task the editor reads from a job's output (lib/job-output-task.ts):
 * under `providerTaskId` (all a deployment that hides its provider details
 * serves), or under `kieTaskId` (an output written before `providerTaskId`
 * existed), `providerTaskId` first.
 */
import { describe, it, expect } from "vitest"
import { outputTaskIdOf, withOutputTaskAsKieTaskId } from "../job-output-task"

describe("outputTaskIdOf", () => {
  it("reads the task under either name, providerTaskId first", () => {
    expect(outputTaskIdOf({ videoUrl: "v", providerTaskId: "task-1", kieTaskId: "task-1" })).toBe("task-1")
    expect(outputTaskIdOf({ videoUrl: "v", providerTaskId: "task-1" })).toBe("task-1")
    expect(outputTaskIdOf({ videoUrl: "v", kieTaskId: "task-2" })).toBe("task-2")
    expect(outputTaskIdOf({ providerTaskId: "task-a", kieTaskId: "task-b" })).toBe("task-a")
  })

  it("an empty or non-string task is no task; the other name is read instead", () => {
    expect(outputTaskIdOf({ providerTaskId: "", kieTaskId: "task-2" })).toBe("task-2")
    expect(outputTaskIdOf({ providerTaskId: 7, kieTaskId: "" })).toBeUndefined()
    expect(outputTaskIdOf({ videoUrl: "v" })).toBeUndefined()
  })

  it("anything that is not an object carries no task", () => {
    for (const value of [undefined, null, "task-1", 3, true]) expect(outputTaskIdOf(value)).toBeUndefined()
  })
})

describe("withOutputTaskAsKieTaskId", () => {
  it("a served output with providerTaskId alone gets it under kieTaskId too, without changing the output it was given", () => {
    const served = { videoUrl: "v", providerTaskId: "task-1", recordedResolution: "480p" }
    const read = withOutputTaskAsKieTaskId(served)
    expect(read).toEqual({ videoUrl: "v", providerTaskId: "task-1", recordedResolution: "480p", kieTaskId: "task-1" })
    expect(served).toEqual({ videoUrl: "v", providerTaskId: "task-1", recordedResolution: "480p" })
  })

  it("the very output when its kieTaskId already names the task, or it carries none", () => {
    const stored = { videoUrl: "v", providerTaskId: "task-1", kieTaskId: "task-1" }
    expect(withOutputTaskAsKieTaskId(stored)).toBe(stored)
    const older = { videoUrl: "v", kieTaskId: "task-2" }
    expect(withOutputTaskAsKieTaskId(older)).toBe(older)
    const none = { videoUrl: "v" }
    expect(withOutputTaskAsKieTaskId(none)).toBe(none)
    expect(withOutputTaskAsKieTaskId(null)).toBeNull()
  })
})
