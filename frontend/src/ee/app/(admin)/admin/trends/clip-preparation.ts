/**
 * A trend's clip preparation (pure): how its source clip is made ready before
 * the video model sees it (`faceMasking.source`, the server's
 * backend/src/lib/cast-swap-face-masking.ts rules).
 *
 * - Faces hidden (`"faces"`, also when left out): today's face mask, with
 *   every setting of its own; it covers the head by default, or the face, or
 *   the whole person ("body": everyone hidden under the fill).
 * - Full depth: the whole clip becomes one depth video. Only `mode` applies,
 *   and it is always "always" (made once, approved, stored).
 * - Keep people: the people stay as filmed and the rest becomes depth. Every
 *   setting but the fill applies; the mask covers the whole person by default
 *   ("body", its own target), and a box may mark the main character.
 *
 * The server refuses a depth mode without "always", the whole-person target
 * with Full depth, a main character box outside Keep people and the face mesh
 * with Keep people: switching modes here never leaves the draft in one of
 * those states.
 */
import { CAST_SWAP_FACE_MASKING_DEFAULTS } from "@nodaro/shared/models"
import { CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX, CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS } from "@nodaro/render-rules"
import {
  DEFAULT_VIDEO_MASK_PROVIDER,
  VIDEO_DEPTH_MODEL_SIZES,
  resolveVideoDepthModelSize,
  videoDepthColormaps,
  type VideoDepthColormap,
  type VideoDepthModelSize,
  type VideoMaskProvider,
} from "@nodaro/shared/media"
import type { AdminFaceMeshParts, AdminTrendFaceMasking, AdminTrendFaceMaskingSource, AdminTrendFaceMaskingTarget, TrendEngineEnvironment } from "@/lib/api"

export const CLIP_PREPARATIONS: ReadonlyArray<{ value: AdminTrendFaceMaskingSource; label: string; hint: string }> = [
  {
    value: "faces",
    label: "Faces hidden",
    hint: "The faces in the clip are covered before the video model sees it (the settings below).",
  },
  {
    value: "full-depth",
    label: "Full depth",
    hint: "The whole clip becomes one depth video the model follows for the movement; the looks come from the slots' pictures. Made once, approved and stored: every run uses it.",
  },
  {
    value: "keep-people",
    label: "Keep people",
    hint: "The people stay as filmed and the rest of the frame becomes depth. Made once, approved and stored: every run uses it.",
  },
]

/** The admin's name for a clip preparation. */
export function clipPreparationName(source: string): string {
  return CLIP_PREPARATIONS.find((c) => c.value === source)?.label ?? source
}

/** How the setting prepares the clip; left out = Faces hidden. */
export function clipPreparationOf(m: Pick<AdminTrendFaceMasking, "source"> | undefined): AdminTrendFaceMaskingSource {
  return m?.source ?? "faces"
}

/** Full depth and Keep people: the clip is made once in depth, approved and stored. */
export function isDepthPreparation(source: AdminTrendFaceMaskingSource): boolean {
  return source !== "faces"
}

/** What the mask covers when the target is left out: the whole person in Keep people, else the head. */
export function defaultTargetFor(source: AdminTrendFaceMaskingSource): AdminTrendFaceMaskingTarget {
  return source === "keep-people" ? "body" : "head"
}

/**
 * The targets some environment's engine masks under `source` (unknown while
 * the environments are: undefined). Faces hidden reads
 * `faceMaskHideTargets` (absent: `faceMaskTargets` without "body", an engine
 * that kept whole people but could not hide them); Keep people reads
 * `faceMaskTargets` (absent: the head alone).
 */
export function supportedTargetsFor(
  envs: readonly TrendEngineEnvironment[] | undefined,
  source: AdminTrendFaceMaskingSource,
): AdminTrendFaceMaskingTarget[] | undefined {
  if (!envs) return undefined
  return [
    ...new Set(
      envs.flatMap((e) => {
        const cs = e.supports.castSwap
        const all = cs?.faceMaskTargets ?? (["head"] as AdminTrendFaceMaskingTarget[])
        return source === "faces" ? (cs?.faceMaskHideTargets ?? all.filter((t) => t !== "body")) : all
      }),
    ),
  ]
}

/**
 * The environments every Video Remake setting is shared by (the server's
 * publish environments: one database, one settings row).
 */
export const SHARED_SETTING_ENVIRONMENTS = ["staging", "production"] as const

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot hide whole people with faces hidden —
 * none recorded, or one whose `faceMaskHideTargets` lacks "body" (absent:
 * `faceMaskTargets` without "body"). Unknown while the environments are
 * (undefined). The setting is shared, so Body is offered only when this is
 * empty; the server refuses the save otherwise (409 `engine_unsupported`).
 */
export function environmentsThatCannotHideBodies(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const env = envs.find((e) => e.env === name)
    return !env || !(supportedTargetsFor([env], "faces") ?? []).includes("body")
  })
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot draw the face mesh — none recorded, or
 * one that does not declare `castSwap.faceMesh`. Unknown while the
 * environments are (undefined). The setting is shared, so the switch is
 * offered only when this is empty; the server refuses the save otherwise
 * (409 `engine_unsupported`).
 */
export function environmentsThatCannotDrawFaceMesh(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.faceMesh !== true)
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot take the preparation steps — none recorded, or one that does
 * not declare `castSwap.steps`. Unknown while the environments are
 * (undefined). The step editors are offered only when this is empty: Admin →
 * Video Remake's setting is shared (the server refuses the save otherwise,
 * 409 `engine_unsupported`), and a trend that sets steps can't be published
 * to an environment that lacks them.
 */
export function environmentsThatCannotTakeSteps(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.steps !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot enforce a forced Style — none recorded,
 * or one that does not declare `castSwap.styleChoice`. Unknown while the
 * environments are (undefined). "Precise in Video Remake" and "Always Flex" are
 * offered only when this is empty (the setting is shared: the server refuses
 * the save otherwise, 409 `engine_unsupported`); "Users choose" always is.
 */
export function environmentsThatCannotForceStyle(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.styleChoice !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot run a style-only run — none recorded, or
 * one that does not declare `castSwap.styleOnly`. Unknown while the
 * environments are (undefined). Two rules read it (the server's):
 * - the style-only switch (`nodaro_motion_style_only`) saves a change once ANY
 *   environment runs it (this is shorter than the list): an engine without
 *   the flag never reads that row;
 * - the style-only prompt parts (the prompt-parts `styleOnly` key) save only
 *   once EVERY environment runs it (this is empty): an older app drops the
 *   engine's whole prompt-parts entry when it reads the key.
 */
export function environmentsThatCannotRunStyleOnly(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.styleOnly !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot take an art style on a Precise run —
 * none recorded, or one that does not declare `castSwap.preciseArtStyle`.
 * Unknown while the environments are (undefined). The Precise art-style
 * setting (`nodaro_motion_precise_art_style`) saves a change once ANY
 * environment takes it (this is shorter than the list): an engine without
 * the flag never reads that row.
 */
export function environmentsThatCannotTakePreciseArtStyle(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.preciseArtStyle !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot send a run's clip as it is — none
 * recorded, or one that does not declare `castSwap.noPersonSourceClip`.
 * Unknown while the environments are (undefined). The no-person setting
 * (`nodaro_motion_no_person`) saves a change once ANY environment reads it
 * (this is shorter than the list): an engine without the flag never reads
 * that row.
 */
export function environmentsThatCannotSendSourceClip(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.noPersonSourceClip !== true)
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine does not run a direct Prism Precise run with an art style as Flex
 * (`castSwap.preciseStyleRoute`): none recorded, or one without the flag.
 * Unknown while the environments are (undefined). Nothing waits for it: an
 * engine without the flag never reads the row, and runs such a run as Precise.
 */
export function environmentsThatCannotRoutePreciseStyle(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.preciseStyleRoute !== true)
}

/**
 * A part of the Precise art-style route (`nodaro_motion_precise_style_route`)
 * that an environment takes only when its engine declares it AND its platform
 * (the app, whose read of the row would drop the key, and whose admin's save
 * would erase it) claims it, under the same name:
 * - `preciseStyleRoutePhotographic`: a stored `photographicStyles: "precise"`
 *   keeps a run whose art style is photographic Precise;
 * - `preciseStyleRoutePerStyle`: the per-style map (`styleRoutes`) decides
 *   each style's path.
 */
export type PreciseStyleRouteFlag = "preciseStyleRoutePhotographic" | "preciseStyleRoutePerStyle"

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) that do
 * not take `flag` of the Precise art-style route (`PreciseStyleRouteFlag`):
 * none recorded, or one whose engine does not declare `castSwap[flag]`, or
 * whose platform does not claim `platform[flag]`. Unknown while the
 * environments are (undefined). Nothing waits for either. One without
 * `preciseStyleRoutePerStyle` ignores the map: its engine routes every style
 * as Flex, except that one with `preciseStyleRoutePhotographic` keeps the
 * photographic styles Precise on `photographicStyles: "precise"`, stored, or
 * answered in the map's place when every Filmed style is "precise" in it by a
 * platform that claims the Filmed fallback
 * (`environmentsThatCannotSendFilmedFallback`).
 */
export function environmentsThatCannotRouteStyles(envs: readonly TrendEngineEnvironment[] | undefined, flag: PreciseStyleRouteFlag): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const supports = envs.find((e) => e.env === name)?.supports
    return supports?.castSwap?.[flag] !== true || supports.platform?.[flag] !== true
  })
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * platform does not answer an engine that cannot route per style the
 * photographic path from the per-style map: none recorded, or one whose
 * platform does not claim `platform.preciseStyleRouteFilmedFallback`. The
 * translation is the app's, so the engine has no part in it. Such a platform
 * sends that engine the map, which it ignores, and no photographic path: every
 * style is made the Flex way there. Unknown while the environments are
 * (undefined).
 */
export function environmentsThatCannotSendFilmedFallback(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.platform?.preciseStyleRouteFilmedFallback !== true)
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot take "Body from the clip" (`steps.clipBody`) — none
 * recorded, or one that does not declare `castSwap.steps` and
 * `castSwap.clipBodySheet`. Unknown while the environments are (undefined).
 * Off is safe everywhere (an engine without the step has it stripped); a
 * prompt of its own is offered only when this is empty: the server refuses
 * the shared setting otherwise, and a trend that sets one can't be published
 * there.
 */
export function environmentsThatCannotTakeClipBody(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const cs = envs.find((e) => e.env === name)?.supports.castSwap
    return cs?.steps !== true || cs.clipBodySheet !== true
  })
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot take the shot list (`steps.shotList`; and so does not run
 * Flex as Full depth with a shot list) — none recorded, or one that does not
 * declare `castSwap.steps` and `castSwap.shotList`. Unknown while the
 * environments are (undefined). The defaults (Precise off, Flex on) are safe
 * everywhere; anything else is offered only when this is empty.
 */
export function environmentsThatCannotTakeShotList(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const cs = envs.find((e) => e.env === name)?.supports.castSwap
    return cs?.steps !== true || cs.shotList !== true
  })
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`) that cannot take the
 * shot list's speech (`steps.shotList.<style>.speech`, decided 2026-11-18): by
 * their engine (none recorded, or one without `castSwap.steps`,
 * `castSwap.shotList` and `castSwap.shotListSpeech`) and by their platform
 * (the app itself, whose strict schema refuses the key otherwise:
 * `platform.shotListSpeech`). Unknown while the environments are (undefined).
 * Speech is offered only when both are empty (the server holds the save
 * otherwise: 422 `platform_unsupported`, 409 `engine_unsupported`).
 */
export function environmentsThatCannotTakeShotListSpeech(
  envs: readonly TrendEngineEnvironment[] | undefined,
): { engine: string[]; platform: string[] } | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => {
      const cs = of(name)?.castSwap
      return cs?.steps !== true || cs.shotList !== true || cs.shotListSpeech !== true
    }),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.shotListSpeech !== true),
  }
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot take "Style the role pictures" (`steps.styleRefs`) — none
 * recorded, or one that does not declare `castSwap.steps` and
 * `castSwap.styleRefs`. Unknown while the environments are (undefined). Off,
 * its default, is safe everywhere; On is offered only when this is empty.
 */
export function environmentsThatCannotTakeStyleRefs(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const cs = envs.find((e) => e.env === name)?.supports.castSwap
    return cs?.steps !== true || cs.styleRefs !== true
  })
}

/** The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose engine runs "Body from the clip"; unknown while the environments are. */
export function environmentsThatTakeClipBody(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  const missing = environmentsThatCannotTakeClipBody(envs)
  return missing && SHARED_SETTING_ENVIRONMENTS.filter((name) => !missing.includes(name))
}

/**
 * Whether the setting draws role outlines: masking on (not "off"), Faces
 * hidden, and `roleOutlines: true` (the server's `roleOutlinesOn`).
 */
export function roleOutlinesOn(m: AdminTrendFaceMasking | undefined): boolean {
  return !!m && m.mode !== "off" && m.roleOutlines === true && clipPreparationOf(m) === "faces"
}

/** A trend's editor: whether some environment's engine draws role outlines (unknown while the environments are: false). */
export function someEngineDrawsRoleOutlines(envs: readonly TrendEngineEnvironment[] | undefined): boolean {
  return (envs ?? []).some((e) => e.supports.castSwap?.roleOutlines === true)
}

/**
 * The depth colormaps a setting may name: what Video Remake's depth provider
 * offers (`videoDepthColormaps("video-depth-anything")`), in display order.
 */
export const DEPTH_COLORMAPS: readonly VideoDepthColormap[] = videoDepthColormaps("video-depth-anything")

/**
 * Whether the setting draws depth, where a colormap applies: Full depth, Keep
 * people, or Faces hidden with the depth fill (a fill left out is the blur).
 * The server's `depthColormapApplies`.
 */
export function depthColormapApplies(m: Pick<AdminTrendFaceMasking, "source" | "fill"> | undefined): boolean {
  return clipPreparationOf(m) !== "faces" || (m?.fill ?? CAST_SWAP_FACE_MASKING_DEFAULTS.fill) === "depth"
}

/** The colormap a clip preparation draws its depth with when the setting names none: turbo for a depth fill, else grayscale. */
export function depthColormapDefaultFor(source: AdminTrendFaceMaskingSource): VideoDepthColormap {
  return source === "faces" ? "turbo" : "grayscale"
}

/** Whether role outlines draw the setting's depth fill gray (on, with Faces hidden's depth fill): no colormap applies then. */
export function depthColormapForcedGray(m: AdminTrendFaceMasking | undefined): boolean {
  return roleOutlinesOn(m) && depthColormapApplies(m)
}

/**
 * The colormap the setting saves (the server's `depthColormapSent`): the one
 * it names, only where it draws depth, when it is not the source's default,
 * and not under role outlines; else undefined (no key).
 */
export function depthColormapSaved(m: AdminTrendFaceMasking | undefined): VideoDepthColormap | undefined {
  const c = m?.depthColormap
  if (!m || c === undefined || !depthColormapApplies(m) || depthColormapForcedGray(m)) return undefined
  return c === depthColormapDefaultFor(clipPreparationOf(m)) ? undefined : c
}

/** A trend's editor: the colormaps some environment's engine draws (`castSwap.depthColormaps`; unknown while the environments are: none). */
export function depthColormapsSomeEngineDraws(envs: readonly TrendEngineEnvironment[] | undefined): VideoDepthColormap[] {
  return DEPTH_COLORMAPS.filter((c) => (envs ?? []).some((e) => (e.supports.castSwap?.depthColormaps ?? []).includes(c)))
}

/**
 * Admin → Video Remake: for each colormap, the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) whose engine cannot draw it —
 * none recorded, or one whose `castSwap.depthColormaps` lacks it. Unknown
 * while the environments are (undefined). The setting is shared, so a map is
 * offered only when its list is empty; the server refuses the save otherwise
 * (409 `engine_unsupported`).
 */
export function environmentsThatCannotDrawColormaps(
  envs: readonly TrendEngineEnvironment[] | undefined,
): Readonly<Record<VideoDepthColormap, string[]>> | undefined {
  if (!envs) return undefined
  return Object.fromEntries(
    DEPTH_COLORMAPS.map((c) => [
      c,
      SHARED_SETTING_ENVIRONMENTS.filter((name) => !(envs.find((e) => e.env === name)?.supports.castSwap?.depthColormaps ?? []).includes(c)),
    ]),
  ) as Record<VideoDepthColormap, string[]>
}

/** The depth model sizes a setting may name: the Video Depth node's (`VIDEO_DEPTH_MODEL_SIZES`), in display order. */
export const DEPTH_MODEL_SIZES: readonly VideoDepthModelSize[] = VIDEO_DEPTH_MODEL_SIZES

/** The depth model size a setting that names none draws with (what every make and run drew with before the choice). */
export const DEPTH_MODEL_SIZE_DEFAULT: VideoDepthModelSize = "large"

/**
 * The depth model size the setting saves (the server's `depthModelSizeSent`):
 * the one it names, only where it draws depth (`depthColormapApplies`; role
 * outlines or not), when it is not large (an unknown value reads as large);
 * else undefined (no key).
 */
export function depthModelSizeSaved(m: AdminTrendFaceMasking | undefined): VideoDepthModelSize | undefined {
  if (!m || m.depthModelSize === undefined || !depthColormapApplies(m)) return undefined
  const size = resolveVideoDepthModelSize(m.depthModelSize)
  return size === DEPTH_MODEL_SIZE_DEFAULT ? undefined : size
}

/** A trend's editor: the model sizes some environment's engine draws depth with (`castSwap.depthModelSizes`; unknown while the environments are: none). */
export function depthModelSizesSomeEngineDraws(envs: readonly TrendEngineEnvironment[] | undefined): VideoDepthModelSize[] {
  return DEPTH_MODEL_SIZES.filter((s) => (envs ?? []).some((e) => (e.supports.castSwap?.depthModelSizes ?? []).includes(s)))
}

/**
 * Admin → Video Remake: for each model size, the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) whose engine cannot draw with
 * it — none recorded, or one whose `castSwap.depthModelSizes` lacks it.
 * Unknown while the environments are (undefined). The setting is shared, so a
 * size is offered only when its list is empty; the server refuses the save
 * otherwise (409 `engine_unsupported`).
 */
export function environmentsThatCannotDrawModelSizes(
  envs: readonly TrendEngineEnvironment[] | undefined,
): Readonly<Record<VideoDepthModelSize, string[]>> | undefined {
  if (!envs) return undefined
  return Object.fromEntries(
    DEPTH_MODEL_SIZES.map((size) => [
      size,
      SHARED_SETTING_ENVIRONMENTS.filter((name) => !(envs.find((e) => e.env === name)?.supports.castSwap?.depthModelSizes ?? []).includes(size)),
    ]),
  ) as Record<VideoDepthModelSize, string[]>
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot blur a full-depth map — none recorded,
 * or one that does not declare `castSwap.depthBlur` (a Cast Swap engine
 * before 0.430.0). Unknown while the environments are (undefined). The
 * setting is shared, so a blur above 0 is saved only when this is empty (the
 * server refuses the save otherwise, 409 `engine_unsupported`).
 */
export function environmentsThatCannotBlurDepth(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.depthBlur !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot blur a Faces hidden depth fill — none
 * recorded, or one that does not declare `castSwap.depthFillBlur` (apart from
 * Full depth's `castSwap.depthBlur`). Unknown while the environments are
 * (undefined). A blur above 0 on a depth fill is saved only when this is
 * empty (the server refuses the save otherwise, 409 `engine_unsupported`).
 */
export function environmentsThatCannotBlurDepthFill(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.depthFillBlur !== true)
}

/**
 * Admin → Video Remake: the environments (of `SHARED_SETTING_ENVIRONMENTS`,
 * in that order) whose engine cannot keep the faces as filmed with only the
 * face mesh (the fill "none") — none recorded, or one that does not declare
 * `castSwap.maskFillNone`, or does not draw the face mesh it needs
 * (`castSwap.faceMesh`). Unknown while the environments are (undefined).
 * "None" is offered only when this is empty (the server refuses the save
 * otherwise, 409 `engine_unsupported`).
 */
export function environmentsThatCannotFillNone(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => {
    const cs = envs.find((e) => e.env === name)?.supports.castSwap
    return cs?.maskFillNone !== true || cs.faceMesh !== true
  })
}

/** The environments that cannot take a value of the Precise setting yet: by their engine, and by their platform. */
export interface PreciseValueMissing {
  readonly engine: readonly string[]
  readonly platform: readonly string[]
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) that cannot take the fill
 * "solid" (the faces covered with flat grey) yet, by their engine (`"solid"`
 * in `castSwap.maskFills`) and by their platform (`platform.preciseFillSolid`:
 * an older app's Precise schema refuses the value). Unknown while the
 * environments are (undefined). "Solid" is offered only when both are empty
 * (the server refuses the save otherwise, 409 `engine_unsupported`, 422
 * `platform_unsupported`).
 */
export function fillSolidMissing(envs: readonly TrendEngineEnvironment[] | undefined): PreciseValueMissing | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => !(of(name)?.castSwap?.maskFills ?? []).includes("solid")),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.preciseFillSolid !== true),
  }
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) that cannot take the mask
 * step's model `model` yet, by their engine (`model` in
 * `castSwap.maskModels`) and by their platform (`platform.preciseMaskModel`:
 * an older app reads past the key, so its runs would mask with the default).
 * Both empty for the default model (saved as no key). Unknown while the
 * environments are (undefined). A model is offered only when both are empty
 * (the server refuses the save otherwise, 409 `engine_unsupported`, 422
 * `platform_unsupported`).
 */
export function maskModelMissing(envs: readonly TrendEngineEnvironment[] | undefined, model: VideoMaskProvider): PreciseValueMissing | undefined {
  if (!envs) return undefined
  if (model === DEFAULT_VIDEO_MASK_PROVIDER) return { engine: [], platform: [] }
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => !(of(name)?.castSwap?.maskModels ?? []).includes(model)),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.preciseMaskModel !== true),
  }
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) that cannot take the mask
 * model's conditional mode (`maskModelAutoMinRoles`: SAM 3 below the run's
 * person-role count, SAM 3.1 from it) yet, by their engine
 * (`castSwap.maskModelAuto`, with SAM 3 in `castSwap.maskModels`: the
 * server's `engineTakesMaskModelAuto`) and by their platform
 * (`platform.preciseMaskModelAuto`: an older app reads past the key, so its
 * runs would mask with the default). Unknown while the environments are
 * (undefined). Offered only when both are empty (the server refuses the save
 * otherwise, 409 `engine_unsupported`, 422 `platform_unsupported`).
 */
export function maskModelAutoMissing(envs: readonly TrendEngineEnvironment[] | undefined): PreciseValueMissing | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => {
      const cs = of(name)?.castSwap
      return cs?.maskModelAuto !== true || !(cs.maskModels ?? []).includes("sam-3")
    }),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.preciseMaskModelAuto !== true),
  }
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) that cannot take the wide head
 * cover (`headCover: "wide"`: a plain shape sized from the face over a head
 * whose hair comes from a photo) yet, by their engine (`"wide"` in
 * `castSwap.headCovers`: the server's `engineCoversHeadsWide`) and by their
 * platform (`platform.preciseHeadCover`: an older app reads past the key, so
 * its runs would cover every head as found). Unknown while the environments
 * are (undefined). Offered only when both are empty (the server refuses the
 * save otherwise, 409 `engine_unsupported`, 422 `platform_unsupported`).
 */
export function headCoverMissing(envs: readonly TrendEngineEnvironment[] | undefined): PreciseValueMissing | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => !(of(name)?.castSwap?.headCovers ?? []).includes("wide")),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.preciseHeadCover !== true),
  }
}

/**
 * The heaviest blur (`blurStrengthPct`, % of the width) an environment's
 * engine takes (the server's `engineBlurStrengthPctMaxOf`):
 * `castSwap.blurStrengthPctMax`, never above the setting's own bound; absent
 * (or below the old bound) = 5.
 */
export function engineBlurStrengthPctMaxOf(cs: { readonly blurStrengthPctMax?: number } | undefined): number {
  const declared = cs?.blurStrengthPctMax
  if (typeof declared !== "number" || !Number.isFinite(declared) || declared < CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX) {
    return CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX
  }
  return Math.min(declared, CAST_SWAP_PRECISE_BLUR_STRENGTH_PCT_BOUNDS[1])
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`, in that order) that cannot take a blur of
 * `pct` % yet, by their engine (its heaviest, `engineBlurStrengthPctMaxOf`)
 * and by their platform (`platform.preciseBlurStrength20`, for a blur above
 * 5 %). Both empty for a blur within 5 % (every engine and app takes it).
 * Unknown while the environments are (undefined).
 */
export function environmentsThatCannotBlurTo(envs: readonly TrendEngineEnvironment[] | undefined, pct: number): PreciseValueMissing | undefined {
  if (!envs) return undefined
  if (!(pct > CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX)) return { engine: [], platform: [] }
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => pct > engineBlurStrengthPctMaxOf(of(name)?.castSwap)),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.preciseBlurStrength20 !== true),
  }
}

/**
 * Which depth a depth blur would blur (the server's `depthBlurKindOf`): Full
 * depth's map, a Faces hidden depth fill, or none (null: a blur fill, the
 * fill "none", Keep people).
 */
export function depthBlurKindOf(m: Pick<AdminTrendFaceMasking, "source" | "fill"> | undefined): "full-depth" | "depth-fill" | null {
  const source = clipPreparationOf(m)
  if (source === "full-depth") return "full-depth"
  return source === "faces" && (m?.fill ?? CAST_SWAP_FACE_MASKING_DEFAULTS.fill) === "depth" ? "depth-fill" : null
}

/** The face mesh's parts other than the full mesh, in display order. */
export const FACE_MESH_PARTIAL = ["features", "mouth"] as const satisfies readonly AdminFaceMeshParts[]

/**
 * Admin → Video Remake: for each face mesh part other than the full mesh,
 * the environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot draw it — none recorded, or one whose `castSwap.faceMeshParts`
 * lacks it (a Cast Swap engine before 0.430.0). Unknown while the environments
 * are (undefined). A part is offered only while its list is empty (the server
 * refuses the save otherwise, 409 `engine_unsupported`).
 */
export function environmentsThatCannotDrawFaceMeshParts(
  envs: readonly TrendEngineEnvironment[] | undefined,
): Readonly<Record<(typeof FACE_MESH_PARTIAL)[number], string[]>> | undefined {
  if (!envs) return undefined
  return Object.fromEntries(
    FACE_MESH_PARTIAL.map((p) => [
      p,
      SHARED_SETTING_ENVIRONMENTS.filter((name) => !(envs.find((e) => e.env === name)?.supports.castSwap?.faceMeshParts ?? []).includes(p)),
    ]),
  ) as Record<(typeof FACE_MESH_PARTIAL)[number], string[]>
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`) that cannot take a set
 * of layers no parts value names in a setting: by their engine
 * (`castSwap.faceMeshLayers`) and by their platform (the app itself, which
 * refuses the key otherwise: `platform.faceMeshLayers` for the Motion
 * setting, `platform.preciseFaceMeshLayers` for the Precise one). Unknown
 * while the environments are (undefined).
 */
export function environmentsThatCannotDrawFaceMeshLayers(
  envs: readonly TrendEngineEnvironment[] | undefined,
  setting: "motion" | "precise" = "motion",
): { engine: string[]; platform: string[] } | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)
  const claim = setting === "precise" ? "preciseFaceMeshLayers" : "faceMeshLayers"
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.supports.castSwap?.faceMeshLayers !== true),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.supports.platform?.[claim] !== true),
  }
}

/** Trend drafts are shared; both platforms must be able to read new mask settings. */
export function trendMaskEffectAvailability(envs: readonly TrendEngineEnvironment[] | undefined) {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)?.supports
  const platform = SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.platform?.trendMaskEffects !== true)
  const missing = (key: "depthBlur" | "trendDepthFillBlur" | "trendFaceMeshLayers") =>
    SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.castSwap?.[key] !== true)
  const withPlatform = (engine: string[]) => [...new Set([...engine, ...platform])]
  const parts = environmentsThatCannotDrawFaceMeshParts(envs)!
  return {
    depthBlurMissingIn: withPlatform(missing("depthBlur")),
    depthFillBlurMissingIn: withPlatform(missing("trendDepthFillBlur")),
    faceMeshPartsMissingIn: { features: withPlatform(parts.features), mouth: withPlatform(parts.mouth) },
    faceMeshLayersMissing: { engine: missing("trendFaceMeshLayers"), platform },
  }
}
/**
 * Whether an engine's face grow (its own setting, `nodaro_motion_face_grow`)
 * changes anything with this Precise masking (the server's `faceGrowSent`
 * rules): on, Faces hidden, target "face", a blur, depth or solid fill.
 */
export function faceGrowApplies(m: AdminTrendFaceMasking | undefined): boolean {
  return !!m && m.mode !== "off" && clipPreparationOf(m) === "faces" && m.target === "face" && m.fill !== "none"
}

/**
 * Admin → Video Remake's Precise column: the environments (of
 * `SHARED_SETTING_ENVIRONMENTS`) that cannot take the face grow yet, by their
 * engine (`castSwap.faceGrow`) and by their platform (the app itself, whose
 * strict schema refuses the key otherwise). Unknown while the environments
 * are (undefined). The server refuses a save otherwise (409
 * `engine_unsupported`, 422 `platform_unsupported`).
 */
export function faceGrowMissing(envs: readonly TrendEngineEnvironment[] | undefined): { engine: string[]; platform: string[] } | undefined {
  if (!envs) return undefined
  const of = (name: string) => envs.find((e) => e.env === name)
  return {
    engine: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.supports.castSwap?.faceGrow !== true),
    platform: SHARED_SETTING_ENVIRONMENTS.filter((name) => of(name)?.supports.platform?.faceGrow !== true),
  }
}

/** A trend's editor: whether some environment's engine draws the face mesh (unknown while the environments are: false). */
export function someEngineDrawsFaceMesh(envs: readonly TrendEngineEnvironment[] | undefined): boolean {
  return (envs ?? []).some((e) => e.supports.castSwap?.faceMesh === true)
}

/**
 * The smallest face Full depth's face mesh draws lines on when the setting
 * names none (`faceMeshMinFaceHeightPct` left out): the Cast Swap engine's
 * own default, 10 % of the frame's height. Shown as the field's placeholder,
 * never written into a setting (the engine applies it).
 */
export const FACE_MESH_MIN_FACE_HEIGHT_DEFAULT_PCT = 10

/**
 * The smallest face with mesh lines the setting saves (the server's
 * `faceMeshMinFaceHeightSent`): the value it names, on Full depth with the
 * face mesh on; any value set (0 and the default's 10 included). Else
 * undefined (no key).
 */
export function faceMeshMinFaceHeightSaved(m: AdminTrendFaceMasking | undefined): number | undefined {
  if (!m || m.mode === "off" || clipPreparationOf(m) !== "full-depth" || m.faceMesh !== true) return undefined
  const v = m.faceMeshMinFaceHeightPct
  return typeof v === "number" && Number.isFinite(v) ? v : undefined
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * engine cannot draw Full depth's face mesh from a smallest face — none
 * recorded, or one that does not declare `castSwap.faceMeshMinFaceHeightPct`
 * (a Cast Swap engine before 0.436.1). Unknown while the environments are
 * (undefined). Admin → Video Remake's setting is shared, so a value is saved
 * only when this is empty (the server refuses the save otherwise, 409
 * `engine_unsupported`); a trend's make is refused where the engine lacks it.
 */
export function environmentsThatCannotDrawFaceMeshMinFaceHeight(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.castSwap?.faceMeshMinFaceHeightPct !== true)
}

/**
 * The environments (of `SHARED_SETTING_ENVIRONMENTS`, in that order) whose
 * PLATFORM (the app itself, apart from its engine) has not recorded that it
 * takes Full depth's smallest face with mesh lines — none recorded, or a row
 * whose `supports.platform` does not say so (an app from before it, however
 * new its engine). Unknown while the environments are (undefined). Staging and
 * production share one database, and an older platform refuses a setting or
 * a trend that carries the field, so a value is saved only when this is empty
 * (the server holds the save otherwise, 422 `platform_unsupported`). The
 * server sends a claim only while its record is fresh (its heartbeat, on the
 * server's clock: a stale one arrives as no claim), so this reads presence.
 */
export function environmentsWhosePlatformCannotTakeFaceMeshMinFaceHeight(envs: readonly TrendEngineEnvironment[] | undefined): string[] | undefined {
  if (!envs) return undefined
  return SHARED_SETTING_ENVIRONMENTS.filter((name) => envs.find((e) => e.env === name)?.supports.platform?.faceMeshMinFaceHeightPct !== true)
}

/** The environments that cannot take Full depth's smallest face with mesh lines yet: by their engine, and by their platform. */
export interface FaceMeshMinFaceHeightMissing {
  readonly engine: readonly string[]
  readonly platform: readonly string[]
}

/** Both lists (`environmentsThatCannotDrawFaceMeshMinFaceHeight`, `environmentsWhosePlatformCannotTakeFaceMeshMinFaceHeight`); unknown while the environments are. */
export function faceMeshMinFaceHeightMissing(envs: readonly TrendEngineEnvironment[] | undefined): FaceMeshMinFaceHeightMissing | undefined {
  const engine = environmentsThatCannotDrawFaceMeshMinFaceHeight(envs)
  const platform = environmentsWhosePlatformCannotTakeFaceMeshMinFaceHeight(envs)
  return engine && platform ? { engine, platform } : undefined
}

/**
 * The setting prepared another way (a new object; undefined stays undefined
 * for Faces hidden, the default). A depth mode is mode "always". Leaving Keep
 * people drops what only it takes: its whole-person target (kept there, it
 * would be HIDDEN with Faces hidden), and the main character boxes
 * (`removedMain` counts them, for the screen to say so). Full depth drops the
 * whole person too (it masks no one). Keep people drops the face mesh (the
 * faces stay as filmed there: nothing to draw on). Leaving Full depth drops
 * what only it takes: its scene, its depth blur and its smallest face with
 * mesh lines (the server refuses the last elsewhere).
 */
export function withClipPreparation(
  m: AdminTrendFaceMasking | undefined,
  source: AdminTrendFaceMaskingSource,
): { masking: AdminTrendFaceMasking | undefined; removedMain: number } {
  if (!m && source === "faces") return { masking: undefined, removedMain: 0 }
  const { source: _was, ...rest } = m ?? { mode: "always" as const }
  const next: AdminTrendFaceMasking = isDepthPreparation(source) ? { ...rest, mode: "always", source } : { ...rest }
  // The scene source and the smallest face with mesh lines are Full depth's alone.
  if (source !== "full-depth") {
    delete next.scene
    delete next.faceMeshMinFaceHeightPct
  }
  if (depthBlurKindOf(next) === null) delete next.depthBlur
  // The face mesh (and what it draws) is never Keep people's; role outlines are Faces hidden's alone.
  if (source === "keep-people") {
    delete next.faceMesh
    delete next.faceMeshParts
    delete next.faceMeshLayers
  }
  if (source !== "faces") delete next.roleOutlines
  let removedMain = 0
  if (next.target === "body" && (source === "full-depth" || (source === "faces" && clipPreparationOf(m) === "keep-people"))) delete next.target
  if (source !== "keep-people") {
    if (next.marks) {
      const kept = next.marks.filter((mark) => mark.label !== "main")
      removedMain = next.marks.length - kept.length
      if (kept.length > 0) next.marks = kept
      else delete next.marks
    }
  }
  return { masking: next, removedMain }
}

/** What the server would refuse in the clip preparation, as sentences (Save is held on any). */
export function clipPreparationIssues(m: AdminTrendFaceMasking): string[] {
  const out: string[] = []
  const source = clipPreparationOf(m)
  if (isDepthPreparation(source) && m.mode !== "always") out.push(`Clip preparation: ${clipPreparationName(source)} runs every time (mode Always).`)
  if (source === "full-depth" && m.target === "body") out.push("Clip preparation: Full depth masks no one, so it has no whole-person target.")
  if (source === "keep-people" && m.faceMesh === true) out.push("Clip preparation: Keep people keeps the faces as filmed, so it takes no face mesh.")
  if (source !== "faces" && m.roleOutlines === true) out.push("Clip preparation: role outlines are drawn around hidden people, so they need Faces hidden.")
  const main = (m.marks ?? []).filter((mark) => mark.label === "main").length
  if (source !== "keep-people" && main > 0) {
    out.push(`Face masking: ${main} box${main === 1 ? " marks" : "es mark"} the main character, which only Keep people takes. Remove ${main === 1 ? "it" : "them"} first (6. Face masking).`)
  }
  return out
}
