"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react"

/**
 * What every looping preview clip shares: the platform's clip renders (the
 * camera motions LookArt draws) and a deployment's own clips over its own
 * pictures (own-clip.tsx). One set of rules, so both start, stop and give way
 * to reduced motion alike.
 */

const CLIP_WIDTHS = [420, 640, 960] as const

/**
 * Below this on-screen width a clip shows its still only: the icon slots of a
 * published app's input card (16px dropdown items, the 20px trigger) would
 * otherwise each stream and decode a 420px encode for a picture too small to
 * read motion in. Grid tiles, the canvas node, the connected-sources list and
 * the 56px app button are all wider.
 */
export const MIN_CLIP_SLOT = 48

/** The clip encode width for a box: the smallest that covers it at the screen's pixel density. */
export function clipWidthFor(slot: number): number {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1
  return CLIP_WIDTHS.find((w) => w >= slot * dpr) ?? CLIP_WIDTHS[CLIP_WIDTHS.length - 1]
}

/** Measures an element's CSS width (`initial` until laid out). */
export function useBoxWidth(ref: RefObject<HTMLElement | null>, deps: ReadonlyArray<unknown>, initial: number): number {
  const [slot, setSlot] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver((entries) => {
      const measured = Math.ceil(entries[0]?.contentRect.width ?? 0)
      if (measured > 0) setSlot(measured)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, deps)
  return slot
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

function subscribeReducedMotion(listener: () => void): () => void {
  const mql = typeof window !== "undefined" ? window.matchMedia?.(REDUCED_MOTION) : undefined
  if (!mql?.addEventListener) return () => {}
  mql.addEventListener("change", listener)
  return () => mql.removeEventListener("change", listener)
}

function readReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_MOTION)?.matches === true
}

/** The OS "reduce motion" setting, live: a clip stops looping the moment it is turned on. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false)
}

/**
 * Whether the element is on screen. A clip is mounted only while this is
 * true — the same rule as the marketplace's PreviewVideo — so a grid of 64
 * camera motions decodes the dozen tiles in view, not all 64, and a tile
 * scrolled away stops streaming. Every LookArt surface sits inside its own
 * scroller (config panel, fullscreen picker, React Flow's clipped canvas), so
 * the 200px lead is asked for through `scrollMargin` (nested scrollers) as
 * well as `rootMargin` (the viewport); browsers without the former simply
 * start at the edge. Without an IntersectionObserver (jsdom) everything
 * counts as on screen.
 */
export function useNearViewport(ref: RefObject<HTMLElement | null>, deps: ReadonlyArray<unknown>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined")
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === "undefined") {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      // The LAST entry is the current state: one callback can carry both a
      // leave and an enter from a fast scroll.
      (entries) => setNear(entries[entries.length - 1]?.isIntersecting ?? false),
      { rootMargin: "200px", scrollMargin: "200px" } as IntersectionObserverInit,
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, deps)
  return near
}

const CLIP_CLASS = "absolute inset-0 size-full object-cover"

/**
 * The looping clip. Playback is started from an effect rather than the
 * `autoPlay` attribute so a refusal (iOS Low Power Mode refuses even muted
 * autoplay, and draws a start button over the element) is caught and reported
 * — the caller then shows the still alone. On unmount the media resource is
 * released explicitly (pause, drop src, load), as PreviewVideo does; a
 * removed <video> otherwise keeps its decoder and any in-flight download
 * until garbage collection.
 *
 * `revealOnPlay` keeps it invisible until it actually plays, so the picture
 * under it shows until then (a deployment's own clip, own-clip.tsx);
 * `objectPosition` crops it where the picture under it is cropped.
 */
export function LoopingClip({
  src,
  onFail,
  revealOnPlay = false,
  objectPosition,
}: {
  readonly src: string
  readonly onFail: () => void
  readonly revealOnPlay?: boolean
  readonly objectPosition?: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const onFailRef = useRef(onFail)
  onFailRef.current = onFail
  const [playing, setPlaying] = useState(false)
  // Mount-only: the caller keys this element by `src`, so a new clip is a new
  // element and the release below always runs on the OLD one (an effect that
  // re-ran on a src change would strip the attribute React just set).
  useEffect(() => {
    const v = ref.current
    if (!v) return
    let cancelled = false
    // StrictMode (dev) runs setup → cleanup → setup on the same element, and
    // the cleanup below drops the src; put it back if it is gone (React will
    // not, since the prop never changed). Conditional, so production never
    // restarts a load it already began.
    if (!v.hasAttribute("src")) v.src = src
    v.muted = true
    v.play()?.catch?.(() => {
      if (!cancelled) onFailRef.current()
    })
    return () => {
      cancelled = true
      v.pause()
      v.removeAttribute("src")
      v.load()
    }
  }, [])
  return (
    <video
      ref={ref}
      src={src}
      muted
      loop
      playsInline
      preload="auto"
      onError={onFail}
      onPlaying={revealOnPlay ? () => setPlaying(true) : undefined}
      className={revealOnPlay && !playing ? `${CLIP_CLASS} opacity-0` : CLIP_CLASS}
      style={objectPosition === undefined ? undefined : { objectPosition }}
    />
  )
}
