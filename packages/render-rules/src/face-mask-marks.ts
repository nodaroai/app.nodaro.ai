/**
 * A trend's face mask marks (decided 2026-10-26), the wire both the backend
 * (the trend's schema, the internal `mask-erase` job) and the trend builder
 * (the marks editor) read. Internal only: not an Apache grant — the
 * platform's own trend tooling, not a public API.
 */

/**
 * A box on a face mask, over a range of frames: every connected white region
 * of the mask whose bounding-box CENTRE lies inside the box, on a frame from
 * `fromFrame` to `toFrame`, is dropped whole (the same test Video Mask's
 * `zone` applies, the other way round; never a paint of pixels).
 *
 * - `fromFrame` / `toFrame`: frames of the source clip, 0-based, both
 *   included (`fromFrame ≤ toFrame`).
 * - `leftPct` / `topPct` / `rightPct` / `bottomPct`: the box's edges, each a %
 *   of the frame measured from its left (`leftPct`, `rightPct`) or top
 *   (`topPct`, `bottomPct`) edge, `left < right` and `top < bottom`.
 */
export interface MaskEraseBox {
  fromFrame: number
  toFrame: number
  leftPct: number
  topPct: number
  rightPct: number
  bottomPct: number
}

/**
 * What a face mask mark says (`FaceMaskMark.label`), on every run:
 *
 * - `"erased"`: the faces in its box are left unmasked.
 * - `"main"` (a keep-people trend clip only): the person in its box is the
 *   main character, the only one kept as filmed when any `"main"` mark exists.
 */
export const CAST_SWAP_FACE_MASK_MARK_LABELS = ["erased", "main"] as const
export type CastSwapFaceMaskMarkLabel = (typeof CAST_SWAP_FACE_MASK_MARK_LABELS)[number]

/**
 * A slot mark's label (decided 2026-10-27): the faces in its box are the
 * person of the trend's optional person slot `slot` (a `TrendSlot.key`). They
 * are left unmasked only when a run leaves that person empty (it then stays
 * as in the clip), through the trend's per-person mask variants; they never
 * shape the base mask. With role outlines on (decided 2026-11-01) a slot mark
 * may name ANY person slot, a required one too (`slotMarkAllowed`): its boxes
 * then also say whose outline a masked region gets (face-mask-outlines.ts).
 */
export interface FaceMaskSlotLabel {
  slot: string
}

/** What a face mask mark says about the faces centred in its box: `"erased"`, `"main"`, or `{ slot }`. */
export type FaceMaskMarkLabel = CastSwapFaceMaskMarkLabel | FaceMaskSlotLabel

/**
 * A labelled box on a trend's face mask (`faceMasking.marks`): a
 * `MaskEraseBox` with what it says about the faces centred in it. `"erased"`:
 * those faces are left out of the mask. `{ slot }`: those faces are that
 * optional person's, left out only of the mask a run that leaves the person
 * empty is sent.
 */
export interface FaceMaskMark extends MaskEraseBox {
  label: FaceMaskMarkLabel
}

/** Whether a mark is a `"main"` one (a keep-people trend clip's main character). */
export function isMainFaceMaskMark(mark: Pick<FaceMaskMark, "label">): boolean {
  return mark.label === "main"
}

/** Whether a mark is an `"erased"` one (every run). */
export function isErasedFaceMaskMark(mark: Pick<FaceMaskMark, "label">): boolean {
  return mark.label === "erased"
}

/** The slot a slot mark names, or null for an `"erased"` or `"main"` mark. */
export function faceMaskMarkSlot(mark: Pick<FaceMaskMark, "label">): string | null {
  return typeof mark.label === "object" && mark.label !== null ? mark.label.slot : null
}

/**
 * `faceMasking.marks`' limits: at most `maxMarks` marks (erased and slot
 * marks together, the most boxes one mask-erase job takes), each edge within
 * `edgePct` (inclusive), and at most `maxMarkedPeople` optional people with
 * slot marks that a run can leave empty (a trend with more cannot be
 * published: each combination of them left empty is its own mask, 2^k − 1 of
 * them). A marked person a run never leaves empty is not counted: one an
 * Original look fills, or one every example has pictures of (decided
 * 2026-11-30; `emptiablePeople` in the backend's `face-mask-variants.ts`).
 */
export const CAST_SWAP_FACE_MASK_MARK_LIMITS = {
  maxMarks: 50,
  edgePct: [0, 100],
  maxMarkedPeople: 3,
} as const

/**
 * How a trend's clip is prepared before it is sent (`faceMasking.source`,
 * absent = `"faces"`):
 *
 * - `"faces"`: today's face mask — the faces are hidden.
 * - `"full-depth"`: the whole clip becomes one grayscale depth video.
 * - `"keep-people"`: the people (the mask's `target`, `"body"` by default)
 *   stay as filmed and everything else becomes depth; `"main"` marks keep
 *   only the main character.
 *
 * The two depth modes need `mode: "always"`.
 */
export const CAST_SWAP_SOURCE_MODES = ["faces", "full-depth", "keep-people"] as const
export type CastSwapSourceMode = (typeof CAST_SWAP_SOURCE_MODES)[number]

/**
 * A full-depth setting's depth blur (`faceMasking.depthBlur`, decided
 * 2026-11-02): the Cast Swap engine blurs the gray depth map before it is
 * coloured and before the face mesh is drawn on it, the number being the
 * blur's sigma at 1080 px tall (scaled to the map's own height). Whole steps
 * from `min` (0: off, the setting's default) to `max`.
 */
export const CAST_SWAP_DEPTH_BLUR_BOUNDS = { min: 0, max: 40, step: 1 } as const

/**
 * The face mask's grow (`faceMasking.growPct`, decided 2026-11-23; the Video
 * Remake Precise setting's alone): with target "face", the mask is widened
 * outwards by this % of each face's height before it is filled, only onto
 * the face's own skin colours, never above the face's top and never onto
 * hair. Whole steps from `min` (0: off, the setting's default) to `max`.
 * `nearBandPct`: the band at the face's edge that is always kept (a % of the
 * face's height, never more than the grow itself).
 */
export const CAST_SWAP_FACE_GROW_BOUNDS = { min: 0, max: 40, step: 1, nearBandPct: 6 } as const

/**
 * The heaviest blur (`faceMasking.blurStrengthPct`, a % of the frame's width)
 * a Cast Swap engine takes when it does not declare
 * `castSwap.blurStrengthPctMax`: the bound every setting had before the
 * Precise setting's went up to `CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS`
 * (decided 2026-12-13), and still the bound of a trend's setting and the
 * Motion setting (`CAST_SWAP_FACE_MASKING_BOUNDS.blurStrengthPct`).
 */
export const CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX = 5

/**
 * Admin → Video Remake's Precise setting: its blur strength's bounds
 * (`faceMasking.blurStrengthPct`, a % of the frame's width), `[min, max]`
 * inclusive. Heavier than a trend's (0.1–5): at 20 nothing of a face stays
 * readable. Sent no higher than the engine takes
 * (`castSwap.blurStrengthPctMax`).
 */
export const CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS = [0.1, 20] as const

/**
 * Admin → Video Remake's Precise setting: the mask model's conditional mode
 * (`faceMasking.maskModelAutoMinRoles`, decided 2026-12-13): a direct run
 * with fewer person roles than the count masks with SAM 3, one with at least
 * that many with the default (SAM 3.1). Whole numbers from `min` to `max`
 * (the direct run's roles cap); `default` is the count the mode starts at
 * when an admin first chooses it.
 */
export const CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS = { min: 2, max: 15, default: 3 } as const
