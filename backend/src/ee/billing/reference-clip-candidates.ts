import { editSourceVideoSecFor, VIDEO_REF_VIDEO_DURATION_LIMITS } from "@nodaro/shared/models"
import { refVideoWorstCaseSecFor } from "../../lib/ref-video-worst-case.js"
import { RouteCannotTakeRequestError } from "../../lib/video-route-refusal.js"

/**
 * The shortest length a reference clip whose length is not known yet is asked
 * at, on a model whose own floor is lower (Muse Video 2.0 states none,
 * `minSec: 0`). A clip is never 0 s long, and the alternate route refuses a
 * reference length that is not positive, so a 0 s candidate would leave a
 * range the route cannot price at all. One second: the floor these candidates
 * already use for a model that states no limits.
 */
export const UNKNOWN_CLIP_FLOOR_SEC = 1

/**
 * The reference clips a routed run is priced at while some of its clips are
 * not measured yet (the editor's reference estimate, `plannedReferenceRange`,
 * and a workflow node's routed estimate, `estimateClipCandidates`; both in
 * video-route-admission.ts). The measured clips as they are; each clip not
 * measured yet at the lengths that bound what the run can cost: the shortest
 * the model takes, the edit's lower bound when the run requests an edit, and
 * the longest the model takes, within the model's total beside the measured
 * ones. With nothing unmeasured, the measured clips alone.
 *
 * Every candidate clip is longer than 0 s: the shortest one asked is the
 * model's own floor, raised to {@link UNKNOWN_CLIP_FLOOR_SEC} where the floor
 * is lower. A model whose floor is 1 s or more is asked exactly as before.
 * Where less than that is left for each clip still to come (a model with no
 * floor of its own, its measured clips close to its total), they share what
 * is left: each at the same length in whole milliseconds, together a
 * millisecond short of the total, so that adding them up never passes it.
 *
 * Throws `RouteCannotTakeRequestError(refusalId, "size_or_length")` when the
 * measured clips leave no room for the rest. Pure.
 */
export function referenceClipCandidates(args: {
  readonly model: string
  /** The measured clips' lengths (finite, positive), in request order. */
  readonly known: readonly number[]
  /** How many clips are not measured yet (not produced, or unreadable). */
  readonly unknown: number
  /** Whether the run requests an edit (its source's lower bound is a candidate too). */
  readonly edit: boolean
  /** The id a refusal names. */
  readonly refusalId: string
}): number[][] {
  const { model, known, unknown } = args
  if (unknown <= 0) return [[...known]]
  const limits = VIDEO_REF_VIDEO_DURATION_LIMITS[model]
  const minSec = limits?.minSec ?? 1
  const longest = refVideoWorstCaseSecFor(model)
  const available = (limits?.maxTotalSec ?? Infinity) - known.reduce((sum, d) => sum + d, 0)
  const tooLong = () => new RouteCannotTakeRequestError(args.refusalId, "size_or_length", "reference-videos-too-long")
  // The clips still to come must fit beside the measured ones, by the model's own floor.
  if (unknown * minSec > available) throw tooLong()
  // A floor of 1 s or more is the model's own, unchanged (it fits: checked above).
  const shortest = Math.max(UNKNOWN_CLIP_FLOOR_SEC, minSec)
  if (unknown * shortest > available) {
    const each = Math.floor(((available - 0.001) / unknown) * 1000) / 1000
    if (!(each > 0)) throw tooLong()
    return [[...known, ...Array.from({ length: unknown }, () => each)]]
  }
  // The edit's lower bound is the model's own (its catalog `editSource`).
  const editFrom = args.edit ? editSourceVideoSecFor(model)?.min : undefined
  const sizes = new Set([shortest, ...(editFrom !== undefined ? [editFrom] : []), longest])
  // Compare the shortest clips, the boundary where an edit can be declared, and the largest permitted
  // total; at that total one clip is kept as long as possible, since it can also size the output.
  return [...sizes].map((size) => {
    let remaining = available
    const clips = [...known]
    for (let i = 0; i < unknown; i++) {
      const sec = Math.min(size, remaining - (unknown - i - 1) * shortest)
      clips.push(sec)
      remaining -= sec
    }
    return clips
  })
}
