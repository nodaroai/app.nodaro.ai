"use client"

import { memo, useCallback, useRef, useState, type ReactNode } from "react"
import { cn } from "../lib/cn"
import { optimizedImageUrl } from "../prompt-editor/lib/image"
import { LoopingClip, MIN_CLIP_SLOT, clipWidthFor, useBoxWidth, useNearViewport, usePrefersReducedMotion } from "./clip-motion"
import { cdnVideoUrl, isVideoPreview } from "./media-url"
import { OwnClip } from "./own-clip"
import { getLookPreviewClipUrl, getLookPreviewLargeUrl, useLookPreviewUrl } from "./registry"
import { useEffectiveLookPreviewStyle } from "./preview-style"

interface LookArtProps {
  /** The picker (node type) whose preview set to read, e.g. "style", "framing". */
  readonly pickerKey: string
  /** The catalog option id. */
  readonly id: string
  /** Sizing / aspect classes for the picture — usually the fallback's own. */
  readonly className?: string
  /**
   * Smallest width the CDN is asked for. Every larger step of the shared
   * ladder is offered too, and the browser picks by the picture's real
   * on-screen size.
   */
  readonly width?: number
  /** What to show without a registered render, or when it fails to load. */
  readonly fallback: ReactNode
}

/**
 * ONE width ladder for every call site: each render is transformed at most at
 * these four widths, so the CDN cache is shared across the picker tile, the app
 * card and the canvas node instead of fragmenting over per-site multiples (a
 * transform's first request can take seconds).
 */
const WIDTH_LADDER = [240, 480, 960, 1920] as const
/**
 * A deployment's own picture comes in two files (icons/own-pictures.ts): the
 * picture serves the ladder's small rungs, up to this width, and its enlarged
 * version — when it gave one — the large rungs, where the box is big (the
 * canvas node, a large picker tile).
 */
const PICTURE_MAX_RUNG = 480

function candidateWidths(min: number): number[] {
  const fit = WIDTH_LADDER.filter((w) => w >= min)
  return fit.length > 0 ? [...fit] : [WIDTH_LADDER[WIDTH_LADDER.length - 1]]
}

// A soft ground while a render loads (or a transform is still generating), so
// the box never reads as empty.
const LOADING_GROUND = "bg-black/[.04] dark:bg-white/[.06]"

// `width: 0; min-width: 100%` (the canvas nodes' idiom): the picture fills the
// width its box has but never widens it — a large source must not grow a
// compact canvas node to its own size.
const FILL_NOT_GROW = { width: 0, minWidth: "100%" } as const

/**
 * The ONE way a look option is pictured. The picker tile, the canvas node, the
 * published-app input card and the connected-sources list all render this with
 * the same picker key, so the picture a user picks is the picture they see
 * everywhere. Shows the registered render (resized by the CDN) or, without
 * one, the drawn fallback preview.
 *
 * Sharp at any size: the picture measures its own box and tells the browser
 * (`sizes`), which then fetches the smallest `srcset` candidate that covers the
 * box at the screen's pixel density. A clip render (camera motion) loops a
 * small silent encode over its still frame for as long as the tile is on
 * screen — in the picker grid and on the canvas alike; the still stays
 * underneath so the box is never blank while the clip loads, and remains if
 * the clip fails or the OS asks for reduced motion.
 *
 * A deployment's own picture that came with a clip of its own (icons/
 * own-pictures.ts `clipUrl`) plays it over the picture by the same rules
 * (own-clip.tsx), at every size, the large ones included; one without a clip
 * is drawn exactly as a still render is.
 *
 * Under an "illustration" scope (LookPreviewStyleProvider) the drawn fallback
 * shows instead — unless there is none (`fallback={null}`), then the render
 * stays: a picker with nothing to draw never goes blank.
 */
export const LookArt = memo(function LookArt({ pickerKey, id, className, width = 240, fallback }: LookArtProps) {
  const registeredUrl = useLookPreviewUrl(pickerKey, id)
  // Read after the hook above, which re-renders this when it arrives.
  const largeUrl = getLookPreviewLargeUrl(pickerKey, id)
  const ownClipUrl = getLookPreviewClipUrl(pickerKey, id)
  const illustrated = useEffectiveLookPreviewStyle(pickerKey) === "illustration" && fallback !== null && fallback !== undefined
  const url = illustrated ? undefined : registeredUrl
  // Keyed by URL, so moving to another option retries instead of sticking to the fallback.
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined)
  // A clip whose encode failed keeps its still (keyed the same way).
  const [failedClipUrl, setFailedClipUrl] = useState<string | undefined>(undefined)
  const imgRef = useRef<HTMLImageElement>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const video = url !== undefined && isVideoPreview(url)
  // A deployment's own clip, over its own picture (never over a drawn fallback).
  const ownClip = url !== undefined && !video ? ownClipUrl : undefined
  const boxed = video || ownClip !== undefined
  const slot = useBoxWidth(boxed ? boxRef : imgRef, [url, failedUrl, video, ownClip], Math.round(width / 2))
  const nearViewport = useNearViewport(boxRef, [url, failedUrl, video, ownClip])
  const reducedMotion = usePrefersReducedMotion()
  // A failed clip is retried when its tile comes back on screen (a transform's
  // first request can time out): the failure is forgotten on leaving.
  const [wasNear, setWasNear] = useState(nearViewport)
  if (wasNear !== nearViewport) {
    setWasNear(nearViewport)
    if (!nearViewport && failedClipUrl !== undefined) setFailedClipUrl(undefined)
  }
  const clipSrc = video ? cdnVideoUrl(url, { mode: "video", width: clipWidthFor(slot) }) : undefined
  const failClip = useCallback(() => setFailedClipUrl(url), [url])

  if (!url || url === failedUrl) return <>{fallback}</>
  const widths = candidateWidths(width)

  if (!video) {
    const at = (w: number): string => optimizedImageUrl(largeUrl !== undefined && w > PICTURE_MAX_RUNG ? largeUrl : url, { width: w })
    if (ownClip !== undefined) {
      return (
        <span
          ref={boxRef}
          aria-hidden="true"
          className={cn("relative block overflow-hidden rounded-lg", LOADING_GROUND, className)}
          style={FILL_NOT_GROW}
        >
          <img
            src={at(widths[0])}
            srcSet={widths.map((w) => `${at(w)} ${w}w`).join(", ")}
            sizes={`${slot}px`}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailedUrl(url)}
            className="absolute inset-0 size-full object-cover"
          />
          <OwnClip src={ownClip} near={nearViewport} slot={slot} />
        </span>
      )
    }
    return (
      <img
        ref={imgRef}
        src={at(widths[0])}
        srcSet={widths.map((w) => `${at(w)} ${w}w`).join(", ")}
        sizes={`${slot}px`}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailedUrl(url)}
        className={cn("block rounded-lg object-cover", LOADING_GROUND, className)}
        style={FILL_NOT_GROW}
      />
    )
  }

  return (
    <span
      ref={boxRef}
      aria-hidden="true"
      className={cn("relative block overflow-hidden rounded-lg", LOADING_GROUND, className)}
      style={FILL_NOT_GROW}
    >
      <img
        src={cdnVideoUrl(url, { mode: "frame", width: widths[0] })}
        srcSet={widths.map((w) => `${cdnVideoUrl(url, { mode: "frame", width: w })} ${w}w`).join(", ")}
        sizes={`${slot}px`}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailedUrl(url)}
        className="absolute inset-0 size-full object-cover"
      />
      {nearViewport && slot >= MIN_CLIP_SLOT && url !== failedClipUrl && !reducedMotion && clipSrc !== undefined && (
        <LoopingClip key={clipSrc} src={clipSrc} onFail={failClip} />
      )}
    </span>
  )
})
