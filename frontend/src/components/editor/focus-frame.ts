/**
 * Where a focused node lands when the canvas zooms to it (a node selected,
 * the zoom toggle, Alt+Arrow): the zoom, and the canvas point to centre on.
 *
 * On a desktop and an upright phone it is what it always was: the node fills
 * 60 % of the window, and on the phone editor the centre is moved by 15 % of
 * the window's height.
 *
 * A phone held sideways (the phone editor in a window wider than tall,
 * decided 2026-11-30) has 360–430 px of height, most of it taken by the phone
 * toolbar row at the top and the config sheet's peek at the bottom (15vh).
 * There the node is fitted into the band between the two and centred in it,
 * so it is never under the sheet.
 */

/** The phone toolbar row's bottom edge inside the canvas pane (`top-2`, a 36 px row, its padding and a gap). */
export const PHONE_TOOLBAR_CLEARANCE = 64
/** The config sheet's peek on the phone editor: `max-h-[15vh]`. */
const SHEET_PEEK_SHARE = 0.15

export interface FocusFrameInput {
  readonly nodeW: number
  readonly nodeH: number
  /** The phone editor (`useIsMobile`). */
  readonly isMobile: boolean
  /** The desktop config panel's width when it is open (0 on the phone editor). */
  readonly panelW: number
  readonly viewportW: number
  readonly viewportH: number
  /** The canvas pane's top and height in the window; the whole window when unknown. */
  readonly pane?: { readonly top: number; readonly height: number }
}

export interface FocusFrame {
  readonly zoom: number
  /** Added to the node's centre y to get the canvas point to centre on. */
  readonly centerYOffset: number
}

const clampZoom = (zoom: number) => Math.max(0.5, Math.min(2.5, zoom))

export function focusFrame({ nodeW, nodeH, isMobile, panelW, viewportW, viewportH, pane }: FocusFrameInput): FocusFrame {
  const visibleW = viewportW - panelW
  if (isMobile && viewportW > viewportH) {
    const { top: paneTop, height: paneH } = pane ?? { top: 0, height: viewportH }
    const bandTop = PHONE_TOOLBAR_CLEARANCE
    const bandBottom = viewportH * (1 - SHEET_PEEK_SHARE) - paneTop
    const bandH = Math.max(40, bandBottom - bandTop)
    const zoom = clampZoom(Math.min((visibleW * 0.6) / nodeW, (bandH * 0.8) / nodeH))
    const bandMid = (bandTop + bandBottom) / 2
    return { zoom, centerYOffset: -(bandMid - paneH / 2) / zoom }
  }
  const zoom = clampZoom(Math.min((visibleW * 0.6) / nodeW, (viewportH * 0.6) / nodeH))
  return { zoom, centerYOffset: isMobile ? -viewportH * SHEET_PEEK_SHARE : 0 }
}

/** The canvas pane's place in the window, read when a node is focused. */
export function canvasPane(): { top: number; height: number } | undefined {
  const rect = document.querySelector(".react-flow")?.getBoundingClientRect()
  return rect && rect.height > 0 ? { top: rect.top, height: rect.height } : undefined
}
