// Face masking for every run of the trend (hidden from users): Off, Always
// (the faces in the clip are covered before the video model sees it), or Auto
// (only when the video model refuses the clip, one retry with them covered;
// a full run whose preview needed it is masked from the start). The settings
// are the platform's Cast Swap ones; a field left empty takes the engine's
// default, shown as its placeholder and never written into the draft.
// Margins: left out, the engine leaves 10 % at the left and right (shown as
// placeholders); the first margin typed writes the whole default zone with it,
// so what is saved is what the fields show; "No margins" saves `zone: null`.
// Covers: the whole head (the default: also hides the hair and people seen from
// behind) or the face alone (the hair stays visible); shown as Head when left out.
//
// A trend's clip preparation (`source`, chosen above it: ClipPreparationSelect)
// decides which fields apply. Faces hidden: all of them. Full depth: none (it
// always runs, and nothing else is read). Keep people: always runs, no fill;
// what is kept is the whole person by default (Body, offered only there), the
// head or the face. Admin → Video Remake's Precise setting masks faces only
// and passes none; its Motion setting may pass Full depth.
//
// Full depth shows where the run's scene comes from (FullDepthSceneSelect):
// a description (the default), the original clip, or none.
//
// The face mesh (Faces hidden and Full depth, never Keep people): thin face
// lines drawn on the masked heads, so the video model keeps the mouth and the
// blinks. Offered once the engine draws it: a trend's, some environment's
// engine; Admin → Video Remake's (a setting every environment shares), shown
// but greyed out, naming the environments that lack it. Off is no key.
//
// Full depth's face mesh, while it is on (decided 2026-11-03): the smallest
// face with mesh lines, a % of the frame's height (0–100, steps of 1). Empty
// is the engine's default (10, shown as the placeholder; no key); 0 and 10
// are values (0: no size minimum, the side margins still apply). Offered
// where the page passes the environments that lack it
// (`faceMeshMinFaceHeightMissing`: the Motion column and a trend's editor;
// the Precise column is never Full depth): greyed out while any environment's
// engine cannot draw it OR its platform (the app itself) does not take it yet
// — every environment shares one database, so an older platform would refuse
// the value — each named apart; one already set stays, to be emptied.
//
// Role outlines (a trend's, Faces hidden only: `offerRoleOutlines`): the stored
// face mask rings each person role's masked region in that role's colour, the
// region told by the role's boxes on the mask, so a run can say who is who in
// every shot. Offered once some environment's engine draws them; a depth fill
// is then drawn gray. Off is no key.
//
// Depth colormap (wherever the setting draws depth: Full depth, Keep people, a
// Faces hidden depth fill): the depth map's colormap, of the depth provider's
// (grayscale, turbo, inferno, magma, viridis). The default (grayscale; turbo
// for a depth fill) is no key, exactly as before the choice existed. A map is
// offered once the engine draws it (a trend's: some environment's engine;
// Admin → Video Remake's: every environment's, naming those that lack it);
// with none offered the select is greyed out and says why. While role
// outlines are on, a depth fill is fixed at grayscale, and says so.
//
// Depth model (wherever the setting draws depth, role outlines or not): the
// size of the model that draws the depth (small, base, large). Large, the
// default, is no key, exactly as before the choice existed. A size is offered
// as a colormap is (a trend's: some environment's engine; Admin → Video
// Remake's: every environment's, naming those that lack it); with none
// offered the select is greyed out and says why. A size already chosen
// stays, to be set back to the default.
//
// Admin → Video Remake's Precise column only (never a trend's, nor the Motion
// column's Faces hidden): a third fill,
// None — the faces are found as for the other fills but kept as filmed, and
// only the face mesh is drawn on them. Choosing it turns the face mesh on,
// which then stays on (and says why) while None is chosen; no depth is drawn,
// so no colormap, depth model or depth blur. Offered once every environment's
// engine draws it, greyed out naming those that cannot. The depth blur is
// offered on its depth fill too (its own engine declaration, apart from Full
// depth's).
//
// Admin → Video Remake's Precise column only (never a trend's, nor the Motion
// column's): the mask model, which Video Mask model finds the faces. The
// default is no key, exactly as before the choice existed. Offered while
// masking is on; another model is greyed out, naming the environments whose
// engine or platform cannot take it yet. One already chosen stays shown
// (Off too: the Precise setting is read whatever its mode), to be set back.
// A third choice picks the model by the run's person roles (SAM 3 for few,
// SAM 3.1 from a count set beside it, 3 to start): saved as that count
// (`maskModelAutoMinRoles`), never with a model; greyed out the same way.
//
// Admin → Video Remake's Precise column only: the head cover, under Covers
// Head with the Blur or Solid grey fill. As found (the default, no key), or
// Wide (`headCover: "wide"`): the head of each person whose hair comes from
// their photo is covered with a plain rounded shape sized from the face, so
// the video model is not shown the filmed hairstyle. Offered once every
// environment's engine and platform take it, greyed out naming those that
// cannot; one already chosen stays shown (Off too), to be set back. Choosing
// another target or a fill it cannot go with sets it back to As found.

import { useId, useState } from "react"
import { CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS, ROLE_OUTLINE_PALETTE } from "@nodaro/render-rules"
import {
  DEFAULT_VIDEO_MASK_PROVIDER,
  VIDEO_MASK_PROVIDERS,
  resolveVideoDepthModelSize,
  type VideoDepthColormap,
  type VideoDepthModelSize,
  type VideoMaskProvider,
} from "@nodaro/shared/media"
import { VIDEO_MASK_PROVIDER_LABELS } from "@/lib/video-mask-provider-labels"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type {
  TrendEngineEnvironment,
  AdminTrendFaceMasking,
  AdminTrendFaceMaskingFill,
  AdminTrendFaceMaskingMode,
  AdminTrendFaceMaskingSource,
  AdminTrendFaceMaskingTarget,
  AdminTrendFaceMaskingZone,
  AdminTrendFullDepthScene,
} from "@/lib/api"
import { DEPTH_BLUR_BOUNDS, FACE_MASKING_BOUNDS, FACE_MASKING_DEFAULTS, TREND_BLUR_STRENGTH_PCT_BOUNDS, ZONE_SIDES, headCoverApplies, maskingUsesBlur } from "../model"
import {
  DEPTH_COLORMAPS,
  DEPTH_MODEL_SIZES,
  DEPTH_MODEL_SIZE_DEFAULT,
  defaultTargetFor,
  depthBlurKindOf,
  depthColormapApplies,
  depthColormapDefaultFor,
  depthColormapsSomeEngineDraws,
  depthModelSizesSomeEngineDraws,
  FACE_MESH_MIN_FACE_HEIGHT_DEFAULT_PCT,
  isDepthPreparation,
  someEngineDrawsFaceMesh,
  someEngineDrawsRoleOutlines,
  type FaceMeshMinFaceHeightMissing,
  type PreciseValueMissing,
} from "../clip-preparation"
import { FullDepthSceneSelect } from "./FullDepthSceneSelect"
import { FaceMeshLinesChoice } from "./FaceMeshLinesChoice"

const MODES: ReadonlyArray<{ value: AdminTrendFaceMaskingMode; label: string; hint: string }> = [
  { value: "off", label: "Off", hint: "Runs as before: the clip goes to the video model as it is." },
  { value: "always", label: "Always", hint: "Every run covers the faces in the clip first (it costs more)." },
  {
    value: "auto",
    label: "Auto",
    hint: "Only when the video model refuses the clip: one retry with the faces covered, charged only then. A full run whose preview needed it is covered from the start.",
  },
]

const TARGETS: ReadonlyArray<{ value: AdminTrendFaceMaskingTarget; label: string; hint: string }> = [
  { value: "head", label: "Head (default)", hint: "Covers the whole head: also hides the hair and people seen from behind (a bigger mask)." },
  { value: "face", label: "Face", hint: "Covers the face only: the hair stays visible, and people turned away are not covered." },
  { value: "body", label: "Body", hint: "Covers the whole person: everyone in the clip is hidden, body and head (the biggest mask)." },
]

/** Keep people: what stays as filmed (the rest becomes depth). */
const KEEP_TARGETS: ReadonlyArray<{ value: AdminTrendFaceMaskingTarget; label: string; hint: string }> = [
  { value: "body", label: "Whole person (default)", hint: "Keeps each whole person as filmed; everything around them becomes depth." },
  { value: "head", label: "Head", hint: "Keeps only the heads as filmed (hair included); the bodies become depth with the rest." },
  { value: "face", label: "Face", hint: "Keeps only the faces as filmed; everything else becomes depth." },
]

const FILLS: ReadonlyArray<{ value: AdminTrendFaceMaskingFill; label: string }> = [
  { value: "blur", label: "Blur (default)" },
  { value: "depth", label: "Depth colors" },
  // Admin → Video Remake only (`fillNoneMissingIn`): never offered in a trend's editor.
  { value: "none", label: "None (faces as filmed, face mesh only)" },
  // Admin → Video Remake's Precise column only (`fillSolidMissing`): never offered in a trend's editor.
  { value: "solid", label: "Solid grey" },
]

/** The names of environments that cannot take a value, by engine then platform, each once. */
const lackingOf = (missing: PreciseValueMissing | undefined): string[] => [...new Set([...(missing?.engine ?? []), ...(missing?.platform ?? [])])]

/** Why a value cannot be saved yet: the engines that cannot draw it, and the platforms that do not take it. */
function preciseValueLackingSentence(missing: PreciseValueMissing, engineCannot: string, platformCannot: string): string {
  const parts = [
    ...(missing.engine.length > 0 ? [`The Cast Swap engine of ${missing.engine.join(", ")} ${engineCannot} yet`] : []),
    ...(missing.platform.length > 0 ? [`the platform of ${missing.platform.join(", ")} ${platformCannot} yet`] : []),
  ]
  const said = parts.join(", and ")
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}, and this setting is shared by every environment`
}

/** The head cover's choices (the Precise column's): as found is no key. */
const HEAD_COVER_AS_FOUND = "as-found"
const HEAD_COVERS: ReadonlyArray<{ value: typeof HEAD_COVER_AS_FOUND | "wide"; label: string; hint: string }> = [
  { value: HEAD_COVER_AS_FOUND, label: "As found (default)", hint: "Each covered head keeps the outline the mask found: the filmed hair's shape." },
  {
    value: "wide",
    label: "Wide, for new hair",
    hint: "For each person whose hair comes from their photo, a plain rounded shape from above the head to about the shoulders, sized from the face, so the video model is not shown the filmed hairstyle. Everyone else keeps the head as found.",
  },
]

/** The mask model's third choice, by the run's person roles: the select's value alone (saved as its count, `maskModelAutoMinRoles`). */
const MASK_MODEL_BY_ROLES = "by-person-roles"
const MASK_MODEL_BY_ROLES_LABEL = `By person roles: ${VIDEO_MASK_PROVIDER_LABELS["sam-3"]} for few, ${VIDEO_MASK_PROVIDER_LABELS["sam-3.1"]} for many`
const MASK_MODEL_AUTO_MIN_ROLES = CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS

const COLORMAP_LABELS: Readonly<Record<VideoDepthColormap, string>> = {
  grayscale: "Grayscale",
  turbo: "Turbo",
  inferno: "Inferno",
  magma: "Magma",
  viridis: "Viridis",
}

const MODEL_SIZE_LABELS: Readonly<Record<VideoDepthModelSize, string>> = {
  small: "Small",
  base: "Base",
  large: "Large",
}

const ZONE_LABELS: Readonly<Record<keyof AdminTrendFaceMaskingZone, string>> = {
  leftPct: "Left",
  rightPct: "Right",
  topPct: "Top",
  bottomPct: "Bottom",
}

interface Props {
  /** As stored; undefined = the draft has none (off). */
  readonly value: AdminTrendFaceMasking | undefined
  readonly onChange: (next: AdminTrendFaceMasking | undefined) => void
  /**
   * The line under Auto, where it differs from a trend's (Admin → Video
   * Remake: a direct run has no preview that carries over).
   */
  readonly autoHint?: string
  /** The trend's clip preparation (left out: Faces hidden, the only one Admin → Video Remake has). */
  readonly source?: AdminTrendFaceMaskingSource
  /**
   * The targets some environment's engine masks under this source
   * (`supportedTargetsFor`: Faces hidden reads `castSwap.faceMaskHideTargets`,
   * Keep people `castSwap.faceMaskTargets`); unknown when left out. The whole
   * person (Body) is offered greyed out while no engine declares it.
   */
  readonly supportedTargets?: readonly AdminTrendFaceMaskingTarget[]
  /**
   * Admin → Video Remake (a setting every environment shares): the
   * environments whose engine cannot hide whole people
   * (`environmentsThatCannotHideBodies`). When given it decides Body instead
   * of `supportedTargets`: greyed out, naming them, while any is listed.
   */
  readonly bodyMissingIn?: readonly string[]
  /**
   * Admin → Video Remake (a setting every environment shares): the
   * environments whose engine cannot draw the face mesh
   * (`environmentsThatCannotDrawFaceMesh`). When given, the switch is shown,
   * greyed out and naming them while any is listed; left out, it is offered
   * once some environment's engine in `envs` draws it.
   */
  readonly faceMeshMissingIn?: readonly string[]
  /**
   * Admin → Video Remake (a setting every environment shares): for each
   * depth colormap, the environments whose engine cannot draw it
   * (`environmentsThatCannotDrawColormaps`). When given, a map is offered only
   * while its list is empty; left out, once some environment's engine in
   * `envs` draws it.
   */
  readonly depthColormapsMissingIn?: Readonly<Record<VideoDepthColormap, readonly string[]>>
  /**
   * Admin → Video Remake (a setting every environment shares): for each
   * depth model size, the environments whose engine cannot draw with it
   * (`environmentsThatCannotDrawModelSizes`). When given, a size is offered
   * only while its list is empty; left out, once some environment's engine in
   * `envs` draws with it.
   */
  readonly depthModelSizesMissingIn?: Readonly<Record<VideoDepthModelSize, readonly string[]>>
  /**
   * Admin → Video Remake's Motion column (a setting every environment
   * shares): offer Full depth's depth blur, naming the environments whose
   * engine cannot blur the map (`environmentsThatCannotBlurDepth`). Left out
   * (a trend's editor, the Precise column): no such control.
   */
  readonly depthBlurMissingIn?: readonly string[]
  /**
   * Admin → Video Remake's Motion column: offer what the face mesh draws
   * (Full, Eyes and mouth, Mouth only) while it is on, with, for each part but
   * the full mesh, the environments whose engine cannot draw it
   * (`environmentsThatCannotDrawFaceMeshParts`). Left out: no such control.
   */
  readonly faceMeshPartsMissingIn?: Readonly<Record<"features" | "mouth", readonly string[]>>
  /**
   * Admin → Video Remake's Precise and Motion columns: also offer "Choose the layers"
   * (one switch per face mesh layer, `faceMeshLayers`) in the face mesh lines'
   * choice, with the environments that cannot take a set no parts value names
   * yet — by their engine and by their platform
   * (`environmentsThatCannotDrawFaceMeshLayers`). Left out: no such choice.
   */
  readonly faceMeshLayersMissing?: { readonly engine: readonly string[]; readonly platform: readonly string[] }
  /**
   * Admin → Video Remake's Motion column and a trend's editor: offer Full
   * depth's smallest face with mesh lines while the face mesh is on, with the
   * environments that cannot take it yet (`faceMeshMinFaceHeightMissing`): by
   * their engine, and by their platform (the app itself; the database is
   * shared, so an older one refuses what carries the field). Greyed out while
   * either lists one, each named apart. Left out (the Precise column, never
   * Full depth; or the environments still loading): no such control, unless
   * one is set.
   */
  readonly faceMeshMinFaceHeightMissing?: FaceMeshMinFaceHeightMissing
  /**
   * Admin → Video Remake's Precise column: offer the fill None (the faces kept as filmed,
   * only the face mesh drawn), naming the environments whose engine cannot
   * draw it (`environmentsThatCannotFillNone`). Left out (a trend's editor):
   * not offered.
   */
  readonly fillNoneMissingIn?: readonly string[]
  /**
   * Admin → Video Remake's Precise column: offer the depth blur on a depth
   * fill, naming the environments whose engine cannot blur a depth fill
   * (`environmentsThatCannotBlurDepthFill`). Left out (a trend's editor): no
   * such control.
   */
  readonly depthFillBlurMissingIn?: readonly string[]
  /**
   * Admin → Video Remake's Precise column: offer the fill Solid (the faces
   * covered with one flat grey), naming the environments whose engine or
   * platform cannot take it yet (`fillSolidMissing`). Left out (a trend's
   * editor, the Motion column): not offered.
   */
  readonly fillSolidMissing?: PreciseValueMissing
  /**
   * Admin → Video Remake's Precise column: the blur strength's heavier bound
   * (`PRECISE_BLUR_STRENGTH_PCT_BOUNDS`, up to 20 %), and for a value, the
   * environments whose engine or platform cannot take it yet
   * (`environmentsThatCannotBlurTo`). Left out: a trend's bound, 0.1–5 %.
   */
  readonly heavyBlur?: {
    readonly bounds: readonly [number, number]
    readonly missingFor: (pct: number) => PreciseValueMissing | undefined
  }
  /**
   * Admin → Video Remake's Precise column: offer the mask model (which Video
   * Mask model finds the faces), with, for a model, the environments whose
   * engine or platform cannot take it yet (`maskModelMissing`). Left out (a
   * trend's editor, the Motion column, or the environments still loading):
   * not offered, unless one is set.
   */
  readonly maskModelMissingFor?: (model: VideoMaskProvider) => PreciseValueMissing | undefined
  /**
   * Admin → Video Remake's Precise column: offer the mask model chosen by the
   * run's person roles, with the environments whose engine or platform cannot
   * take it yet (`maskModelAutoMissing`). Left out: not offered, unless set.
   */
  readonly maskModelAutoMissing?: PreciseValueMissing
  /**
   * Admin → Video Remake's Precise column: offer the head cover's Wide choice
   * (a plain shape sized from the face over a head whose hair comes from a
   * photo), with the environments whose engine or platform cannot take it yet
   * (`headCoverMissing`). Left out (a trend's editor, the Motion column, or
   * the environments still loading): not offered, unless one is set.
   */
  readonly headCoverMissing?: PreciseValueMissing
  /** The source clip's length, when known: Full depth's original scene takes up to 27.5 s. */
  readonly clipSec?: number
  /** Each environment's engine, as reported (Full depth's scene names those that can't take it). */
  readonly envs?: readonly TrendEngineEnvironment[]
  /** A trend's editor: offer role outlines (Faces hidden only; Admin → Video Remake never does). */
  readonly offerRoleOutlines?: boolean
  /** Full depth's scenes offered (left out: every one the environments allow); Admin → Video Remake's Flex column narrows them. */
  readonly scenes?: readonly AdminTrendFullDepthScene[]
}

export function FaceMaskingEditor({
  value,
  onChange,
  autoHint,
  source = "faces",
  supportedTargets,
  bodyMissingIn,
  faceMeshMissingIn,
  depthColormapsMissingIn,
  depthModelSizesMissingIn,
  depthBlurMissingIn,
  faceMeshPartsMissingIn,
  faceMeshLayersMissing,
  faceMeshMinFaceHeightMissing,
  fillNoneMissingIn,
  depthFillBlurMissingIn,
  fillSolidMissing,
  heavyBlur,
  maskModelMissingFor,
  maskModelAutoMissing,
  headCoverMissing,
  clipSec,
  envs,
  offerRoleOutlines = false,
  scenes,
}: Props) {
  const depth = isDepthPreparation(source)
  const keepPeople = source === "keep-people"
  const mode = depth ? "always" : (value?.mode ?? "off")
  // A key set to undefined (a field emptied, "No margins" unticked) is removed, never kept as
  // `key: undefined`, so the draft holds only what is set.
  const set = (patch: Partial<AdminTrendFaceMasking>) => onChange(definedOnly({ ...(value ?? { mode: "off" }), ...patch }))
  // A zone with any margin set: its empty margins are 0. None set: the default margins.
  const zoneGiven = !!value?.zone && ZONE_SIDES.some((side) => typeof value.zone?.[side] === "number")
  const noMargins = value?.zone === null
  // The first margin typed into the default zone keeps the default's other margins, as shown.
  // Every margin emptied is the zone left out again (the default), with no `zone` key kept.
  const setZone = (side: keyof AdminTrendFaceMaskingZone, v: number | undefined) => {
    const zone: AdminTrendFaceMaskingZone = { ...(zoneGiven ? value?.zone : FACE_MASKING_DEFAULTS.zone), [side]: v }
    set({ zone: ZONE_SIDES.some((s) => typeof zone[s] === "number") ? zone : undefined })
  }
  const setMode = (m: AdminTrendFaceMaskingMode) => {
    // Off with nothing else set is the same as no setting: keep the draft as it was.
    if (m === "off" && (!value || Object.keys(definedOnly(value)).length === 1)) onChange(undefined)
    else set({ mode: m })
  }
  const hint = depth
    ? "Always: the clip is prepared once, approved and stored, and every run uses it."
    : mode === "auto" && autoHint
      ? autoHint
      : MODES.find((m) => m.value === mode)?.hint
  // A fill left out is the engine's default. The blur strength belongs to the blur fill only: hidden
  // otherwise, and then neither checked nor saved (`maskingUsesBlur`), so it never holds Save.
  const fill = value?.fill ?? FACE_MASKING_DEFAULTS.fill
  // A target left out is the engine's default (the head; Keep people's: the whole person), shown as such.
  const targets = keepPeople ? KEEP_TARGETS : TARGETS
  const target = value?.target ?? (keepPeople ? defaultTargetFor(source) : FACE_MASKING_DEFAULTS.target)
  const targetHint = targets.find((t) => t.value === target)?.hint
  // Only the whole person is ever greyed out: the head is every engine's, and the face is held at publish.
  // Admin → Video Remake names the environments that lack it (every one must have it there).
  const bodyUnsupported = bodyMissingIn ? bodyMissingIn.length > 0 : !!supportedTargets && !supportedTargets.includes("body")
  const missingIn = bodyMissingIn && bodyMissingIn.length > 0 ? `: ${bodyMissingIn.join(", ")}` : ""
  const word = keepPeople ? "person" : "face"
  // The face mesh: never Keep people's. A switch already on stays shown (and can be turned off) whatever
  // the engines say; one off is offered once the engine draws it.
  const meshOn = value?.faceMesh === true
  const meshUnsupported = faceMeshMissingIn ? faceMeshMissingIn.length > 0 : !someEngineDrawsFaceMesh(envs)
  const meshShown = mode !== "off" && !keepPeople && (meshOn || faceMeshMissingIn !== undefined || !meshUnsupported)
  // The fill None (Admin → Video Remake's Faces hidden): the face mesh is all it draws, so the mesh stays on with it.
  // Offered once every environment's engine draws it; one already chosen stays shown, to be set back.
  const fillNone = source === "faces" && fill === "none"
  const fillNoneShown = source === "faces" && (fillNoneMissingIn !== undefined || fill === "none")
  const fillNoneUnsupported = (fillNoneMissingIn?.length ?? 0) > 0
  // The fill Solid (the Precise column's Faces hidden): offered once every environment's engine draws it and its
  // platform takes it; one already chosen stays shown, to be set back.
  const fillSolid = source === "faces" && fill === "solid"
  const fillSolidShown = source === "faces" && (fillSolidMissing !== undefined || fill === "solid")
  const fillSolidLacking = lackingOf(fillSolidMissing)
  const fills = FILLS.filter((f) => (f.value !== "none" || fillNoneShown) && (f.value !== "solid" || fillSolidShown))
  // The blur strength's bound: the Precise column's heavier one, else a trend's. A value some environment cannot take
  // yet is named (the server refuses the save otherwise).
  const blurBounds = heavyBlur?.bounds ?? TREND_BLUR_STRENGTH_PCT_BOUNDS
  const blurPct = value?.blurStrengthPct
  const blurMissing = heavyBlur && typeof blurPct === "number" ? heavyBlur.missingFor(blurPct) : undefined
  const blurLacking = lackingOf(blurMissing)
  // The mask model (the Precise column's, once the environments are known): offered while masking is on; one already
  // chosen stays shown wherever it is (Off too, or the environments still loading), to be set back.
  const maskModel = value?.maskModel ?? DEFAULT_VIDEO_MASK_PROVIDER
  // Chosen by the run's person roles: the count is the choice (no model beside it).
  const autoCount = value?.maskModelAutoMinRoles
  const maskModelAuto = autoCount !== undefined
  const maskModelShown = !depth && (value?.maskModel !== undefined || maskModelAuto || (maskModelMissingFor !== undefined && mode !== "off"))
  const maskModelLackingOf = (model: VideoMaskProvider) => lackingOf(maskModelMissingFor?.(model))
  const maskModelAutoLacking = lackingOf(maskModelAutoMissing)
  // The head cover (the Precise column's): offered under Covers Head with Blur or Solid grey while masking is on; one
  // already chosen stays shown wherever it is (Off too), to be set back.
  const headCover = value?.headCover
  const headCoverShown = source === "faces" && (headCover !== undefined || (headCoverMissing !== undefined && mode !== "off" && headCoverApplies({ source, target, fill })))
  const headCoverLacking = lackingOf(headCoverMissing)
  const headCoverHint = HEAD_COVERS.find((c) => c.value === (headCover ?? HEAD_COVER_AS_FOUND))?.hint
  // Role outlines: a trend's, Faces hidden only. One already on stays shown (and can be turned off).
  const outlinesOn = value?.roleOutlines === true
  const outlinesUnsupported = !someEngineDrawsRoleOutlines(envs)
  const outlinesShown = offerRoleOutlines && mode !== "off" && source === "faces" && (outlinesOn || !outlinesUnsupported)
  // Depth colormap: wherever depth is drawn. Under role outlines a depth fill is fixed at grayscale.
  const colormapShown = mode !== "off" && depthColormapApplies({ source, fill })
  const colormapForced = outlinesOn && source === "faces" && fill === "depth"
  const defaultColormap = depthColormapDefaultFor(source)
  const colormap: VideoDepthColormap = colormapForced ? "grayscale" : (value?.depthColormap ?? defaultColormap)
  const drawnSomewhere = depthColormapsSomeEngineDraws(envs)
  const colormapOffered = (c: VideoDepthColormap) =>
    c === defaultColormap || (depthColormapsMissingIn ? depthColormapsMissingIn[c].length === 0 : drawnSomewhere.includes(c))
  const noColormapOffered = DEPTH_COLORMAPS.every((c) => c === defaultColormap || !colormapOffered(c))
  const colormapUnsupported = !colormapForced && !colormapOffered(colormap)
  const colormapLacking = depthColormapsMissingIn
    ? [...new Set(DEPTH_COLORMAPS.filter((c) => c !== defaultColormap).flatMap((c) => depthColormapsMissingIn[c]))]
    : []
  // Depth model: wherever depth is drawn, role outlines or not (they fix the colours, not the model).
  // An off-list stored value (not one the schema takes) reads as Large, as the server's normaliser reads it.
  const modelSize: VideoDepthModelSize = resolveVideoDepthModelSize(value?.depthModelSize)
  const modelSizesDrawnSomewhere = depthModelSizesSomeEngineDraws(envs)
  const modelSizeOffered = (s: VideoDepthModelSize) =>
    s === DEPTH_MODEL_SIZE_DEFAULT || (depthModelSizesMissingIn ? depthModelSizesMissingIn[s].length === 0 : modelSizesDrawnSomewhere.includes(s))
  const noModelSizeOffered = DEPTH_MODEL_SIZES.every((s) => s === DEPTH_MODEL_SIZE_DEFAULT || !modelSizeOffered(s))
  const modelSizeUnsupported = !modelSizeOffered(modelSize)
  const modelSizeLacking = depthModelSizesMissingIn
    ? [...new Set(DEPTH_MODEL_SIZES.filter((s) => s !== DEPTH_MODEL_SIZE_DEFAULT).flatMap((s) => depthModelSizesMissingIn[s]))]
    : []
  // The depth blur (Admin → Video Remake): Full depth's (the Motion column) and a Faces hidden depth fill's (the
  // Precise column), each its own engine declaration. One already set stays shown (and can be set back to 0) whatever the
  // engines say; 0 is off, saved as no key.
  const depthBlur = value?.depthBlur
  const depthBlurOn = typeof depthBlur === "number" && depthBlur > 0
  const blurKind = mode !== "off" ? depthBlurKindOf({ source, fill }) : null
  const blurMissingIn = blurKind === "full-depth" ? depthBlurMissingIn : blurKind === "depth-fill" ? depthFillBlurMissingIn : undefined
  const depthBlurShown = blurKind !== null && (blurMissingIn !== undefined || depthBlurOn)
  const depthBlurUnsupported = (blurMissingIn?.length ?? 0) > 0
  const blurred = blurKind === "depth-fill" ? "depth fill" : "depth map"
  // What the face mesh draws (Admin → Video Remake's Motion column), under its switch while it is on.
  const meshPartsShown = meshOn && !keepPeople && (faceMeshPartsMissingIn !== undefined || (value?.faceMeshParts ?? "full") !== "full" || value?.faceMeshLayers !== undefined)
  // Full depth's smallest face with mesh lines, under the switch while it is on. One already set stays shown (and can be
  // emptied) whatever the engines say; empty is the engine's default, saved as no key.
  const minFace = value?.faceMeshMinFaceHeightPct
  const minFaceSet = typeof minFace === "number"
  const minFaceShown = meshOn && source === "full-depth" && (faceMeshMinFaceHeightMissing !== undefined || minFaceSet)
  // Greyed out while an environment's engine cannot draw it OR its platform does not take it yet (each named apart).
  const minFaceEngineLacking = faceMeshMinFaceHeightMissing?.engine ?? []
  const minFacePlatformLacking = faceMeshMinFaceHeightMissing?.platform ?? []
  const minFaceUnsupported = minFaceEngineLacking.length > 0 || minFacePlatformLacking.length > 0
  const id = useId()
  const modeId = `${id}-mode`
  const fillId = `${id}-fill`
  const hintId = `${id}-hint`
  const targetId = `${id}-target`
  const targetHintId = `${id}-target-hint`
  const noMarginsId = `${id}-no-margins`
  const faceMeshId = `${id}-face-mesh`
  const outlinesId = `${id}-role-outlines`
  const colormapId = `${id}-depth-colormap`
  const modelSizeId = `${id}-depth-model-size`
  const maskModelId = `${id}-mask-model`
  const headCoverId = `${id}-head-cover`

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {!depth && (
        <div className="flex flex-col gap-1 text-sm">
          <label htmlFor={modeId} className="font-medium">
            Mode
          </label>
          <Select value={mode} onValueChange={(m) => setMode(m as AdminTrendFaceMaskingMode)}>
            <SelectTrigger id={modeId} className="h-9" aria-describedby={hint ? hintId : undefined}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODES.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        )}
        {mode !== "off" && !depth && (
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={fillId} className="font-medium">
              Fill
            </label>
            <Select
              value={fill}
              // None draws only the face mesh: choosing it turns the mesh on (the server refuses None without it).
              // A fill the wide head cover cannot go with (depth, none) sets the cover back to As found.
              onValueChange={(f) =>
                set({
                  ...(f === "none" ? { fill: "none", faceMesh: true } : { fill: f as AdminTrendFaceMaskingFill }),
                  ...(f !== "blur" && f !== "solid" ? { headCover: undefined } : {}),
                })
              }
            >
              <SelectTrigger id={fillId} className="h-9" aria-describedby={fillNone ? `${fillId}-hint` : fillSolid ? `${fillId}-solid-hint` : undefined}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fills.map((f) => {
                  const lacking = f.value === "none" ? (fillNoneUnsupported && !fillNone ? fillNoneMissingIn! : []) : f.value === "solid" && !fillSolid ? fillSolidLacking : []
                  return (
                    <SelectItem key={f.value} value={f.value} disabled={lacking.length > 0}>
                      {lacking.length > 0 ? `${f.label} (not supported yet: ${lacking.join(", ")})` : f.label}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
            {fillNone && (
              <span id={`${fillId}-hint`} className="text-xs text-muted-foreground">
                The faces are found as for the other fills but kept as filmed: only the face mesh is drawn on them.
              </span>
            )}
            {fillNone && fillNoneUnsupported && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {`The Cast Swap engine of ${fillNoneMissingIn!.join(", ")} cannot keep the faces as filmed with only the face mesh yet, and this setting is shared by every environment: choose Blur or Depth colors to save.`}
              </span>
            )}
            {fillSolid && (
              <span id={`${fillId}-solid-hint`} className="text-xs text-muted-foreground">
                The faces are covered with one flat grey: nothing of them is left for the video model to read.
              </span>
            )}
            {fillSolid && fillSolidLacking.length > 0 && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {`${preciseValueLackingSentence(fillSolidMissing!, "cannot cover the faces with a solid grey", "does not take it")}: choose another fill to save.`}
              </span>
            )}
          </div>
        )}
        {maskModelShown && (
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={maskModelId} className="font-medium">
              Mask model
            </label>
            <Select
              value={maskModelAuto ? MASK_MODEL_BY_ROLES : maskModel}
              // The default is no key: a setting without a model is saved exactly as before the choice existed. By person
              // roles is its count alone (3 to start, or the one already set), never beside a model.
              onValueChange={(v) =>
                set(
                  v === MASK_MODEL_BY_ROLES
                    ? { maskModel: undefined, maskModelAutoMinRoles: autoCount ?? MASK_MODEL_AUTO_MIN_ROLES.default }
                    : { maskModelAutoMinRoles: undefined, maskModel: v === DEFAULT_VIDEO_MASK_PROVIDER ? undefined : (v as VideoMaskProvider) },
                )
              }
            >
              <SelectTrigger id={maskModelId} className="h-9" aria-describedby={`${maskModelId}-hint`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIDEO_MASK_PROVIDERS.map((p) => {
                  const lacking = maskModelAuto || p !== maskModel ? maskModelLackingOf(p) : []
                  const label = `${VIDEO_MASK_PROVIDER_LABELS[p]}${p === DEFAULT_VIDEO_MASK_PROVIDER ? " (default)" : ""}`
                  return (
                    <SelectItem key={p} value={p} disabled={lacking.length > 0}>
                      {lacking.length > 0 ? `${label} (not supported yet: ${lacking.join(", ")})` : label}
                    </SelectItem>
                  )
                })}
                {(maskModelAutoMissing !== undefined || maskModelAuto) && (
                  <SelectItem value={MASK_MODEL_BY_ROLES} disabled={!maskModelAuto && maskModelAutoLacking.length > 0}>
                    {!maskModelAuto && maskModelAutoLacking.length > 0
                      ? `${MASK_MODEL_BY_ROLES_LABEL} (not supported yet: ${maskModelAutoLacking.join(", ")})`
                      : MASK_MODEL_BY_ROLES_LABEL}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            <span id={`${maskModelId}-hint`} className="text-xs text-muted-foreground">
              {`${VIDEO_MASK_PROVIDER_LABELS["sam-3"]} is the cheaper model: half the mask step's price, slower when many people are in the clip.`}
            </span>
            {!maskModelAuto && maskModel !== DEFAULT_VIDEO_MASK_PROVIDER && maskModelLackingOf(maskModel).length > 0 && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {`${preciseValueLackingSentence(maskModelMissingFor!(maskModel)!, `cannot mask with ${VIDEO_MASK_PROVIDER_LABELS[maskModel]}`, "does not take it")}: choose the default to save.`}
              </span>
            )}
            {maskModelAuto && maskModelAutoLacking.length > 0 && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {`${preciseValueLackingSentence(maskModelAutoMissing!, "cannot choose the mask model by person roles", "does not take it")}: choose one mask model to save.`}
              </span>
            )}
          </div>
        )}
        {maskModelShown && maskModelAuto && (
          <NumberField
            label="SAM 3.1 from this many person roles"
            help="Runs with fewer person roles use SAM 3."
            value={autoCount}
            placeholder={MASK_MODEL_AUTO_MIN_ROLES.default}
            bounds={[MASK_MODEL_AUTO_MIN_ROLES.min, MASK_MODEL_AUTO_MIN_ROLES.max]}
            step={1}
            // Emptied: the count to start (the field stays empty, its placeholder the count), never another choice.
            emptyValue={MASK_MODEL_AUTO_MIN_ROLES.default}
            onChange={(v) => set({ maskModelAutoMinRoles: v ?? MASK_MODEL_AUTO_MIN_ROLES.default })}
          />
        )}
        {headCoverShown && (
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={headCoverId} className="font-medium">
              Head cover
            </label>
            <Select
              value={headCover ?? HEAD_COVER_AS_FOUND}
              // As found is no key: a setting without it is saved exactly as before the choice existed.
              onValueChange={(v) => set({ headCover: v === "wide" ? "wide" : undefined })}
            >
              <SelectTrigger id={headCoverId} className="h-9" aria-describedby={`${headCoverId}-hint`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HEAD_COVERS.map((c) => {
                  const lacking = c.value === "wide" && headCover !== "wide" ? headCoverLacking : []
                  return (
                    <SelectItem key={c.value} value={c.value} disabled={lacking.length > 0}>
                      {lacking.length > 0 ? `${c.label} (not supported yet: ${lacking.join(", ")})` : c.label}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
            <span id={`${headCoverId}-hint`} className="text-xs text-muted-foreground">
              {headCoverHint}
            </span>
            {headCover === "wide" && headCoverLacking.length > 0 && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {`${preciseValueLackingSentence(headCoverMissing!, "cannot cover heads wide", "does not take it")}: choose As found to save.`}
              </span>
            )}
            {headCover === "wide" && !headCoverApplies({ source, target, fill }) && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                The wide head cover needs Covers Head and the fill Blur or Solid grey: choose As found to save.
              </span>
            )}
          </div>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}

      {colormapShown && (
        <div className="flex flex-col gap-1 text-sm sm:w-1/2 sm:pr-1.5">
          <label htmlFor={colormapId} className="font-medium">
            Depth colormap
          </label>
          <Select
            value={colormap}
            disabled={colormapForced || (noColormapOffered && colormap === defaultColormap)}
            // The default is no key: a setting without a colormap is saved exactly as before the choice existed.
            onValueChange={(c) => set({ depthColormap: c === defaultColormap ? undefined : (c as VideoDepthColormap) })}
          >
            <SelectTrigger id={colormapId} className="h-9" aria-describedby={`${colormapId}-hint`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DEPTH_COLORMAPS.map((c) => (
                <SelectItem key={c} value={c} disabled={!colormapOffered(c) && c !== colormap}>
                  {COLORMAP_LABELS[c]}
                  {c === defaultColormap ? " (default)" : !colormapOffered(c) ? " (not supported yet)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span id={`${colormapId}-hint`} className="text-xs text-muted-foreground">
            {colormapForced
              ? "Role outlines draw the depth fill in grayscale, so every outline colour reads: turn them off to choose another colormap."
              : `The colors the depth map is drawn in; the prompt describes the depth by them.${offerRoleOutlines ? " Make the face mask again after a change." : ""}`}
          </span>
          {!colormapForced && colormapUnsupported && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {depthColormapsMissingIn
                ? `The Cast Swap engine of ${depthColormapsMissingIn[colormap].join(", ")} cannot draw the depth in ${COLORMAP_LABELS[colormap]} yet, and this setting is shared by every environment: choose the default to save.`
                : `No environment's Cast Swap engine draws the depth in ${COLORMAP_LABELS[colormap]} yet: the engine is out of date.`}
            </span>
          )}
          {!colormapForced && !colormapUnsupported && noColormapOffered && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {depthColormapsMissingIn
                ? `The Cast Swap engine of ${colormapLacking.join(", ")} cannot draw other depth colormaps yet, and this setting is shared by every environment.`
                : "No environment's Cast Swap engine draws other depth colormaps yet: the engine is out of date."}
            </span>
          )}
        </div>
      )}

      {colormapShown && (
        <div className="flex flex-col gap-1 text-sm sm:w-1/2 sm:pr-1.5">
          <label htmlFor={modelSizeId} className="font-medium">
            Depth model
          </label>
          <Select
            value={modelSize}
            disabled={noModelSizeOffered && modelSize === DEPTH_MODEL_SIZE_DEFAULT}
            // Large (the default) is no key: a setting without a size is saved exactly as before the choice existed.
            onValueChange={(s) => set({ depthModelSize: s === DEPTH_MODEL_SIZE_DEFAULT ? undefined : (s as VideoDepthModelSize) })}
          >
            <SelectTrigger id={modelSizeId} className="h-9" aria-describedby={`${modelSizeId}-hint`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DEPTH_MODEL_SIZES.map((s) => (
                <SelectItem key={s} value={s} disabled={!modelSizeOffered(s) && s !== modelSize}>
                  {MODEL_SIZE_LABELS[s]}
                  {s === DEPTH_MODEL_SIZE_DEFAULT ? " (default)" : !modelSizeOffered(s) ? " (not supported yet)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span id={`${modelSizeId}-hint`} className="text-xs text-muted-foreground">
            {`The size of the model that draws the depth map: Large is the model every clip used until now; Small and Base are smaller models.${offerRoleOutlines ? " Make the face mask again after a change." : ""}`}
          </span>
          {modelSizeUnsupported && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {depthModelSizesMissingIn
                ? `The Cast Swap engine of ${depthModelSizesMissingIn[modelSize].join(", ")} cannot draw the depth with the ${MODEL_SIZE_LABELS[modelSize]} model yet, and this setting is shared by every environment: choose the default to save.`
                : `No environment's Cast Swap engine draws the depth with the ${MODEL_SIZE_LABELS[modelSize]} model yet: the engine is out of date.`}
            </span>
          )}
          {!modelSizeUnsupported && noModelSizeOffered && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {depthModelSizesMissingIn
                ? `The Cast Swap engine of ${modelSizeLacking.join(", ")} cannot draw the depth with other model sizes yet, and this setting is shared by every environment.`
                : "No environment's Cast Swap engine draws the depth with other model sizes yet: the engine is out of date."}
            </span>
          )}
        </div>
      )}

      {depthBlurShown && (
        <div className="flex flex-col gap-1 sm:w-1/2 sm:pr-1.5">
          <NumberField
            label="Depth blur"
            help={`Blurs the ${blurred} before its colours and the face mesh are drawn on it. 0 is off; the number is the blur's strength at 1080p (it scales with the clip's height), ${DEPTH_BLUR_BOUNDS.min}–${DEPTH_BLUR_BOUNDS.max}.`}
            value={depthBlur}
            placeholder={DEPTH_BLUR_BOUNDS.min}
            bounds={[DEPTH_BLUR_BOUNDS.min, DEPTH_BLUR_BOUNDS.max]}
            step={DEPTH_BLUR_BOUNDS.step}
            disabled={depthBlurUnsupported && !depthBlurOn}
            // 0 (or emptied) removes the key: a setting without the blur is saved exactly as before it existed.
            onChange={(v) => set({ depthBlur: v === undefined || v === 0 ? undefined : v })}
          />
          {depthBlurUnsupported && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {`The Cast Swap engine of ${blurMissingIn!.join(", ")} cannot blur the ${blurred} yet, and this setting is shared by every environment${depthBlurOn ? ": set it to 0 to save" : ""}.`}
            </span>
          )}
        </div>
      )}

      {source === "full-depth" && (
        <FullDepthSceneSelect value={value?.scene} clipSec={clipSec} envs={envs} only={scenes} onChange={(scene) => set({ scene })} />
      )}

      {meshShown && (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id={faceMeshId}
              checked={meshOn}
              // None draws only the face mesh: it cannot be turned off while None is the fill.
              disabled={(meshUnsupported && !meshOn) || (fillNone && meshOn)}
              aria-describedby={`${faceMeshId}-hint`}
              // Off removes the key (and what the mesh draws, and its smallest face): a setting without the mesh is saved
              // exactly as before it existed.
              onCheckedChange={(checked) =>
                set(
                  checked === true
                    ? { faceMesh: true }
                    : { faceMesh: undefined, faceMeshParts: undefined, faceMeshLayers: undefined, faceMeshMinFaceHeightPct: undefined },
                )
              }
            />
            <label htmlFor={faceMeshId} className="font-medium">
              Face mesh
            </label>
          </div>
          <span id={`${faceMeshId}-hint`} className="text-xs text-muted-foreground">
            Draws thin face lines (mesh, lips, eyes) on the {source === "full-depth" ? "faces in the depth clip" : fillNone ? "faces found, kept as filmed" : "masked heads"} so the
            video model keeps the mouth movements and the blinks (it costs a little more).
            {fillNone && meshOn ? " The fill None draws only the face mesh, so it stays on: choose Blur or Depth colors to turn it off." : ""}
          </span>
          {meshUnsupported && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {faceMeshMissingIn
                ? `The Cast Swap engine of ${faceMeshMissingIn.join(", ")} cannot draw the face mesh yet, and this setting is shared by every environment${meshOn ? ": turn it off to save" : ""}.`
                : "No environment's Cast Swap engine draws the face mesh yet: the engine is out of date."}
            </span>
          )}
          {meshPartsShown && (
            <FaceMeshLinesChoice value={value} set={set} faceMeshPartsMissingIn={faceMeshPartsMissingIn} faceMeshLayersMissing={faceMeshLayersMissing} />
          )}
          {minFaceShown && (
            <div className="flex flex-col gap-1 sm:w-1/2 sm:pr-1.5">
              <NumberField
                label="Smallest face with mesh lines"
                help={`% of the frame's height; faces smaller than this, or centred in the outer 10 % at the left and right, get no lines; 0 = no size minimum (the side margins still apply)${offerRoleOutlines ? ". Make the face mask again after a change." : ""}`}
                value={minFace}
                placeholder={FACE_MESH_MIN_FACE_HEIGHT_DEFAULT_PCT}
                bounds={FACE_MASKING_BOUNDS.faceHeightPct}
                step={1}
                disabled={minFaceUnsupported && !minFaceSet}
                // Emptied removes the key: the engine's default, saved exactly as before the choice existed.
                onChange={(v) => set({ faceMeshMinFaceHeightPct: v })}
              />
              {minFaceEngineLacking.length > 0 && (
                <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {offerRoleOutlines
                    ? `The Cast Swap engine of ${minFaceEngineLacking.join(", ")} cannot set the smallest face with mesh lines yet${minFaceSet ? ": a face mask made there is refused while it is set" : ""}.`
                    : `The Cast Swap engine of ${minFaceEngineLacking.join(", ")} cannot set the smallest face with mesh lines yet, and this setting is shared by every environment${minFaceSet ? ": empty it to save" : ""}.`}
                </span>
              )}
              {/* The platform (the app itself): the database is shared, and an older one refuses what carries the field. */}
              {minFacePlatformLacking.length > 0 && (
                <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {`The platform in ${minFacePlatformLacking.join(", ")} does not take the smallest face with mesh lines yet, and ${offerRoleOutlines ? "trends are" : "this setting is"} shared by every environment${minFaceSet ? ": empty it to save" : ""}.`}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {outlinesShown && (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id={outlinesId}
              checked={outlinesOn}
              disabled={outlinesUnsupported && !outlinesOn}
              aria-describedby={`${outlinesId}-hint`}
              // Off removes the key: a setting without outlines is saved exactly as before they existed.
              onCheckedChange={(checked) => set({ roleOutlines: checked === true ? true : undefined })}
            />
            <label htmlFor={outlinesId} className="font-medium">
              Role outlines
            </label>
          </div>
          <span id={`${outlinesId}-hint`} className="text-xs text-muted-foreground">
            Draws a coloured outline around each masked person, one colour per person slot ({ROLE_OUTLINE_PALETTE.map((c) => c.name).join(", ")}, in
            slot order), so the video model knows who is who after every cut. Each person&apos;s boxes on the face mask
            say whose outline a region gets, required people included. A depth fill is then drawn in gray. Make the face mask
            again after turning it on or moving a box.
          </span>
          {outlinesUnsupported && (
            <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
              No environment&apos;s Cast Swap engine draws role outlines yet: the engine is out of date.
            </span>
          )}
        </div>
      )}

      {mode !== "off" && source !== "full-depth" && (
        <>
          <div className="flex flex-col gap-1 text-sm sm:w-1/2 sm:pr-1.5">
            <label htmlFor={targetId} className="font-medium">
              {keepPeople ? "Keeps" : "Covers"}
            </label>
            {/* Another target than Head sets the wide head cover back to As found (it covers heads). */}
            <Select value={target} onValueChange={(t) => set({ target: t as AdminTrendFaceMaskingTarget, ...(t !== "head" ? { headCover: undefined } : {}) })}>
              <SelectTrigger id={targetId} className="h-9" aria-describedby={targetHint ? targetHintId : undefined}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {targets.map((t) => (
                  <SelectItem key={t.value} value={t.value} disabled={t.value === "body" && bodyUnsupported && target !== "body"}>
                    {t.value === "body" && bodyUnsupported && target !== "body" && !keepPeople ? `${t.label} (not supported yet${missingIn})` : t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {targetHint && (
              <span id={targetHintId} className="text-xs text-muted-foreground">
                {targetHint}
              </span>
            )}
            {bodyUnsupported && (keepPeople || target === "body") && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {keepPeople
                  ? "No environment's Cast Swap engine keeps whole people yet: the engine is out of date."
                  : bodyMissingIn
                    ? `The Cast Swap engine of ${bodyMissingIn.join(", ")} cannot hide whole people yet, and this setting is shared by every environment: choose Head or Face.`
                    : "No environment's Cast Swap engine hides whole people yet: the engine is out of date."}
              </span>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField
              label={`Smallest ${word} height (%)`}
              help={keepPeople ? "Only people at least this tall are kept as filmed." : fillNone ? "Only faces at least this tall get the face mesh." : "Only faces at least this tall are covered."}
              value={value?.minFaceHeightPct}
              placeholder={FACE_MASKING_DEFAULTS.minFaceHeightPct}
              bounds={FACE_MASKING_BOUNDS.faceHeightPct}
              step={1}
              onChange={(v) => set({ minFaceHeightPct: v })}
            />
            <NumberField
              label={`Largest ${word} height (%)`}
              help="0 = no limit."
              value={value?.maxFaceHeightPct}
              placeholder={FACE_MASKING_DEFAULTS.maxFaceHeightPct}
              bounds={FACE_MASKING_BOUNDS.faceHeightPct}
              step={1}
              onChange={(v) => set({ maxFaceHeightPct: v })}
            />
            {!keepPeople && maskingUsesBlur({ fill }) && (
              <div className="flex flex-col gap-1">
                <NumberField
                  label="Blur strength (%)"
                  help="Of the frame's width, for the blur fill."
                  value={value?.blurStrengthPct}
                  placeholder={FACE_MASKING_DEFAULTS.blurStrengthPct}
                  bounds={blurBounds}
                  step={0.1}
                  onChange={(v) => set({ blurStrengthPct: v })}
                />
                {blurMissing && blurLacking.length > 0 && (
                  <span role="status" className="text-xs text-amber-700 dark:text-amber-400">
                    {`${preciseValueLackingSentence(blurMissing, `cannot blur faces by ${blurPct} %`, `does not take a blur above ${TREND_BLUR_STRENGTH_PCT_BOUNDS[1]} %`)}: lower the blur strength to save.`}
                  </span>
                )}
              </div>
            )}
            <NumberField
              label="Detection threshold"
              help={keepPeople ? "Lower finds more people." : "Lower finds more faces."}
              value={value?.threshold}
              placeholder={FACE_MASKING_DEFAULTS.threshold}
              bounds={FACE_MASKING_BOUNDS.threshold}
              step={0.05}
              onChange={(v) => set({ threshold: v })}
            />
          </div>
          <fieldset className="flex flex-col gap-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Margins (%)</legend>
            <p className="text-xs text-muted-foreground">
              {keepPeople
                ? `A person centred inside a margin becomes depth with the rest. Left empty: ${FACE_MASKING_DEFAULTS.zone.leftPct} % at the left and right (the default), so people at the edges of the frame are not kept.`
                : `A face centred inside a margin is left as it is. Left empty: ${FACE_MASKING_DEFAULTS.zone.leftPct} % at the left and right (the default), so people at the edges of the frame ${fillNone ? "do not get the face mesh" : "are not covered"}.`}
            </p>
            <div className="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox
                id={noMarginsId}
                checked={noMargins}
                onCheckedChange={(checked) => set({ zone: checked === true ? null : undefined })}
              />
              <label htmlFor={noMarginsId}>
                {keepPeople
                  ? "No margins: keep people anywhere in the frame"
                  : fillNone
                    ? "No margins: draw the face mesh on faces anywhere in the frame"
                    : "No margins: cover faces anywhere in the frame"}
              </label>
            </div>
            {!noMargins && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {ZONE_SIDES.map((side) => (
                  <NumberField
                    key={side}
                    label={ZONE_LABELS[side]}
                    value={value?.zone?.[side]}
                    placeholder={zoneGiven ? FACE_MASKING_DEFAULTS.zonePct : FACE_MASKING_DEFAULTS.zone[side]}
                    bounds={FACE_MASKING_BOUNDS.zonePct}
                    step={1}
                    onChange={(v) => setZone(side, v)}
                  />
                ))}
              </div>
            )}
          </fieldset>
        </>
      )}
    </div>
  )
}

/** The setting without its undefined keys (`zone: null`, "no margins", is kept). */
function definedOnly(m: AdminTrendFaceMasking): AdminTrendFaceMasking {
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) as AdminTrendFaceMasking
}

interface NumberFieldProps {
  readonly label: string
  readonly help?: string
  readonly value: number | undefined
  readonly placeholder: number
  readonly bounds: readonly [number, number]
  readonly step: number
  readonly disabled?: boolean
  /**
   * Given: emptying the field sets this value instead of none (a value that must stay set); the field stays empty,
   * its placeholder showing it, until another is typed.
   */
  readonly emptyValue?: number
  readonly onChange: (v: number | undefined) => void
}

/** Empty = the engine's default (never NaN), or `emptyValue` when given. */
function NumberField({ label, help, value, placeholder, bounds: [min, max], step, disabled, emptyValue, onChange }: NumberFieldProps) {
  const invalid = value !== undefined && !(value >= min && value <= max)
  const id = useId()
  // Emptied to `emptyValue`: shown empty while the value is still it.
  const [emptied, setEmptied] = useState(false)
  const shown = emptyValue !== undefined && emptied && value === emptyValue ? "" : (value ?? "")
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <Input
        id={id}
        aria-describedby={help ? `${id}-help` : undefined}
        type="number"
        inputMode="decimal"
        className="h-9"
        min={min}
        max={max}
        step={step}
        value={shown}
        placeholder={String(placeholder)}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(e) => {
          const raw = e.target.value
          const n = raw === "" ? undefined : Number(raw)
          setEmptied(raw === "")
          onChange(n === undefined || Number.isNaN(n) ? emptyValue : n)
        }}
      />
      {help && (
        <span id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </span>
      )}
    </div>
  )
}
