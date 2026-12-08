import { createContext, useContext, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** A block heading's look by its depth; a `heading` block's (`size: "screen"`) is the page title's, larger than any. */
const LOOK = ["text-[19px] font-medium", "text-[17px] font-medium", "text-base font-medium"] as const
const SCREEN_LOOK = "text-[28px] font-bold leading-tight"

/**
 * How many levels the headings drawn under it sit below where their depth
 * puts them, their look unchanged: a window's own title is an h2, so the
 * blocks inside it start at h3 and look as the page's do.
 */
export const PanelHeadingShift = createContext(0)

/**
 * A heading of a panel's block, its level by how deep the block sits in
 * sections (a top-level one is an h2: the page's title is the h1), moved down
 * by `PanelHeadingShift`. `size` "screen" draws it as large as the page's
 * title, whatever its level. `className` adds to its look.
 */
export function PanelHeading({
  id,
  depth,
  size = "block",
  className,
  children,
}: {
  readonly id: string
  readonly depth: number
  readonly size?: "block" | "screen"
  readonly className?: string
  readonly children: ReactNode
}) {
  const level = depth + useContext(PanelHeadingShift)
  const look = cn(size === "screen" ? SCREEN_LOOK : LOOK[Math.min(depth, LOOK.length - 1)], className)
  if (level <= 0) return <h2 id={id} className={look}>{children}</h2>
  if (level === 1) return <h3 id={id} className={look}>{children}</h3>
  return <h4 id={id} className={look}>{children}</h4>
}
