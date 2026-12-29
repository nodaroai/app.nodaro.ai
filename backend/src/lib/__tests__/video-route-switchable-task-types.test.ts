/**
 * The task types the alternate route takes only where an environment's switch
 * says so (`routeSwitchableTaskTypes`, @nodaro/render-rules video-routes.ts):
 * HappyWan's and HappyWan Prime's `edit`. The pure rule never reads a setting:
 * a caller hands it the switch's answer (`RouteTaskTypeSwitches`), and a
 * caller that hands none gets the answer from before the switch existed (an
 * edit stays on the default provider). The switch can only add a switchable
 * pair; every other model's and task type's answer is the same whatever it says.
 */
import { describe, expect, it } from "vitest"
import {
  ROUTABLE_VIDEO_MODELS,
  VIDEO_ROUTE_SWITCHABLE_TASK_TYPES,
  isRouteSwitchableTaskType,
  routeTakesReferenceTaskType,
  type RouteTaskTypeSwitches,
} from "@nodaro/render-rules"

const TASK_TYPES = [undefined, null, "", "auto", "reference", "extend", "edit", "something-else"] as const

/**
 * The answer before the switch existed: every type of a model that lists none;
 * HappyWan's and Prime's `reference` and `extend` only; Muse Video 2.0's
 * `reference` only (decided 2026-12-20: its Extend Video send declares
 * `extend`, which the route request cannot carry, so it stays on the default
 * provider; no switch can add it); none of Kling 4.5 Preview's.
 */
function before(model: string, taskType: unknown): boolean {
  if (taskType === undefined || taskType === null || taskType === "" || taskType === "auto") return true
  if (model === "happywan" || model === "happywan-prime") return taskType === "reference" || taskType === "extend"
  if (model === "muse-video-2") return taskType === "reference"
  // Kling 4.5 Preview lists none (decided 2026-12-27): a run with reference pictures is its
  // `reference`, and the route takes no picture for this model; no switch can add it.
  if (model === "kling-4-5-preview") return false
  return true
}

const ALL_ON: RouteTaskTypeSwitches = () => true
const ALL_OFF: RouteTaskTypeSwitches = () => false

describe("the switchable pairs", () => {
  it("are HappyWan's and HappyWan Prime's edit, and nothing else", () => {
    expect(VIDEO_ROUTE_SWITCHABLE_TASK_TYPES).toEqual([
      { model: "happywan", taskType: "edit" },
      { model: "happywan-prime", taskType: "edit" },
    ])
  })

  it("isRouteSwitchableTaskType names exactly those pairs", () => {
    for (const model of [...ROUTABLE_VIDEO_MODELS, "not-a-model", 3, undefined]) {
      for (const taskType of TASK_TYPES) {
        const listed = VIDEO_ROUTE_SWITCHABLE_TASK_TYPES.some((p) => p.model === model && p.taskType === taskType)
        expect(isRouteSwitchableTaskType(model, taskType), `${String(model)} ${String(taskType)}`).toBe(listed)
      }
    }
  })

  it("is a frozen list", () => {
    expect(Object.isFrozen(VIDEO_ROUTE_SWITCHABLE_TASK_TYPES)).toBe(true)
  })
})

describe("routeTakesReferenceTaskType with and without the switch's answer", () => {
  it("with no answer (and with every switch off) every model and task type answers as before the switch existed", () => {
    for (const model of [...ROUTABLE_VIDEO_MODELS, "not-a-model"]) {
      for (const taskType of TASK_TYPES) {
        expect(routeTakesReferenceTaskType(model, taskType), `${model} ${String(taskType)}`).toBe(before(model, taskType))
        expect(routeTakesReferenceTaskType(model, taskType, ALL_OFF), `${model} ${String(taskType)} off`).toBe(before(model, taskType))
      }
    }
  })

  it("with every switch on only HappyWan's and Prime's edit change, to taken", () => {
    for (const model of [...ROUTABLE_VIDEO_MODELS, "not-a-model"]) {
      for (const taskType of TASK_TYPES) {
        const switchable = (model === "happywan" || model === "happywan-prime") && taskType === "edit"
        expect(routeTakesReferenceTaskType(model, taskType, ALL_ON), `${model} ${String(taskType)}`).toBe(switchable ? true : before(model, taskType))
      }
    }
  })

  it("a switch on for one model's edit takes that one, not the other model's", () => {
    const happywanOnly: RouteTaskTypeSwitches = (model, taskType) => model === "happywan" && taskType === "edit"
    expect(routeTakesReferenceTaskType("happywan", "edit", happywanOnly)).toBe(true)
    expect(routeTakesReferenceTaskType("happywan-prime", "edit", happywanOnly)).toBe(false)
  })

  it("the switch is asked only for a switchable pair: an answer for anything else is never read", () => {
    const asked: Array<[string, string]> = []
    const recording: RouteTaskTypeSwitches = (model, taskType) => (asked.push([model, taskType]), true)
    for (const model of ROUTABLE_VIDEO_MODELS) for (const taskType of TASK_TYPES) routeTakesReferenceTaskType(model, taskType, recording)
    expect(asked.sort()).toEqual([["happywan", "edit"], ["happywan-prime", "edit"]])
    // A type the model does not list stays off the route even when a switch answers yes for it.
    expect(routeTakesReferenceTaskType("happywan", "something-else", ALL_ON)).toBe(false)
  })
})
