"use client"

import { useCallback, useState } from "react"
import { LoopingClip, MIN_CLIP_SLOT, clipWidthFor, usePrefersReducedMotion } from "./clip-motion"
import { cdnVideoUrl } from "./media-url"

/** The addresses of one clip that failed, kept with the clip they belong to. */
interface FailedClip {
  readonly src: string
  readonly addresses: readonly string[]
}

/**
 * A deployment's own clip (`clipUrl` beside its own picture,
 * icons/own-pictures.ts), played over that picture the way the platform's
 * camera-motion tiles play theirs: looping, muted, inline, and only while its
 * box is on screen (`near`), at a size where motion reads (MIN_CLIP_SLOT), and
 * never under reduced motion. It stays invisible until it actually plays, so
 * the picture under it shows until then. On the media CDN it first asks for a
 * small re-encode at the box's width (`cdnVideoUrl`); when that fails (a format
 * the transform does not take) it plays the clip as the deployment gave it.
 * A clip that fails both ways is dropped and the picture stays — tried again
 * when the box comes back on screen. The caller draws the picture and puts this
 * over it, in the same positioned box.
 */
export function OwnClip({
  src,
  near,
  slot,
  objectPosition,
}: {
  /** The clip's address, as the deployment gave it (an https address on its media host). */
  readonly src: string
  /** Whether the box is on screen (`useNearViewport`). */
  readonly near: boolean
  /** The box's CSS width (`useBoxWidth`). */
  readonly slot: number
  /** Where the picture under it is cropped (CSS object-position), when not centred. */
  readonly objectPosition?: string
}) {
  const reducedMotion = usePrefersReducedMotion()
  // Kept with the clip they belong to, so another clip in the same box is tried afresh.
  const [failed, setFailed] = useState<FailedClip | undefined>(undefined)
  // A failed clip is tried again when its box comes back on screen: the
  // failures are forgotten on leaving.
  const [wasNear, setWasNear] = useState(near)
  if (wasNear !== near) {
    setWasNear(near)
    if (!near && failed !== undefined) setFailed(undefined)
  }
  const derivative = cdnVideoUrl(src, { mode: "video", width: clipWidthFor(slot) })
  const tried = failed?.src === src ? failed.addresses : []
  const clipSrc = [derivative, src].find((address) => !tried.includes(address))
  const fail = useCallback(() => {
    if (clipSrc === undefined) return
    setFailed((prev) => ({ src, addresses: [...(prev?.src === src ? prev.addresses : []), clipSrc] }))
  }, [src, clipSrc])
  if (!near || slot < MIN_CLIP_SLOT || reducedMotion || clipSrc === undefined) return null
  return <LoopingClip key={clipSrc} src={clipSrc} onFail={fail} revealOnPlay objectPosition={objectPosition} />
}
