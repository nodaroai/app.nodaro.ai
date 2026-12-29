/**
 * How many clips one Edit Plan in `clips` mode hands on: what its settings ask
 * for before it runs, the clips a person's review keeps after. `run-counter.ts`
 * counts the runs they make of the steps behind the plan.
 */
import {
  compactWithRows,
  isDefaultSelectorConfig,
  selectListItems,
  type SelectorFields,
} from "@nodaro/shared/workflow"
import {
  editPlanSavedOutput,
  EDIT_PLAN_DEFAULT_CLIP_COUNT,
  EDIT_PLAN_MAX_CLIP_COUNT,
} from "@nodaro/shared/edl"
import type { EditPlanOutputReader } from "./apply-edl-estimate"
import { namesTooManyToWrite, selectedItemCount } from "./selected-count"

/** A wire as the fan-out reads it: the estimate's, plus its data (mode and selector). */
export interface FanOutGraphEdge {
  readonly source: string
  readonly target: string
  readonly sourceHandle?: string | null
  readonly targetHandle?: string | null
  readonly data?: unknown
}

/**
 * How many of `count` items a selector keeps: 0 when it keeps one or none.
 * Counted (`selectedItemCount`), never built item by item, so a count read off
 * a setting or multiplied through nested fan-outs costs no memory.
 */
export function selectedFanOutCount(count: number, selector: SelectorFields | undefined): number {
  const kept = selectedItemCount(count, selector)
  return kept > 1 ? kept : 0
}

/**
 * Downstream executions one Edit Plan run fans out: 1 unless it is in `clips`
 * mode. When the planner is NOT re-running, its persisted plan is what iterates —
 * exact. When it re-plans, it returns UP TO `count` clips (the default clip
 * count when unset), so the setting is the figure; a persisted plan holding
 * more is still honoured, never under-counted. A persisted clip set counts its
 * KEPT clips the edge selects: 0 when it selects none, since nothing renders.
 */
export function editPlanClipFanOut(
  data: Record<string, unknown>,
  replans: boolean,
  selector?: SelectorFields,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
): number {
  const plan = data.generatedJson
  const persisted = Array.isArray(plan) ? plan.length : 0
  if (!replans && plan !== undefined && plan !== null) {
    // Both engines fan out on the SHAPE of the persisted plan, not on the node's
    // current `mode` — the user may have switched mode without re-running. An
    // array iterates; an object (tighten / chapters) runs once.
    if (persisted === 0) return 1
    // The clips as the person's review leaves them: the PLAN's rows, "" at
    // every dropped clip (TA13, TA16). The edge's range / list selector picks
    // rows of the plan, and only the kept clips among them run. None kept is 0.
    const rows = planOutputOf(data)?.listResults ?? []
    if (namesTooManyToWrite(rows.length, selector)) return selectedItemCount(rows.length, selector)
    const picked = isDefaultSelectorConfig(selector) ? rows : selectListItems(rows, selector)
    return compactWithRows(picked).items.length
  }
  // Re-planning — or no plan yet (a fresh template): what the settings ask for.
  if (data.mode !== "clips") return 1
  const raw = typeof data.count === "number" && data.count > 0 ? Math.floor(data.count) : EDIT_PLAN_DEFAULT_CLIP_COUNT
  const clips = Math.max(Math.min(EDIT_PLAN_MAX_CLIP_COUNT, Math.max(1, raw)), persisted)
  const kept = selectedFanOutCount(clips, selector)
  return kept > 0 ? kept : 1
}
