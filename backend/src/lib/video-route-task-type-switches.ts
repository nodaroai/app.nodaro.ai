/**
 * This environment's switches for the task types the alternate route takes
 * only where a switch says so (`routeSwitchableTaskTypes`, @nodaro/render-rules
 * video-routes.ts: HappyWan's and HappyWan Prime's `edit`), as the sync answer
 * the readers of the route's task types hand the pure rule
 * (`routeTakesReferenceTaskType`, `RouteTaskTypeSwitches`): admission and its
 * quotes, the platform's price, the hidden choices and the default-run gate.
 *
 * Each switchable pair of the models asked is read once, through the setting's
 * one reader (`videoRouteTakesTaskTypeHere`, lib/video-route-task-types.ts:
 * the `video_route_task_types` row, this environment's name). A model with no
 * switchable pair reads nothing, so every other model's answers cannot move
 * whatever the row says; with no row, a switchable pair is off, the answer from
 * before the switch existed. Never throws: a read that fails is off.
 */
import { VIDEO_ROUTE_SWITCHABLE_TASK_TYPES, isRouteSwitchableTaskType, routeTakesReferenceTaskType, type RouteTaskTypeSwitches } from "@nodaro/render-rules"
import { videoRouteTakesTaskTypeHere } from "./video-route-task-types.js"

/** Every switch off. */
const NONE_ON: RouteTaskTypeSwitches = () => false

/** The switches of `models`' switchable pairs in this environment (every other pair: off). */
export async function routeTaskTypeSwitchesHere(models: readonly string[]): Promise<RouteTaskTypeSwitches> {
  const pairs = VIDEO_ROUTE_SWITCHABLE_TASK_TYPES.filter((p) => models.includes(p.model))
  if (pairs.length === 0) return NONE_ON
  const answers = await Promise.all(pairs.map(async (p) => ((await videoRouteTakesTaskTypeHere(p.model, p.taskType).catch(() => false)) ? p : null)))
  const on = answers.filter((p): p is (typeof pairs)[number] => p !== null)
  if (on.length === 0) return NONE_ON
  return (model, taskType) => on.some((p) => p.model === model && p.taskType === taskType)
}

/**
 * The switches of every model with a switchable pair, read once: for a caller
 * that prices many runs at once (the price table, credits.ts
 * `getChargedPriceTable`) and hands the answer to sync estimators.
 */
export function routeTaskTypeSwitchesForEveryModel(): Promise<RouteTaskTypeSwitches> {
  return routeTaskTypeSwitchesHere([...new Set(VIDEO_ROUTE_SWITCHABLE_TASK_TYPES.map((p) => p.model))])
}

/**
 * The switchable task types the route is switched on to take here, by model
 * (`{ happywan: ["edit"] }`); empty when none is. What the browser is told
 * (`GET /v1/surface/availability` `models.routeTaskTypes`) so its quotes read
 * the rule with this environment's switches, never a copy of the row.
 */
export async function routeTaskTypesSwitchedOnHere(): Promise<Record<string, string[]>> {
  const switches = await routeTaskTypeSwitchesForEveryModel()
  const out: Record<string, string[]> = {}
  for (const { model, taskType } of VIDEO_ROUTE_SWITCHABLE_TASK_TYPES) {
    if (switches(model, taskType)) out[model] = [...(out[model] ?? []), taskType]
  }
  return out
}

/**
 * Whether the route takes a request of `model` that declares `taskType`, in
 * this environment: the pure rule with this environment's switch for the pair
 * (read only when the pair is switchable).
 */
export async function routeTakesTaskTypeHere(model: string, taskType: unknown): Promise<boolean> {
  if (!isRouteSwitchableTaskType(model, taskType)) return routeTakesReferenceTaskType(model, taskType)
  return routeTakesReferenceTaskType(model, taskType, await routeTaskTypeSwitchesHere([model]))
}
