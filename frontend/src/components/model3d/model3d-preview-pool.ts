/**
 * The cap on live 3D previews (decided 2026-12-27). Each preview holds one
 * WebGL context, and a browser gives a page only a handful before it drops the
 * oldest without asking. So at most `MODEL3D_MAX_LIVE_PREVIEWS` previews are
 * live at once, and a preview takes its slot BEFORE it downloads anything, so
 * no more than that many downloads run at once either.
 *
 * When every slot is taken, a preview that is out of view is let go first.
 * When all of them are in view, a preview that would start by itself does not
 * start (it shows "Load preview"); only one the person pressed for takes the
 * place of the one live the longest. A preview that is let go stops its
 * download, frees its context and shows "Load preview" again.
 */
export const MODEL3D_MAX_LIVE_PREVIEWS = 4

export interface PreviewSlotHolder {
  /** Let the preview go: stop its download, free its context and return to the file card. */
  release(): void
  /** Whether the preview is in view right now. */
  isVisible(): boolean
}

const live: PreviewSlotHolder[] = []

/**
 * Take a slot for a preview that is about to load. Returns how to give it
 * back, or nothing when every slot is held by a preview in view and this one
 * was not asked for (`byPress`).
 */
export function claimPreviewSlot(holder: PreviewSlotHolder, byPress: boolean): (() => void) | null {
  while (live.length >= MODEL3D_MAX_LIVE_PREVIEWS) {
    const evicted = live.find((other) => !other.isVisible()) ?? (byPress ? live[0]! : undefined)
    if (!evicted) return null
    live.splice(live.indexOf(evicted), 1)
    evicted.release()
  }
  live.push(holder)
  return () => {
    const at = live.indexOf(holder)
    if (at >= 0) live.splice(at, 1)
  }
}

/** How many previews are live. */
export function livePreviewCount(): number {
  return live.length
}
