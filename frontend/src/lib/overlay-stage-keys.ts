import type { KeyboardEvent } from "react"
import { isEditableTarget } from "@/lib/dom-editable"

/**
 * The keyboard on an overlay node's stage (the image and video overlay
 * previews, WCAG 2.1.1): the stage is a tab stop, Delete or Backspace removes
 * the selected layer, and Escape clears the selection, as a click on the
 * stage's background does. A key typed into a field inside the stage is the
 * field's own.
 */

/** The attribute each stage carries (written out on it), so a dialog around it can leave Escape to the stage while a layer is selected. */
export const OVERLAY_STAGE_ATTR = "data-overlay-stage"

/**
 * The stage's keyboard focus ring: drawn over the stage's pictures and layers
 * (the stage clips, and its base picture covers it), never on a mouse click.
 */
export const OVERLAY_STAGE_FOCUS_RING =
  "focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:z-[60] focus-visible:after:rounded-[inherit] " +
  "focus-visible:after:pointer-events-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[#ff0073]"

/** The stage's keys. Delete is always kept from the canvas, which would delete the whole node. */
export function overlayStageKeyDown(
  event: KeyboardEvent<HTMLElement>,
  selected: number | null,
  act: { readonly remove?: (index: number) => void; readonly deselect: () => void },
): void {
  if (isEditableTarget(event.target)) return
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault()
    event.stopPropagation()
    if (selected !== null) act.remove?.(selected)
    return
  }
  if (event.key === "Escape" && selected !== null) {
    event.preventDefault()
    event.stopPropagation()
    act.deselect()
  }
}

/** For a dialog's Escape: true when it was pressed on the stage with a layer selected, so the stage clears the selection instead of the dialog closing. */
export function escapeIsTheStages(event: Event, selected: number | null): boolean {
  if (selected === null) return false
  const target = event.target
  if (isEditableTarget(target)) return false
  return target instanceof Element && target.closest(`[${OVERLAY_STAGE_ATTR}]`) !== null
}
