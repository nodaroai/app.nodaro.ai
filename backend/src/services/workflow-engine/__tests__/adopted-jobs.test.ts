/**
 * The adoption slot (decided 2026-12-09): a node's single run or fan-out item
 * is found by the sub-workflow path its node runs under AND the node — two
 * sub-workflow nodes running the same child workflow share its inner node ids.
 */
import { describe, it, expect } from "vitest"
import { adoptionSlot, adoptionSlotOfJob, hasTopLevelAdoption, isSubWorkflowJob, setAsideUnstampedAdoptions, subWorkflowScopeStamp, takeAdoptedJob } from "../adopted-jobs.js"
import type { AdoptedChildJob, OrchestratorContext } from "../types.js"

const job = (jobId: string): AdoptedChildJob => ({ jobId })

describe("adoptionSlot", () => {
  it("is the node id at the top level, so a top-level node is found by its own id", () => {
    expect(adoptionSlot("n1")).toBe("n1")
    expect(adoptionSlot("n1", [])).toBe("n1")
  })

  it("differs per sub-workflow path, and from the top-level node of the same id", () => {
    const slots = [adoptionSlot("n1"), adoptionSlot("n1", ["sw-a"]), adoptionSlot("n1", ["sw-b"]), adoptionSlot("n1", ["sw-a", "sw-x"]), adoptionSlot("sw-x", ["sw-a", "n1"])]
    expect(new Set(slots).size).toBe(slots.length)
  })
})

describe("adoptionSlotOfJob", () => {
  it("reads the slot a job row was made for; the root stamp, or no stamp, names the top-level node's", () => {
    expect(adoptionSlotOfJob({ node_id: "n1" })).toBe("n1")
    expect(adoptionSlotOfJob({ node_id: "n1", subWorkflowScope: [] })).toBe("n1")
    expect(adoptionSlotOfJob({ node_id: "n1", subWorkflowScope: ["sw-a"] })).toBe(adoptionSlot("n1", ["sw-a"]))
    expect(adoptionSlotOfJob({ node_id: "n1", ...subWorkflowScopeStamp(["sw-a", "sw-x"]) })).toBe(adoptionSlot("n1", ["sw-a", "sw-x"]))
  })

  it("names no slot for a row with no node, or a stamp that is not a list of strings", () => {
    expect(adoptionSlotOfJob({})).toBeNull()
    expect(adoptionSlotOfJob({ node_id: 7 })).toBeNull()
    expect(adoptionSlotOfJob({ node_id: "n1", subWorkflowScope: "sw-a" })).toBeNull()
    expect(adoptionSlotOfJob({ node_id: "n1", subWorkflowScope: ["sw-a", 3] })).toBeNull()
  })

  it("every job is stamped: the empty path at the top level, so a row with no stamp at all is one made before the stamp existed", () => {
    expect(subWorkflowScopeStamp()).toEqual({ subWorkflowScope: [] })
    expect(subWorkflowScopeStamp([])).toEqual({ subWorkflowScope: [] })
    expect(subWorkflowScopeStamp(["sw-a"])).toEqual({ subWorkflowScope: ["sw-a"] })
  })

  it("a job inside a sub-workflow is one whose stamp names a path (or cannot be read); the root stamp and no stamp are not", () => {
    expect(isSubWorkflowJob({ node_id: "n1", subWorkflowScope: ["sw-a"] })).toBe(true)
    expect(isSubWorkflowJob({ node_id: "n1", subWorkflowScope: "sw-a" })).toBe(true)
    expect(isSubWorkflowJob({ node_id: "n1", ...subWorkflowScopeStamp() })).toBe(false)
    expect(isSubWorkflowJob({ node_id: "n1" })).toBe(false)
  })
})

describe("takeAdoptedJob", () => {
  it("takes an adoption only for the node of its own path, once", () => {
    const ctx = { adoptableJobs: new Map([[adoptionSlot("n1", ["sw-a"]), job("a")], ["n1", job("top")]]) }
    expect(takeAdoptedJob(ctx, "n1", undefined, ["sw-b"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "n1", undefined, ["sw-a"])?.jobId).toBe("a")
    expect(takeAdoptedJob(ctx, "n1", undefined, ["sw-a"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "n1")?.jobId).toBe("top")
  })
})

describe("hasTopLevelAdoption", () => {
  const top = new Set(["n1", "n2"])
  it("counts only adoptions a top-level node takes: one inside a sub-workflow is not a node the run's level can finish", () => {
    expect(hasTopLevelAdoption({}, top)).toBe(false)
    expect(hasTopLevelAdoption({ adoptableJobs: new Map([[adoptionSlot("n1", ["sw-a"]), job("a")]]) }, top)).toBe(false)
    expect(hasTopLevelAdoption({ adoptableJobs: new Map([[adoptionSlot("n1", ["sw-a"]), job("a")], ["n2", job("b")]]) }, top)).toBe(true)
  })
})

// A job made BEFORE the stamp existed carries none (decided 2026-12-09):
// nothing tells a top-level node's job from an inner node's of the same id, so
// it is matched as it was before — the first node of that id to ask takes it,
// at the top level or in any sub-workflow. Never worse than before the stamp.
describe("a row made before the stamp existed (no stamp at all)", () => {
  type Ctx = Pick<OrchestratorContext, "adoptableJobs" | "adoptableIterations" | "unstampedJobs">
  /** The resume's adoptions, the unstamped ones named, set aside as the orchestrator does. */
  function resumed(adoptable: Array<[string, AdoptedChildJob]>, unstamped: string[], iterations: Array<[string, Array<[number, AdoptedChildJob]>]> = []): Ctx {
    const ctx: Ctx = {
      adoptableJobs: new Map(adoptable),
      adoptableIterations: new Map(iterations.map(([k, v]) => [k, new Map(v)])),
    }
    setAsideUnstampedAdoptions(ctx, new Set(unstamped))
    return ctx
  }
  const top = new Set(["top", "x"])

  it("belonging to inner node S.X whose top-level twin X already completed: S.X takes it (X never asks), once", () => {
    const ctx = resumed([["x", job("old")]], ["x"])
    expect(takeAdoptedJob(ctx, "x", undefined, ["s"])?.jobId).toBe("old")
    expect(takeAdoptedJob(ctx, "x", undefined, ["s2"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "x")).toBeUndefined()
  })

  it("belonging to S.X while the top-level X runs in a later level: S.X asks first and takes it, so X runs fresh, never on S.X's output", () => {
    const ctx = resumed([["x", job("old")]], ["x"])
    expect(takeAdoptedJob(ctx, "x", undefined, ["s"])?.jobId).toBe("old")
    expect(takeAdoptedJob(ctx, "x")).toBeUndefined()
  })

  it("a top-level node that asks first takes it, as before the stamp", () => {
    const ctx = resumed([["top", job("old-top")]], ["top"])
    expect(takeAdoptedJob(ctx, "top")?.jobId).toBe("old-top")
    expect(takeAdoptedJob(ctx, "top", undefined, ["s"])).toBeUndefined()
  })

  it("counts as a top-level adoption only when its id is a top-level node's (a Stop after current lets that node finish it)", () => {
    expect(hasTopLevelAdoption(resumed([["x", job("old")]], ["x"]), top)).toBe(true)
    expect(hasTopLevelAdoption(resumed([["inner", job("old")]], ["inner"]), top)).toBe(false)
  })

  it("a row stamped at the top level is the top-level node's only: no inner node of that id takes it", () => {
    const ctx = resumed([["x", job("root")]], [])
    expect(takeAdoptedJob(ctx, "x", undefined, ["s"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "x")?.jobId).toBe("root")
    expect(hasTopLevelAdoption(resumed([["x", job("root")]], []), top)).toBe(true)
  })

  it("a row stamped inside a sub-workflow never falls back: another path's node of the same id, or the top-level one, does not take it", () => {
    const ctx = resumed([[adoptionSlot("inner", ["s1"]), job("stamped")]], [])
    expect(takeAdoptedJob(ctx, "inner", undefined, ["s2"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "inner")).toBeUndefined()
    expect(takeAdoptedJob(ctx, "inner", undefined, ["s1"])?.jobId).toBe("stamped")
  })

  it("a fan-out item never falls back to an unstamped single run", () => {
    const ctx = resumed([["x", job("old")]], ["x"])
    expect(takeAdoptedJob(ctx, "x", 0, ["s"])).toBeUndefined()
    expect(takeAdoptedJob(ctx, "x", 0)).toBeUndefined()
  })
})
