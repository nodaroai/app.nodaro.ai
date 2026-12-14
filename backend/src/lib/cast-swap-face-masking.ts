/**
 * Cast Swap's `faceMasking` setting (camelCase, as the `/v1/cast-swap` body
 * takes it and `@nodaro/sdk`'s `CastSwapFaceMasking` types it): cover the
 * faces in the source clip before the video model sees it.
 *
 * One definition for every backend place that stores or validates it (a
 * trend version's `faceMasking`, for one). Keys left out take the engine's
 * defaults; strict objects, so a misspelt key is an error, never dropped.
 * `zone` left out is 10 % margins at the left and right
 * (`CAST_SWAP_FACE_MASKING_DEFAULTS.zone`); `zone: null`, or all four margins
 * 0, is no margins. Stored as given: a left-out zone stays left out, and the
 * default is filled in only when a run is composed (`withResolvedZone`).
 */
import { z } from "zod"
import {
  CAST_SWAP_FACE_MASKING_BOUNDS,
  CAST_SWAP_FACE_MASKING_DEFAULTS,
  CAST_SWAP_FACE_MASK_TARGETS,
  type CastSwapFaceMaskTarget,
} from "@nodaro/shared/models"
import {
  VIDEO_DEPTH_COLORMAPS,
  VIDEO_DEPTH_MODEL_SIZES,
  resolveVideoDepthModelSize,
  videoDepthColormaps,
  type VideoDepthColormap,
  type VideoDepthModelSize,
  type VideoFaceMeshLayers,
  type VideoFaceMeshParts,
  VIDEO_FACE_MESH_LAYERS,
  videoFaceMeshLayersDrawLines,
  videoFaceMeshLayersOn,
  videoFaceMeshPartsOfLayers,
  DEFAULT_VIDEO_MASK_PROVIDER,
  VIDEO_MASK_PROVIDERS,
  type VideoMaskProvider,
} from "@nodaro/shared/media"
// Internal only (render-rules, not an Apache grant): a trend face mask's marks and source modes.
import {
  CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX,
  CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS,
  CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS,
  CAST_SWAP_DEPTH_BLUR_BOUNDS,
  CAST_SWAP_FACE_MASK_MARK_LABELS,
  CAST_SWAP_FACE_MASK_MARK_LIMITS,
  CAST_SWAP_FULL_DEPTH_SCENES,
  CAST_SWAP_FULL_DEPTH_SCENE_DEFAULT,
  CAST_SWAP_HEAD_COVERS,
  CAST_SWAP_SOURCE_MODES,
  faceMaskMarkSlot,
  isErasedFaceMaskMark,
  isMainFaceMaskMark,
  type CastSwapFullDepthScene,
  type CastSwapHeadCover,
  type CastSwapSourceMode,
  type FaceMaskMark,
  type MaskEraseBox,
} from "@nodaro/render-rules"
import { getPluginSupports } from "./private-plugins/supports-registry.js"

export type FaceMaskingMode = "off" | "always" | "auto"
/**
 * How faces hidden covers the faces it finds: `"blur"` (the default), `"depth"`
 * (depth colours), or `"none"` (decided 2026-11-02; the Video Remake
 * Precise setting's alone, never a trend's; the Motion setting's save
 * refuses it, `motionMaskingPreciseOnlyProblem`): found exactly the same way but NOT
 * covered — the clip keeps them as filmed and only the face mesh is drawn on
 * them, so it needs `faceMesh: true` (`FILL_NONE_NEEDS_FACE_MESH`). And
 * `"solid"` (decided 2026-12-13; the Precise setting's alone too, refused by
 * the Motion setting's save and never a trend's): the faces covered with one
 * flat mid grey, nothing of them left to read. Sent only to an engine that
 * declares it in `castSwap.maskFills` (`withFillSolidFor`).
 */
export type FaceMaskingFill = "blur" | "depth" | "none" | "solid"

/** The fills a Video Remake setting may name (Precise; the Motion setting's save refuses `"none"` and `"solid"`). */
export const FACE_MASKING_FILLS = ["blur", "depth", "none", "solid"] as const satisfies readonly FaceMaskingFill[]
/** What a mask covers: `"head"` (default: hair and people seen from behind too), `"face"` (the hair stays visible) or `"body"` (the whole person: hidden with faces hidden, kept with keep people; never full depth). */
export type FaceMaskingTarget = CastSwapFaceMaskTarget
/**
 * How a trend's clip is prepared (`source`, absent = `"faces"`): the faces
 * hidden (`"faces"`), the whole clip as one grayscale depth video
 * (`"full-depth"`), or the people kept as filmed and the rest depth
 * (`"keep-people"`). The depth modes are a trend's alone (a direct run uses
 * `style`), need `mode: "always"` and run on the approved stored clip only.
 */
export type FaceMaskingSource = CastSwapSourceMode
/**
 * Where a full-depth run's scene comes from (`scene`, full depth only; left
 * out = `"description"`): a description the engine writes per run, the
 * original clip as a second video (clips up to 27.5 s on a trend), or none.
 */
export type FaceMaskingScene = CastSwapFullDepthScene
export type { FaceMaskMark, MaskEraseBox }

/**
 * The depth map's colormap (`depthColormap`, decided 2026-11-01): what the
 * depth provider Video Remake draws depth with offers
 * (`videoDepthColormaps("video-depth-anything")`: grayscale, turbo, inferno,
 * magma, viridis).
 */
export type FaceMaskingDepthColormap = VideoDepthColormap

/**
 * The depth model's size (`depthModelSize`, decided 2026-11-02): the Video
 * Depth node's lever (`VIDEO_DEPTH_MODEL_SIZES`: small, base, large), large
 * being what every make and run drew with before the choice existed.
 */
export type FaceMaskingDepthModelSize = VideoDepthModelSize

/**
 * What a face masking SETTING's mesh draws (`faceMeshParts`, decided
 * 2026-11-02): the full mesh (`"full"`, left out), the eye and lip outlines
 * only (`"features"`), or the lip outline only (`"mouth"`) — of
 * `/v1/video-face-mesh`'s `parts`. Its `"contours"` (2026-11-06) are the
 * Precise art-style route's choice for its routed runs alone
 * (nodaro-motion-precise-style-route.ts), never a masking setting's.
 */
export const FACE_MASKING_FACE_MESH_PARTS = ["full", "features", "mouth"] as const satisfies readonly VideoFaceMeshParts[]
export type FaceMaskingFaceMeshParts = (typeof FACE_MASKING_FACE_MESH_PARTS)[number]

/** The provider Video Remake draws its depth with: its colormaps are the ones a setting may name. */
const DEPTH_PROVIDER = "video-depth-anything"

/** The colormaps a setting may name (`FaceMaskingDepthColormap`), in display order. */
export const FACE_MASKING_DEPTH_COLORMAPS: readonly FaceMaskingDepthColormap[] = videoDepthColormaps(DEPTH_PROVIDER)

export interface FaceMaskingZone {
  leftPct?: number
  rightPct?: number
  topPct?: number
  bottomPct?: number
}

export interface FaceMasking {
  mode: FaceMaskingMode
  /**
   * How the clip is prepared; left out = `"faces"`. `"full-depth"` reads
   * `mode` only (every other key does not apply and is not sent);
   * `"keep-people"` reads all but `fill` (outside the people is always depth).
   */
  source?: FaceMaskingSource
  /**
   * Full depth only: where the run's scene comes from (`FaceMaskingScene`;
   * left out = `"description"`). Changes what a run sends, never the stored
   * clip: it is not part of the settings key, and a make is never sent it.
   */
  scene?: FaceMaskingScene
  /**
   * What a mask covers. Left out = `"head"` (`CAST_SWAP_FACE_MASKING_DEFAULTS.target`):
   * the whole head, hair included, and people seen from behind or turned away;
   * `"face"` covers the face only and leaves the hair visible. `"body"` is the
   * whole person: hidden under the fill with faces hidden (the biggest mask),
   * kept as filmed with keep people (its default); full depth refuses it.
   */
  target?: FaceMaskingTarget
  fill?: FaceMaskingFill
  /** Mask only faces at least this % of the frame's height (0–100). */
  minFaceHeightPct?: number
  /** And at most this % (0–100); 0 = no limit. Above 0 it must be ≥ `minFaceHeightPct`. */
  maxFaceHeightPct?: number
  /**
   * Frame margins (0–49 % each, a margin left out of a given zone = 0); a face
   * centred in one is not masked. Left out = 10 % at the left and right; null
   * (or all 0) = no margins.
   */
  zone?: FaceMaskingZone | null
  /**
   * The blur's strength, a % of the frame's width: 0.1–5 in a trend's and the
   * Motion setting (`CAST_SWAP_FACE_MASKING_BOUNDS.blurStrengthPct`), 0.1–20
   * in the Precise setting (`CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS`),
   * sent no higher than the engine takes (`withBlurStrengthFor`).
   */
  blurStrengthPct?: number
  /** How sure the face finder must be, 0.05–0.95. */
  threshold?: number
  /**
   * The face mesh (decided 2026-10-31): thin face lines (a mesh, the lip
   * outline, the eye outlines) drawn on the masked heads (faces hidden, any
   * target and fill) or on every face found (full depth), so the video model
   * keeps the mouth and the blinks it can no longer see. Absent or `false` =
   * off, exactly the run before it existed: `false` is never sent nor hashed
   * (`faceMeshOn`). Keep people refuses it (the faces stay as filmed there:
   * `face_mesh_not_with_keep_people`). An engine draws it only when it
   * declares `castSwap.faceMesh` (`engineDrawsFaceMesh`): the key is stripped
   * for one that does not (its strict schema would refuse it), and the
   * settings every environment shares are saved with it only once every one
   * does.
   */
  faceMesh?: boolean
  /**
   * The depth map's colormap wherever the setting draws depth (decided
   * 2026-11-01): full depth, keep people, or a faces-hidden depth fill
   * (`depthColormapApplies`). Absent = today's default for the source
   * (`depthColormapDefaultOf`: grayscale for full depth and keep people,
   * turbo for a depth fill), so nothing stored before it changes meaning.
   * Read through `depthColormapSent` (the one normaliser): a value where no
   * depth is drawn, one equal to the source's default, or one under role
   * outlines (which draw a depth fill gray) is the same as absent — never
   * sent nor hashed. An engine draws it only when it declares the map in
   * `castSwap.depthColormaps` (`engineDrawsDepthColormap`): the key is
   * stripped for one that does not.
   */
  depthColormap?: FaceMaskingDepthColormap
  /**
   * The depth model's size wherever the setting draws depth (decided
   * 2026-11-02): full depth, keep people, or a faces-hidden depth fill, role
   * outlines or not (`depthModelSizeApplies`). Absent = `"large"`, what every
   * make and run drew with before the choice existed. Read through
   * `depthModelSizeSent` (the one normaliser): `"large"`, an unknown value, or
   * a value where no depth is drawn (a blur fill, the fill `"none"`) is the
   * same as absent — never sent nor hashed. Unlike the colormap it changes
   * the depth render itself, so a chosen size is hashed into the settings key
   * AND the base key. An engine draws with it only when it declares the size
   * in `castSwap.depthModelSizes` (`engineDrawsDepthModelSize`): the key is
   * stripped for one that does not.
   */
  depthModelSize?: FaceMaskingDepthModelSize
  /**
   * The depth blur: the depth map is blurred before it is
   * coloured and before the face mesh is drawn on it, the number being the
   * blur's sigma at 1080 px tall (whole steps, `CAST_SWAP_DEPTH_BLUR_BOUNDS`).
   * Applies to Full depth and Faces hidden depth fills (`depthBlurKindOf`).
   * The Motion setting only offers it on Full depth. Absent or 0 =
   * off; read through `depthBlurSent` (on, full depth or a depth fill, above
   * 0), so 0, or a value where no depth is drawn, is never sent. An engine
   * blurs full depth only when it declares `castSwap.depthBlur`
   * (`engineBlursDepth`) and a depth fill only when it declares
   * `castSwap.depthFillBlur` (`engineBlursDepthFill`): the key is stripped
   * for one that does not.
   */
  depthBlur?: number
  /**
   * What the face mesh draws: `"full"` (left out), `"features"` or
   * `"mouth"` (`FaceMaskingFaceMeshParts`). Read through `faceMeshPartsSent`
   * (the face mesh on, not `"full"`), so a full mesh is never sent the key.
   * An engine draws a part only when it lists it in `castSwap.faceMeshParts`
   * (`engineDrawsFaceMeshParts`): the key is stripped for one that does not.
   */
  faceMeshParts?: FaceMaskingFaceMeshParts
  /**
   * What the face mesh draws, layer by layer (decided 2026-11-06 for the
   * Motion setting — the Flex runs): any set of `VIDEO_FACE_MESH_LAYERS`
   * (the wireframe, the eye outlines, the lip outline, the contours, the
   * irises, bold lines), in place of `faceMeshParts` (never both). Absent =
   * `faceMeshParts` decides, exactly as before the key existed. Read through
   * `faceMeshLayersSent` (cast-swap-face-mesh-layers.ts): the face mesh on, a
   * set that draws a line, and not one a `faceMeshParts` value names (that
   * one is sent as the value). An engine draws it only when it declares
   * `castSwap.faceMeshLayers` (`engineDrawsFaceMeshLayers`): the key is
   * stripped for one that does not.
   */
  faceMeshLayers?: VideoFaceMeshLayers
  /**
   * Full depth's face mesh: the smallest face it draws lines on (decided
   * 2026-11-03), the face box's height as a % of the frame's (0–100; 0 = no
   * size minimum). Left out = the engine's own default (10 %); whatever the
   * value, the engine draws no lines on a face centred in the outer 10 % at
   * the left and right.
   * The Motion setting's and a trend's (the Precise setting is never Full
   * depth): Full depth's alone (`sourceModeRules` refuses it elsewhere; a
   * Faces hidden mesh draws only the masked heads, whose own
   * `minFaceHeightPct` and `zone` apply). Read through
   * `faceMeshMinFaceHeightSent` (the one normaliser: on, Full depth, the
   * face mesh on): elsewhere, or left out, it is never sent nor hashed, so a
   * setting without it is sent and hashed exactly as before it existed and
   * every stored clip made then stays up to date. Any value SET is sent and
   * hashed, the default's 10 included: only a value left out is the default.
   * An engine draws it only when it declares
   * `castSwap.faceMeshMinFaceHeightPct` (`engineDrawsFaceMeshMinFaceHeight`):
   * the key is stripped for one that does not (a run, `tk.settings`), and a
   * trend's make is refused there.
   */
  faceMeshMinFaceHeightPct?: number
  /**
   * The face grow (decided 2026-11-23; the Precise setting's alone). NEVER
   * stored in a masking setting — no schema here takes the key, so every
   * build reads the masking row — but in its own row
   * (`nodaro_motion_face_grow`, nodaro-motion-face-grow-setting.ts), merged
   * in as this key only where the setting is answered to an engine. With target
   * `"face"` and a covering fill (blur or depth), the face mask is widened by
   * this % of each face's height before it is filled — never above the face's
   * top, never onto hair, beyond a thin band at the face's edge only onto the
   * face's own skin colours (Mask Composite's `faceGrowPct`,
   * providers/video/mask-face-grow.ts) — so a face-only swap that keeps the
   * filmed hair leans less on the filmed face's outline. The face mesh is drawn
   * on the grown fill exactly as before. Whole steps within
   * `CAST_SWAP_FACE_GROW_BOUNDS` (0–40). Absent or 0 = off; read through
   * `faceGrowSent` (on, faces hidden, target "face", a blur or depth fill,
   * above 0), so a value where it changes nothing (the "head" or "body"
   * target, the fill "none") is stored as given and never sent. An engine
   * grows only when it declares `castSwap.faceGrow` (`engineGrowsFaceMask`):
   * the key is stripped for one that does not.
   */
  growPct?: number
  /**
   * The mask step's model (decided 2026-12-13; the Video Remake Precise
   * setting's alone, never a trend's or the Motion setting's): which of the
   * platform's Video Mask models (`VIDEO_MASK_PROVIDERS`) an engine's DIRECT
   * runs find the faces with. Absent = the default (`DEFAULT_VIDEO_MASK_PROVIDER`);
   * the default is never stored (`withCanonicalMaskModel`). Read whatever the
   * mode, as the Precise setting is (a Flex Full depth run's retry masking,
   * a no-person run's masked retry). Sent only when it is not the default
   * (`maskModelSent`) and only to an engine that lists it in
   * `castSwap.maskModels` (`withMaskModelFor`); an engine admits a direct run
   * with it and prices, sends and records it there. A trend run never reads it.
   */
  maskModel?: VideoMaskProvider
  /**
   * The mask step's model chosen by the run (decided 2026-12-13; the Video
   * Remake Precise setting's alone, never beside `maskModel`): a direct run
   * with fewer person roles than this count masks with SAM 3, one with at
   * least that many with the default (SAM 3.1). A whole number within
   * `CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS`. Its own key rather than a
   * value of `maskModel`: a build that takes `maskModel` but not this reads
   * past an unknown key (the default model), where a `maskModel` it cannot
   * read would drop the engine's whole entry (unmasked runs). Read whatever
   * the mode, as `maskModel` is. Sent only to an engine that resolves it
   * (`castSwap.maskModelAuto` with SAM 3 in `castSwap.maskModels`,
   * `withMaskModelAutoFor`); the engine counts the run's person roles where
   * it admits the run and pins the model it gives there. A trend run never
   * reads it.
   */
  maskModelAutoMinRoles?: number
  /**
   * How a covered head is covered (decided 2026-12-13; the Video Remake
   * Precise setting's alone, never a trend's or the Motion setting's).
   * Absent: the head as the mask found it, its outline the filmed hair's.
   * `"wide"`: for a person whose hair comes from their photo (and who takes a
   * new face), a plain rounded shape sized from the face in place of that
   * outline — above the head, down to about the shoulders, wide enough for
   * shoulder-length hair (Mask Composite's internal `headCover`,
   * providers/video/mask-head-cover.ts) — so the cover no longer tells the
   * video model the filmed hairstyle; everyone else keeps the head as found.
   * Only with target "head" and a blur or solid fill (`headCoverRules`: a
   * depth fill would draw the covered hair's own relief inside the shape).
   * Its own key, never a new value of `target` or `fill`: a build from before
   * reads past an unknown key (the head as found), where a value it cannot
   * read would drop the engine's whole entry. Read whatever the mode, as the
   * Precise setting is. Sent only to an engine that declares it
   * (`castSwap.headCovers`, `withHeadCoverFor`). A trend run never reads it.
   */
  headCover?: CastSwapHeadCover
}

/**
 * A trend's face masking setting: `FaceMasking` plus `marks`, labelled boxes
 * on its stored face mask (`FaceMaskMark`, at most 50; decided 2026-10-26).
 * `"erased"`: the faces centred in the box, on its frames, are left out of
 * the mask. `{ slot }` (decided 2026-10-27): the faces are that optional
 * person's, left out only of the mask variants made for runs that leave the
 * person empty — never of the base mask, its settings key or its make
 * (`erasedMarksOf`). Marks belong to a trend's STORED face
 * mask only: `faceMaskingWithMarksSchema` is the one schema that takes them
 * (Video Remake's defaults, through `faceMaskingSchema`, refuse the key), the
 * make route sends them to the engine, and a run never does (`withoutMarks`
 * gives the `FaceMasking` a run body carries, which has no such key).
 */
export interface FaceMaskingWithMarks extends FaceMasking {
  marks?: FaceMaskMark[]
  /**
   * Role outlines (decided 2026-11-01): the stored face mask draws a coloured
   * ring just outside each person role's masked region (the colour by the
   * role's place among the trend's person slots, `roleOutlineColour`), which
   * region is whose told by that role's slot marks; a run is sent which
   * colour is which role (`storedFaceMask.outlines`) and the prompt says so.
   * Faces hidden only. While on, a slot mark may name any person slot, a
   * required one too (`slotMarkAllowed`), and a depth fill is drawn gray (so
   * every colour reads). Like `marks`, the STORED mask's alone: never part of
   * what a run's `faceMasking` carries (`withoutMarks` drops it). Absent and
   * `false` are the same (off), never hashed (`roleOutlinesOn`).
   */
  roleOutlines?: boolean
}

/** The engine's default `minFaceHeightPct`, for the `min ≤ max` check when min is left out. */
export const FACE_MASKING_DEFAULT_MIN_FACE_HEIGHT_PCT = CAST_SWAP_FACE_MASKING_DEFAULTS.minFaceHeightPct

/** A number within `[min, max]` (the bounds in `@nodaro/shared`, which the admin screen reads too). */
const within = ([min, max]: readonly [number, number]) => z.number().min(min).max(max)
const pct = within(CAST_SWAP_FACE_MASKING_BOUNDS.faceHeightPct)
const margin = within(CAST_SWAP_FACE_MASKING_BOUNDS.zonePct)

export const faceMaskingZoneSchema: z.ZodType<FaceMaskingZone> = z.strictObject({
  leftPct: margin.optional(),
  rightPct: margin.optional(),
  topPct: margin.optional(),
  bottomPct: margin.optional(),
})

const edge = within(CAST_SWAP_FACE_MASK_MARK_LIMITS.edgePct)
const frame = z.int().min(0)
const boxShape = { fromFrame: frame, toFrame: frame, leftPct: edge, topPct: edge, rightPct: edge, bottomPct: edge }
type Box = Pick<MaskEraseBox, "fromFrame" | "toFrame" | "leftPct" | "rightPct" | "topPct" | "bottomPct">
/** Whole frames, `from ≤ to`, and a box with room inside (`left < right`, `top < bottom`). */
function boxChecks<T extends z.ZodType<Box>>(schema: T) {
  return schema
    .refine((b) => b.fromFrame <= b.toFrame, { path: ["toFrame"], message: "The last frame must be at or after the first." })
    .refine((b) => b.leftPct < b.rightPct, { path: ["rightPct"], message: "The box's right edge must be right of its left edge." })
    .refine((b) => b.topPct < b.bottomPct, { path: ["bottomPct"], message: "The box's bottom edge must be below its top edge." })
}

/** One box of the core `mask-erase` job (`MaskEraseBox`), strict. */
export const maskEraseBoxSchema: z.ZodType<MaskEraseBox> = boxChecks(z.strictObject(boxShape))

/**
 * A slot mark's label, `{ slot }`: a trend slot's key (whether it names an
 * optional person slot of the same trend is the trend schema's check).
 */
const slotLabelSchema = z.strictObject({ slot: z.string().min(1).max(32) })

/** One face mask mark (`FaceMaskMark`): a label (`"erased"` or `{ slot }`) and a box (`maskEraseBoxSchema`'s checks), strict. */
export const faceMaskMarkSchema: z.ZodType<FaceMaskMark> = boxChecks(
  z.strictObject({ label: z.union([z.enum(CAST_SWAP_FACE_MASK_MARK_LABELS), slotLabelSchema]), ...boxShape }),
)

const faceMaskingShape = {
  mode: z.enum(["off", "always", "auto"]),
  source: z.enum(CAST_SWAP_SOURCE_MODES).optional(),
  scene: z.enum(CAST_SWAP_FULL_DEPTH_SCENES).optional(),
  target: z.enum(CAST_SWAP_FACE_MASK_TARGETS).optional(),
  fill: z.enum(["blur", "depth"]).optional(),
  minFaceHeightPct: pct.optional(),
  maxFaceHeightPct: pct.optional(),
  zone: faceMaskingZoneSchema.nullable().optional(),
  // A trend's blur stays within what every engine takes; the Precise setting's goes higher (`nodaroMotionShape`).
  blurStrengthPct: within(CAST_SWAP_FACE_MASKING_BOUNDS.blurStrengthPct).optional(),
  threshold: within(CAST_SWAP_FACE_MASKING_BOUNDS.threshold).optional(),
  faceMesh: z.boolean().optional(),
  depthColormap: z
    .enum(VIDEO_DEPTH_COLORMAPS)
    .refine((c) => FACE_MASKING_DEPTH_COLORMAPS.includes(c), { message: "The depth provider does not offer this colormap." })
    .optional(),
  depthModelSize: z.enum(VIDEO_DEPTH_MODEL_SIZES).optional(),
  // Full depth's alone (`sourceModeRules`), so the Precise setting (always Faces hidden) never holds it.
  faceMeshMinFaceHeightPct: pct.optional(),
}

const faceHeightsInOrder = (m: Pick<FaceMasking, "minFaceHeightPct" | "maxFaceHeightPct">) =>
  m.maxFaceHeightPct === undefined ||
  m.maxFaceHeightPct === 0 ||
  m.maxFaceHeightPct >= (m.minFaceHeightPct ?? FACE_MASKING_DEFAULT_MIN_FACE_HEIGHT_PCT)
const faceHeightsMessage = { path: ["maxFaceHeightPct"], message: "The largest face height must be at least the smallest (or 0 for no limit)." }

/** The issue code of `fill: "none"` without the face mesh (`fillNoneRules`), in the issue's `params.code`. */
export const FILL_NONE_NEEDS_FACE_MESH = "fill_none_needs_face_mesh"

/** The issue code of a face mesh asked for with keep people (`sourceModeRules`), in the issue's `params.code`. */
export const FACE_MESH_NOT_WITH_KEEP_PEOPLE = "face_mesh_not_with_keep_people"

/**
 * What a source mode allows: a depth mode needs `mode: "always"` (its clip is
 * made once, approved and stored; "auto" and "off" have no meaning there), the
 * whole-person target is never full depth's (it masks no one), a `"main"`
 * mark is keep-people's alone, and the face mesh is never keep people's (the
 * faces stay as filmed there: there is no masked head to draw on). Only
 * `faceMesh: true` is refused: `false` is the same as left out. The smallest
 * face with mesh lines is Full depth's alone, as its scene is (with the face
 * mesh off it draws nothing, and is neither sent nor hashed).
 */
function sourceModeRules(m: FaceMaskingWithMarks, ctx: z.RefinementCtx): void {
  const source = faceMaskingSourceOf(m)
  if (source !== "faces" && m.mode !== "always") {
    ctx.addIssue({ code: "custom", path: ["mode"], message: `Clip preparation "${source}" needs mode "always".` })
  }
  if (m.scene !== undefined && source !== "full-depth") {
    ctx.addIssue({ code: "custom", path: ["scene"], message: "Where the scene comes from is a Full depth setting only." })
  }
  if (m.faceMeshMinFaceHeightPct !== undefined && source !== "full-depth") {
    ctx.addIssue({
      code: "custom",
      path: ["faceMeshMinFaceHeightPct"],
      message: "The smallest face with mesh lines is a Full depth setting only: a Faces hidden face mesh draws on the masked heads, which the smallest face height already chooses.",
    })
  }
  if (m.target === "body" && source === "full-depth") {
    ctx.addIssue({ code: "custom", path: ["target"], message: 'Full depth masks no one: the whole-person target ("body") is for Faces hidden and Keep people.' })
  }
  if (m.faceMesh === true && source === "keep-people") {
    ctx.addIssue({
      code: "custom",
      path: ["faceMesh"],
      params: { code: FACE_MESH_NOT_WITH_KEEP_PEOPLE },
      message: "The face mesh is drawn on masked heads or on a depth clip: Keep people keeps the faces as filmed, so it takes no face mesh.",
    })
  }
  ;(m.marks ?? []).forEach((mark, i) => {
    if (isMainFaceMaskMark(mark) && source !== "keep-people") {
      ctx.addIssue({ code: "custom", path: ["marks", i, "label"], message: `Face mask box ${i + 1} marks the main character, which only Keep people takes.` })
    }
  })
}

/**
 * `fill: "none"` with faces hidden needs the face mesh: the faces stay as
 * filmed, so without the mesh the setting would change nothing. Read where
 * the fill is (faces hidden); a stale `"none"` under Full depth is not read.
 */
function fillNoneRules(m: FaceMasking, ctx: z.RefinementCtx): void {
  if (m.fill === "none" && faceMaskingSourceOf(m) === "faces" && m.faceMesh !== true) {
    ctx.addIssue({
      code: "custom",
      path: ["fill"],
      params: { code: FILL_NONE_NEEDS_FACE_MESH },
      message: 'The fill "none" keeps the faces as filmed and draws only the face mesh on them: it needs the face mesh on.',
    })
  }
}

/** The issue code of a wide head cover on a setting it cannot cover (`headCoverRules`), in the issue's `params.code`. */
export const HEAD_COVER_NEEDS_HEAD_AND_COVERING_FILL = "head_cover_needs_head_and_covering_fill"

/**
 * The wide head cover (`FaceMasking.headCover`) only where it covers a head with a fill that carries nothing of
 * the hair: target "head" (left out = "head") and the fill blur (left out) or solid. A depth fill would draw the
 * covered hair's own relief inside the shape, and "none" covers nothing; a face or a whole person is not a head.
 */
function headCoverRules(m: FaceMasking, ctx: z.RefinementCtx): void {
  if (m.headCover === undefined) return
  const target = m.target ?? CAST_SWAP_FACE_MASKING_DEFAULTS.target
  const fill = m.fill ?? "blur"
  if (target !== "head" || (fill !== "blur" && fill !== "solid")) {
    ctx.addIssue({
      code: "custom",
      path: ["headCover"],
      params: { code: HEAD_COVER_NEEDS_HEAD_AND_COVERING_FILL },
      message: 'The wide head cover covers heads with the blur or the solid fill: it needs the target "head" and the fill "blur" or "solid" (a depth fill would draw the covered hair\'s relief inside it).',
    })
  }
}

/** The Video Remake settings' own keys (Precise and Motion; a trend's setting takes none of them). */
const nodaroMotionShape = {
  // Beside the blur and the depth fill, `"none"`: the faces found but kept as filmed (`fillNoneRules`), and
  // `"solid"`: the faces covered with flat grey. Both the Precise setting's alone (the Motion save refuses them).
  fill: z.enum(FACE_MASKING_FILLS).optional(),
  // Up to 20 % (the Motion save refuses above `CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX`); sent no higher than the engine takes.
  blurStrengthPct: within(CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS).optional(),
  depthBlur: z.int().min(CAST_SWAP_DEPTH_BLUR_BOUNDS.min).max(CAST_SWAP_DEPTH_BLUR_BOUNDS.max).optional(),
  faceMeshParts: z.enum(FACE_MASKING_FACE_MESH_PARTS).optional(),
}

/** A set of face mesh layers (`FaceMasking.faceMeshLayers`): each layer a boolean, nothing else. */
export const faceMeshLayersSchema = z.strictObject(
  Object.fromEntries(VIDEO_FACE_MESH_LAYERS.map((l) => [l, z.boolean().optional()])) as { [K in (typeof VIDEO_FACE_MESH_LAYERS)[number]]: z.ZodOptional<z.ZodBoolean> },
)

/** `faceMeshLayers` never beside `faceMeshParts`, and always a set that draws a line (a layer other than bold). */
function faceMeshLayersRules(m: FaceMasking, ctx: z.RefinementCtx): void {
  if (m.faceMeshLayers === undefined) return
  if (m.faceMeshParts !== undefined) {
    ctx.addIssue({ code: "custom", path: ["faceMeshLayers"], message: "The face mesh's layers say what it draws in place of its parts: send one of them." })
  }
  if (!videoFaceMeshLayersDrawLines(m.faceMeshLayers)) {
    ctx.addIssue({
      code: "custom",
      path: ["faceMeshLayers"],
      message: "The face mesh's layers draw nothing: turn on the wireframe, the eyes, the lips, the contours or the irises (bold only changes their lines).",
    })
  }
}

/**
 * A face masking setting without marks: what a run takes, and Video Remake's
 * defaults (`nodaro_motion_masking`). A direct run's setting masks faces only:
 * a depth mode is a trend's (a direct run picks `style` instead), so any
 * `source` but `"faces"` is refused here. Beside the shared keys it takes the
 * face mesh's `faceMeshParts`, or (2026-12-03) its `faceMeshLayers` in their
 * place, the fill `"none"` (with the face mesh on), the fill `"solid"` and a
 * blur up to 20 % (2026-12-13), the depth fill's `depthBlur` (only with
 * the fill `"depth"`: the one depth it draws), and the mask step's model
 * `maskModel` (2026-12-13; its own alone, `FaceMasking.maskModel`), or its
 * conditional mode `maskModelAutoMinRoles` in its place (2026-12-13), and
 * the wide head cover `headCover` (2026-12-13, `headCoverRules`).
 */
export const faceMaskingSchema: z.ZodType<FaceMasking> = z
  // Never `growPct`: the face grow is its own row (nodaro-motion-face-grow-setting.ts), merged in only where an engine is answered.
  // The mask step's model here alone: the Motion schema and a trend's never take it (strict, so either refuses it).
  .strictObject({
    ...faceMaskingShape,
    ...nodaroMotionShape,
    faceMeshLayers: faceMeshLayersSchema.optional(),
    maskModel: z.enum(VIDEO_MASK_PROVIDERS).optional(),
    maskModelAutoMinRoles: z.int().min(CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS.min).max(CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS.max).optional(),
    // The wide head cover here alone too: the Motion schema and a trend's never take it (strict, so either refuses it).
    headCover: z.enum(CAST_SWAP_HEAD_COVERS).optional(),
  })
  .refine(faceHeightsInOrder, faceHeightsMessage)
  .superRefine(sourceModeRules)
  .superRefine(fillNoneRules)
  .superRefine(faceMeshLayersRules)
  .superRefine(headCoverRules)
  .refine((m) => m.depthBlur === undefined || m.fill === "depth", {
    path: ["depthBlur"],
    message: 'The depth blur blurs the depth fill: it needs the fill "depth".',
  })
  .refine((m) => m.maskModelAutoMinRoles === undefined || m.maskModel === undefined, {
    path: ["maskModelAutoMinRoles"],
    message: "The mask model is either one model (maskModel) or chosen by the run's person roles (maskModelAutoMinRoles): send one of them.",
  })
  .refine((m) => faceMaskingSourceOf(m) === "faces", { path: ["source"], message: 'A direct run masks faces only: clip preparation is a trend setting (a direct run uses "style").' })

/**
 * A direct Motion run's masking (the `nodaro_motion_motion` setting's
 * `masking`): a face mask, or full depth (with its `scene`), never keep
 * people (a trend's alone) and never marks. Its own keys beside the shared
 * ones (decided 2026-11-02): full depth's `depthBlur` (whole steps within
 * `CAST_SWAP_DEPTH_BLUR_BOUNDS`) and the face mesh's `faceMeshParts`, or
 * (2026-11-06) its `faceMeshLayers` in their place (the Precise setting's too since 2026-12-03). The
 * shape also reads the fills `"none"` and `"solid"`, a blur above 5 % and a
 * depth fill's blur (the Precise setting's), but its save refuses them on Faces hidden (400,
 * `motionMaskingPreciseOnlyProblem` in ee/lib/nodaro-motion-fill-none.ts): a
 * direct Motion run does not draw them.
 */
export const faceMaskingMotionSchema: z.ZodType<FaceMasking> = z
  .strictObject({ ...faceMaskingShape, ...nodaroMotionShape, faceMeshLayers: faceMeshLayersSchema.optional() })
  .refine(faceHeightsInOrder, faceHeightsMessage)
  .superRefine(sourceModeRules)
  .superRefine(fillNoneRules)
  .superRefine(faceMeshLayersRules)
  .refine((m) => faceMaskingSourceOf(m) !== "keep-people", { path: ["source"], message: "A direct Motion run hides faces or uses full depth: Keep people is a trend setting." })

/** The issue code of role outlines asked for with a depth mode (`faceMaskingWithMarksSchema`), in the issue's `params.code`. */
export const ROLE_OUTLINES_NEED_FACES = "role_outlines_need_faces"

/**
 * A trend's face masking setting: the setting (any source mode) plus `marks`
 * (at most `CAST_SWAP_FACE_MASK_MARK_LIMITS.maxMarks`) and `roleOutlines`
 * (Faces hidden only: a depth mode has no masked person to outline).
 */
export const faceMaskingWithMarksSchema: z.ZodType<FaceMaskingWithMarks> = z
  .strictObject({
    ...faceMaskingShape,
    depthBlur: nodaroMotionShape.depthBlur,
    faceMeshParts: nodaroMotionShape.faceMeshParts,
    faceMeshLayers: faceMeshLayersSchema.optional(),
    marks: z.array(faceMaskMarkSchema).max(CAST_SWAP_FACE_MASK_MARK_LIMITS.maxMarks).optional(),
    roleOutlines: z.boolean().optional(),
  })
  .refine(faceHeightsInOrder, faceHeightsMessage)
  .superRefine(sourceModeRules)
  .superRefine(faceMeshLayersRules)
  .refine((m) => !m.depthBlur || depthBlurKindOf(m) !== null, {
    path: ["depthBlur"],
    message: "Depth blur needs Full depth or a Faces hidden depth fill.",
  })
  .superRefine((m, ctx) => {
    if (m.roleOutlines === true && faceMaskingSourceOf(m) !== "faces") {
      ctx.addIssue({
        code: "custom",
        path: ["roleOutlines"],
        params: { code: ROLE_OUTLINES_NEED_FACES },
        message: "Role outlines are drawn around hidden people: they need the clip preparation Faces hidden.",
      })
    }
  })

/** How the setting prepares the clip; left out = `"faces"`. */
export function faceMaskingSourceOf(m: Pick<FaceMasking, "source"> | undefined): FaceMaskingSource {
  return m?.source ?? "faces"
}

/** A full-depth setting's scene source, its default resolved; null for any other source. */
export function fullDepthSceneOf(m: Pick<FaceMasking, "source" | "scene"> | undefined): FaceMaskingScene | null {
  return faceMaskingSourceOf(m) === "full-depth" ? (m?.scene ?? CAST_SWAP_FULL_DEPTH_SCENE_DEFAULT) : null
}

/** The setting's marks; none (absent or empty) = `[]`. */
export function faceMaskMarksOf(m: Pick<FaceMaskingWithMarks, "marks"> | undefined): readonly FaceMaskMark[] {
  return m?.marks ?? []
}

/**
 * The setting's `"erased"` marks: the only marks the base mask, its settings
 * key, its make and its approval look at (slot marks shape the per-person
 * variants only).
 */
export function erasedMarksOf(m: Pick<FaceMaskingWithMarks, "marks"> | undefined): FaceMaskMark[] {
  return faceMaskMarksOf(m).filter(isErasedFaceMaskMark)
}

/**
 * The marks a make of this setting applies, in the setting's order: faces —
 * the `"erased"` ones (`erasedMarksOf`); keep people — the `"erased"` and the
 * `"main"` ones; full depth — none (it finds no one). Slot marks never.
 */
export function makeMarksOf(m: Pick<FaceMaskingWithMarks, "marks" | "source"> | undefined): FaceMaskMark[] {
  const source = faceMaskingSourceOf(m)
  if (source === "full-depth") return []
  return faceMaskMarksOf(m).filter((mark) => isErasedFaceMaskMark(mark) || (source === "keep-people" && isMainFaceMaskMark(mark)))
}

/** The setting's slot marks (`{ slot }`), each with the slot it names. */
export function slotMarksOf(m: Pick<FaceMaskingWithMarks, "marks"> | undefined): Array<{ slot: string; mark: FaceMaskMark }> {
  return faceMaskMarksOf(m).flatMap((mark) => {
    const slot = faceMaskMarkSlot(mark)
    return slot === null ? [] : [{ slot, mark }]
  })
}

/** A mark's box, its label dropped (a new object): what the core `mask-erase` job takes. */
export function boxOf(mark: MaskEraseBox): MaskEraseBox {
  const { fromFrame, toFrame, leftPct, topPct, rightPct, bottomPct } = mark
  return { fromFrame, toFrame, leftPct, topPct, rightPct, bottomPct }
}

/** The boxes of the setting's `"erased"` marks (labels dropped): what the core `mask-erase` job takes. */
export function erasedBoxesOf(m: Pick<FaceMaskingWithMarks, "marks"> | undefined): MaskEraseBox[] {
  return erasedMarksOf(m).map(boxOf)
}

/**
 * The setting without its marks and its role outlines (a new object): what a
 * run, and the base of a mask, are made from. Both belong to the STORED mask
 * alone (a run's strict `faceMasking` takes neither).
 */
export function withoutMarks(m: FaceMaskingWithMarks): FaceMasking {
  const { marks: _marks, roleOutlines: _outlines, ...rest } = m
  // The colormap as it is drawn (`depthColormapSent`): role outlines draw a depth fill gray, and they
  // are dropped here, so the colormap is settled before they are. The model size only where it changes
  // the render (`depthModelSizeSent`).
  return withDepthModelSizeNormalised(withDepthColormapNormalised(rest, depthColormapSent(m)), depthModelSizeSent(m))
}

/**
 * Whether the setting draws depth, where a colormap applies: full depth, keep
 * people, or faces hidden with the depth fill (a fill left out is the blur).
 */
export function depthColormapApplies(m: Pick<FaceMasking, "source" | "fill">): boolean {
  return faceMaskingSourceOf(m) !== "faces" || (m.fill ?? CAST_SWAP_FACE_MASKING_DEFAULTS.fill) === "depth"
}

/**
 * The colormap a source draws its depth with when the setting names none:
 * grayscale for full depth and keep people, turbo for a faces-hidden depth
 * fill (what every make and run drew before the choice existed).
 */
export function depthColormapDefaultOf(source: FaceMaskingSource): FaceMaskingDepthColormap {
  return source === "faces" ? "turbo" : "grayscale"
}

/**
 * The colormap the setting's depth is drawn with, its default resolved: null
 * where it draws no depth (a blur fill); grayscale for a depth fill under
 * role outlines (decided 2026-11-01: every outline colour must read on it).
 */
export function depthColormapOf(m: Pick<FaceMaskingWithMarks, "source" | "fill" | "depthColormap" | "roleOutlines" | "mode">): FaceMaskingDepthColormap | null {
  if (!depthColormapApplies(m)) return null
  if (roleOutlinesOn(m)) return "grayscale"
  return depthColormapSent(m) ?? depthColormapDefaultOf(faceMaskingSourceOf(m))
}

/**
 * The colormap a stored clip made from this setting was drawn with, when it
 * is not its source's default (`depthColormapOf` against
 * `depthColormapDefaultOf`): grayscale for a Faces hidden depth fill under
 * role outlines, else the chosen map (`depthColormapSent`); undefined for the
 * defaults and where no depth is drawn. What a trend run tells the engine of
 * its stored clip (`storedFaceMask.depthColormap`), so a gray fill is worded
 * gray even when no outline is named.
 */
export function storedDepthColormapOf(m: FaceMaskingWithMarks): FaceMaskingDepthColormap | undefined {
  if (m.mode === "off") return undefined
  const drawn = depthColormapOf(m)
  return drawn === null || drawn === depthColormapDefaultOf(faceMaskingSourceOf(m)) ? undefined : drawn
}

/**
 * THE normaliser of `depthColormap`: the colormap the setting names, only
 * where it changes what is drawn — the setting draws depth
 * (`depthColormapApplies`), it is not the source's default
 * (`depthColormapDefaultOf`), and role outlines do not draw the fill gray.
 * Else (or no setting) undefined: the setting is sent and hashed exactly as
 * one without it.
 */
export function depthColormapSent(
  m: Pick<FaceMaskingWithMarks, "source" | "fill" | "depthColormap" | "roleOutlines" | "mode"> | undefined,
): FaceMaskingDepthColormap | undefined {
  const c = m?.depthColormap
  if (!m || c === undefined || !depthColormapApplies(m) || roleOutlinesOn(m)) return undefined
  return c === depthColormapDefaultOf(faceMaskingSourceOf(m)) ? undefined : c
}

/** The setting with `depthColormap` only as `colormap` (left out when undefined). A new object. */
function withDepthColormapNormalised<T extends FaceMasking>(m: T, colormap: FaceMaskingDepthColormap | undefined): T {
  const { depthColormap: _c, ...rest } = m
  return (colormap === undefined ? rest : { ...rest, depthColormap: colormap }) as T
}

/**
 * The colormaps a (loaded or recorded) Cast Swap engine draws depth with on
 * request (`castSwap.depthColormaps`). Absent ⇒ an engine from before the
 * choice, which draws every source's default and whose make body strips an
 * unknown key: it is never sent one.
 */
export function engineDepthColormapsOf(cs: { readonly depthColormaps?: readonly FaceMaskingDepthColormap[] } | undefined): readonly FaceMaskingDepthColormap[] {
  return cs?.depthColormaps ?? []
}

/** Whether a (loaded or recorded) Cast Swap engine draws depth with `colormap` (`engineDepthColormapsOf`). */
export function engineDrawsDepthColormap(
  cs: { readonly depthColormaps?: readonly FaceMaskingDepthColormap[] } | undefined,
  colormap: FaceMaskingDepthColormap,
): boolean {
  return engineDepthColormapsOf(cs).includes(colormap)
}

/** Whether this process's Cast Swap engine draws depth with `colormap` (`engineDrawsDepthColormap` its declaration). */
export function loadedEngineDrawsDepthColormap(colormap: FaceMaskingDepthColormap): boolean {
  return engineDrawsDepthColormap(getPluginSupports().castSwap, colormap)
}

/**
 * The setting as an engine is sent it, colormap-wise: `depthColormap` only
 * when it changes what is drawn (`depthColormapSent`) AND the engine draws it
 * (`engineDrawsDepthColormap`); else no key at all, exactly the setting
 * before the choice existed (the source's default). A new object.
 */
export function withDepthColormapFor<T extends FaceMasking>(
  m: T,
  cs: { readonly depthColormaps?: readonly FaceMaskingDepthColormap[] } | undefined,
): T {
  const colormap = depthColormapSent(m)
  return withDepthColormapNormalised(m, colormap !== undefined && engineDrawsDepthColormap(cs, colormap) ? colormap : undefined)
}

/**
 * Whether the setting draws role outlines on its stored mask: on (not
 * "off"), Faces hidden, and `roleOutlines: true`. Absent and `false` are the
 * same (off), so neither is ever sent nor hashed.
 */
export function roleOutlinesOn(m: Pick<FaceMaskingWithMarks, "roleOutlines" | "source" | "mode"> | undefined): boolean {
  return !!m && m.mode !== "off" && m.roleOutlines === true && faceMaskingSourceOf(m) === "faces"
}

/**
 * Whether the setting draws depth, where a model size applies: full depth,
 * keep people, or faces hidden with the depth fill — role outlines or not
 * (they draw a depth fill gray, but its render still takes the size). The
 * colormap's `depthColormapApplies`.
 */
export function depthModelSizeApplies(m: Pick<FaceMasking, "source" | "fill">): boolean {
  return depthColormapApplies(m)
}

/**
 * THE normaliser of `depthModelSize`: the size the setting names, only where
 * it changes the depth render — the setting draws depth
 * (`depthModelSizeApplies`) and the size is a known one other than `"large"`
 * (`resolveVideoDepthModelSize`, which reads an unknown value as `"large"`).
 * Else (or no setting) undefined: the setting is sent and hashed exactly as
 * one without it. Role outlines do not matter here (unlike the colormap).
 */
export function depthModelSizeSent(
  m: Pick<FaceMasking, "source" | "fill" | "depthModelSize"> | undefined,
): Exclude<FaceMaskingDepthModelSize, "large"> | undefined {
  if (!m || m.depthModelSize === undefined || !depthModelSizeApplies(m)) return undefined
  const size = resolveVideoDepthModelSize(m.depthModelSize)
  return size === "large" ? undefined : size
}

/** The setting with `depthModelSize` only as `size` (left out when undefined). A new object. */
function withDepthModelSizeNormalised<T extends FaceMasking>(m: T, size: FaceMaskingDepthModelSize | undefined): T {
  const { depthModelSize: _s, ...rest } = m
  return (size === undefined ? rest : { ...rest, depthModelSize: size }) as T
}

/**
 * The model sizes a (loaded or recorded) Cast Swap engine draws depth with on
 * request (`castSwap.depthModelSizes`). Absent ⇒ an engine from before the
 * choice, which draws every depth with `"large"` and whose make body strips
 * an unknown key: it is never sent one.
 */
export function engineDepthModelSizesOf(cs: { readonly depthModelSizes?: readonly FaceMaskingDepthModelSize[] } | undefined): readonly FaceMaskingDepthModelSize[] {
  return cs?.depthModelSizes ?? []
}

/** Whether a (loaded or recorded) Cast Swap engine draws depth with model `size` (`engineDepthModelSizesOf`). */
export function engineDrawsDepthModelSize(
  cs: { readonly depthModelSizes?: readonly FaceMaskingDepthModelSize[] } | undefined,
  size: FaceMaskingDepthModelSize,
): boolean {
  return engineDepthModelSizesOf(cs).includes(size)
}

/** Whether this process's Cast Swap engine draws depth with model `size` (`engineDrawsDepthModelSize` its declaration). */
export function loadedEngineDrawsDepthModelSize(size: FaceMaskingDepthModelSize): boolean {
  return engineDrawsDepthModelSize(getPluginSupports().castSwap, size)
}

/**
 * The setting as an engine is sent it, model-size-wise: `depthModelSize` only
 * when it changes the render (`depthModelSizeSent`) AND the engine draws with
 * it (`engineDrawsDepthModelSize`); else no key at all, exactly the setting
 * before the choice existed (`"large"`). A new object.
 */
export function withDepthModelSizeFor<T extends FaceMasking>(
  m: T,
  cs: { readonly depthModelSizes?: readonly FaceMaskingDepthModelSize[] } | undefined,
): T {
  const size = depthModelSizeSent(m)
  return withDepthModelSizeNormalised(m, size !== undefined && engineDrawsDepthModelSize(cs, size) ? size : undefined)
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws role outlines
 * (`castSwap.roleOutlines`): its stored face mask make takes
 * `faceMasking.roleOutlines` with `outlines`, answers what it drew, and its
 * run takes `storedFaceMask.outlines`. Absent ⇒ an engine from before them,
 * whose make strips the key (it would make a mask without the rings): it is
 * never sent one.
 */
export function engineDrawsRoleOutlines(cs: { readonly roleOutlines?: boolean } | undefined): boolean {
  return cs?.roleOutlines === true
}

/** Whether this process's Cast Swap engine draws role outlines (`engineDrawsRoleOutlines` its declaration). */
export function loadedEngineDrawsRoleOutlines(): boolean {
  return engineDrawsRoleOutlines(getPluginSupports().castSwap)
}

/** Whether this setting masks anything at all (absent or "off" = today's pipeline). */
export function faceMaskingOn(m: FaceMasking | undefined): m is FaceMasking {
  return !!m && m.mode !== "off"
}

/**
 * What this setting's mask covers, its default resolved: left out = the whole
 * head (faces) or the whole person (keep people). Null for full depth, which
 * masks no one.
 */
export function faceMaskTargetOf(m: Pick<FaceMasking, "target" | "source">): FaceMaskingTarget | null {
  const source = faceMaskingSourceOf(m)
  if (source === "full-depth") return null
  return m.target ?? (source === "keep-people" ? "body" : CAST_SWAP_FACE_MASKING_DEFAULTS.target)
}

/**
 * What a (loaded or recorded) Cast Swap engine's masks can cover. One that
 * predates the choice (`castSwap.faceMaskTargets` absent) masks heads alone,
 * as every 0.392.0 engine does, and drops a `target` it does not know (its
 * schema strips unknown keys), so a setting naming another target must be
 * held back rather than sent, or it would silently mask heads.
 */
export function faceMaskTargetsOf(
  cs: { readonly faceMaskTargets?: readonly FaceMaskingTarget[] } | undefined,
): readonly FaceMaskingTarget[] {
  return cs?.faceMaskTargets ?? [CAST_SWAP_FACE_MASKING_DEFAULTS.target]
}

/**
 * What a (loaded or recorded) Cast Swap engine can hide with faces hidden
 * (`source` `"faces"`): its `castSwap.faceMaskHideTargets`, else
 * `faceMaskTargetsOf` without `"body"`. An engine from before the
 * declaration listed `"body"` in `faceMaskTargets` for keep people while
 * refusing it with faces hidden, so that list alone cannot say it.
 */
export function faceMaskHideTargetsOf(
  cs: { readonly faceMaskTargets?: readonly FaceMaskingTarget[]; readonly faceMaskHideTargets?: readonly FaceMaskingTarget[] } | undefined,
): readonly FaceMaskingTarget[] {
  return cs?.faceMaskHideTargets ?? faceMaskTargetsOf(cs).filter((t) => t !== "body")
}

/** Whether an engine masks `target` under `source` (faces hidden: `faceMaskHideTargetsOf`; keep people: `faceMaskTargetsOf`). */
export function engineMasksTarget(
  cs: { readonly faceMaskTargets?: readonly FaceMaskingTarget[]; readonly faceMaskHideTargets?: readonly FaceMaskingTarget[] } | undefined,
  target: FaceMaskingTarget,
  source: FaceMaskingSource,
): boolean {
  return (source === "faces" ? faceMaskHideTargetsOf(cs) : faceMaskTargetsOf(cs)).includes(target)
}

/**
 * Whether the setting draws the face mesh: `faceMesh: true` with faces hidden
 * or full depth (keep people never draws it). Absent and `false` are the same
 * (off), so neither is ever sent nor hashed.
 */
export function faceMeshOn(m: Pick<FaceMasking, "faceMesh" | "source"> | undefined): boolean {
  return m?.faceMesh === true && faceMaskingSourceOf(m) !== "keep-people"
}

/**
 * The setting with `faceMesh` only when it is on (`faceMeshOn`): absent, or
 * `true`; never `false`, and never with keep people. A new object.
 */
export function withFaceMeshNormalised<T extends FaceMasking>(m: T): T {
  const { faceMesh: _faceMesh, ...rest } = m
  return (faceMeshOn(m) ? { ...rest, faceMesh: true } : rest) as T
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws the face mesh
 * (`castSwap.faceMesh`). Absent ⇒ an engine from before it, whose strict
 * schema refuses a `faceMesh` key: it is never sent one.
 */
export function engineDrawsFaceMesh(cs: { readonly faceMesh?: boolean } | undefined): boolean {
  return cs?.faceMesh === true
}

/** Whether this process's Cast Swap engine draws the face mesh (`engineDrawsFaceMesh` its declaration). */
export function loadedEngineDrawsFaceMesh(): boolean {
  return engineDrawsFaceMesh(getPluginSupports().castSwap)
}

/**
 * The setting as an engine that may not draw the face mesh is sent it: with
 * `faceMesh: true` only when the setting draws it AND `drawsFaceMesh`; else
 * no `faceMesh` key at all, exactly the setting before the mesh existed. A
 * new object.
 */
export function withFaceMeshFor<T extends FaceMasking>(m: T, drawsFaceMesh: boolean): T {
  const normalised = withFaceMeshNormalised(m)
  if (drawsFaceMesh || normalised.faceMesh === undefined) return normalised
  const { faceMesh: _faceMesh, ...rest } = normalised
  return rest as T
}

/**
 * Which depth a depth blur would blur: full depth's (`"full-depth"`), a faces
 * hidden depth fill's (`"depth-fill"`, decided 2026-11-02), or none (null: a
 * blur fill, the fill `"none"`, keep people). Each is its own engine
 * capability (`castSwap.depthBlur`, `castSwap.depthFillBlur`).
 */
export function depthBlurKindOf(m: Pick<FaceMasking, "source" | "fill">): "full-depth" | "depth-fill" | null {
  const source = faceMaskingSourceOf(m)
  if (source === "full-depth") return "full-depth"
  return source === "faces" && (m.fill ?? CAST_SWAP_FACE_MASKING_DEFAULTS.fill) === "depth" ? "depth-fill" : null
}

/**
 * The depth blur the setting draws its depth map with: `depthBlur` above 0 on
 * a setting that is on and draws full depth or a faces hidden depth fill
 * (`depthBlurKindOf`); undefined otherwise (no blur: never sent nor
 * answered), so 0, a value where no depth is drawn (a blur fill, the fill
 * `"none"`, keep people), or one on an "off" setting reads as before the key
 * existed.
 */
export function depthBlurSent(m: Pick<FaceMasking, "mode" | "source" | "fill" | "depthBlur"> | undefined): number | undefined {
  if (!m || m.mode === "off" || depthBlurKindOf(m) === null) return undefined
  return typeof m.depthBlur === "number" && m.depthBlur > 0 ? m.depthBlur : undefined
}

/**
 * The parts the setting's face mesh draws when they are not the full mesh:
 * `faceMeshParts` `"features"` or `"mouth"` with the face mesh on
 * (`faceMeshOn`); undefined otherwise (the full mesh: never sent nor
 * answered).
 */
export function faceMeshPartsSent(m: Pick<FaceMasking, "faceMesh" | "source" | "faceMeshParts"> | undefined): Exclude<FaceMaskingFaceMeshParts, "full"> | undefined {
  const parts = m?.faceMeshParts
  return faceMeshOn(m) && parts !== undefined && parts !== "full" ? parts : undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine blurs a full-depth map
 * (`castSwap.depthBlur`). Absent ⇒ an engine from before it, which would draw
 * the map unblurred: it is never sent the key.
 */
export function engineBlursDepth(cs: { readonly depthBlur?: boolean } | undefined): boolean {
  return cs?.depthBlur === true
}

/**
 * Whether a (loaded or recorded) Cast Swap engine blurs a faces hidden depth
 * fill (`castSwap.depthFillBlur`, apart from full depth's `depthBlur`).
 * Absent ⇒ an engine from before it, which would draw the fill unblurred: it
 * is never sent the key there.
 */
export function engineBlursDepthFill(cs: { readonly depthFillBlur?: boolean } | undefined): boolean {
  return cs?.depthFillBlur === true
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws the face mesh's
 * `parts` (`castSwap.faceMeshParts`). Absent ⇒ an engine from before them,
 * which draws the full mesh: it is never sent the key.
 */
export function engineDrawsFaceMeshParts(
  cs: { readonly faceMeshParts?: readonly FaceMaskingFaceMeshParts[] } | undefined,
  parts: FaceMaskingFaceMeshParts,
): boolean {
  return (cs?.faceMeshParts ?? []).includes(parts)
}

/**
 * The setting as an engine is sent it, depth-blur-wise: `depthBlur` only when
 * it blurs (`depthBlurSent`) AND the engine blurs that depth (full depth:
 * `engineBlursDepth`; a depth fill: `engineBlursDepthFill`); else no key at
 * all, exactly the setting before the key existed. A new object.
 */
export function withDepthBlurFor<T extends FaceMasking>(
  m: T,
  cs: { readonly depthBlur?: boolean; readonly depthFillBlur?: boolean } | undefined,
): T {
  const { depthBlur: _blur, ...rest } = m
  const blur = depthBlurSent(m)
  const blurs = depthBlurKindOf(m) === "full-depth" ? engineBlursDepth(cs) : engineBlursDepthFill(cs)
  return (blur !== undefined && blurs ? { ...rest, depthBlur: blur } : rest) as T
}

/**
 * Whether the setting keeps the faces it finds as filmed and draws only the
 * face mesh on them: on (not "off"), faces hidden, `fill: "none"`.
 */
export function fillNoneOn(m: Pick<FaceMasking, "mode" | "source" | "fill"> | undefined): boolean {
  return !!m && m.mode !== "off" && faceMaskingSourceOf(m) === "faces" && m.fill === "none"
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws the fill `"none"`
 * (`castSwap.maskFillNone`). Absent ⇒ an engine from before it, whose strict
 * schema refuses the value (the whole entry): it is never sent one.
 */
export function engineDrawsFillNone(cs: { readonly maskFillNone?: boolean } | undefined): boolean {
  return cs?.maskFillNone === true
}

/**
 * The setting as an engine is sent it, fill-none-wise. A setting whose fill is
 * `"none"` (`fillNoneOn`) goes as it is to an engine that draws it AND the
 * face mesh (`drawsFaceMesh`); to any other it is `{ mode: "off" }` — the
 * faces as filmed, never silently covered by a blur. A `"none"` that is not
 * read (mode "off", full depth) is dropped, so an engine's strict schema
 * never refuses the entry for it. Any other setting is returned unchanged.
 */
export function withFillNoneFor<T extends FaceMasking>(m: T, cs: { readonly maskFillNone?: boolean } | undefined, drawsFaceMesh: boolean): T {
  if (m.fill !== "none") return m
  if (fillNoneOn(m)) return (engineDrawsFillNone(cs) && drawsFaceMesh ? m : { mode: "off" }) as T
  const { fill: _fill, ...rest } = m
  return rest as T
}

/**
 * Whether the setting covers the faces it finds with flat grey: on (not
 * "off"), faces hidden, `fill: "solid"`.
 */
export function fillSolidOn(m: Pick<FaceMasking, "mode" | "source" | "fill"> | undefined): boolean {
  return !!m && m.mode !== "off" && faceMaskingSourceOf(m) === "faces" && m.fill === "solid"
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws the fill `"solid"`
 * (`"solid"` in `castSwap.maskFills`, the fills it lists). Absent ⇒ an engine
 * from before the list, whose strict schema refuses the value (the whole
 * entry): it is never sent one.
 */
export function engineDrawsFillSolid(cs: { readonly maskFills?: readonly FaceMaskingFill[] } | undefined): boolean {
  return (cs?.maskFills ?? []).includes("solid")
}

/**
 * The setting as an engine is sent it, solid-fill-wise: a `"solid"` fill goes
 * as it is to an engine that draws it (`engineDrawsFillSolid`); to any other
 * the `fill` key is left out, so the faces are still covered by that engine's
 * default fill, the blur (never `{ mode: "off" }`: a grey asked for is a
 * stronger cover, never none). Any other setting is returned unchanged.
 */
export function withFillSolidFor<T extends FaceMasking>(m: T, cs: { readonly maskFills?: readonly FaceMaskingFill[] } | undefined): T {
  if (m.fill !== "solid" || engineDrawsFillSolid(cs)) return m
  const { fill: _fill, ...rest } = m
  return rest as T
}

/**
 * The mask step's model a setting names when it is not the default
 * (`FaceMasking.maskModel`), whatever its mode; undefined for none, the
 * default, or a value that is not one of the models.
 */
export function maskModelSent(m: Pick<FaceMasking, "maskModel"> | undefined): VideoMaskProvider | undefined {
  const model = m?.maskModel
  return model !== undefined && model !== DEFAULT_VIDEO_MASK_PROVIDER && (VIDEO_MASK_PROVIDERS as readonly string[]).includes(model) ? model : undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine masks with `model`
 * (`castSwap.maskModels`, the models it lists). Absent ⇒ an engine from
 * before the list: it reads past the key and masks with the default, so it
 * is never sent one.
 */
export function engineTakesMaskModel(cs: { readonly maskModels?: readonly VideoMaskProvider[] } | undefined, model: VideoMaskProvider): boolean {
  return (cs?.maskModels ?? []).includes(model)
}

/**
 * The setting with its mask step's model as it is stored: the default (or
 * no model) as no key at all, so only another model ever travels. Any other
 * setting is returned unchanged; else a new object.
 */
export function withCanonicalMaskModel<T extends FaceMasking>(m: T): T {
  if (m.maskModel === undefined || maskModelSent(m) !== undefined) return m
  const { maskModel: _maskModel, ...rest } = m
  return rest as T
}

/**
 * The setting as an engine is sent it, mask-model-wise: `maskModel` only when
 * it is not the default (`maskModelSent`) AND the engine lists it
 * (`engineTakesMaskModel`); else no key at all (the default model, the
 * setting before the key existed). Any other setting is returned unchanged;
 * else a new object.
 */
export function withMaskModelFor<T extends FaceMasking>(m: T, cs: { readonly maskModels?: readonly VideoMaskProvider[] } | undefined): T {
  if (m.maskModel === undefined) return m
  const model = maskModelSent(m)
  if (model !== undefined && engineTakesMaskModel(cs, model)) return m
  const { maskModel: _maskModel, ...rest } = m
  return rest as T
}

/** Whether a setting, as saved, carries the mask model's conditional mode at all (`maskModelAutoMinRoles`, read or not). */
export function maskModelAutoCarried(m: Pick<FaceMasking, "maskModelAutoMinRoles"> | undefined): boolean {
  return m?.maskModelAutoMinRoles !== undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine resolves the mask model's
 * conditional mode: it declares `castSwap.maskModelAuto` and masks with the
 * model the mode gives a run with few person roles (SAM 3 in
 * `castSwap.maskModels`). Absent ⇒ an engine from before it: it reads past
 * the key and masks with the default, so it is never sent one.
 */
export function engineTakesMaskModelAuto(cs: { readonly maskModels?: readonly VideoMaskProvider[]; readonly maskModelAuto?: boolean } | undefined): boolean {
  return cs?.maskModelAuto === true && engineTakesMaskModel(cs, "sam-3")
}

/**
 * The setting as an engine is sent it, conditional-mode-wise:
 * `maskModelAutoMinRoles` only to an engine that resolves it
 * (`engineTakesMaskModelAuto`); else no key at all, so with no `maskModel`
 * beside it (never: the schema refuses both) the default model — the setting
 * before the mode existed, never no masking. Any other setting is returned
 * unchanged; else a new object.
 */
export function withMaskModelAutoFor<T extends FaceMasking>(
  m: T,
  cs: { readonly maskModels?: readonly VideoMaskProvider[]; readonly maskModelAuto?: boolean } | undefined,
): T {
  if (m.maskModelAutoMinRoles === undefined || engineTakesMaskModelAuto(cs)) return m
  const { maskModelAutoMinRoles: _minRoles, ...rest } = m
  return rest as T
}

/** Whether a setting, as saved, carries the wide head cover at all (`headCover`, read or not). */
export function headCoverCarried(m: Pick<FaceMasking, "headCover"> | undefined): boolean {
  return m?.headCover !== undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine covers heads wide: it lists
 * `"wide"` in `castSwap.headCovers`. Absent ⇒ an engine from before it, which
 * reads past the key and covers every head as found: it is never sent one.
 */
export function engineCoversHeadsWide(cs: { readonly headCovers?: readonly CastSwapHeadCover[] } | undefined): boolean {
  return (cs?.headCovers ?? []).includes("wide")
}

/**
 * The setting as an engine is sent it, head-cover-wise: `headCover` only to an
 * engine that covers heads wide (`engineCoversHeadsWide`); else no key at
 * all, so every head is covered as the mask found it — the setting before the
 * key existed, never no masking. Any other setting is returned unchanged;
 * else a new object.
 */
export function withHeadCoverFor<T extends FaceMasking>(m: T, cs: { readonly headCovers?: readonly CastSwapHeadCover[] } | undefined): T {
  if (m.headCover === undefined || engineCoversHeadsWide(cs)) return m
  const { headCover: _cover, ...rest } = m
  return rest as T
}

/**
 * The heaviest blur (`blurStrengthPct`) a (loaded or recorded) Cast Swap
 * engine takes (`castSwap.blurStrengthPctMax`), never above the setting's
 * own bound. Absent (or below the old bound) ⇒ an engine from before it,
 * whose strict schema refuses a blur above
 * `CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX` (the whole entry).
 */
export function engineBlurStrengthPctMaxOf(cs: { readonly blurStrengthPctMax?: number } | undefined): number {
  const declared = cs?.blurStrengthPctMax
  if (typeof declared !== "number" || !Number.isFinite(declared) || declared < CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX) {
    return CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX
  }
  return Math.min(declared, CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS[1])
}

/**
 * The blur a setting draws (`blurStrengthPct`, where the blur is the fill:
 * on, faces hidden, `fill` blur or left out), or undefined.
 */
export function blurStrengthPctOfSetting(m: Pick<FaceMasking, "mode" | "source" | "fill" | "blurStrengthPct"> | undefined): number | undefined {
  if (!m || m.mode === "off" || faceMaskingSourceOf(m) !== "faces" || (m.fill !== undefined && m.fill !== "blur")) return undefined
  return typeof m.blurStrengthPct === "number" ? m.blurStrengthPct : undefined
}

/**
 * The setting as an engine is sent it, blur-wise: a `blurStrengthPct` above
 * what the engine takes (`engineBlurStrengthPctMaxOf`) is sent as that
 * heaviest blur, read or not, so an engine's strict schema never refuses the
 * entry for it. Any other setting is returned unchanged; else a new object.
 */
export function withBlurStrengthFor<T extends FaceMasking>(m: T, cs: { readonly blurStrengthPctMax?: number } | undefined): T {
  const max = engineBlurStrengthPctMaxOf(cs)
  if (typeof m.blurStrengthPct !== "number" || m.blurStrengthPct <= max) return m
  return { ...m, blurStrengthPct: max }
}

/**
 * The setting as an engine is sent it, face-mesh-parts-wise: `faceMeshParts`
 * only when it is not the full mesh (`faceMeshPartsSent`) AND the engine
 * draws that part (`engineDrawsFaceMeshParts`); else no key at all (the full
 * mesh, as before the key existed). A new object.
 */
export function withFaceMeshPartsFor<T extends FaceMasking>(m: T, cs: { readonly faceMeshParts?: readonly FaceMaskingFaceMeshParts[] } | undefined): T {
  const { faceMeshParts: _parts, ...rest } = m
  const parts = faceMeshPartsSent(m)
  return (parts !== undefined && engineDrawsFaceMeshParts(cs, parts) ? { ...rest, faceMeshParts: parts } : rest) as T
}

/**
 * THE normaliser of `faceMeshMinFaceHeightPct`: the value the setting names,
 * only where it applies — on (not "off"), Full depth, the face mesh on
 * (`faceMeshOn`). Any value set is named, 0 and the engine's default (10)
 * included: only a value left out is the default. Else (or no setting)
 * undefined: the setting is sent and hashed exactly as one without it.
 */
export function faceMeshMinFaceHeightSent(
  m: Pick<FaceMasking, "mode" | "source" | "faceMesh" | "faceMeshMinFaceHeightPct"> | undefined,
): number | undefined {
  if (!m || m.mode === "off" || faceMaskingSourceOf(m) !== "full-depth" || !faceMeshOn(m)) return undefined
  return typeof m.faceMeshMinFaceHeightPct === "number" ? m.faceMeshMinFaceHeightPct : undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine draws Full depth's face
 * mesh from a smallest face (`castSwap.faceMeshMinFaceHeightPct`, engine
 * 0.436.1). Absent ⇒ an engine from before it, which draws every face it
 * finds and whose schema strips the unknown key: it is never sent one.
 */
export function engineDrawsFaceMeshMinFaceHeight(cs: { readonly faceMeshMinFaceHeightPct?: boolean } | undefined): boolean {
  return cs?.faceMeshMinFaceHeightPct === true
}

/** Whether this process's Cast Swap engine draws Full depth's face mesh from a smallest face (`engineDrawsFaceMeshMinFaceHeight` its declaration). */
export function loadedEngineDrawsFaceMeshMinFaceHeight(): boolean {
  return engineDrawsFaceMeshMinFaceHeight(getPluginSupports().castSwap)
}

/** The setting with `faceMeshMinFaceHeightPct` only as `value` (left out when undefined). A new object. */
function withFaceMeshMinFaceHeightNormalised<T extends FaceMasking>(m: T, value: number | undefined): T {
  const { faceMeshMinFaceHeightPct: _v, ...rest } = m
  return (value === undefined ? rest : { ...rest, faceMeshMinFaceHeightPct: value }) as T
}

/**
 * The setting as an engine is sent it, smallest-face-wise:
 * `faceMeshMinFaceHeightPct` only where it applies
 * (`faceMeshMinFaceHeightSent`) AND the engine declares it
 * (`engineDrawsFaceMeshMinFaceHeight`); else no key at all, exactly the
 * setting before the key existed (the engine's default). A new object.
 */
export function withFaceMeshMinFaceHeightFor<T extends FaceMasking>(
  m: T,
  cs: { readonly faceMeshMinFaceHeightPct?: boolean } | undefined,
): T {
  const value = faceMeshMinFaceHeightSent(m)
  return withFaceMeshMinFaceHeightNormalised(m, value !== undefined && engineDrawsFaceMeshMinFaceHeight(cs) ? value : undefined)
}

/**
 * THE normaliser of `growPct`: the face grow where it changes what is sent —
 * on (not "off"), faces hidden, target `"face"` (a head or a whole person is
 * covered whole already), a covering fill (blur, the default, depth or
 * solid: the fill `"none"` covers nothing to grow) and above 0. Undefined otherwise (no
 * grow: never sent), so a setting without it, or with 0, is sent exactly as
 * before the key existed.
 */
export function faceGrowSent(m: Pick<FaceMasking, "mode" | "source" | "target" | "fill" | "growPct"> | undefined): number | undefined {
  if (!m || m.mode === "off" || faceMaskingSourceOf(m) !== "faces" || m.target !== "face" || m.fill === "none") return undefined
  return typeof m.growPct === "number" && m.growPct > 0 ? m.growPct : undefined
}

/**
 * Whether a (loaded or recorded) Cast Swap engine grows a face mask
 * (`castSwap.faceGrow`). Absent ⇒ an engine from before it, which would cover
 * the face mask as found: it is never sent the key.
 */
export function engineGrowsFaceMask(cs: { readonly faceGrow?: boolean } | undefined): boolean {
  return cs?.faceGrow === true
}

/**
 * The setting as an engine is sent it, face-grow-wise: `growPct` only where it
 * grows (`faceGrowSent`) AND the engine declares it (`engineGrowsFaceMask`);
 * else no key at all, exactly the setting before the key existed. A new object.
 */
export function withFaceGrowFor<T extends FaceMasking>(m: T, cs: { readonly faceGrow?: boolean } | undefined): T {
  const { growPct: _grow, ...rest } = m
  const grow = faceGrowSent(m)
  return (grow !== undefined && engineGrowsFaceMask(cs) ? { ...rest, growPct: grow } : rest) as T
}

/** Whether this process's Cast Swap engine masks `target` under `source` (`engineMasksTarget` its declaration). */
export function loadedEngineMasksTarget(target: FaceMaskingTarget, source: FaceMaskingSource): boolean {
  return engineMasksTarget(getPluginSupports().castSwap, target, source)
}

/** The margins a face masking setting that leaves `zone` out gets (10 % at the left and right). */
export function defaultFaceMaskingZone(): Required<FaceMaskingZone> {
  return { ...CAST_SWAP_FACE_MASKING_DEFAULTS.zone }
}

/**
 * The setting with its zone resolved, as a run sends it: a zone left out
 * becomes the default margins; `null` becomes all four margins 0 (no margins,
 * spelt so an engine that predates `null` reads it the same); any zone given
 * stays as it is. So "no margins" is never read as "the default". The face
 * mesh is kept only when on (`withFaceMeshNormalised`: a `faceMesh: false`
 * is dropped, so it is sent and hashed exactly as a setting without it), and
 * the colormap only where it changes what is drawn (`depthColormapSent`), and
 * the depth model's size likewise (`depthModelSizeSent`), and the smallest
 * face with mesh lines only where it applies (`faceMeshMinFaceHeightSent`:
 * Full depth's, so never on the face masks this resolves). A new object; the
 * input is not changed.
 */
export function withResolvedZone(m: FaceMasking): FaceMasking {
  const mesh = withFaceMeshNormalised(m)
  const n = withFaceMeshMinFaceHeightNormalised(
    withDepthModelSizeNormalised(withDepthColormapNormalised(mesh, depthColormapSent(mesh)), depthModelSizeSent(mesh)),
    faceMeshMinFaceHeightSent(mesh),
  )
  const { depthBlur: _blur, faceMeshParts: _parts, faceMeshLayers: _layers, ...rest } = n
  const resolved = { ...rest, ...trendMaskEffects(n) }
  if (n.zone === undefined) return { ...resolved, zone: defaultFaceMaskingZone() }
  if (n.zone === null) return { ...resolved, zone: { leftPct: 0, rightPct: 0, topPct: 0, bottomPct: 0 } }
  return { ...resolved, zone: { ...n.zone } }
}

function trendMaskEffects(m: FaceMasking): Pick<FaceMasking, "depthBlur" | "faceMeshParts" | "faceMeshLayers"> {
  const depthBlur = depthBlurSent(m)
  const layers = m.faceMeshLayers
  const mesh = m.mode !== "off" && faceMeshOn(m)
  const parts = mesh
    ? m.faceMeshParts ?? (layers && videoFaceMeshPartsOfLayers(layers, FACE_MASKING_FACE_MESH_PARTS) as FaceMaskingFaceMeshParts | undefined)
    : undefined
  return {
    ...(depthBlur !== undefined ? { depthBlur } : {}),
    ...(parts && parts !== "full" ? { faceMeshParts: parts } : {}),
    ...(mesh && !parts && layers ? { faceMeshLayers: videoFaceMeshLayersOn(layers) } : {}),
  }
}
/**
 * The setting as the engine is sent it (a new object; marks are the caller's):
 *
 * - faces: `withResolvedZone`, with no `source` key — exactly what a run and
 *   a make sent before source modes existed;
 * - full depth: `{ mode, source }` only (nothing else applies), plus
 *   `faceMesh: true` when it draws the face mesh, `depthColormap` when it
 *   names one (`depthColormapSent`), `depthModelSize` when it names one
 *   (`depthModelSizeSent`) and `faceMeshMinFaceHeightPct` when it sets one
 *   for its face mesh (`faceMeshMinFaceHeightSent`), and effective depth
 *   blur and custom mesh lines;
 * - keep people: `withResolvedZone` without `fill` (and never a face mesh),
 *   with `source` and the target resolved (`"body"` when left out), named so
 *   an engine never applies a default of its own.
 *
 * `faceMesh` only ever as `true` (`withFaceMeshNormalised`), so a setting
 * without the mesh is sent exactly as before it existed. Whether the engine
 * draws it is the caller's to check (`withFaceMeshFor`).
 */
export function faceMaskingSent(m: FaceMasking): FaceMasking {
  const source = faceMaskingSourceOf(m)
  // The colormap as the source draws it, read before `source` is dropped below (`depthColormapSent`).
  const colormap = depthColormapSent(m)
  const withColormap = colormap === undefined ? {} : { depthColormap: colormap }
  // The depth model's size likewise, read before `source` (and keep people's `fill`) is dropped below.
  const size = depthModelSizeSent(m)
  const withSize = size === undefined ? {} : { depthModelSize: size }
  // Full depth's smallest face with mesh lines likewise (any value set; none = the engine's default).
  const minFace = faceMeshMinFaceHeightSent(m)
  const withMinFace = minFace === undefined ? {} : { faceMeshMinFaceHeightPct: minFace }
  // The scene is a run's, never a make's or the key's (`faceMaskingRunSent`).
  const { source: _source, scene: _scene, ...rest } = m
  if (source === "faces") return withResolvedZone(rest)
  if (source === "full-depth") return { mode: m.mode, source, ...(faceMeshOn(m) ? { faceMesh: true } : {}), ...withColormap, ...withSize, ...withMinFace, ...trendMaskEffects(m) }
  const { fill: _fill, faceMesh: _faceMesh, depthColormap: _colormap, depthModelSize: _size, depthBlur: _blur, faceMeshParts: _parts, faceMeshLayers: _layers, ...kept } = withResolvedZone(rest)
  return { ...kept, source, target: faceMaskTargetOf(m)!, ...withColormap, ...withSize }
}

/**
 * The setting as a RUN is sent it: `faceMaskingSent`, plus full depth's
 * `scene`, resolved (`"description"` when left out) so an engine never
 * applies a default of its own. The scene shapes the run, not the clip, so
 * the settings key and a make (both `faceMaskingSent`) never see it. A
 * caller sending to an engine that does not declare scenes drops it
 * (`withoutUnsupportedFields`, trends/run-helpers.ts).
 */
export function faceMaskingRunSent(m: FaceMasking): FaceMasking {
  const sent = faceMaskingSent(m)
  const scene = fullDepthSceneOf(m)
  return scene ? { ...sent, scene } : sent
}
