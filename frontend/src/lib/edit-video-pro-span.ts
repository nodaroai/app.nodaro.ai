import { videoProSeconds } from "@nodaro/render-rules"
import { EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC, EDIT_VIDEO_PRO_SPAN_DEFAULTS } from "@/types/nodes"

/**
 * The seconds an Edit Video Pro node replaces, as its run is sent them and its
 * price is asked for them: an end written as text (an imported or an API-written
 * node) is read by its number, and a node without one replaces the default span
 * from its start.
 */
export function editVideoProSpan(data: { readonly spanStart?: unknown; readonly spanEnd?: unknown }): { spanStart: number; spanEnd: number } {
  const spanStart = videoProSeconds(data.spanStart) ?? EDIT_VIDEO_PRO_SPAN_DEFAULTS.spanStart
  return { spanStart, spanEnd: videoProSeconds(data.spanEnd) ?? spanStart + EDIT_VIDEO_PRO_DEFAULT_SPAN_SEC }
}
