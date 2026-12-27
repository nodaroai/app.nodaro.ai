/**
 * What a run on the server is given the item of the list that drives it as,
 * whatever input the list is wired to: a media link is its picture, clip or
 * sound (a picture unless its name says otherwise), words are its prompt. In the
 * browser a node takes any link as the medium it works on.
 */
import { isFanOutUrlItem } from "@nodaro/shared/workflow"

/** The medium of an item that is a media link; undefined for words. */
export function drivingLinkMedium(item: string): "image" | "video" | "audio" | undefined {
  if (!isFanOutUrlItem(item)) return undefined
  if (/\.(mp4|mov|webm)(\?|$)/i.test(item)) return "video"
  return /\.(mp3|wav|ogg)(\?|$)/i.test(item) ? "audio" : "image"
}
