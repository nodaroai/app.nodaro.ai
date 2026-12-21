// The new source clip's range and crop, as plain data: what the intake opens
// on, whether the admin changed anything, and the cut the platform makes of it
// (`POST /v1/media/process`). Pure; the screens are SourceIntake / ClipEditStep.

import type { MediaProcessParams } from "@/lib/api"
import type { MediaEditorParts, RatioId, Rect, Size } from "virtual:media-editor"

/** The selected model's allowed source length, checked again on draft save. */
export interface SourceLimits { readonly min: number; readonly max: number }
export const WAVE_SECONDS = { min: 2, max: 45 } as const
export const SOURCE_SECONDS = { min: 4, max: 30 } as const

/**
 * The longest cut asked for: the platform's re-encode comes out a few ms
 * longer than asked, so allow one tenth for it at the model limit.
 */
const cutMax = (limits: SourceLimits) => limits.max - 0.1
export const CUT_MAX_SEC = cutMax(SOURCE_SECONDS)

/** The shapes a source can be cropped to; Original keeps the whole frame. */
export const SOURCE_RATIOS = ["original", "9:16", "16:9", "1:1", "4:3", "3:4"] as const satisfies readonly RatioId[]
export type SourceRatio = (typeof SOURCE_RATIOS)[number]

export const isSourceRatio = (id: RatioId): id is SourceRatio => (SOURCE_RATIOS as readonly string[]).includes(id)

/** A range of the clip in seconds, and its crop in natural pixels (null: the whole frame). */
export interface SourceEdit {
  readonly startSec: number
  readonly endSec: number
  readonly ratio: SourceRatio
  readonly crop: Rect | null
}

/** A whole number of tenths: the strip's step, and what is sent. */
export const tenth = (n: number): number => Math.round(n * 10) / 10

/** What a clip opens on: the whole clip, or the longest allowed range; no crop. */
export function initialEdit(sec: number, limits: SourceLimits = SOURCE_SECONDS): SourceEdit {
  return { startSec: 0, endSec: tenth(Math.min(sec, limits.max)), ratio: "original", crop: null }
}

/** True when the edit keeps the whole clip uncropped. */
export function isNoEdit(edit: SourceEdit, sec: number): boolean {
  return edit.crop === null && edit.startSec <= 0.05 && edit.endSec >= sec - 0.05
}

/** True when the range is a length the store takes. */
export function rangeFits(edit: SourceEdit, limits: SourceLimits = SOURCE_SECONDS): boolean {
  const len = edit.endSec - edit.startSec
  return len >= limits.min - 0.05 && len <= limits.max + 0.05
}

/**
 * A crop the encoder takes: whole, even pixels inside the frame. Null for no
 * crop, or one that is the whole frame.
 */
export function evenCrop(crop: Rect | null, natural: Size): Rect | null {
  if (crop === null) return null
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2)
  const width = Math.min(even(crop.width), even(natural.width))
  const height = Math.min(even(crop.height), even(natural.height))
  const x = Math.min(Math.max(0, Math.round(crop.x)), natural.width - width)
  const y = Math.min(Math.max(0, Math.round(crop.y)), natural.height - height)
  if (x === 0 && y === 0 && width >= even(natural.width) && height >= even(natural.height)) return null
  return { x, y, width, height }
}

/** The crop a shape starts on: the largest centred box of it, or none for Original. */
export function cropFor(ratio: SourceRatio, natural: Size, fullRect: MediaEditorParts["fullRect"]): Rect | null {
  return ratio === "original" ? null : evenCrop(fullRect(natural, ratio), natural)
}

/**
 * The cut to ask the platform for, or null when the clip is stored as it is
 * (the whole clip, uncropped, and no longer than the store takes). The range
 * is sent whenever it is not the whole clip or the clip runs past the cap, so
 * the cut never comes out over the cap.
 */
export function cutRequest(sourceUrl: string, edit: SourceEdit, sec: number, limits: SourceLimits = SOURCE_SECONDS): MediaProcessParams | null {
  const whole = edit.startSec <= 0.05 && edit.endSec >= sec - 0.05
  if (edit.crop === null && whole && sec <= limits.max) return null
  const trimmed = !whole || sec > cutMax(limits)
  const startSec = tenth(edit.startSec)
  const endSec = tenth(Math.min(edit.endSec, startSec + cutMax(limits)))
  return {
    sourceUrl,
    type: "video",
    ...(trimmed ? { trim: { startTime: startSec, endTime: endSec } } : {}),
    ...(edit.crop ? { crop: { ...edit.crop } } : {}),
  }
}
