/**
 * Which of a face's features something in front of it covers — pure.
 *
 * The landmark model answers the mouth and the eyes where they would be even
 * when a hand, a microphone or hair is in front of them, and the pinned graph
 * says nothing per point (its outputs: the points, one presence for the whole
 * face, and a tongue score; `model/README.md`). Drawn there, the lip outline
 * lands ON the hand, and the video model paints it onto the hand. What tells
 * them apart is the head's mask (`maskUrl`, Video Mask's raw mask of the
 * heads): it covers the head as seen, so something in front of the face is
 * not in it. A feature is judged on its own outline, where the lines would be
 * painted:
 *   - each of its edges is sampled at the midpoints of `pieces` equal pieces
 *     (`FACE_MESH_VISIBILITY.pieces`, as the face's own hiding is judged), and
 *     each sample weighs its piece's length;
 *   - the share of that length on the mask (a pixel above
 *     `FACE_MESH_MASK_ON`, read at the sample's place as a fraction of the
 *     frame, as `centreInMask` reads it) is the feature's share on the head;
 *   - at least `FACE_MESH_COVER.onHeadAtLeast` of it on the head: the feature
 *     is seen in that frame (1), else covered (0).
 * The features are the lip outline (outer and inner) and each eye's outline,
 * whose iris goes with it (`FACE_MESH_IRISES`). Judged at detection, on that
 * frame's own points and mask; held steady over time per face by the tracker
 * (`FaceMeshTracker`, `FACE_MESH_COVER.coveredBelow`), so a line never
 * flickers off for a frame. Only what a run draws is judged
 * (`coverFeaturesOf`), and only with a mask: without one nothing is left out.
 */
import { FACEMESH_LEFT_EYE, FACEMESH_LIPS, FACEMESH_RIGHT_EYE } from "./face-mesh-topology.js"
import { FACE_MESH_MASK_ON, type MaskFrame } from "./face-mesh-filters.js"
import { FACE_MESH_VISIBILITY } from "./face-mesh-visibility.js"
import { FACE_MESH_MODEL_POINTS } from "./face-mesh-model.js"
import type { FaceMeshLayerSet } from "./face-mesh-layers.js"

/** The features something can cover, each one outline: the lips', and each eye's (with its iris). */
export const FACE_MESH_FEATURES = ["lips", "leftEye", "rightEye"] as const
export type FaceMeshFeature = (typeof FACE_MESH_FEATURES)[number]

/** Each feature's outline edges (`[a0, b0, a1, b1, …]`): the ones the outline layers draw. No two share a point. */
export const FACE_MESH_FEATURE_EDGES: { readonly [K in FaceMeshFeature]: readonly number[] } = {
  lips: FACEMESH_LIPS,
  leftEye: FACEMESH_LEFT_EYE,
  rightEye: FACEMESH_RIGHT_EYE,
}

export const FACE_MESH_COVER = {
  /**
   * A feature is SEEN in a frame while at least this share of its outline's length lies on the head's mask; under it,
   * something covers it. A hand or a microphone over the mouth takes all, or nearly all, of the lip outline off the
   * mask (the mask is the head as seen, so what is in front of it is not in it); a feature in plain view has all of it
   * on, except where the mask's edge runs close to it (a profile's lips on its silhouette, a mask a few pixels tight),
   * which takes off a part of it, never most of it. Half lies between the two with room on both sides. Not measured
   * on real footage (no clip with an occluded mouth and its head mask is committed): a mouth covered by less than
   * half is still drawn.
   */
  onHeadAtLeast: 0.5,
  /**
   * The per-frame answer (1 seen, 0 covered) is held steady per face by the low-pass the face's own hiding is
   * (`FACE_MESH_VISIBILITY.smoothingCutoffHz`, no speed term), and the feature is left out while the held answer is
   * under this: covered in most of the last few frames. At 24 fps and up, a single frame read covered (a flicker of the
   * mask) moves it a third or less, never past it; a feature covered from one frame on is left out from its second
   * covered frame at 24–30 fps (its fourth at 50–60), and drawn again as soon after it is uncovered.
   */
  coveredBelow: 0.5,
} as const

/** Points of the model's 478 that belong to each feature's outline: `POINTS_OF[f][p]` is 1 for a point of `f`. */
const POINTS_OF: { readonly [K in FaceMeshFeature]: Uint8Array } = Object.fromEntries(
  FACE_MESH_FEATURES.map((f) => {
    const on = new Uint8Array(FACE_MESH_MODEL_POINTS)
    for (const p of FACE_MESH_FEATURE_EDGES[f]) on[p] = 1
    return [f, on]
  }),
) as { readonly [K in FaceMeshFeature]: Uint8Array }

/** The features a set of layers draws lines of: the lips with the lip outline; each eye with its outline or its iris. */
export function coverFeaturesOf(set: FaceMeshLayerSet): readonly FaceMeshFeature[] {
  return [...(set.lips ? (["lips"] as const) : []), ...(set.eyes || set.irises ? (["leftEye", "rightEye"] as const) : [])]
}

/**
 * The share (0–1) of the outline `edges` (of a face's `points`, `[x0, y0, …]`
 * as fractions of the frame) that lies on `mask`, by length: each edge's
 * `pieces` midpoints, each weighing its piece. An outline of no length (every
 * point at one place) is all on the head: nothing to judge, drawn as before.
 */
export function shareOnMask(points: ArrayLike<number>, edges: readonly number[], mask: MaskFrame, pieces: number = FACE_MESH_VISIBILITY.pieces): number {
  let on = 0
  let total = 0
  for (let e = 0; e + 1 < edges.length; e += 2) {
    const a = edges[e]!, b = edges[e + 1]!
    const ax = points[2 * a]!, ay = points[2 * a + 1]!
    const bx = points[2 * b]!, by = points[2 * b + 1]!
    // In the mask's pixels, so an edge's length is measured as the picture is (its sides may differ).
    const piece = Math.hypot((bx - ax) * mask.width, (by - ay) * mask.height) / pieces
    if (!(piece > 0)) continue
    for (let k = 0; k < pieces; k++) {
      const s = (k + 0.5) / pieces
      const px = Math.min(mask.width - 1, Math.max(0, Math.floor((ax + (bx - ax) * s) * mask.width)))
      const py = Math.min(mask.height - 1, Math.max(0, Math.floor((ay + (by - ay) * s) * mask.height)))
      total += piece
      if (mask.gray[py * mask.width + px]! > FACE_MESH_MASK_ON) on += piece
    }
  }
  return total > 0 ? on / total : 1
}

/** Per feature judged: 1 seen in that frame, 0 covered. */
export type FaceMeshFeatureSight = { readonly [K in FaceMeshFeature]?: number }

/** Each of `features` of a face (`points` as fractions of the frame) seen (1) or covered (0) in `mask`'s frame. */
export function featureSight(points: ArrayLike<number>, mask: MaskFrame, features: readonly FaceMeshFeature[]): FaceMeshFeatureSight {
  return Object.fromEntries(
    features.map((f) => [f, shareOnMask(points, FACE_MESH_FEATURE_EDGES[f], mask) >= FACE_MESH_COVER.onHeadAtLeast ? 1 : 0]),
  )
}

const hiddenCache = new Map<string, Uint8Array>()

/**
 * The points whose outline lines are left out for `covered` (1 for a point of
 * a covered feature, `FACE_MESH_MODEL_POINTS` of them), or undefined when
 * nothing is covered. An outline edge whose first point is hidden is a covered
 * feature's (no two features share a point). Memoised.
 */
export function hiddenPointsOf(covered: readonly FaceMeshFeature[] | undefined): Uint8Array | undefined {
  if (!covered || covered.length === 0) return undefined
  const key = FACE_MESH_FEATURES.filter((f) => covered.includes(f)).join("+")
  const cached = hiddenCache.get(key)
  if (cached) return cached
  const out = new Uint8Array(FACE_MESH_MODEL_POINTS)
  for (const f of covered) for (let p = 0; p < out.length; p++) if (POINTS_OF[f][p]) out[p] = 1
  hiddenCache.set(key, out)
  return out
}

/** Whether a face still gets a line of `set` with `covered` left out: anything but the features' own lines, or one of them uncovered. */
export function drawsAnyLine(set: FaceMeshLayerSet, covered: readonly FaceMeshFeature[] | undefined): boolean {
  if (set.wireframe || set.contours) return true
  const shown = (f: FaceMeshFeature) => !covered?.includes(f)
  return (set.lips && shown("lips")) || ((set.eyes || set.irises) && (shown("leftEye") || shown("rightEye")))
}
