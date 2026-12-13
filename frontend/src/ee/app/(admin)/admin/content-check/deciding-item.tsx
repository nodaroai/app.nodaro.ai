/**
 * Admin → Content Check: what decided a check, as a table cell shows it on
 * the list and on the admin job page: what the item was and its place
 * ("Picture, item 3"), and under it the request field it came from. A dash
 * when the check's record names no item, or the server did not read it.
 *
 * Never the item itself: the record keeps no text, no address and no picture.
 * The job's own page is where an admin sees what was run.
 */
import type { ContentCheckDecidingItem } from "@/ee/lib/content-check-api"
import { decidingItemLabel } from "./format"

export function DecidingItem({ item }: { item: ContentCheckDecidingItem | undefined }) {
  if (!item) return <>{"—"}</>
  return (
    <>
      <span>{decidingItemLabel(item)}</span>
      {item.role && <div className="max-w-48 truncate font-mono text-xs text-muted-foreground" title={item.role}>{item.role}</div>}
    </>
  )
}
