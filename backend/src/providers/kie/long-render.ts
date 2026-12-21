/**
 * The poll budget of a slow KIE video render: a run that may take longer than
 * the standard poll ceiling (`MAX_POLL_ATTEMPTS_VIDEO`, about 19 minutes) is
 * polled for its model's measured render rate, times a margin, over the
 * seconds it renders, never less than the default.
 *
 * Each model declares its own rate as data, `renderBudget` on its
 * `KieModelConfig` (models.ts), from a measured render: Seedance 2.5 at 4K,
 * Kling 4.0 at 4K or in HDR, and MAGI-2, HappyWan and HappyWan Prime at every
 * size, with a 4K rate of its own on HappyWan Prime (`renderBudget.fourK`,
 * capped at `EDIT_WAIT_CAP_MS`). A model with none keeps the standard ceiling
 * and the `kie-standard` reconcile kind. A budget may give edits a curve of their own
 * (`renderBudget.edit`, HappyWan's and Prime's), from measured edit renders:
 * such an edit waits what it waited before (the generation sizing) or its
 * curve's wait if that is longer, never past `EDIT_WAIT_CAP_MS`.
 *
 * A covered run is recorded under the reconcile kind `kie-long-video` (75
 * minutes, above the longest budget and the stored preview's encode) as its
 * budget's `longKind` says, so the reconcile cron never races a live render.
 */
import {
  EXPLICIT_4K_ONLY_VIDEO_MODELS,
  isFourKResolution,
  maxVideoDurationSec,
  videoDefaultDurationSec,
  videoRunsHdr,
} from "@nodaro/shared/models"
import { STALE_THRESHOLD_MS } from "../../lib/reconcile/types.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "./poll-delay.js"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, type KieEditRenderBudget, type KieRenderBudget } from "./models.js"

/**
 * What the reconcile keeps after a long render's poll: the window in which it
 * delivers a run that finished late, before the job is failed and refunded.
 */
export const LONG_RENDER_RECOVERY_WINDOW_MS = 30 * 60_000

/**
 * The longest an edit's curve may make it wait: the long kind's staleness
 * threshold less the recovery window (45 minutes). A wait an edit already had
 * before its curve is kept even past it.
 *
 * The cap is decided, not a gap: the longest edits (about 41 to 45 s of
 * output) may wait less than `margin` times the render their curve
 * extrapolates. A render that outlasts its wait is not failed for it: the
 * reconcile reads the task and delivers it inside its recovery window
 * ({@link LONG_RENDER_RECOVERY_WINDOW_MS}). Raising the cap would shorten
 * that window below the 30 minutes every long render keeps.
 */
export const EDIT_WAIT_CAP_MS = STALE_THRESHOLD_MS["kie-long-video"] - LONG_RENDER_RECOVERY_WINDOW_MS

/** The render budget `model` declares (both video maps carry the same one), or undefined. */
export function kieRenderBudget(model: string | undefined): KieRenderBudget | undefined {
  if (model === undefined) return undefined
  return (Object.hasOwn(KIE_VIDEO_MODELS, model) ? KIE_VIDEO_MODELS[model]?.renderBudget : undefined)
    ?? (Object.hasOwn(KIE_TEXT_TO_VIDEO_MODELS, model) ? KIE_TEXT_TO_VIDEO_MODELS[model]?.renderBudget : undefined)
}

/**
 * Whether `resolution` is a 4K run of `model`: any 4K spelling for an
 * explicit-4K-only model (`isFourKResolution`), else `4k` itself.
 */
function rendersAtFourK(model: string, resolution: unknown): boolean {
  if (EXPLICIT_4K_ONLY_VIDEO_MODELS.has(model)) return isFourKResolution(resolution)
  return typeof resolution === "string" && resolution.trim().toLowerCase() === "4k"
}

/** The budget a run of `model` is sized on: its declared one when the run is one it covers. */
function coveringBudget(model: string | undefined, resolution: unknown, dynamicRange: unknown): KieRenderBudget | undefined {
  const budget = kieRenderBudget(model)
  if (!budget || model === undefined) return undefined
  const slowAt = budget.slowAt
  if (!slowAt) return budget
  if (slowAt.fourK && rendersAtFourK(model, resolution)) return budget
  if (slowAt.hdr && videoRunsHdr(model, dynamicRange)) return budget
  return undefined
}

/**
 * Whether a KIE video run of `model` at `resolution` (of `duration` seconds,
 * in `dynamicRange`) is a long render, recorded under the reconcile kind
 * `kie-long-video`: a run its budget covers, and — for a budget whose
 * `longKind` is `past-standard-ceiling` — only when that budget passes the
 * standard ceiling.
 */
export function isLongKieVideoRender(model: string | undefined, resolution: unknown, duration?: unknown, dynamicRange?: unknown): boolean {
  const budget = coveringBudget(model, resolution, dynamicRange)
  if (!budget || model === undefined) return false
  if (budget.longKind === "every-covered-run") return true
  return attemptsFor(model, budget, duration, false, undefined, MAX_POLL_ATTEMPTS_VIDEO, pollDelay, false, rendersAtFourK(model, resolution)) > MAX_POLL_ATTEMPTS_VIDEO
}

/**
 * The seconds a long render's budget is sized on: the clip's own length when
 * it names one; for Auto (`duration` 0 or below) the model's longest clip —
 * except an EDIT (a Video to Video edit: the declared `edit` task type, or the
 * edit-mode re-send), which renders its source's length, so it is sized on the
 * longest of its reference videos when each one's length is known; and the
 * model's default when no length is sent at all.
 */
function budgetSeconds(model: string, duration: unknown, edit: boolean, referenceVideoSec: ReadonlyArray<number | null> | undefined): number {
  const longest = maxVideoDurationSec(model) ?? 30
  if (typeof duration === "number" && duration > 0) return duration
  if (typeof duration !== "number") return videoDefaultDurationSec(model)
  // Any other Auto run (a reference-to-video run with clips, say) may render up to the longest clip.
  if (!edit) return longest
  const known = referenceVideoSec ?? []
  const allKnown = known.length > 0 && known.every((s) => typeof s === "number" && Number.isFinite(s) && s > 0)
  return allKnown ? Math.min(longest, Math.ceil(Math.max(...(known as number[])))) : longest
}

/**
 * The render time an edit of `seconds` takes by its budget's measured renders
 * (`KieEditRenderBudget`): the first render's at or below its length, a
 * straight line between two renders, the last two renders' slope past the last.
 */
function editRenderSec(edit: KieEditRenderBudget, seconds: number): number {
  const r = edit.renders
  if (seconds <= r[0]!.outputSec) return r[0]!.renderSec
  let i = 1
  while (i < r.length - 1 && seconds > r[i]!.outputSec) i++
  const a = r[i - 1]!
  const b = r[i]!
  return a.renderSec + ((seconds - a.outputSec) * (b.renderSec - a.renderSec)) / (b.outputSec - a.outputSec)
}

/** The polls that wait at least `budgetMs`, stopping before a poll that would wait past `capMs`. */
function pollsFor(budgetMs: number, pollDelayMs: (attempt: number) => number, capMs = Infinity): number {
  let attempts = 0
  for (let waited = 0; waited < budgetMs; ) {
    const next = pollDelayMs(attempts + 1)
    if (waited + next > capMs) break
    waited += next
    attempts += 1
  }
  return attempts
}

/**
 * The polls of a covered run: the generation sizing over the seconds it
 * renders (`edit`: read as an edit the way every budget reads one); and, for
 * an edit on a budget with an edit curve (`curveEdit`), that curve's wait over
 * the clip's length when it is longer, capped at `EDIT_WAIT_CAP_MS`.
 */
function attemptsFor(
  model: string,
  budget: KieRenderBudget,
  duration: unknown,
  edit: boolean,
  referenceVideoSec: ReadonlyArray<number | null> | undefined,
  defaultAttempts: number,
  pollDelayMs: (attempt: number) => number,
  curveEdit = false,
  fourK = false,
): number {
  const seconds = budgetSeconds(model, duration, edit, referenceVideoSec)
  const generation = pollsFor(seconds * budget.secPerOutputSec * budget.margin * 1000, pollDelayMs)
  // A 4K run on a model with a 4K rate of its own (`budget.fourK`), capped as an edit's curve is.
  if (fourK && budget.fourK) {
    const atFourK = pollsFor(seconds * budget.fourK.secPerOutputSec * budget.fourK.margin * 1000, pollDelayMs, EDIT_WAIT_CAP_MS)
    return Math.max(defaultAttempts, generation, atFourK)
  }
  if (!curveEdit || !budget.edit) return Math.max(defaultAttempts, generation)
  const editSeconds = budgetSeconds(model, duration, true, referenceVideoSec)
  const curve = pollsFor(editRenderSec(budget.edit, editSeconds) * budget.edit.margin * 1000, pollDelayMs, EDIT_WAIT_CAP_MS)
  return Math.max(defaultAttempts, generation, curve)
}

/**
 * How many times a KIE video task of `model` is polled, from its request body
 * (`input`: its `resolution`, `dynamic_range` and `duration`): the default for
 * a run its model's budget does not cover; for a covered run the measured rate
 * × the margin over the seconds it renders (`budgetSeconds`), never less than
 * the default.
 */
export function longRenderPollAttempts(
  model: string,
  input: Readonly<Record<string, unknown>>,
  defaultAttempts: number,
  context: { readonly referenceVideoSec?: ReadonlyArray<number | null>; readonly edit?: boolean } = {},
  pollDelayMs: (attempt: number) => number = pollDelay,
): number {
  const budget = coveringBudget(model, input.resolution, input.dynamic_range)
  if (!budget) return defaultAttempts
  // The declared edit task type as every budget reads it: the edit lane's (`omni_reference_task_type`,
  // the wire key `seedance-edit-mode.ts` names) or the caller's edit context.
  const edit = context.edit === true || input.omni_reference_task_type === "edit"
  // A budget with an edit curve also reads HappyWan's own request key (`reference_task_type`, `buildWan3Request`).
  const curveEdit = budget.edit !== undefined && (edit || input.reference_task_type === "edit")
  return attemptsFor(model, budget, input.duration, edit, context.referenceVideoSec, defaultAttempts, pollDelayMs, curveEdit, rendersAtFourK(model, input.resolution))
}
