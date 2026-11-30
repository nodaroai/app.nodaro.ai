import type { KeyboardEvent } from "react"

// The card's upload labels ("Upload a portrait", "Replace image"): the label
// is the visible face, and its file input stays in the Tab order without being
// drawn, so a keyboard reaches the upload too (WCAG 2.1.1).

/** The file input: focusable, not drawn. */
export const UPLOAD_INPUT = "sr-only"

/** On the label: a focus ring while its file input has keyboard focus (none after a mouse click). */
export const UPLOAD_FOCUS_RING = "relative has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#ff0073]"

/** Enter or Space on the focused file input opens the file picker, the same in every browser. */
export function openPickerOnKey(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" && event.key !== " ") return
  event.preventDefault()
  event.currentTarget.click()
}
