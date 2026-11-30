import type { MouseEvent } from "react"

/** How a row of the Users page opens the account, in the table and in the at-risk list. */

const selecting = (): boolean => (window.getSelection()?.toString() ?? "") !== ""

/** Text dragged over to copy it: the click that ends the drag follows nothing. The keyboard's Enter (no pointer) does. */
export function keepSelectedText(e: MouseEvent<HTMLTableRowElement>): void {
  if (e.detail > 0 && selecting()) e.preventDefault()
}

/** A click anywhere in the row opens the account; its own link and buttons do what they do. */
export function openFromRow(e: MouseEvent<HTMLTableRowElement>, onOpen: () => void): void {
  if (selecting() || (e.target as Element).closest("a, button")) return
  onOpen()
}
